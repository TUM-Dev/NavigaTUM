<!--
  Small illustration for the about pages, used from Markdown as `::about-illustration{name="…" alt="…"}`.
  The alt text lives in the Markdown so that each locale's page carries its own.
-->
<script setup lang="ts">
import clockTower from "~/assets/about_clock_tower.svg";
import miBuilding from "~/assets/about_mi_building.svg";

type IllustrationName = "clock-tower" | "mi-building";

const props = defineProps<{
  name: IllustrationName;
  alt: string;
}>();

// Vite only bundles statically imported assets, so a runtime path built from `name` would 404.
// The intrinsic size matches each view box, so the browser reserves the right space before the image loads.
const illustrations: Record<IllustrationName, { src: string; width: number; height: number }> = {
  "clock-tower": { src: clockTower, width: 480, height: 280 },
  "mi-building": { src: miBuilding, width: 480, height: 354 },
};

const illustration = computed(() => illustrations[props.name]);
</script>

<template>
  <img
    :src="illustration.src"
    :alt="alt"
    :width="illustration.width"
    :height="illustration.height"
    class="my-6 h-auto w-full rounded-md"
  />
</template>
