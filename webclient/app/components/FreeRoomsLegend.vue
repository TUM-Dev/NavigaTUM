<script setup lang="ts">
// Sits on the map next to the pins it explains; at the end of a long list nobody reads it. The
// swatches reuse the marker classes from `FreeRoomsPanel`, so the legend cannot drift from them.
defineProps<{ night: boolean }>();
const { t } = useI18n({ useScope: "local" });
</script>

<template>
  <ul
    id="free-rooms-legend"
    class="bg-white/95 dark:bg-zinc-900/95 text-zinc-800 dark:text-zinc-100 pointer-events-none flex items-center gap-x-2.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shadow-md md:gap-x-3 md:px-3 md:py-1.5"
    :aria-label="t('label')"
  >
    <template v-if="!night">
      <li class="flex items-center gap-1.5">
        <span class="free-rooms-pin free-rooms-pin--free free-rooms-legend" aria-hidden="true"
          ><span class="free-rooms-pin__count">2</span></span
        >{{ t("free") }}
      </li>
      <li class="flex items-center gap-1.5">
        <span class="free-rooms-legend-slot" aria-hidden="true"><span class="free-rooms-pin free-rooms-pin--soon" /></span
        >{{ t("soon") }}
      </li>
    </template>
    <li class="flex items-center gap-1.5">
      <span class="free-rooms-legend-slot" aria-hidden="true"><span class="free-rooms-pin free-rooms-pin--later" /></span
      >{{ night ? t("night") : t("later") }}
    </li>
  </ul>
</template>

<i18n lang="yaml">
de:
  label: Legende der Karte
  free: Frei
  soon: Bald frei
  later: Belegt / unbekannt
  night: Nachts meist abgeschlossen
en:
  label: Map legend
  free: Free
  soon: Free soon
  later: Booked / unknown
  night: Usually locked at night
</i18n>
