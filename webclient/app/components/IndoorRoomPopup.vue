<script lang="ts">
export interface IndoorRoomPopupProps {
  /** Canonical NavigaTUM room id (`ref:tum`); `null` for a bare toilet/shower node or map point. */
  readonly refTum: string | null;
  readonly lat: number;
  readonly lng: number;
  readonly zoom: number;
  /** Active OSM floor level; defaults to 0 when no floor is selected. */
  readonly level: number;
  readonly isToilet: boolean;
  readonly isShower: boolean;
  readonly isMale: boolean;
  readonly isFemale: boolean;
  readonly isWheelchair: boolean;
}
</script>

<script setup lang="ts">
import { mdiMapMarker, mdiOpenInNew } from "@mdi/js";
import type { components } from "~/api_types";
import { coordinateId, navigateHerePath, type RouteEndpoint } from "~/utils/navigateHere";

type LocationDetailsResponse = components["schemas"]["LocationDetailsResponse"];

const props = defineProps<
  IndoorRoomPopupProps & {
    /** The entity whose detail page shows the map; absent on the browse map. */
    readonly currentEntity?: { readonly id: string; readonly type: string };
  }
>();

const { t, locale } = useI18n({ useScope: "local" });
const runtimeConfig = useRuntimeConfig();

const name = ref<string | null>(null);
const typeCommonName = ref<string | null>(null);
const loading = ref(false);
// Whether routing to the room's id is at least as precise as routing to the clicked point.
const hasPreciseCoords = ref(false);

// All actions work from the tile alone; the details fetch is pure header enrichment,
// so a 404 (data drift) or offline error degrades silently to the bare room code.
watch(
  () => props.refTum,
  async (refTum) => {
    name.value = null;
    typeCommonName.value = null;
    hasPreciseCoords.value = false;
    if (!refTum) {
      loading.value = false;
      return;
    }
    loading.value = true;
    try {
      const data = await $fetch<LocationDetailsResponse>(
        `${runtimeConfig.public.apiURL}/api/locations/${encodeURIComponent(refTum)}`,
        { query: { lang: locale.value }, credentials: "omit" }
      );
      // Another room may have been clicked in the meantime.
      if (props.refTum !== refTum) return;
      name.value = data.name;
      typeCommonName.value = data.type_common_name;
      hasPreciseCoords.value = data.coords.accuracy !== "building";
    } catch {
      // Keep the code as the title and show no error banner.
    } finally {
      if (props.refTum === refTum) loading.value = false;
    }
  },
  { immediate: true }
);

const isMapPoint = computed(() => props.refTum === null && !props.isToilet && !props.isShower);
const kindLabel = computed(() => {
  if (props.isShower) return t("shower");
  return props.isToilet ? t("toilet") : t("map_point");
});
const title = computed(() => name.value ?? props.refTum ?? kindLabel.value);

const genders = computed(() => {
  // A toilet serving both is all-gender; show it as unisex rather than "male, female".
  if (props.isMale && props.isFemale) return [t("gender.unisex")];
  const out: string[] = [];
  if (props.isMale) out.push(t("gender.male"));
  if (props.isFemale) out.push(t("gender.female"));
  return out;
});

const osmUrl = computed(
  () =>
    `https://osminedit.pavie.info/#${Math.round(props.zoom)}/${props.lat.toFixed(7)}/${props.lng.toFixed(7)}/${props.level}`
);
const isCurrentRoom = computed(
  () => props.refTum !== null && props.refTum === props.currentEntity?.id
);
const roomPath = computed(() => (props.refTum ? `/room/${props.refTum}` : null));

function navigatePath(endpoint: RouteEndpoint): string {
  const id =
    props.refTum && hasPreciseCoords.value ? props.refTum : coordinateId(props.lat, props.lng);
  return navigateHerePath(endpoint, { id, label: title.value }, props.currentEntity);
}
const navigateActions = computed(() => [
  { key: "from", label: t("navigate_from_here"), to: navigatePath("from") },
  { key: "to", label: t("navigate_to_here"), to: navigatePath("to") },
]);
</script>

<template>
  <div class="flex min-w-[12rem] flex-col gap-2 text-sm">
    <div class="flex flex-col gap-1">
      <p class="map-popup-title font-semibold leading-tight">{{ title }}</p>
      <div v-if="refTum && loading" class="bg-zinc-200 h-3 w-2/3 animate-pulse motion-reduce:animate-none rounded" />
      <p v-else-if="typeCommonName" class="opacity-70">{{ typeCommonName }}</p>
    </div>

    <div v-if="isToilet" class="flex flex-col gap-0.5 opacity-70">
      <p v-if="genders.length">{{ t("gender.label") }}: {{ genders.join(", ") }}</p>
      <p v-if="isWheelchair">{{ t("wheelchair_accessible") }}</p>
    </div>

    <div class="flex flex-col gap-1.5">
      <p v-if="isCurrentRoom" class="flex items-center gap-1 self-start rounded-sm bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800">
        <MdiIcon :path="mdiMapMarker" :size="14" />
        {{ t("this_room") }}
      </p>
      <Btn v-else-if="roomPath" :to="roomPath" variant="primary" class="items-center justify-center">
        {{ t("open_room") }}
      </Btn>
      <div class="grid grid-cols-2 gap-1.5">
        <Btn
          v-for="action in navigateActions"
          :key="action.key"
          :to="action.to"
          variant="border border-blue-500 bg-white text-blue-600 visited:text-blue-600 hover:bg-blue-50"
          size="items-center justify-center rounded-sm px-2 py-1.5 text-balance text-center text-xs font-semibold leading-tight"
        >
          {{ action.label }}
        </Btn>
      </div>
      <!-- A bare point has no indoor feature to correct. -->
      <Btn v-if="!isMapPoint" :to="osmUrl" variant="secondary" class="items-center justify-center">
        <MdiIcon :path="mdiOpenInNew" :size="16" />
        {{ t("edit_in_osm") }}
      </Btn>
    </div>
  </div>
</template>

<i18n lang="yaml">
de:
  open_room: Raum öffnen
  this_room: Dieser Raum
  navigate_from_here: Von hier navigieren
  navigate_to_here: Hierher navigieren
  map_point: Ausgewählter Ort
  edit_in_osm: In OpenStreetMap bearbeiten
  toilet: Toilette
  shower: Dusche
  wheelchair_accessible: Rollstuhlgerecht
  gender:
    label: Geschlecht
    male: Herren
    female: Damen
    unisex: Geschlechtsneutral
en:
  open_room: Open room
  this_room: This room
  navigate_from_here: Navigate from here
  navigate_to_here: Navigate to here
  map_point: Selected location
  edit_in_osm: Edit in OpenStreetMap
  toilet: Toilet
  shower: Shower
  wheelchair_accessible: Wheelchair accessible
  gender:
    label: Gender
    male: Male
    female: Female
    unisex: Unisex
</i18n>
