import type { components } from "~/api_types";

type EventResponse = components["schemas"]["EventResponse"];

/** The subset of a calendar entry the availability computation needs. */
export type BookingEvent = Pick<
  EventResponse,
  "start_at" | "end_at" | "title_de" | "title_en" | "entry_type"
>;

export type Availability =
  | {
      kind: "free";
      /** Start of the next booking, or `null` if nothing is booked inside the fetched window. */
      until: Date | null;
      next: BookingEvent | null;
    }
  | {
      kind: "busy";
      /** End of the contiguous block of bookings the room is currently in. */
      until: Date;
      current: BookingEvent;
    };

interface Interval {
  start: number;
  end: number;
  first: BookingEvent;
}

// Back-to-back lectures (10:00-11:30, 11:30-13:00) are one busy block for someone looking
// for a room; a few minutes of slack also swallows the common "ends at :15, next at :15" gaps
// that are too short to actually sit down and work.
const MERGE_GAP_MS = 5 * 60 * 1000;

function mergedBusyIntervals(events: readonly BookingEvent[]): Interval[] {
  const sorted = events
    .map((e) => ({ start: Date.parse(e.start_at), end: Date.parse(e.end_at), first: e }))
    .filter((i) => Number.isFinite(i.start) && Number.isFinite(i.end) && i.end > i.start)
    .sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const interval of sorted) {
    const last = merged.at(-1);
    if (last && interval.start <= last.end + MERGE_GAP_MS) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

/**
 * Whether a room is free at `at`, given its bookings.
 *
 * Bookings are the TUMonline schedule, not occupancy: an unbooked room may still be locked or
 * in use, and the UI must say so.
 */
export function computeAvailability(events: readonly BookingEvent[], at: Date): Availability {
  const t = at.getTime();
  for (const interval of mergedBusyIntervals(events)) {
    if (interval.end <= t) continue;
    if (interval.start <= t) {
      // The event shown is the one running at `at`, not the first of the merged block.
      const current =
        events.find((e) => Date.parse(e.start_at) <= t && Date.parse(e.end_at) > t) ??
        interval.first;
      return { kind: "busy", until: new Date(interval.end), current };
    }
    return { kind: "free", until: new Date(interval.start), next: interval.first };
  }
  return { kind: "free", until: null, next: null };
}

/** Minutes until the state changes, or `null` if the room is free for the rest of the window. */
export function minutesUntilChange(availability: Availability, at: Date): number | null {
  if (availability.until === null) return null;
  return Math.max(0, Math.round((availability.until.getTime() - at.getTime()) / 60_000));
}

/** Whether the room is free at `at` and stays free for at least `minMinutes`. */
export function isFreeFor(availability: Availability, at: Date, minMinutes: number): boolean {
  if (availability.kind !== "free") return false;
  const left = minutesUntilChange(availability, at);
  return left === null || left >= minMinutes;
}

/** A busy room whose booking ends within `withinMinutes` - worth walking over to. */
export function isFreeingSoon(
  availability: Availability,
  at: Date,
  withinMinutes: number
): boolean {
  if (availability.kind !== "busy") return false;
  return (minutesUntilChange(availability, at) ?? Number.POSITIVE_INFINITY) <= withinMinutes;
}

// Bookings are only returned if they lie entirely inside the requested window (see
// `server/src/db/calendar.rs`), so the window reaches well before `at` to catch a long event
// that is still running. Bucketing keeps the window, and thus the request, stable while the
// clock ticks forward, so the HTTP cache (`max-age=3600`) is actually hit.
const BUCKET_MS = 6 * 60 * 60 * 1000;
const LOOKBEHIND_MS = 18 * 60 * 60 * 1000;
const LOOKAHEAD_MS = 30 * 60 * 60 * 1000;

export interface CalendarWindow {
  start_after: string;
  end_before: string;
}

export function calendarWindowFor(at: Date): CalendarWindow {
  const bucket = Math.floor(at.getTime() / BUCKET_MS) * BUCKET_MS;
  return {
    start_after: new Date(bucket - LOOKBEHIND_MS).toISOString(),
    end_before: new Date(bucket + LOOKAHEAD_MS).toISOString(),
  };
}

/** `"1 h 20 min"` / `"45 min"` - compact enough for a pill. */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

// Rooms are in Munich (or Heilbronn/Straubing); their schedules render in Europe/Berlin
// regardless of the visitor's zone.
const TZ = "Europe/Berlin";

export function formatClock(date: Date, locale: "de" | "en"): string {
  return new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

const berlinParts = (date: Date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );

/** Whole Munich calendar days from `from` to `to` (0 = same day, 1 = tomorrow). */
export function berlinDaysBetween(from: Date, to: Date): number {
  const day = (d: Date) => {
    const p = berlinParts(d);
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / 86_400_000;
  };
  return day(to) - day(from);
}

// Campus buildings are typically locked overnight, so a booking gap then is not a free room.
export function isNightInMunich(date: Date): boolean {
  const hour = Number(berlinParts(date).hour);
  return hour >= 22 || hour < 7;
}

/** Up to this, the remaining time is the figure to scan for; beyond it, the end time is. */
export const LONG_GAP_MINUTES = 4 * 60;

/** Schedules older than this are flagged, since bookings change at short notice. */
export const STALE_SYNC_MS = 6 * 60 * 60 * 1000;

/**
 * Splits a search entry name like `0506.01.601 (Theresianum, 1601, Hörsaal eben)` into the
 * human-readable part and the room code, so the readable part can lead.
 */
export function splitRoomName(name: string, id: string): { title: string; code: string } {
  const prefix = `${id} (`;
  if (name.startsWith(prefix) && name.endsWith(")")) {
    const title = tidyRoomTitle(name.slice(prefix.length, -1));
    if (title) return { title, code: id };
  }
  return { title: name, code: name === id ? "" : id };
}

// TUMonline encodes whether a lecture hall has an experiment stage in the name, in a dozen
// spellings ("ohne exp. Bühne", "o. Exp.-Bühne", "m.exp.-Bühne"). It matters to lecturers, not
// to a student looking for a seat, and it pushes the distinguishing part out of a two-line title.
// Some names are cut off by TUMonline mid-word ("ohne exp. B"), hence the bare trailing "B".
const STAGE_QUALIFIER =
  /[\s,]*(?:ohne|mit|o\.|m\.)\s*exp(?:\.|erimentier)?[\s.-]*(?:bühne|b$)\.?/giu;

const TRAILING_COMMA = /\s*,\s*$/u;

// Titles that only name the kind of room ("Hörsaal", "HS", "Seminarraum"); dozens of rooms share
// them, so on their own they do not tell rooms apart. Named halls ("Carl-von-Linde-Hörsaal") do.
const GENERIC_TITLE =
  /^(?:(?:kleiner|großer|neuer)\s+)?(?:hörsaal|hs|hör-?\/lehrsaal|seminarraum|sr|übungsraum|unterrichtsraum|studentenarbeitsraum|zeichensaal|pc-?raum|computerraum)(?:[\s-]+(?:eben|ansteigend|[a-z]|\d+))?$/iu;

/** Whether a room title only names its kind and needs its building to be told apart. */
export function isGenericRoomTitle(title: string): boolean {
  return GENERIC_TITLE.test(title.trim());
}

/** Drops boilerplate from a TUMonline room title, keeping the title if nothing would remain. */
export function tidyRoomTitle(title: string): string {
  const tidied = title.replace(STAGE_QUALIFIER, "").replace(TRAILING_COMMA, "").trim();
  return tidied || title.trim();
}

const SITE_LABELS: Record<string, string> = {
  stammgelände: "Stammgelände",
  garching: "Garching",
  "garching-hochbrueck": "Garching-Hochbrück",
  wzw: "Weihenstephan",
  olympiapark: "Olympiapark",
  cs: "Straubing",
  heilbronn: "Heilbronn",
  mri: "Klinikum rechts der Isar",
  "am-biederstein-mri-außenstelle": "Biederstein",
};

/**
 * The search subtext is `<site id>, <building name>`; the site is an id slug (`stammgelände`,
 * `am-biederstein-mri-außenstelle`), so it is mapped to a display name.
 */
export function splitRoomSubtext(subtext: string): { building: string; site: string } {
  const comma = subtext.indexOf(",");
  if (comma === -1) return { building: subtext.trim(), site: "" };
  const slug = subtext.slice(0, comma).trim();
  const building = subtext.slice(comma + 1).trim();
  const site =
    SITE_LABELS[slug] ??
    slug
      .split("-")
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  return { building, site };
}

export type RoomGroup = "free" | "soon" | "later" | "unscheduled";

/**
 * Which section a room belongs in.
 *
 * - `unscheduled`: no calendar, or no bookings at all in the window. Such rooms (often at the
 *   hospitals) are rarely scheduled through TUMonline, so "free" would be a guess.
 * - `free`: free at `at` for at least `minMinutes`.
 * - `soon`: booked, but the booking ends within `soonMinutes`.
 * - `later`: everything else: booked for longer, or free only briefly.
 */
export function roomGroup(
  events: readonly BookingEvent[] | null,
  availability: Availability | null,
  at: Date,
  minMinutes: number,
  soonMinutes: number
): RoomGroup {
  if (!events || events.length === 0 || !availability) return "unscheduled";
  if (isFreeFor(availability, at, minMinutes)) return "free";
  // A room that frees up soon only to be booked again is no more useful than a booked one, and
  // listing it would contradict the minimum duration the user picked.
  if (
    isFreeingSoon(availability, at, soonMinutes) &&
    opensLongEnough(events, availability, minMinutes)
  ) {
    return "soon";
  }
  return "later";
}

/**
 * For a booked room: whether the free window that opens when the booking ends lasts at least
 * `minMinutes`. Rooms that are not booked trivially qualify.
 */
export function opensLongEnough(
  events: readonly BookingEvent[],
  availability: Availability,
  minMinutes: number
): boolean {
  if (availability.kind !== "busy") return true;
  const after = computeAvailability(events, availability.until);
  if (after.kind !== "free" || after.until === null) return after.kind === "free";
  return (after.until.getTime() - availability.until.getTime()) / 60_000 >= minMinutes;
}

export interface LatLon {
  lat: number;
  lon: number;
}

/** Great-circle distance; at campus scale the error versus walking distance is the routing. */
export function distanceMeters(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/** `"80 m"`, `"350 m"`, `"1.2 km"` - rounded so it does not pretend to be more precise than it is. */
export function formatMeters(meters: number, locale: "de" | "en"): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  const km = new Intl.NumberFormat(locale === "de" ? "de-DE" : "en-GB", {
    maximumFractionDigits: meters < 10_000 ? 1 : 0,
  }).format(meters / 1000);
  return `${km} km`;
}

/** Room codes are `BUILDING.LEVEL.NUMBER`; the building is the part rooms share coordinates with. */
export function buildingIdOf(roomId: string): string {
  return roomId.split(".")[0] ?? roomId;
}

export function parseLatLon(near: string): LatLon | null {
  const [lat, lon] = near.split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon)
    ? { lat: lat as number, lon: lon as number }
    : null;
}

/** How long ago `then` was, in the coarsest sensible unit; rendered through i18n. */
export function ageOf(then: Date, now: Date): { n: number; unit: "min" | "h" | "d" } {
  const minutes = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60_000));
  if (minutes < 60) return { n: minutes, unit: "min" };
  const hours = Math.round(minutes / 60);
  if (hours < 48) return { n: hours, unit: "h" };
  return { n: Math.round(hours / 24), unit: "d" };
}

