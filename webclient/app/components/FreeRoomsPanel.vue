<script setup lang="ts">
import { Popover, PopoverButton, PopoverPanel } from "@headlessui/vue";
import {
  mdiAlertOutline,
  mdiCheck,
  mdiChevronDown,
  mdiClockOutline,
  mdiDoorOpen,
  mdiInformationOutline,
  mdiMapMarkerOutline,
  mdiTimerSandEmpty,
  mdiWeatherNight,
} from "@mdi/js";
import type { FreeRoomsMapPin } from "~/composables/freeRoomMarkers";
import {
  CANDIDATE_MAX,
  CANDIDATE_STEP,
  type FreeRoomCandidate,
  type FreeRoomResults,
  loadFreeRoomCandidates,
  STUDY_ROOM_USAGES,
  type StudyRoomUsage,
  useMinuteClock,
} from "~/composables/freeRooms";
import { useSharedGeolocation } from "~/composables/geolocation";
import { useNearbyLearningRooms } from "~/composables/nearbyLearningRooms";
import {
  type Availability,
  ageOf,
  calendarWindowFor,
  computeAvailability,
  distanceMeters,
  formatClock,
  formatMinutes,
  isNightInMunich,
  opensLongEnough,
  parseLatLon,
  type RoomGroup,
  roomFigure,
  roomGroup,
  STALE_SYNC_MS,
  splitRoomSubtext,
} from "~/utils/freeRooms";
import type { IrisRoom } from "~/utils/iris";
import { preferredScrollBehavior } from "~/utils/motion";

/** Building of the card under the pointer or focus, highlighted on the map. */
const highlight = defineModel<string | null>("highlight", { default: null });

const { t, locale } = useI18n({ useScope: "local" });
const lang = computed<"de" | "en">(() => (locale.value === "de" ? "de" : "en"));
const runtimeConfig = useRuntimeConfig();
const geo = useSharedGeolocation();

// Coordinates of the campus entries (`/api/locations/{id}`), so picking a campus needs no
// extra request before the search.
const CAMPUSES = {
  stammgelaende: "48.14903,11.56735",
  garching: "48.26538,11.67152",
  wzw: "48.39774,11.7228",
  olympiapark: "48.17897,11.54605",
  cs: "48.88454,12.58401",
  heilbronn: "49.1481,9.21646",
} as const;
type CampusId = keyof typeof CAMPUSES;
type Place = CampusId | "me";

// i18n keys must be ASCII; the slugs keep their umlauts to match the search index.
const USAGE_LABEL_KEY: Record<StudyRoomUsage, string> = {
  hörsaal: "lecture_hall",
  seminarraum: "seminar_room",
  übungsraum: "exercise_room",
  unterrichtsraum: "classroom",
  studentenarbeitsraum: "student_workroom",
  zeichensaal: "drawing_room",
};
const DEFAULT_USAGES: StudyRoomUsage[] = [
  "hörsaal",
  "seminarraum",
  "übungsraum",
  "unterrichtsraum",
];

const OFFSETS = [0, 30, 60, 120] as const;
const MIN_DURATIONS = [0, 30, 60, 120] as const;
const FREEING_SOON_MINUTES = 30;
// Fewer free rooms than this and the page promotes the next rooms to free up.
const SCARCE_BELOW = 3;
// Up to this age, the sync time is a quiet caption; beyond it, a banner.
const STALE_BANNER_MS = 3 * 24 * 60 * 60 * 1000;
// At the start of a slot almost every room is "free soon"; short previews keep the rooms that
// are free now (the actual answer) on screen.
/**
 * The list's sections. "short" splits the rooms that are free right now, but not for long enough,
 * out of "later": under a "Booked" heading, "free until 15:00" reads like a contradiction.
 */
type Section = RoomGroup | "short";
const PREVIEW: Record<Section, number> = { free: 6, soon: 3, short: 8, later: 8, unscheduled: 8 };

const place = ref<Place>(geo.value.userLocation ? "me" : "stammgelaende");
const locating = ref(false);
const locateError = ref(false);
const offset = ref<(typeof OFFSETS)[number]>(0);
// A room that is free for ten more minutes is not an answer to "where can I sit down".
const minDuration = ref<(typeof MIN_DURATIONS)[number]>(30);
const usages = ref<StudyRoomUsage[]>([...DEFAULT_USAGES]);
const limit = ref(CANDIDATE_STEP);
const showCaveat = ref(false);

const now = useMinuteClock();
const at = computed(() => new Date(now.value.getTime() + offset.value * 60_000));

const near = computed<string>(() => {
  if (place.value === "me" && geo.value.userLocation) {
    return `${geo.value.userLocation.lat},${geo.value.userLocation.lon}`;
  }
  return CAMPUSES[place.value === "me" ? "stammgelaende" : place.value];
});
const origin = computed(() => parseLatLon(near.value));

