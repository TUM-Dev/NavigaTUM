import type { components, operations } from "~/api_types";
import {
  type BookingEvent,
  buildingIdOf,
  type CalendarWindow,
  type LatLon,
} from "~/utils/freeRooms";
import type { BuildingInfo } from "~/utils/irisNearby";

type SearchResponse = components["schemas"]["SearchResponse"];
type LocationDetails = components["schemas"]["LocationDetailsResponse"];
type LocationEntry = components["schemas"]["LocationSection"]["entries"][number];
type CalendarResponse =
  operations["calendar_handler"]["responses"][200]["content"]["application/json"];

/** Usage slugs (see `known_usages.json`) of rooms students can plausibly sit down and work in. */
export const STUDY_ROOM_USAGES = [
  "hörsaal",
  "seminarraum",
  "übungsraum",
  "unterrichtsraum",
  "studentenarbeitsraum",
  "zeichensaal",
] as const;
export type StudyRoomUsage = (typeof STUDY_ROOM_USAGES)[number];

// The candidates are the N nearest rooms, checked in steps: each 10 rooms cost one calendar
// request (`/api/calendar` caps `ids` at 10), so a step is 1 search + 4 calendar requests.
// Search results are distance-ordered and stable, so earlier batches keep their ids and are
// served from the HTTP cache when the user asks for the next step.
// A dedicated server endpoint would make this unnecessary - see the PR description.
export const CANDIDATE_STEP = 40;
export const CANDIDATE_MAX = 200;
const CALENDAR_BATCH = 10;
// A hung backend must end in the error state with a retry button, not an endless skeleton.
const REQUEST_TIMEOUT_MS = 10_000;

export interface FreeRoomResults {
  rooms: FreeRoomCandidate[];
  /** How many rooms of the selected types exist in total, of which `rooms` are the nearest. */
  total: number;
}

export interface FreeRoomCandidate {
  id: string;
  name: string;
  subtext: string;
  /** `ARCH@BUILDING`, e.g. `0980@0509`; joins the room to IRIS live data. */
  archName: string | null;
  building: string;
  /** The building's position; `null` if it could not be fetched. */
  coords: LatLon | null;
  /** `null` if TUMonline has no (synced) calendar for this room. */
  events: BookingEvent[] | null;
  lastSync: Date | null;
}

export interface FreeRoomsQuery {
  /** `lat,lon` */
  near: string;
  usages: readonly StudyRoomUsage[];
  window: CalendarWindow;
  /** How many of the nearest rooms to check. */
  limit: number;
}

async function searchNearbyRooms(
  apiURL: string,
  near: string,
  usages: readonly string[],
  limit: number
): Promise<{ rooms: LocationEntry[]; total: number }> {
  const params = new URLSearchParams({
    q: "",
    near,
    type: "room",
    limit_rooms: String(limit),
    limit_all: String(limit),
    pre_highlight: "",
    post_highlight: "",
  });
  for (const u of usages) params.append("usage", u);
  const res = await $fetch<SearchResponse>(`${apiURL}/api/search?${params}`, {
    credentials: "omit",
    timeout: REQUEST_TIMEOUT_MS,
  });
  const section = res.sections.find((s) => s.facet === "rooms");
  if (!section || !("entries" in section)) return { rooms: [], total: 0 };
  const rooms = [...(section.entries as readonly LocationEntry[])];
  return { rooms, total: Math.max(section.estimatedTotalHits, rooms.length) };
}

