<script setup lang="ts">
import {
  mdiCalendarClock,
  mdiCalendarRemoveOutline,
  mdiCheckCircle,
  mdiClockOutline,
  mdiHelpCircleOutline,
  mdiLockOutline,
  mdiTimerSandEmpty,
  mdiWeatherNight,
} from "@mdi/js";
import type { FreeRoomCandidate } from "~/composables/freeRooms";
import {
  type Availability,
  formatClock,
  formatMeters,
  formatMinutes,
  isGenericRoomTitle,
  isNightInMunich,
  LONG_GAP_MINUTES,
  type RoomFigure,
  type RoomGroup,
  roomFigure,
  splitRoomName,
  splitRoomSubtext,
} from "~/utils/freeRooms";
import { type IrisRoom, occupancyPercent } from "~/utils/iris";

const props = defineProps<{
  room: FreeRoomCandidate;
  availability: Availability | null;
  group: RoomGroup;
  at: Date;
  minMinutes: number;
  /** Metres from the selected place to the room's building, if known. */
  distance: number | null;
  /** A one-line row for the collapsed groups, where scanning many rooms matters more. */
  compact?: boolean;
  /** Display name of the campus the user picked; omitted from the card where it matches. */
  selectedSite?: string | null;
  /** Live IRIS status, if the student council tracks this room. */
  live?: IrisRoom | null;
  /** The room a tapped map pin points to: marked so the eye finds it after the jump. */
  selected?: boolean;
}>();

/** Live IRIS status beats the schedule where it exists: it reflects the room right now. */
const liveText = computed<string | null>(() => {
  const l = props.live;
  if (!l) return null;
  if (l.status === "WAAS" && l.occupancy) {
    return t("live.occupancy", { percent: occupancyPercent(l.occupancy) });
  }
  if (l.status === "frei") return t("live.free");
  if (l.status === "belegt") return t("live.booked");
  return null;
});

const { t, locale } = useI18n({ useScope: "local" });
const lang = computed<"de" | "en">(() => (locale.value === "de" ? "de" : "en"));

const name = computed(() => splitRoomName(props.room.name, props.room.id));
const place = computed(() => splitRoomSubtext(props.room.subtext));
const figure = computed<RoomFigure>(() =>
  roomFigure(props.room.events, props.availability, props.at, props.minMinutes)
);

const clock = (d: Date) => formatClock(d, lang.value);
const minutesBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 60_000);
const night = computed(() => isNightInMunich(props.at));

// "Hörsaal" or "HS" alone does not tell rooms apart; the building does.
const title = computed(() => {
  const generic = isGenericRoomTitle(name.value.title);
  return generic && place.value.building
    ? `${name.value.title} · ${place.value.building}`
    : name.value.title;
});
const dayNote = (days: number) => (days === 1 ? t("day.tomorrow") : days > 1 ? t("day.later") : "");

/** The right-hand column: a small label, the figure to scan for, and a note under it. */
const shown = computed<{ label: string; value: string; note: string }>(() => {
  const f = figure.value;
  switch (f.kind) {
    case "free_for":
      return {
        label: t("label.free_for"),
        value: formatMinutes(f.minutes),
        note: t("note.until", { time: clock(f.until) }),
      };
    case "free_until":
      // At night, say the same thing as the unbooked rows next to it, not a different "free".
      return {
        label: night.value ? t("label.no_bookings_until") : t("label.free_until"),
        value: clock(f.until),
        note: dayNote(f.days),
      };
    case "free_rest":
      // Nothing booked for the rest of the fetched window; at night "rest of day" would read
      // as "for the next hour", so say what it means.
      return isNightInMunich(props.at)
        ? { label: t("label.no_bookings"), value: t("value.tonight"), note: "" }
        : { label: t("label.free"), value: t("value.rest_of_day"), note: "" };
    case "brief":
      return {
        label: t("label.free_for"),
        value: formatMinutes(f.minutes),
        note: t("note.then_booked"),
      };
    case "free_in":
      // Lead with when it opens; a big duration here would read as "free for" next to the free
      // rooms above. The length of the window decides whether the walk is worth it.
      return {
        label: t("label.free_from"),
        value: clock(f.at),
        // A window running for many hours (often through the night) is "the rest of the day".
        note:
          f.until && minutesBetween(f.at, f.until) <= LONG_GAP_MINUTES
            ? t("note.until", { time: clock(f.until) })
            : t("note.rest_of_day"),
      };
    case "free_from":
      return { label: t("label.free_from"), value: clock(f.at), note: dayNote(f.days) };
    case "booked_rest":
      return { label: t("label.booked"), value: t("value.rest_of_day"), note: "" };
    case "unscheduled":
      return { label: t("label.status"), value: t("value.unknown"), note: "" };
    case "no_calendar":
      return { label: t("label.status"), value: t("value.no_schedule"), note: "" };
    default:
      return f satisfies never;
  }
});

