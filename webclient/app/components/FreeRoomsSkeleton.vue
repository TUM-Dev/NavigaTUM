<script setup lang="ts">
import { mdiChevronDown } from "@mdi/js";

// Mirrors the finished page section by section: static text (headings) is real, only the data
// shimmers. Nothing moves when the results arrive, and the user can already see what is coming.
const { t } = useI18n({ useScope: "local" });

const BAR = "bg-zinc-200 dark:bg-zinc-700 animate-pulse rounded-sm motion-reduce:animate-none";
const CARD =
  "bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 flex items-start gap-3 rounded-md border px-3 py-3 sm:px-4";
</script>

<template>
  <div class="flex flex-col gap-6" role="status" aria-live="polite">
    <span class="sr-only">{{ t("loading") }}</span>

    <section class="flex flex-col gap-2" aria-hidden="true">
      <div class="flex min-w-0 flex-col gap-1.5">
        <h2 class="text-zinc-900 dark:text-zinc-50 text-lg font-semibold">{{ t("free") }}</h2>
        <div :class="BAR" class="h-3.5 w-40" />
      </div>
      <ul class="grid gap-2">
        <li v-for="i in 4" :key="i" :class="CARD">
          <div :class="BAR" class="mt-0.5 h-[22px] w-[22px] shrink-0 rounded-full" />
          <div class="flex grow flex-col gap-2 pt-0.5">
            <div :class="BAR" class="h-4" :style="{ width: `${[72, 58, 80, 64][i - 1]}%` }" />
            <div :class="BAR" class="h-3.5 w-24" />
            <div :class="BAR" class="h-4 w-20" />
          </div>
          <div class="flex w-[5.5rem] shrink-0 flex-col items-end gap-1.5 sm:w-[6.25rem]">
            <div :class="BAR" class="h-3 w-12" />
            <div :class="BAR" class="h-5 w-16" />
            <div :class="BAR" class="h-3 w-14" />
          </div>
        </li>
      </ul>
    </section>

    <section class="flex flex-col gap-2" aria-hidden="true">
      <h2 class="text-zinc-900 dark:text-zinc-50 text-lg font-semibold">{{ t("soon") }}</h2>
      <ul class="grid gap-2">
        <li v-for="i in 2" :key="i" :class="CARD">
          <div :class="BAR" class="mt-0.5 h-[22px] w-[22px] shrink-0 rounded-full" />
          <div class="flex grow flex-col gap-2 pt-0.5">
            <div :class="BAR" class="h-4" :style="{ width: `${[66, 52][i - 1]}%` }" />
            <div :class="BAR" class="h-3.5 w-24" />
          </div>
          <div class="flex w-[5.5rem] shrink-0 flex-col items-end gap-1.5 sm:w-[6.25rem]">
            <div :class="BAR" class="h-3 w-12" />
            <div :class="BAR" class="h-5 w-12" />
          </div>
        </li>
      </ul>
    </section>

    <section class="flex flex-col gap-2" aria-hidden="true">
      <div class="flex flex-col gap-1.5">
        <h2 class="text-zinc-900 dark:text-zinc-50 text-lg font-semibold">{{ t("learning") }}</h2>
        <div :class="BAR" class="h-3.5 w-44" />
      </div>
      <ul class="grid gap-2">
        <li
          v-for="i in 3"
          :key="i"
          class="bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 flex min-h-12 items-center gap-3 rounded-md border px-3 py-2.5 sm:px-4"
        >
          <div :class="BAR" class="h-[22px] w-[22px] shrink-0 rounded-full" />
          <div class="flex grow flex-col gap-1.5">
            <div :class="BAR" class="h-4" :style="{ width: `${[48, 62, 40][i - 1]}%` }" />
            <div :class="BAR" class="h-3.5 w-32" />
          </div>
          <div :class="BAR" class="h-4 w-12" />
          <MdiIcon :path="mdiChevronDown" :size="20" class="text-zinc-300 dark:text-zinc-600 shrink-0" />
        </li>
      </ul>
    </section>

    <div class="flex flex-col gap-2" aria-hidden="true">
      <div
        v-for="g in ['later', 'unscheduled']"
        :key="g"
        class="bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 flex min-h-12 items-center justify-between gap-3 rounded-md border px-4 py-2"
      >
        <div class="flex flex-col gap-1">
          <span class="text-zinc-800 dark:text-zinc-100 font-semibold">{{ t(g) }}</span>
          <div :class="BAR" class="h-3.5 w-48" />
        </div>
        <MdiIcon :path="mdiChevronDown" :size="20" class="text-zinc-300 dark:text-zinc-600 shrink-0" />
      </div>
    </div>
  </div>
</template>

<i18n lang="yaml">
de:
  loading: Belegungspläne werden geladen…
  free: Jetzt frei
  soon: Bald frei
  learning: Lernräume in der Nähe
  later: Belegt oder zu kurz frei
  unscheduled: Nicht in TUMonline geplant
en:
  loading: Loading the schedules…
  free: Free now
  soon: Free soon
  learning: Learning rooms nearby
  later: Booked or too short
  unscheduled: Not scheduled in TUMonline
</i18n>