async function fetchCalendar(
  calendarURL: string,
  ids: readonly string[],
  window: CalendarWindow
): Promise<CalendarResponse> {
  return await $fetch<CalendarResponse>(`${calendarURL}/api/calendar`, {
    method: "POST",
    body: { ids, ...window },
    credentials: "omit",
    timeout: REQUEST_TIMEOUT_MS,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * One room without a calendar makes `/api/calendar` reject the whole batch (404, or 503 for
 * rooms that were never scraped). Rather than parsing the error text to find the culprit, we
 * retry that batch room by room: the batch request is the cheap common case, the fallback is
 * bounded by `CALENDAR_BATCH`.
 */
async function fetchCalendarTolerant(
  calendarURL: string,
  ids: readonly string[],
  window: CalendarWindow
): Promise<CalendarResponse> {
  try {
    return await fetchCalendar(calendarURL, ids, window);
  } catch {
    const singles = await Promise.allSettled(
      ids.map((id) => fetchCalendar(calendarURL, [id], window))
    );
    return Object.assign(
      {},
      ...singles.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []))
    ) as CalendarResponse;
  }
}

export async function loadFreeRoomCandidates(
  query: FreeRoomsQuery,
  urls: { apiURL: string; calendarURL: string }
): Promise<FreeRoomResults> {
  const { rooms, total } = await searchNearbyRooms(
    urls.apiURL,
    query.near,
    query.usages,
    query.limit
  );
  const batches: string[][] = [];
  for (let i = 0; i < rooms.length; i += CALENDAR_BATCH) {
    batches.push(rooms.slice(i, i + CALENDAR_BATCH).map((r) => r.id));
  }
  const buildingIds = [...new Set(rooms.map((r) => buildingIdOf(r.id)))];
  const [calendarParts, buildingCoords] = await Promise.all([
    Promise.all(batches.map((ids) => fetchCalendarTolerant(urls.calendarURL, ids, query.window))),
    fetchBuildings(urls.apiURL, buildingIds),
  ]);
  const calendars = Object.assign({}, ...calendarParts) as CalendarResponse;

  // Keep the search order: it is sorted by distance to `near`.
  const candidates = rooms.map((room) => {
    const cal = calendars[room.id];
    const building = buildingIdOf(room.id);
    const info = buildingCoords.get(building);
    return {
      id: room.id,
      name: room.name,
      subtext: room.subtext,
      // `ARCH@BUILDING`, the key IRIS uses for its rooms.
      archName: room.subtext_bold ?? null,
      building,
      coords: info ? { lat: info.lat, lon: info.lon } : null,
      events: cal ? [...cal.events] : null,
      lastSync: cal ? new Date(cal.location.last_calendar_scrape_at) : null,
    };
  });
  return { rooms: candidates, total };
}

// Buildings do not move; sharing in-flight and finished lookups between the room list and the
// learning rooms avoids fetching the same building twice per page view.
const buildingCache = new Map<string, Promise<BuildingInfo | null>>();

/**
 * Search results carry no coordinates, and fetching each room would cost 40 requests. Rooms
 * share their building's position closely enough to place them on a campus map and to give a
 * walking-scale distance, and there are far fewer buildings than rooms.
 */
export async function fetchBuildings(
  apiURL: string,
  buildingIds: readonly string[]
): Promise<Map<string, BuildingInfo>> {
  const entries = await Promise.all(
    buildingIds.map(async (id) => {
      let pending = buildingCache.get(id);
      if (!pending) {
        pending = $fetch<LocationDetails>(`${apiURL}/api/locations/${encodeURIComponent(id)}`, {
          credentials: "omit",
          timeout: REQUEST_TIMEOUT_MS,
        })
          .then((loc) => ({ lat: loc.coords.lat, lon: loc.coords.lon, name: loc.name }))
          .catch(() => {
            // Forget failures, so a later load can retry a transient error.
            buildingCache.delete(id);
            return null;
          });
        buildingCache.set(id, pending);
      }
      const info = await pending;
      return info ? ([[id, info]] as const) : [];
    })
  );
  // A missing building only costs that room its pin and distance, not the whole list.
  return new Map(entries.flat());
}

/** Ticks once a minute, aligned to the minute, so "free for 12 min" never goes stale. */
export function useMinuteClock(): Ref<Date> {
  const now = ref(new Date());
  if (import.meta.client) {
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(
      () => {
        now.value = new Date();
        interval = setInterval(() => {
          now.value = new Date();
        }, 60_000);
      },
      60_000 - (Date.now() % 60_000)
    );
    onScopeDispose(() => {
      clearTimeout(timeout);
      clearInterval(interval);
    });
  }
  return now;
}