// One short phrase for the one-line rows; a bare status label ("status") adds nothing there.
const compactText = computed(() => {
  const kind = figure.value.kind;
  if (kind === "unscheduled" || kind === "no_calendar") return shown.value.value;
  // Under "Booked", a bare "free for 10 min" reads like a contradiction; say why it is listed.
  if (figure.value.kind === "brief") {
    return t("compact_brief", {
      until: clock(figure.value.until),
      duration: formatMinutes(figure.value.minutes),
    });
  }
  return t("compact", { label: shown.value.label, value: shown.value.value });
});

const ICONS: Record<RoomFigure["kind"], string> = {
  free_for: mdiCheckCircle,
  free_until: mdiCheckCircle,
  free_rest: mdiCheckCircle,
  brief: mdiTimerSandEmpty,
  free_in: mdiClockOutline,
  free_from: mdiCalendarClock,
  booked_rest: mdiLockOutline,
  unscheduled: mdiHelpCircleOutline,
  no_calendar: mdiCalendarRemoveOutline,
};
const TONES: Record<RoomGroup, string> = {
  free: "text-green-700 dark:text-green-400",
  soon: "text-amber-700 dark:text-amber-300",
  later: "text-zinc-600 dark:text-zinc-300",
  unscheduled: "text-zinc-600 dark:text-zinc-300",
};
// At night an unbooked room is still usually locked, so it must not look like a green "go".
const tone = computed(() => (night.value ? TONES.later : TONES[props.group]));
const icon = computed(() =>
  night.value && props.group === "free" ? mdiWeatherNight : ICONS[figure.value.kind]
);

const event = computed<string | null>(() => {
  const a = props.availability;
  const e = a?.kind === "busy" ? a.current : a?.next;
  if (!a || !e) return null;
  const eventTitle = (lang.value === "de" ? e.title_de : e.title_en) || e.title_de || e.title_en;
  return t(a.kind === "busy" ? "event.now" : "event.next", { title: eventTitle });
});

// Distance first, so truncation never eats it; the site only when it differs from the place the
// user picked, where it would only repeat the section caption. One-line rows have no code chip,
// so the code goes here: two "Hörsaal · Institutsbau" rows are otherwise indistinguishable.
const where = computed(() =>
  [
    props.distance === null ? "" : formatMeters(props.distance, lang.value),
    title.value === name.value.title ? place.value.building : "",
    props.compact ? name.value.code : "",
    place.value.site === props.selectedSite ? "" : place.value.site,
  ]
    .filter(Boolean)
    .join(" · ")
);
</script>