/**
 * What a room card shows as its headline figure. Short spans are shown as a duration (what a
 * student scans for); long ones as a clock time, since "free for 12 h 19 min" is harder to
 * read than "free until 13:15" and invites the question "until when?".
 */
export type RoomFigure =
  | { kind: "free_for"; minutes: number; until: Date }
  | { kind: "free_until"; until: Date; days: number }
  | { kind: "free_rest" }
  | { kind: "brief"; minutes: number; until: Date }
  /** `until` is the end of the free window that opens at `at`; `null` if nothing follows. */
  | { kind: "free_in"; minutes: number; at: Date; until: Date | null }
  | { kind: "free_from"; at: Date; days: number }
  | { kind: "booked_rest" }
  | { kind: "unscheduled" }
  | { kind: "no_calendar" };

export function roomFigure(
  events: readonly BookingEvent[] | null,
  availability: Availability | null,
  at: Date,
  minMinutes: number
): RoomFigure {
  if (!events || !availability) return { kind: "no_calendar" };
  if (events.length === 0) return { kind: "unscheduled" };
  const minutes = minutesUntilChange(availability, at);
  if (availability.kind === "free") {
    if (availability.until === null || minutes === null) return { kind: "free_rest" };
    if (minutes < minMinutes) return { kind: "brief", minutes, until: availability.until };
    if (minutes <= LONG_GAP_MINUTES)
      return { kind: "free_for", minutes, until: availability.until };
    return {
      kind: "free_until",
      until: availability.until,
      days: berlinDaysBetween(at, availability.until),
    };
  }
  // TUMonline closes rooms for the day with bookings that run to midnight ("steht nicht mehr
  // zur Verfügung"); counting down to 23:59 would suggest the room opens up late at night.
  const days = berlinDaysBetween(at, availability.until);
  if (!isNightInMunich(at) && (days > 0 || isNightInMunich(availability.until))) {
    return { kind: "booked_rest" };
  }
  if ((minutes ?? 0) <= LONG_GAP_MINUTES) {
    // Whether a room is worth walking to depends on how long it stays free once it is.
    const after = computeAvailability(events, availability.until);
    return {
      kind: "free_in",
      minutes: minutes ?? 0,
      at: availability.until,
      until: after.kind === "free" ? after.until : null,
    };
  }
  return { kind: "free_from", at: availability.until, days };
}
