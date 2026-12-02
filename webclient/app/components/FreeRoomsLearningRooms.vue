<script setup lang="ts">
import {
  mdiAccountGroupOutline,
  mdiCheckCircle,
  mdiChevronDown,
  mdiHelpCircleOutline,
  mdiLockOutline,
  mdiOpenInNew,
  mdiSofaSingleOutline,
} from "@mdi/js";
import { formatMeters } from "~/utils/freeRooms";
import { bookedUntilTime, IRIS_SITE_URL, occupancyPercent } from "~/utils/iris";
import { groupByBuilding, type NearbyLearningRoom } from "~/utils/irisNearby";

const props = defineProps<{
  rooms: readonly NearbyLearningRoom[];
  loading: boolean;
  paths: Readonly<Record<string, string | null>>;
  /** Whether there is room for two columns of cards (not when the map is beside the list). */
  twoColumns: boolean;
}>();
const emit = defineEmits<(e: "resolve", archNames: string[]) => void>();

const { t, locale } = useI18n({ useScope: "local" });
const lang = computed<"de" | "en">(() => (locale.value === "de" ? "de" : "en"));

const PREVIEW = 3;
const buildings = computed(() => groupByBuilding(props.rooms));
const showAll = ref(false);
const visible = computed(() =>
  showAll.value ? buildings.value : buildings.value.slice(0, PREVIEW)
);
const open = ref<Record<string, boolean>>({});

// Resolve NavigaTUM links only for rooms the user can actually see.
watch(
  () =>
    buildings.value
      .filter((b) => open.value[b.buildingId])
      .flatMap((b) => b.rooms.map((r) => r.archName)),
  (archNames) => {
    if (archNames.length) emit("resolve", archNames);
  }
);

type Tone = "free" | "busy" | "full" | "unknown";
const TONES: Record<Tone, string> = {
  free: "text-green-700 dark:text-green-400",
  busy: "text-amber-700 dark:text-amber-300",
  full: "text-zinc-600 dark:text-zinc-300",
  unknown: "text-zinc-600 dark:text-zinc-300",
};

function status(room: NearbyLearningRoom): { icon: string; tone: Tone; text: string } {
  switch (room.status) {
    case "frei":
      return { icon: mdiCheckCircle, tone: "free", text: t("status.free") };
    case "WAAS": {
      if (!room.occupancy) {
        return { icon: mdiAccountGroupOutline, tone: "unknown", text: t("status.unknown") };
      }
      const percent = occupancyPercent(room.occupancy);
      // Wi-Fi counts are rough; three bands are as precise as they deserve.
      const tone: Tone = percent < 50 ? "free" : percent < 80 ? "busy" : "full";
      return { icon: mdiAccountGroupOutline, tone, text: t("status.in_use", { percent }) };
    }
    case "belegt":
      return {
        icon: mdiLockOutline,
        tone: "full",
        text: room.bookedUntil
          ? t("status.booked_until", { time: bookedUntilTime(room.bookedUntil) })
          : t("status.booked"),
      };
    default:
      return { icon: mdiHelpCircleOutline, tone: "unknown", text: t("status.unknown") };
  }
}

const linkFor = (room: NearbyLearningRoom) => props.paths[room.archName] ?? null;
// Rooms Iris knows but NavigaTUM has no page for link to Iris itself.
const NuxtLinkLocale = resolveComponent("NuxtLinkLocale");
</script>