function onPlaceChange(event: Event) {
  const select = event.target as HTMLSelectElement;
  const next = select.value as Place;
  if (next !== "me") {
    place.value = next;
    locateError.value = false;
    return;
  }
  // Keep showing the previous place until the position is known, and fall back to it on error.
  select.value = place.value;
  if (!navigator.geolocation) {
    locateError.value = true;
    return;
  }
  locating.value = true;
  locateError.value = false;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      geo.value.userLocation = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      place.value = "me";
      locating.value = false;
    },
    () => {
      locateError.value = true;
      locating.value = false;
    },
    { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 }
  );
}

function toggleUsage(u: StudyRoomUsage) {
  if (usages.value.includes(u)) {
    // An empty usage filter would mean "every room", including WCs and server rooms.
    if (usages.value.length > 1) usages.value = usages.value.filter((x) => x !== u);
  } else {
    usages.value = [...usages.value, u];
  }
}

// A different place or room type is a different ring of rooms, so start from the nearest again.
watch([near, usages], () => {
  limit.value = CANDIDATE_STEP;
});

// The window only changes every few hours, so the minute clock does not refetch.
const calendarWindow = computed(() => calendarWindowFor(at.value));
const query = computed(() => ({
  near: near.value,
  usages: [...usages.value].sort(),
  window: calendarWindow.value,
  limit: limit.value,
}));
// A fixed key with `watch` keeps the previous results on screen while new ones load.
const { data, status, error, refresh } = useAsyncData<FreeRoomResults>(
  "free-rooms",
  () =>
    loadFreeRoomCandidates(query.value, {
      apiURL: runtimeConfig.public.apiURL,
      calendarURL: runtimeConfig.public.calendarURL,
    }),
  {
    // Depends on the visitor's position and clock; nothing useful to render on the server.
    server: false,
    default: () => ({ rooms: [], total: 0 }),
    watch: [() => JSON.stringify(query.value)],
  }
);
const loading = computed(() => status.value !== "success" && status.value !== "error");

const learning = useNearbyLearningRooms(origin);

interface Row {
  room: FreeRoomCandidate;
  availability: Availability | null;
  group: RoomGroup;
  distance: number | null;
  live: IrisRoom | null;
}
const rows = computed<Row[]>(() =>
  data.value.rooms.map((room) => {
    const availability = room.events ? computeAvailability(room.events, at.value) : null;
    return {
      room,
      availability,
      live: room.archName ? (learning.byArchName.value.get(room.archName) ?? null) : null,
      group: roomGroup(
        room.events,
        availability,
        at.value,
        minDuration.value,
        FREEING_SOON_MINUTES
      ),
      distance: origin.value && room.coords ? distanceMeters(origin.value, room.coords) : null,
    };
  })
);
const GROUP_ORDER: readonly RoomGroup[] = ["free", "soon", "later", "unscheduled"];
const byGroup = computed(() => {
  const groups: Record<Section, Row[]> = {
    free: [],
    soon: [],
    short: [],
    later: [],
    unscheduled: [],
  };
  for (const row of rows.value) groups[row.group].push(row);
  // Free rooms stay in distance order; the others are most useful soonest-free first.
  const freesAt = (r: Row) =>
    r.availability?.kind === "busy" ? r.availability.until.getTime() : Number.NEGATIVE_INFINITY;
  groups.soon.sort((a, b) => freesAt(a) - freesAt(b));
  groups.later.sort((a, b) => freesAt(a) - freesAt(b));
  // When almost nothing is free, "booked" is a dead end; promote the rooms that free up next,
  // so the page always offers somewhere to go.
  const missing = SCARCE_BELOW - groups.free.length - groups.soon.length;
  if (missing > 0) {
    const worthWaitingFor = (r: Row) => {
      if (!r.room.events || r.availability?.kind !== "busy") return false;
      const kind = roomFigure(r.room.events, r.availability, at.value, minDuration.value).kind;
      return (
        (kind === "free_in" || kind === "free_from") &&
        opensLongEnough(r.room.events, r.availability, minDuration.value)
      );
    };
    const promoted = groups.later.filter(worthWaitingFor).slice(0, missing);
    groups.soon.push(...promoted.map((r) => ({ ...r, group: "soon" as const })));
    groups.later = groups.later.filter((r) => !promoted.includes(r));
  }
  groups.short = groups.later.filter((r) => r.availability?.kind === "free");
  groups.later = groups.later.filter((r) => r.availability?.kind !== "free");
  return groups;
});
const nextFree = computed(() => {
  const r = byGroup.value.later.find((row) => row.availability?.kind === "busy");
  if (r?.availability?.kind !== "busy") return null;
  return {
    time: formatClock(r.availability.until, lang.value),
    building: splitRoomSubtext(r.room.subtext).building,
  };
});

