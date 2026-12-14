<script setup lang="ts">
import { Map as MapLibreMap, Marker } from "maplibre-gl";
import { mapUiStrings } from "~/composables/mapLayers";
import { useWebglGuard } from "~/composables/webglSupport";

export interface EventPreviewPopup {
  readonly name: string;
  readonly description: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly orgCode: string;
  readonly orgNameDe: string;
  readonly orgNameEn: string;
  readonly imageSrc: string;
  readonly imageAuthor: string;
}

const props = defineProps<{
  lat: number;
  lon: number;
  imageUrl: string | null | undefined;
  popup?: EventPreviewPopup | null;
}>();

const { t, locale } = useI18n({ useScope: "local" });

const PREVIEW_ZOOM = 17;
const POPUP_TOP_PADDING = 260;

const mapContainer = ref<HTMLElement>();
const map = shallowRef<MapLibreMap | undefined>(undefined);
const marker = shallowRef<Marker | undefined>(undefined);
const markerImg = shallowRef<HTMLImageElement | undefined>(undefined);
const markerPos = shallowRef<{ x: number; y: number } | null>(null);
const { supported: webglSupport, attach: attachWebglGuard } = useWebglGuard();
const { status, load, retry } = useMapLoad("event-preview", mapContainer, initMap);

function createMarkerElement(): HTMLElement {
  const el = document.createElement("div");
  Object.assign(el.style, {
    width: "56px",
    height: "56px",
    borderRadius: "9999px",
    overflow: "hidden",
    border: "3px solid #ffffff",
    boxShadow: "0 1px 4px rgba(0, 0, 0, 0.4)",
    background: "#e4e4e7",
  });
  const img = document.createElement("img");
  // Decorative: it previews the image the user just picked in the form. Without `alt`, screen
  // readers may read out the blob URL.
  img.alt = "";
  Object.assign(img.style, {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    display: "block",
  });
  el.appendChild(img);
  markerImg.value = img;
  return el;
}

function syncMarker(): void {
  const target = map.value;
  if (!target) return;
  if (!props.imageUrl) {
    marker.value?.remove();
    marker.value = undefined;
    return;
  }
  if (markerImg.value) markerImg.value.src = props.imageUrl;
  if (!marker.value) {
    marker.value = new Marker({ element: createMarkerElement(), anchor: "center" });
    if (markerImg.value) markerImg.value.src = props.imageUrl;
  }
  marker.value.setLngLat([props.lon, props.lat]).addTo(target);
}

function projectMarker(): void {
  const target = map.value;
  if (!target) return;
  const { x, y } = target.project([props.lon, props.lat]);
  markerPos.value = { x, y };
}

function applyPadding(): void {
  const target = map.value;
  if (!target) return;
  target.setPadding({ top: props.popup ? POPUP_TOP_PADDING : 0, bottom: 0, left: 0, right: 0 });
  target.setCenter([props.lon, props.lat]);
  projectMarker();
}

async function initMap(ready: () => void): Promise<void> {
  const container = mapContainer.value;
  if (!container) return;
  const style = await loadBasemapStyle();
  const instance = new MapLibreMap({
    container,
    locale: mapUiStrings(locale.value).maplibre,
    style,
    transformRequest: mltTransformRequest,
    center: [props.lon, props.lat],
    zoom: PREVIEW_ZOOM,
    attributionControl: false,
    validateStyle: import.meta.env.DEV,
  });
  attachWebglGuard(instance);
  addRoadShields(instance);
  map.value = instance;
  instance.on("load", () => {
    ready();
    applyPadding();
    syncMarker();
    projectMarker();
  });
  instance.on("move", projectMarker);
  instance.on("resize", projectMarker);
}

onMounted(async () => {
  if (!webglSupport.value || !mapContainer.value) return;
  await load();
});

watch(
  () => [props.lat, props.lon] as const,
  ([lat, lon]) => {
    map.value?.setCenter([lon, lat]);
    marker.value?.setLngLat([lon, lat]);
    projectMarker();
  }
);
watch(() => props.imageUrl, syncMarker);
watch(
  () => Boolean(props.popup),
  async () => {
    await nextTick();
    map.value?.resize();
    applyPadding();
  }
);

onBeforeUnmount(() => {
  marker.value?.remove();
  map.value?.remove();
});
</script>

<template>
  <div
    class="border-zinc-300 dark:border-zinc-600 relative overflow-hidden rounded border"
    :class="popup ? 'h-[26rem]' : 'h-40'"
  >
    <div v-if="webglSupport" ref="mapContainer" tabindex="-1" class="absolute inset-0 h-full w-full" />
    <LazyMapGLNotSupported v-else />
    <div v-if="webglSupport && status === 'loading'" class="absolute inset-0 flex items-center justify-center" role="status">
      <Spinner class="h-8 w-8 text-blue-500 dark:text-blue-400" />
      <span class="sr-only">{{ t("loading") }}</span>
    </div>
    <MapLoadFailed v-if="webglSupport && status === 'failed'" @retry="retry" />
    <div
      v-if="popup && markerPos && status === 'ready'"
      class="pointer-events-none absolute z-20"
      :style="{ left: `${markerPos.x}px`, top: `${markerPos.y}px` }"
    >
      <div class="-mt-3 -translate-x-1/2 -translate-y-full">
        <EventPopupCard
          :name="popup.name"
          :description="popup.description"
          :image-src-override="popup.imageSrc"
          :image-author="popup.imageAuthor"
          :starts-at="popup.startsAt"
          :ends-at="popup.endsAt"
          :org-code="popup.orgCode"
          :org-name-de="popup.orgNameDe"
          :org-name-en="popup.orgNameEn"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
@import "maplibre-gl/dist/maplibre-gl.css";
</style>

<i18n lang="yaml">
de:
  loading: Karte wird geladen…
en:
  loading: Loading the map…
</i18n>
