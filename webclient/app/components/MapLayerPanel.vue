<script setup lang="ts">
import { mdiChevronDown, mdiChevronUp, mdiFilterVariant } from "@mdi/js";
import type { FilterDef } from "~/composables/mapLayers";

const props = defineProps<{
  filters: readonly FilterDef[];
  // Reassigned wholesale by the parent so identity changes drive reactivity.
  active: Set<string>;
  collapsed: boolean;
  zoom: number;
  /**
   * A filter that shows a list, not just options. Its pill comes first, and while it is active
   * the panel grows into a scrollable sheet.
   */
  listFilterId?: string;
  /** A short status shown in the header, e.g. "6 free now", so a folded sheet still answers. */
  status?: string | null;
}>();
const emit = defineEmits<{
  toggle: [id: string];
  "update:collapsed": [value: boolean];
}>();

const { t } = useI18n({ useScope: "local" });

const wide = computed(
  () => props.listFilterId !== undefined && props.active.has(props.listFilterId)
);
// A stable order (not "active first"), so pills do not jump around while toggling them.
const pillOrder = computed(() => [
  ...props.filters.filter((f) => f.id === props.listFilterId),
  ...props.filters.filter((f) => f.id !== props.listFilterId),
]);

// On phones the panel is a bottom sheet with three heights: folded to its header, half the screen
// (the default, so the map stays visible), and nearly full for reading a long list. A swipe on
// the header moves between them; a tap folds and unfolds, as before.
const SWIPE_PX = 30;
const full = ref(false);
let swipeStart: number | null = null;
let swiped = false;
function onPointerDown(event: PointerEvent) {
  swipeStart = event.clientY;
  swiped = false;
}
function onPointerUp(event: PointerEvent) {
  if (swipeStart === null) return;
  const dy = event.clientY - swipeStart;
  swipeStart = null;
  if (Math.abs(dy) < SWIPE_PX) return;
  swiped = true;
  if (dy < 0) {
    if (props.collapsed) emit("update:collapsed", false);
    else full.value = true;
  } else if (full.value) {
    full.value = false;
  } else {
    emit("update:collapsed", true);
  }
}
function onHeaderClick() {
  // The pointer-up of a swipe also fires a click; it must not undo the swipe.
  if (swiped) {
    swiped = false;
    return;
  }
  full.value = false;
  emit("update:collapsed", !props.collapsed);
}

function showHint(filter: FilterDef): boolean {
  return props.active.has(filter.id) && props.zoom < filter.hintBelowZoom;
}
</script>

<template>
  <section
    id="map-layer-panel"
    class="border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 pointer-events-auto absolute z-10 flex flex-col overflow-hidden border shadow-lg bottom-0 inset-x-0 rounded-t-md border-b-0 md:bottom-auto md:inset-x-auto md:left-4 md:top-4 md:w-[26rem] md:rounded-md md:border-b"
    :class="[
      full && !collapsed ? 'max-h-[calc(100%-0.5rem)]' : 'max-h-[60dvh]',
      { 'md:max-h-[calc(100%-2rem)]': wide && !collapsed },
    ]"
    :aria-label="t('panel_title')"
  >
    <button
      type="button"
      class="focusable text-zinc-700 dark:text-zinc-200 relative flex w-full shrink-0 touch-none items-center justify-between gap-2 px-4 pt-4 pb-3 font-semibold md:pt-3"
      :aria-expanded="!collapsed"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @pointercancel="swipeStart = null"
      @click="onHeaderClick"
    >
      <!-- The grabber says "this sheet moves"; only phones have a sheet. -->
      <span
        class="bg-zinc-300 dark:bg-zinc-600 absolute top-1.5 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full md:hidden"
        aria-hidden="true"
      />
      <span class="flex items-center gap-2">
        <MdiIcon :path="mdiFilterVariant" :size="20" />
        {{ t("panel_title") }}
      </span>
      <span class="flex items-center gap-2">
        <span v-if="status" class="text-zinc-600 dark:text-zinc-300 text-sm font-medium">{{ status }}</span>
        <MdiIcon :path="collapsed ? mdiChevronUp : mdiChevronDown" :size="20" />
      </span>
    </button>

    <!-- One design for every filter: a row of pills, then the options of each active filter. -->
    <div v-show="!collapsed" class="flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain pb-3">
      <!-- On phones the pills scroll sideways; the fade says there is more than fits. -->
      <ul
        class="flex shrink-0 gap-2 overflow-x-auto px-4 py-1 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] md:flex-wrap md:[mask-image:none]"
        :aria-label="t('panel_title')"
      >
        <li v-for="filter in pillOrder" :key="filter.id" class="flex shrink-0">
          <MapFilterChip
            variant="filter"
            :icon="filter.icon"
            :selected="active.has(filter.id)"
            @change="emit('toggle', filter.id)"
          >
            {{ t(filter.labelKey) }}
          </MapFilterChip>
        </li>
      </ul>
      <!-- The list filter's options and results come first: they are what the sheet is for. -->
      <template v-for="filter in pillOrder" :key="filter.id">
        <div v-if="active.has(filter.id)" class="flex flex-col gap-2 px-2">
          <!-- With several filters on, say whose options these are. -->
          <h2
            v-if="active.size > 1 && $slots[`filter-${filter.id}`]"
            class="text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5 px-2 text-sm font-semibold"
          >
            <MdiIcon :path="filter.icon" :size="16" />
            {{ t(filter.labelKey) }}
          </h2>
          <p v-if="showHint(filter)" class="text-zinc-600 dark:text-zinc-300 px-2 text-sm" role="status">
            {{ t("zoom_hint", { name: t(filter.labelKey) }) }}
          </p>
          <!-- Per-filter options (e.g. the events time window), owned by the page. -->
          <slot :name="`filter-${filter.id}`" />
        </div>
      </template>
    </div>
  </section>
</template>

<i18n lang="yaml">
de:
  panel_title: Filter
  zoom_hint: Hineinzoomen, um {name} zu sehen
  filters:
    wcs: Toiletten & Duschen
    events: Veranstaltungen
    card_validators: Validierungsautomaten
    free_rooms: Freie Räume
en:
  panel_title: Filter
  zoom_hint: Zoom in to see {name}
  filters:
    wcs: Toilets & showers
    events: Events
    card_validators: Card validators
    free_rooms: Free rooms
</i18n>