const expanded = ref<Record<Section, boolean>>({
  free: false,
  soon: false,
  short: false,
  later: false,
  unscheduled: false,
});
const FOLDED = ["short", "later", "unscheduled"] as const;
type Folded = (typeof FOLDED)[number];
const openGroups = ref<Record<Folded, boolean>>({ short: false, later: false, unscheduled: false });
const visible = (g: Section) =>
  expanded.value[g] ? byGroup.value[g] : byGroup.value[g].slice(0, PREVIEW[g]);

const lastSync = computed<Date | null>(() => {
  const syncs = data.value.rooms.flatMap((r) => (r.lastSync ? [r.lastSync.getTime()] : []));
  return syncs.length ? new Date(Math.max(...syncs)) : null;
});
const syncAge = computed(() => (lastSync.value ? ageOf(lastSync.value, now.value) : null));
const syncAgeText = computed(() =>
  syncAge.value ? t(`age.${syncAge.value.unit}`, { n: syncAge.value.n }) : ""
);
const scarcityText = computed(() => {
  const n = byGroup.value.free.length;
  if (n > 0) return t("few", { n }, n);
  return minDuration.value > 0
    ? t("empty.with_min", { duration: formatMinutes(minDuration.value) })
    : t("empty.any");
});
const syncAgeMs = computed(() =>
  lastSync.value === null ? 0 : now.value.getTime() - lastSync.value.getTime()
);
const syncStale = computed(() => syncAgeMs.value > STALE_SYNC_MS);
const syncVeryStale = computed(() => syncAgeMs.value > STALE_BANNER_MS);
const selectedSite = computed(() => (place.value === "me" ? null : t(`campus.${place.value}`)));
const night = computed(() => isNightInMunich(at.value));
const nextStep = computed(() =>
  Math.min(CANDIDATE_STEP, data.value.total - data.value.rooms.length, CANDIDATE_MAX - limit.value)
);
function checkMore() {
  limit.value = Math.min(limit.value + CANDIDATE_STEP, CANDIDATE_MAX);
}
const canCheckMore = computed(
  () => data.value.total > data.value.rooms.length && limit.value < CANDIDATE_MAX
);

const pins = computed<FreeRoomsMapPin[]>(() => {
  const byBuilding = new Map<string, { rows: Row[]; coords: { lat: number; lon: number } }>();
  for (const row of rows.value) {
    if (!row.room.coords) continue;
    const entry = byBuilding.get(row.room.building) ?? { rows: [], coords: row.room.coords };
    entry.rows.push(row);
    byBuilding.set(row.room.building, entry);
  }
  return [...byBuilding].map(([building, { rows: rs, coords }]) => {
    const best = GROUP_ORDER.find((g) => rs.some((r) => r.group === g)) ?? "unscheduled";
    const free = rs.filter((r) => r.group === "free").length;
    const buildingName = (rs[0] && splitRoomSubtext(rs[0].room.subtext).building) || building;
    // At night most buildings are locked: a labelled "3 free" pin would promise what the list
    // takes back, so every building becomes a plain dot.
    return {
      building,
      ...coords,
      name: buildingName,
      group: night.value && best !== "unscheduled" ? "later" : best,
      free: night.value ? 0 : free,
      label: night.value
        ? t("map.pin_night", { building: buildingName })
        : t(`map.pin_${best}`, { building: buildingName, n: free }),
    };
  });
});

// The building a tapped pin jumped to: its rooms are marked for a moment so the eye finds them.
const SELECTED_FLASH_MS = 5000;
const selectedBuilding = ref<string | null>(null);
let selectedTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(selectedTimer));

/** Jumps from a map pin to the first room of that building, opening its group if needed. */
async function selectBuilding(building: string) {
  const row =
    rows.value.find((r) => r.room.building === building && r.group === "free") ??
    rows.value.find((r) => r.room.building === building);
  if (!row) return;
  selectedBuilding.value = building;
  highlight.value = building;
  clearTimeout(selectedTimer);
  selectedTimer = setTimeout(() => {
    selectedBuilding.value = null;
    if (highlight.value === building) highlight.value = null;
  }, SELECTED_FLASH_MS);
  const section = (Object.keys(PREVIEW) as Section[]).find((s) => byGroup.value[s].includes(row));
  if (!section) return;
  if (section === "short" || section === "later" || section === "unscheduled")
    openGroups.value[section] = true;
  if (!visible(section).includes(row)) expanded.value[section] = true;
  await nextTick();
  const el = document.getElementById(`room-${row.room.id}`);
  if (!el) return;
  // Not `scrollIntoView`: it also scrolls the page, which slides the map up under the header.
  const container = scrollParent(el);
  if (container) {
    const below = el.getBoundingClientRect().top - container.getBoundingClientRect().top;
    container.scrollTo({
      top: container.scrollTop + below - 16,
      behavior: preferredScrollBehavior(),
    });
  }
  el.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
}

