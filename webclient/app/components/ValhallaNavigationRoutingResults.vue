<script setup lang="ts">
import type { components } from "~/api_types";
import { useHighlightRows } from "~/composables/useRouteHighlight";

type ValhallaRoutingResponse = components["schemas"]["ValhallaRoutingResponse"];
defineProps<{ data: ValhallaRoutingResponse }>();
const emit = defineEmits<{
  selectManeuver: [maneuverIndex: number];
}>();
const { t } = useI18n({ useScope: "local" });
const { registerRow, isEmphasised, hover } = useHighlightRows();

// The map only draws the first leg, so maneuvers are addressed by their index within it.
const target = (maneuverIndex: number) => ({ router: "valhalla", maneuverIndex }) as const;
</script>

<template>
  <div>
    <div v-for="(l, i) in data.legs" :key="i" class="gap-1">
      <p class="text-zinc-600 dark:text-zinc-400 mt-3 flex items-center gap-5 pb-4 font-semibold">
        <span>{{
          l.summary.length_meters >= 1000
            ? t("kilometers", [(l.summary.length_meters / 1000).toFixed(1)])
            : t("meters", l.summary.length_meters)
        }}</span>
        <span class="border-zinc-500 dark:border-zinc-400 flex-grow border-t" />
        <span>{{
          l.summary.time_seconds >= 60
            ? t("minutes", Math.ceil(l.summary.time_seconds / 60))
            : t("seconds", l.summary.time_seconds)
        }}</span>
      </p>
      <!-- The row holds block content, which a `<button>` may not contain, so the div gains button semantics instead. -->
      <div
        v-for="(m, j) in l.maneuvers"
        :key="j"
        :ref="(el) => registerRow(target(j), el)"
        role="button"
        tabindex="0"
        class="group cursor-pointer py-1"
        @click="emit('selectManeuver', j)"
        @keydown.enter.prevent="emit('selectManeuver', j)"
        @keydown.space.prevent="emit('selectManeuver', j)"
        @mouseenter="hover(target(j))"
        @mouseleave="hover(null)"
      >
        <div
          class="bg-zinc-200 dark:bg-zinc-700 flex flex-row items-center gap-3 overflow-auto rounded-sm px-2 py-1 pe-3 group-hover:bg-zinc-300 dark:group-hover:bg-zinc-600"
          :class="{ 'ring-2 ring-blue-400 dark:ring-blue-500': isEmphasised(target(j)) }"
        >
          <NavigationRoutingManeuverIcon :type="m.type" />
          <div class="text-zinc-900 dark:text-zinc-50 grow">{{ m.instruction }}</div>
          <!-- Inside the step's card: below it, the distance read as the heading of the next step. -->
          <small
            v-if="m.length_meters"
            class="text-zinc-600 dark:text-zinc-300 shrink-0 tabular-nums"
            >{{ t("meters", m.length_meters) }}</small
          >
        </div>
      </div>
    </div>
  </div>
</template>

<i18n lang="yaml">
de:
  minutes: "sofort | 1 min | {count} min"
  seconds: "sofort | 1 s | {count} s"
  meters: "hier | 1 m | {count} m"
  kilometers: "{0} km"
en:
  minutes: "instant | 1 min | {count} min"
  seconds: "instant | 1 s | {count} s"
  meters: "here | 1 m | {count} m"
  kilometers: "{0} km"
</i18n>