<template>
  <li :id="`room-${room.id}`" class="flex scroll-mt-24">
    <NuxtLinkLocale
      :to="`/room/${room.id}`"
      class="focusable hover:border-blue-400 dark:hover:border-blue-500 flex w-full items-start gap-3 rounded-md border px-3 transition-colors duration-500 sm:px-4"
      :class="[
        compact ? 'py-2' : 'py-3',
        selected
          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-600 dark:border-blue-400 shadow-[inset_4px_0_0_var(--color-blue-600)] dark:shadow-[inset_4px_0_0_var(--color-blue-400)]'
          : compact
            ? 'bg-zinc-50 dark:bg-zinc-800/60 border-transparent'
            : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700',
      ]"
    >
      <MdiIcon :path="icon" :size="compact ? 18 : 22" class="mt-0.5 shrink-0" :class="tone" />
      <div class="min-w-0 grow">
        <p
          class="text-zinc-900 dark:text-zinc-50 leading-snug"
          :class="compact ? 'line-clamp-2 text-sm font-medium' : 'line-clamp-2 font-semibold'"
        >
          {{ title }}
        </p>
        <p class="text-zinc-600 dark:text-zinc-300 truncate text-sm" :class="compact ? '' : 'mt-0.5'">
          {{ where }}
        </p>
        <p v-if="!compact" class="text-zinc-600 dark:text-zinc-400 mt-1 flex min-w-0 items-center gap-2 text-sm">
          <span
            v-if="name.code"
            class="bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 shrink-0 rounded-sm px-1.5 text-[0.8125rem] tabular-nums"
            >{{ name.code }}</span
          >
          <span
            v-if="liveText"
            class="bg-green-100 dark:bg-green-900 text-green-800 dark:text-green-100 inline-flex shrink-0 items-center gap-1 rounded-sm px-2 text-xs font-semibold"
            ><span class="bg-green-600 dark:bg-green-400 h-1.5 w-1.5 rounded-full" aria-hidden="true" />{{
              liveText
            }}</span
          >
        </p>
        <!-- A line of its own: squeezed next to the code chip only "Next: Tutoriu…" would fit. -->
        <p v-if="event && !compact" class="text-zinc-600 dark:text-zinc-300 mt-1 line-clamp-1 text-sm">
          {{ event }}
        </p>
      </div>
      <div
        class="flex shrink-0 flex-col items-end text-right"
        :class="compact ? 'self-center' : 'min-w-[5.5rem] sm:min-w-[6.25rem]'"
      >
        <span v-if="!compact" class="text-zinc-600 dark:text-zinc-300 text-[0.8125rem]">{{ shown.label }}</span>
        <!-- One-line rows are the rooms that do not answer the question; they must not shout. -->
        <span
          class="leading-tight whitespace-nowrap tabular-nums"
          :class="[tone, compact ? 'text-sm' : 'text-lg font-semibold']"
        >
          {{ compact ? compactText : shown.value }}
        </span>
        <span v-if="shown.note && !compact" class="text-zinc-600 dark:text-zinc-300 text-[0.8125rem]">{{
          shown.note
        }}</span>
      </div>
    </NuxtLinkLocale>
  </li>
</template>

<i18n lang="yaml">
de:
  compact: "{label} {value}"
  compact_brief: "frei bis {until} · {duration}"
  label:
    free: frei
    free_for: frei für
    free_until: frei bis
    free_from: frei ab
    booked: belegt
    status: Status
    no_bookings: keine Buchungen
    no_bookings_until: keine Buchungen bis
  value:
    rest_of_day: den Rest des Tages
    tonight: die ganze Nacht
    unknown: unbekannt
    no_schedule: kein Plan
  note:
    until: "bis {time}"
    then_booked: danach belegt
    rest_of_day: bis Tagesende
  day:
    tomorrow: morgen
    later: in ein paar Tagen
  event:
    now: "Gerade: {title}"
    next: "Danach: {title}"
  live:
    occupancy: "live: {percent} % belegt"
    free: "live: frei"
    booked: "live: belegt"
en:
  compact: "{label} {value}"
  compact_brief: "free until {until} · {duration}"
  label:
    free: free
    free_for: free for
    free_until: free until
    free_from: free from
    booked: booked
    status: status
    no_bookings: no bookings
    no_bookings_until: no bookings until
  value:
    rest_of_day: rest of day
    tonight: all night
    unknown: unknown
    no_schedule: no schedule
  note:
    until: "until {time}"
    then_booked: then booked
    rest_of_day: until end of day
  day:
    tomorrow: tomorrow
    later: in a few days
  event:
    now: "Now: {title}"
    next: "Next: {title}"
  live:
    occupancy: "live: {percent} % in use"
    free: "live: free"
    booked: "live: booked"
</i18n>