/** The nearest ancestor that scrolls vertically, i.e. the panel or sheet the list sits in. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight)
      return node;
  }
  return null;
}

const placeLabel = computed(() =>
  place.value === "me" ? t("place.me") : t(`campus.${place.value}`)
);
const usagesLabel = computed(() =>
  usages.value.length === 1
    ? t(`usage.${USAGE_LABEL_KEY[usages.value[0] as StudyRoomUsage]}`)
    : t("types_count", { n: usages.value.length })
);

const originLabel = computed(() => (place.value === "me" ? t("legend.you") : placeLabel.value));
const freeCount = computed(() =>
  loading.value && !rows.value.length ? null : byGroup.value.free.length
);
defineExpose({ pins, origin, originLabel, selectBuilding, freeCount, night });

// Changing a filter reloads the list in place, so screen readers get the new count from a live
// region. It follows the rows rather than `loading`, so a background refresh that leaves the
// count unchanged stays silent.
const liveSummary = computed(() => {
  if (error.value || freeCount.value === null) return "";
  if (!rows.value.length) return t("no_rooms");
  return t(night.value ? "groups.free_night" : "groups.free", { n: freeCount.value });
});

const CONTROL =
  "focusable bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-600 text-zinc-800 dark:text-zinc-100 hover:border-zinc-400 dark:hover:border-zinc-500 h-11 rounded-md border text-sm font-medium sm:h-10";
// Secondary actions are real buttons with a 44 px target, full width on phones.
const SECONDARY_BUTTON =
  "focusable bg-white dark:bg-zinc-900 border-zinc-300 dark:border-zinc-600 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-zinc-800 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border px-4 text-sm font-semibold disabled:opacity-60 sm:w-auto";
</script>

<template>
  <div class="flex flex-col gap-4 px-2 pt-1 pb-2">
    <p class="sr-only" role="status">{{ liveSummary }}</p>
    <!-- Native selects open the platform picker on phones, which beats any custom dropdown. -->
    <div
      class="grid grid-cols-2 gap-2"
      role="group"
      :aria-label="t('filters')"
    >
      <label class="relative flex min-w-0">
        <span class="sr-only">{{ t("place.label") }}</span>
        <MdiIcon
          :path="mdiMapMarkerOutline"
          :size="18"
          class="text-blue-600 dark:text-blue-300 pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
        />
        <select
          :class="CONTROL"
          class="w-full min-w-0 appearance-none truncate ps-9 pe-8"
          :disabled="locating"
          @change="onPlaceChange"
        >
          <option value="me" :selected="place === 'me'">
            {{ locating ? t("place.locating") : t("place.me") }}
          </option>
          <option v-for="(_, id) in CAMPUSES" :key="id" :value="id" :selected="place === id">
            {{ t(`campus.${id}`) }}
          </option>
        </select>
        <MdiIcon
          :path="mdiChevronDown"
          :size="16"
          class="text-zinc-500 dark:text-zinc-400 pointer-events-none absolute end-3 top-1/2 -translate-y-1/2"
        />
      </label>

      <label class="relative flex min-w-0">
        <span class="sr-only">{{ t("when.label") }}</span>
        <MdiIcon
          :path="mdiClockOutline"
          :size="18"
          class="text-blue-600 dark:text-blue-300 pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
        />
        <select v-model.number="offset" :class="CONTROL" class="w-full min-w-0 appearance-none truncate ps-9 pe-8">
          <option v-for="o in OFFSETS" :key="o" :value="o" :selected="offset === o">
            {{ o === 0 ? t("when.now") : t("when.in", { duration: formatMinutes(o) }) }}
          </option>
        </select>
        <MdiIcon
          :path="mdiChevronDown"
          :size="16"
          class="text-zinc-500 dark:text-zinc-400 pointer-events-none absolute end-3 top-1/2 -translate-y-1/2"
        />
      </label>

      <label class="relative flex min-w-0">
        <span class="sr-only">{{ t("min.label") }}</span>
        <MdiIcon
          :path="mdiTimerSandEmpty"
          :size="18"
          class="text-blue-600 dark:text-blue-300 pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
        />
        <select
          v-model.number="minDuration"
          :class="CONTROL"
          class="w-full min-w-0 appearance-none truncate ps-9 pe-8"
        >
          <option v-for="m in MIN_DURATIONS" :key="m" :value="m" :selected="minDuration === m">
            {{ m === 0 ? t("min.any") : t("min.at_least", { duration: formatMinutes(m) }) }}
          </option>
        </select>
        <MdiIcon
          :path="mdiChevronDown"
          :size="16"
          class="text-zinc-500 dark:text-zinc-400 pointer-events-none absolute end-3 top-1/2 -translate-y-1/2"
        />
      </label>

      <Popover class="relative flex min-w-0">
        <PopoverButton :class="CONTROL" class="flex w-full min-w-0 items-center gap-2 ps-3 pe-3">
          <span class="sr-only">{{ t("types_label") }}</span>
          <MdiIcon :path="mdiDoorOpen" :size="18" class="text-blue-600 dark:text-blue-300 shrink-0" />
          <span class="truncate">{{ usagesLabel }}</span>
          <MdiIcon :path="mdiChevronDown" :size="16" class="text-zinc-500 dark:text-zinc-400 ms-auto shrink-0" />
        </PopoverButton>
        <PopoverPanel
          class="ring-black/5 dark:ring-white/10 absolute top-full end-0 z-20 mt-2 w-60 rounded-md bg-white p-1 shadow-lg ring-1 dark:bg-zinc-800"
          role="group"
          :aria-label="t('types_label')"
        >
          <label
            v-for="u in STUDY_ROOM_USAGES"
            :key="u"
            class="text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-700 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500 dark:has-[:focus-visible]:ring-blue-400 flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-3 text-sm"
          >
            <span
              class="flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border"
              :class="
                usages.includes(u)
                  ? 'bg-blue-600 border-blue-600 dark:bg-blue-400 dark:border-blue-400 text-white dark:text-zinc-900'
                  : 'border-zinc-500 dark:border-zinc-400'
              "
            >
              <MdiIcon v-if="usages.includes(u)" :path="mdiCheck" :size="14" />
            </span>
            <input
              type="checkbox"
              class="sr-only"
              :checked="usages.includes(u)"
              :disabled="usages.includes(u) && usages.length === 1"
              @change="toggleUsage(u)"
            />
            {{ t(`usage.${USAGE_LABEL_KEY[u]}`) }}
          </label>
        </PopoverPanel>
      </Popover>
    </div>
    <p v-if="locateError" class="text-red-700 dark:text-red-300 text-sm" role="alert">
      {{ t("place.error") }}
    </p>

    <FreeRoomsSkeleton v-if="loading && !rows.length" />

    <Toast v-else-if="error" id="free-rooms-error" level="error">
      {{ t("error") }}
      <button type="button" class="ms-2 font-semibold underline" @click="() => refresh()">
        {{ t("retry") }}
      </button>
    </Toast>

    <p v-else-if="!rows.length" class="text-zinc-600 dark:text-zinc-300">{{ t("no_rooms") }}</p>

    <div v-else class="flex min-w-0 flex-col gap-6" :aria-busy="loading">
      <div v-if="night || syncVeryStale" class="flex flex-col gap-2">
        <p
          v-if="night"
          class="bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 flex items-start gap-3 rounded-md px-4 py-2.5 text-sm"
        >
          <MdiIcon :path="mdiWeatherNight" :size="20" class="text-blue-700 dark:text-blue-300 shrink-0" />
          {{ t("night") }}
        </p>
        <p
          v-if="syncVeryStale && syncAge"
          class="bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 flex items-start gap-3 rounded-md px-4 py-2.5 text-sm"
          role="status"
        >
          <MdiIcon :path="mdiAlertOutline" :size="20" class="shrink-0" />
          {{ t("stale", { age: t(`age.${syncAge.unit}`, { n: syncAge.n }) }) }}
        </p>
      </div>

      <section class="flex flex-col gap-2" aria-labelledby="free-heading">
        <div class="min-w-0">
          <div class="flex items-baseline justify-between gap-3">
            <h2 id="free-heading" class="text-zinc-900 dark:text-zinc-50 text-lg font-semibold">
              {{ t(night ? "groups.free_night" : "groups.free", { n: byGroup.free.length }) }}
            </h2>
            <span class="text-zinc-600 dark:text-zinc-300 shrink-0 text-sm">{{ t("meta.nearest_first") }}</span>
          </div>
          <p class="text-zinc-600 dark:text-zinc-300 text-sm">
            <!-- The caveat sits where the claim is made, one tap from the full explanation. -->
            <button
              type="button"
              class="focusable -mx-1 inline-flex min-h-8 items-center gap-1 rounded-sm px-1 text-start underline decoration-dotted underline-offset-2 hover:decoration-solid"
              :class="syncStale ? 'text-amber-800 dark:text-amber-300' : 'text-zinc-600 dark:text-zinc-300'"
              :aria-expanded="showCaveat"
              aria-controls="free-rooms-caveat"
              @click="showCaveat = !showCaveat"
            >
              <MdiIcon :path="syncStale ? mdiAlertOutline : mdiInformationOutline" :size="16" class="shrink-0" />
              {{ syncAge ? t("meta.source_synced", { age: syncAgeText }) : t("meta.source") }}
            </button>
          </p>
        </div>
        <Collapsible id="free-rooms-caveat" :open="showCaveat">
          <p class="bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 rounded-md px-4 py-3 text-sm">
            {{ t("disclaimer") }}
            <template v-if="syncStale && syncAge">{{ " " }}{{ t("stale", { age: syncAgeText }) }}</template>
          </p>
        </Collapsible>

        <template v-if="byGroup.free.length">
          <ul class="grid gap-2">
            <FreeRoomRow
              v-for="r in visible('free')"
              :key="r.room.id"
              v-bind="r"
              :selected-site="selectedSite"
              :at="at"
              :min-minutes="minDuration"
              :selected="r.room.building === selectedBuilding"
              @mouseenter="highlight = r.room.building"
              @mouseleave="highlight = null"
              @focusin="highlight = r.room.building"
              @focusout="highlight = null"
            />
          </ul>
          <button
            v-if="byGroup.free.length > PREVIEW.free"
            type="button"
            :class="SECONDARY_BUTTON"
            class="self-start"
            :aria-expanded="expanded.free"
            @click="expanded.free = !expanded.free"
          >
            {{ expanded.free ? t("show_less") : t("show_all", { n: byGroup.free.length }) }}
          </button>
        </template>
        <!-- Few or no free rooms: say so in one line, with the quickest way to more rooms inline;
             checking further rooms waits at the end of the list. -->
        <p
          v-if="byGroup.free.length < SCARCE_BELOW"
          class="text-zinc-700 dark:text-zinc-200 px-1 text-sm"
        >
          {{ scarcityText }}
          <template v-if="minDuration > 0">
            {{ " " }}<button
              type="button"
              class="focusable text-blue-700 dark:text-blue-300 inline-flex min-h-8 items-center rounded-sm font-semibold underline underline-offset-2"
              @click="minDuration = 0"
            >
              {{ t("empty.show_short") }}
            </button>
          </template>
        </p>
      </section>

      <section v-if="byGroup.soon.length" class="flex flex-col gap-2" aria-labelledby="soon-heading">
        <h2 id="soon-heading" class="text-zinc-900 dark:text-zinc-50 text-lg font-semibold">
          {{ t("groups.soon", { n: byGroup.soon.length }) }}
        </h2>
        <ul class="grid gap-2">
          <FreeRoomRow
            v-for="r in visible('soon')"
            :key="r.room.id"
            v-bind="r"
            :selected-site="selectedSite"
            :at="at"
            :min-minutes="minDuration"
            :selected="r.room.building === selectedBuilding"
            @mouseenter="highlight = r.room.building"
            @mouseleave="highlight = null"
            @focusin="highlight = r.room.building"
            @focusout="highlight = null"
          />
        </ul>
        <button
          v-if="byGroup.soon.length > PREVIEW.soon"
          type="button"
          :class="SECONDARY_BUTTON"
          class="self-start"
          :aria-expanded="expanded.soon"
          @click="expanded.soon = !expanded.soon"
        >
          {{ expanded.soon ? t("show_less") : t("show_all", { n: byGroup.soon.length }) }}
        </button>
      </section>

      <FreeRoomsLearningRooms
        :rooms="learning.nearby.value"
        :loading="learning.loading.value"
        :paths="learning.paths.value"
        :two-columns="false"
        @resolve="learning.resolvePaths"
      />

      <div class="flex flex-col gap-2">
        <section v-for="g in FOLDED" v-show="byGroup[g].length" :key="g">
          <button
            type="button"
            class="focusable bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 hover:border-blue-400 dark:hover:border-blue-500 text-zinc-800 dark:text-zinc-100 flex min-h-12 w-full items-center justify-between gap-3 rounded-md border px-4 text-start"
            :aria-expanded="openGroups[g]"
            :aria-controls="`group-${g}`"
            @click="openGroups[g] = !openGroups[g]"
          >
            <span class="flex flex-col py-2">
              <span class="font-semibold">{{ t(`groups.${g}`, { n: byGroup[g].length }) }}</span>
              <span class="text-zinc-600 dark:text-zinc-300 text-sm">{{
                g === "later" && nextFree
                  ? t("groups.later_next", nextFree)
                  : t(`groups.${g}_hint`, { duration: formatMinutes(minDuration) })
              }}</span>
            </span>
            <MdiIcon
              :path="mdiChevronDown"
              :size="20"
              class="shrink-0 transition-transform"
              :class="{ 'rotate-180': openGroups[g] }"
            />
          </button>
          <Collapsible :id="`group-${g}`" :open="openGroups[g]">
            <ul class="grid gap-1.5 pt-2">
              <FreeRoomRow
                v-for="r in visible(g)"
                :key="r.room.id"
                v-bind="r"
                :selected-site="selectedSite"
                :at="at"
                :min-minutes="minDuration"
                :selected="r.room.building === selectedBuilding"
                compact
              />
            </ul>
            <button
              v-if="byGroup[g].length > PREVIEW[g]"
              type="button"
              :class="SECONDARY_BUTTON"
              class="mt-2"
              :aria-expanded="expanded[g]"
              @click="expanded[g] = !expanded[g]"
            >
              {{ expanded[g] ? t("show_less") : t("show_all", { n: byGroup[g].length }) }}
            </button>
          </Collapsible>
        </section>
      </div>

      <div class="text-zinc-600 dark:text-zinc-300 flex flex-col items-start gap-2 text-sm">
        <p>{{ t("coverage", { n: data.rooms.length, total: data.total }) }}</p>
        <button v-if="canCheckMore" type="button" :class="SECONDARY_BUTTON" :disabled="loading" @click="checkMore">
          <Spinner v-if="loading" class="h-4 w-4" />
          {{ t("check_more", { n: nextStep }) }}
        </button>
      </div>

    </div>
  </div>
</template>

<style>
/*
 * Markers are created outside Vue (see `useFreeRoomMarkers`), so these styles cannot be scoped.
 * They follow the basemap's own label style (white halo, dark text) with the TUM blue as the only
 * accent; status colours would compete with the basemap's transit and park colours.
 */
