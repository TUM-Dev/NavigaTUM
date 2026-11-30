<script setup lang="ts">
import { FILTER_QUERY_PARAM, FREE_ROOMS_FILTER_ID } from "~/composables/mapLayers";

// Free rooms live on the browse map as a filter; this keeps shared links to the old page working.
const localePath = useLocalePath();
await navigateTo(
  localePath({ path: "/map", query: { [FILTER_QUERY_PARAM]: FREE_ROOMS_FILTER_ID } }),
  { redirectCode: 301, replace: true }
);
</script>

<template>
  <div />
</template>