<template>
  <section v-if="loading || rooms.length" class="flex flex-col gap-2" aria-labelledby="learning-heading">
    <div>
      <h2 id="learning-heading" class="text-zinc-900 dark:text-zinc-50 flex items-center gap-2 text-lg font-semibold">
        {{ t("title") }}
        <span
          class="bg-green-100 dark:bg-green-900 text-green-800 dark:text-green-100 inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-xs font-semibold"
        >
          <span
            class="bg-green-600 dark:bg-green-400 h-1.5 w-1.5 animate-pulse rounded-full motion-reduce:animate-none"
            aria-hidden="true"
          />
          {{ t("live") }}
        </span>
      </h2>
      <p class="text-zinc-600 dark:text-zinc-300 text-sm">
        {{ t("subtitle") }}
        <a
          :href="IRIS_SITE_URL"
          target="_blank"
          rel="noopener"
          class="focusable text-blue-700 dark:text-blue-300 inline-flex items-center gap-0.5 hover:underline"
          >{{ t("source") }}<MdiIcon :path="mdiOpenInNew" :size="12"
        /></a>
      </p>
    </div>

    <ul v-if="loading && !rooms.length" class="grid gap-2" :class="{ 'lg:grid-cols-2': twoColumns }" aria-hidden="true">
      <li
        v-for="i in 2"
        :key="i"
        class="bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 flex h-[4.25rem] animate-pulse motion-reduce:animate-none items-center gap-3 rounded-md border px-4"
      >
        <div class="bg-zinc-200 dark:bg-zinc-700 h-5 w-5 rounded-full" />
        <div class="bg-zinc-200 dark:bg-zinc-700 h-4 w-1/2 rounded-sm" />
      </li>
    </ul>

    <ul v-else class="grid items-start gap-2" :class="{ 'lg:grid-cols-2': twoColumns && visible.length > 1 }">
      <li
        v-for="b in visible"
        :key="b.buildingId"
        class="bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 overflow-hidden rounded-md border"
      >
        <button
          type="button"
          class="focusable hover:bg-zinc-50 dark:hover:bg-zinc-800 flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-start sm:px-4"
          :aria-expanded="!!open[b.buildingId]"
          :aria-controls="`learning-${b.buildingId}`"
          @click="open[b.buildingId] = !open[b.buildingId]"
        >
          <MdiIcon
            :path="mdiSofaSingleOutline"
            :size="22"
            class="shrink-0"
            :class="b.available ? TONES.free : TONES.unknown"
          />
          <span class="min-w-0 grow">
            <span class="text-zinc-900 dark:text-zinc-50 block line-clamp-2 font-semibold">{{ b.buildingName }}</span>
            <span class="text-zinc-600 dark:text-zinc-300 block truncate text-sm">
              {{ formatMeters(b.distance, lang) }} · {{ t("rooms", { n: b.rooms.length }, b.rooms.length) }}
            </span>
          </span>
          <span
            class="shrink-0 text-end font-semibold whitespace-nowrap tabular-nums"
            :class="b.available ? TONES.free : TONES.unknown"
          >
            {{ b.available ? t("available", { n: b.available }) : t("none_available") }}
          </span>
          <MdiIcon
            :path="mdiChevronDown"
            :size="20"
            class="text-zinc-500 dark:text-zinc-400 shrink-0 transition-transform"
            :class="{ 'rotate-180': open[b.buildingId] }"
          />
        </button>
        <Collapsible :id="`learning-${b.buildingId}`" :open="!!open[b.buildingId]">
          <ul class="border-zinc-200 dark:border-zinc-700 border-t">
            <li v-for="room in b.rooms" :key="room.archName">
              <component
                :is="linkFor(room) ? NuxtLinkLocale : 'a'"
                v-bind="
                  linkFor(room)
                    ? { to: linkFor(room) }
                    : { href: IRIS_SITE_URL, target: '_blank', rel: 'noopener' }
                "
                class="focusable hover:bg-zinc-50 dark:hover:bg-zinc-800 flex min-h-11 items-center gap-3 px-3 py-2 text-sm sm:px-4"
              >
                <MdiIcon :path="status(room).icon" :size="18" class="shrink-0" :class="TONES[status(room).tone]" />
                <span class="text-zinc-900 dark:text-zinc-50 min-w-0 grow truncate">{{ room.name }}</span>
                <span
                  class="bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 shrink-0 rounded-sm px-1.5 text-[0.8125rem] tabular-nums"
                  >{{ room.code }}</span
                >
                <span class="w-24 shrink-0 text-end font-semibold" :class="TONES[status(room).tone]">
                  {{ status(room).text }}
                </span>
              </component>
            </li>
          </ul>
        </Collapsible>
      </li>
    </ul>
    <button
      v-if="buildings.length > PREVIEW"
      type="button"
      class="focusable bg-white dark:bg-zinc-900 border-zinc-300 dark:border-zinc-600 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-zinc-800 inline-flex min-h-11 w-full items-center justify-center rounded-md border px-4 text-sm font-semibold sm:w-auto sm:self-start"
      :aria-expanded="showAll"
      @click="showAll = !showAll"
    >
      {{ showAll ? t("show_less") : t("show_all", { n: buildings.length }) }}
    </button>
  </section>
</template>

<i18n lang="yaml">
de:
  title: Lernräume in der Nähe
  live: live
  subtitle: Echtzeit-Status von
  source: SV IRIS
  rooms: "{n} Lernraum | {n} Lernräume"
  available: "{n} frei"
  none_available: keiner frei
  status:
    free: frei
    unknown: unbekannt
    booked: belegt
    booked_until: "belegt bis {time}"
    in_use: "{percent} % voll"
  show_all: "Alle {n} Gebäude anzeigen"
  show_less: Weniger anzeigen
en:
  title: Learning rooms nearby
  live: live
  subtitle: Real-time status from
  source: SV IRIS
  rooms: "{n} learning room | {n} learning rooms"
  available: "{n} free"
  none_available: none free
  status:
    free: free
    unknown: unknown
    booked: booked
    booked_until: "booked until {time}"
    in_use: "{percent} % full"
  show_all: "Show all {n} buildings"
  show_less: Show less
</i18n>