.free-rooms-pin {
  display: flex;
  align-items: center;
  gap: 6px;
  border-radius: 9999px;
  background: #fff;
  box-shadow:
    0 0 0 1px rgb(0 0 0 / 0.08),
    0 1px 3px rgb(0 0 0 / 0.25);
  cursor: pointer;
  font: 600 12px/1 Inter, system-ui, sans-serif;
  color: #18181b;
  transition:
    transform 120ms ease-out,
    box-shadow 120ms ease-out;
}
.free-rooms-pin:hover,
.free-rooms-pin--active {
  transform: scale(1.12);
  box-shadow:
    0 0 0 2px #3070b3,
    0 2px 6px rgb(0 0 0 / 0.3);
}
/* The building whose rooms the list marks: inverted, so it reads as "this one", not as hover. */
.free-rooms-pin--active {
  background: #3070b3;
  color: #fff;
}
@media (prefers-reduced-motion: reduce) {
  .free-rooms-pin {
    transition: none;
  }
}
.free-rooms-pin--active .free-rooms-pin__count {
  background: #fff;
  color: #3070b3;
}
.free-rooms-pin:focus-visible {
  outline: 3px solid #3070b3;
  outline-offset: 2px;
}
.free-rooms-pin--free {
  padding: 3px 3px 3px 9px;
  /* Labels match the site's slightly rounded boxes; the status dots stay round. */
  border-radius: 6px;
}
.free-rooms-pin--soon {
  width: 14px;
  height: 14px;
  background: #fff;
  box-shadow:
    inset 0 0 0 3px #3070b3,
    0 1px 3px rgb(0 0 0 / 0.3);
}
.free-rooms-pin--later,
.free-rooms-pin--unscheduled {
  width: 10px;
  height: 10px;
  background: #71717a;
  box-shadow: 0 0 0 2px #fff;
}
/* Folded where it would cover a busier building's label; the name stays in the tooltip. */
.free-rooms-pin--folded {
  padding: 3px;
}
.free-rooms-pin--folded .free-rooms-pin__name {
  display: none;
}
/* Folded and still in the way: a filled dot, the same blue as the count it stands for. */
.free-rooms-pin--dot {
  width: 12px;
  height: 12px;
  padding: 0;
  background: #3070b3;
  box-shadow: 0 0 0 2px #fff;
}
.free-rooms-pin--dot > * {
  display: none;
}
.free-rooms-pin__name {
  max-width: 9rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.free-rooms-pin__count {
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 4px;
  background: #3070b3;
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.free-rooms-origin {
  width: 14px;
  height: 14px;
  border-radius: 9999px;
  background: #3070b3;
  border: 3px solid #fff;
  box-shadow:
    0 0 0 6px rgb(48 112 179 / 0.2),
    0 1px 3px rgb(0 0 0 / 0.3);
}
/* Legend swatches reuse the real marker styles, shrunk, so the legend cannot drift from them. */
.free-rooms-legend {
  cursor: default;
  transform: scale(0.85);
  transform-origin: left center;
}
.free-rooms-legend.free-rooms-pin--free {
  padding: 2px;
}
.free-rooms-legend-slot {
  display: inline-flex;
  width: 24px;
  justify-content: center;
}
</style>

<i18n lang="yaml">
de:
  filters: Filter für freie Räume
  place:
    label: Ort
    me: Mein Standort
    locating: Standort wird ermittelt…
    error: Dein Standort konnte nicht ermittelt werden. Wähle stattdessen einen Campus.
  when:
    label: Zeitpunkt
    now: Jetzt
    in: "In {duration}"
  min:
    label: Mindestens frei für
    any: Beliebig lang frei
    at_least: "≥ {duration} frei"
  types_count: "{n} Raumarten"
  types_label: Raumarten
  error: Die Belegungspläne konnten nicht geladen werden.
  retry: Erneut versuchen
  show_all: "Alle {n} anzeigen"
  show_less: Weniger anzeigen
  no_rooms: In der Nähe wurden keine Räume dieser Arten gefunden.
  night: Nachts sind die meisten Gebäude abgeschlossen - auch wenn ein Raum nicht gebucht ist.
  stale: "Die Belegungspläne wurden zuletzt {age} mit TUMonline abgeglichen und sind womöglich veraltet."
  age:
    min: "vor {n} Min."
    h: "vor {n} Std."
    d: "vor {n} Tagen"
  meta:
    nearest_first: Nächste zuerst
    source: Buchungen aus TUMonline
    source_synced: "Buchungen aus TUMonline · Stand {age}"
  map:
    pin_free: "{building}: {n} frei"
    pin_soon: "{building}: bald frei"
    pin_later: "{building}: belegt"
    pin_unscheduled: "{building}: Status unbekannt"
    pin_night: "{building}: nachts meist abgeschlossen"
  legend:
    you: Dein Standort
  groups:
    free: "Jetzt frei ({n})"
    free_night: "Jetzt nicht gebucht ({n})"
    soon: "Bald frei ({n})"
    short: "Nur kurz frei ({n})"
    short_hint: "Jetzt frei, aber kürzer als {duration}"
    later: "Belegt ({n})"
    later_hint: Derzeit belegt
    later_next: "Nächster frei um {time} · {building}"
    unscheduled: "Nicht in TUMonline geplant ({n})"
    unscheduled_hint: Keine Buchungen eingetragen - Status unbekannt
  empty:
    with_min: "Kein Raum in der Nähe ist mindestens {duration} frei."
    any: In der Nähe ist gerade kein Raum frei.
    show_short: Auch kürzere Lücken anzeigen
  coverage: "Geprüft: die {n} nächsten von {total} Räumen dieser Arten."
  check_more: "{n} weitere Räume prüfen"
  few: "Nur {n} Raum ist lange genug frei. | Nur {n} Räume sind lange genug frei."
  disclaimer: Basiert auf Buchungen in TUMonline, nicht auf tatsächlicher Belegung - auch ein freier Raum kann abgeschlossen oder besetzt sein.
  campus:
    stammgelaende: Stammgelände
    garching: Garching
    wzw: Weihenstephan
    olympiapark: Olympiapark
    cs: Straubing
    heilbronn: Heilbronn
  usage:
    lecture_hall: Hörsaal
    seminar_room: Seminarraum
    exercise_room: Übungsraum
    classroom: Unterrichtsraum
    student_workroom: Studentenarbeitsraum
    drawing_room: Zeichensaal
en:
  filters: Free room filters
  place:
    label: Place
    me: My location
    locating: Locating…
    error: Your location could not be determined. Pick a campus instead.
  when:
    label: Time
    now: Now
    in: "In {duration}"
  min:
    label: Free for at least
    any: Free for any time
    at_least: "≥ {duration} free"
  types_count: "{n} room types"
  types_label: Room types
  error: The schedules could not be loaded.
  retry: Retry
  show_all: "Show all {n}"
  show_less: Show less
  no_rooms: No rooms of these types were found nearby.
  night: Most buildings are locked at night - even if a room is not booked.
  stale: "The schedules were last synced with TUMonline {age} and may be out of date."
  age:
    min: "{n} min ago"
    h: "{n} h ago"
    d: "{n} days ago"
  meta:
    nearest_first: Nearest first
    source: Bookings from TUMonline
    source_synced: "Bookings from TUMonline · synced {age}"
  map:
    pin_free: "{building}: {n} free"
    pin_soon: "{building}: free soon"
    pin_later: "{building}: booked"
    pin_unscheduled: "{building}: status unknown"
    pin_night: "{building}: usually locked at night"
  legend:
    you: Your location
  groups:
    free: "Free now ({n})"
    free_night: "Not booked now ({n})"
    soon: "Free soon ({n})"
    short: "Free only briefly ({n})"
    short_hint: "Free now, but for less than {duration}"
    later: "Booked ({n})"
    later_hint: Booked for now
    later_next: "Next free at {time} · {building}"
    unscheduled: "Not scheduled in TUMonline ({n})"
    unscheduled_hint: No bookings listed - status unknown
  empty:
    with_min: "No room nearby is free for at least {duration}."
    any: No room nearby is free right now.
    show_short: Also show shorter gaps
  coverage: "Checked the {n} nearest of {total} rooms of these types."
  check_more: "Check {n} more rooms"
  few: "Only {n} room is free long enough. | Only {n} rooms are free long enough."
  disclaimer: Based on TUMonline bookings, not actual occupancy - a free room can still be locked or in use.
  campus:
    stammgelaende: Stammgelände
    garching: Garching
    wzw: Weihenstephan
    olympiapark: Olympiapark
    cs: Straubing
    heilbronn: Heilbronn
  usage:
    lecture_hall: Lecture hall
    seminar_room: Seminar room
    exercise_room: Exercise room
    classroom: Classroom
    student_workroom: Student workroom
    drawing_room: Drawing room
</i18n>
