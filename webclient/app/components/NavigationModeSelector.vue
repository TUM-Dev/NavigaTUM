<script setup lang="ts">
import type { paths } from "@/api_types";

type NavigationMode = paths["/api/maps/route"]["get"]["parameters"]["query"]["route_costing"];

const mode = defineModel<NavigationMode>("mode", {
  required: true,
});
const { t } = useI18n({ useScope: "local" });
// Native radios give the group arrow-key navigation and a single tab stop for free.
const groupName = useId();

const MODES = [
  {
    value: "pedestrian",
    paths: [
      "M12 4a1 1 0 1 0 2 0a1 1 0 1 0-2 0M7 21l3-4m6 4l-2-4l-3-3l1-6",
      "m6 12l2-3l4-1l3 3l3 1",
    ],
  },
  {
    value: "bicycle",
    paths: [
      "M2 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0m14 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0m-4 1v-4l-3-3l5-4l2 3h3m-3-6a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
    ],
  },
  {
    value: "public_transit",
    paths: [
      "M21 13c0-3.87-3.37-7-10-7H3m0 9h16a2 2 0 0 0 2-2",
      "M3 6v5h17.5M3 10v4m5-3V6m5 5V6.5M3 19h18",
    ],
  },
  {
    value: "motorcycle",
    paths: [
      "M2 16a3 3 0 1 0 6 0a3 3 0 1 0-6 0m14 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0m-8.5-2h5l4-4H6m1.5 4l4-4",
      "M13 6h2l1.5 3l2 4",
    ],
  },
  {
    value: "car",
    paths: [
      "M5 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0m10 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
      "M5 17H3v-6l2-5h9l4 5h1a2 2 0 0 1 2 2v4h-2m-4 0H9m-6-6h15m-6 0V6",
    ],
  },
] as const satisfies readonly { value: NavigationMode; paths: readonly string[] }[];
</script>

<template>
  <div role="radiogroup" :aria-label="t('travel_mode')" class="end-0 flex flex-row justify-evenly">
    <label
      v-for="m in MODES"
      :key="m.value"
      :title="t(`aria-${m.value}`)"
      class="relative flex rounded-sm px-4 py-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500 has-[:focus-visible]:ring-offset-2"
      :class="
        mode === m.value
          ? 'bg-blue-500 dark:bg-blue-400 text-blue-50 dark:text-blue-950 shadow-[inset_0_-3px_0_0_currentColor]'
          : 'bg-zinc-500 dark:bg-zinc-400 text-zinc-50 dark:text-zinc-900 hover:bg-zinc-600 dark:hover:bg-zinc-300 hover:text-white dark:hover:text-black'
      "
    >
      <!-- The invisible input covers the whole segment, so a click anywhere on it selects the mode.
           The bar under the selected icon tells it apart from the others without relying on colour. -->
      <input
        v-model="mode"
        type="radio"
        :name="groupName"
        :value="m.value"
        :aria-label="t(`aria-${m.value}`)"
        class="absolute inset-0 m-0 cursor-pointer appearance-none rounded-[inherit] opacity-0"
      />
      <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
          <path v-for="d in m.paths" :key="d" :d="d" />
        </g>
      </svg>
    </label>
  </div>
</template>

<i18n lang="yaml">
de:
  back: zurück
  travel_mode: Verkehrsmittel
  aria-motorcycle: Motorrad
  aria-bicycle: Fahrrad
  aria-public_transit: Transit
  aria-car: Auto
  aria-pedestrian: Fußgänger
en:
  back: back
  travel_mode: Travel mode
  aria-motorcycle: Motorcycle
  aria-bicycle: Bicycle
  aria-public_transit: Transit
  aria-car: Car
  aria-pedestrian: Pedestrian
</i18n>
