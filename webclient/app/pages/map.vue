<script setup lang="ts">
import type {
  AllPaintProperties,
  ExpressionSpecification,
  LngLat,
  MapGeoJSONFeature,
  MapMouseEvent,
  StyleSpecification,
} from "maplibre-gl";
import { GeolocateControl, Map as MapLibreMap, NavigationControl } from "maplibre-gl";
import { FloorControl } from "~/composables/FloorControl";
import {
  type FreeRoomsMapPin,
  type MapInsets,
  useFreeRoomMarkers,
} from "~/composables/freeRoomMarkers";
import {
  ACTIVE_FILTERS_STORAGE_KEY,
  CARD_VALIDATORS_STYLE_LAYER,
  DEFAULT_EVENTS_WINDOW,
  EVENT_SOURCE_BY_WINDOW,
  EVENTS_FILTER_ID,
  EVENTS_WINDOW_QUERY_PARAM,
  EVENTS_WINDOWS,
  type EventSourceId,
  type EventsWindow,
  FILTER_QUERY_PARAM,
  FILTER_REGISTRY,
  FREE_ROOMS_FILTER_ID,
  type JsonExpression,
  LEVEL_QUERY_PARAM,
  mapUiStrings,
  PANEL_COLLAPSED_STORAGE_KEY,
  parseWcsGender,
  parseWcsWheelchair,
  resolveActiveFilters,
  resolveEventsWindow,
  resolveLevel,
  serializeFilters,
  WCS_FILTER_ID,
  WCS_GENDER_QUERY_PARAM,
  WCS_GENDERS,
  WCS_WHEELCHAIR_QUERY_PARAM,
  type WcsGender,
  wcsAttributeConditions,
} from "~/composables/mapLayers";
import { useEventMarkers } from "~/composables/useEventMarkers";
import { INDOOR_INTERACTIVE_LAYERS, useIndoorRoomPopup } from "~/composables/useIndoorRoomPopup";
import { useWebglGuard } from "~/composables/webglSupport";
import { browserLocalStorage } from "~/utils/browserStorage";
import type { LatLon } from "~/utils/freeRooms";

definePageMeta({ layout: "browse-map" });

const { t, locale } = useI18n({ useScope: "local" });
const route = useRoute();

useSeoMeta({
  title: () => t("title"),
  description: () => t("description"),
});

const GARCHING_CENTER: [number, number] = [11.670099, 48.266921];
const INITIAL_ZOOM = 17;
// Opacity the non-matching indoor content fades to while a filter is active.
const DIM = 0.2;
// Translucent white wash over the basemap; lighter than the indoor dim so it reads as "a bit".
const BASEMAP_SCRIM = "rgba(255, 255, 255, 0.45)";
const SCRIM_LAYER = "filter-basemap-dim";
// MapLibre v6 tightened {set,get}PaintProperty signatures: the property name must be a literal
// key of AllPaintProperties, and the value matches that key's spec. The three opacity props
// below all resolve to DataDrivenPropertyValueSpecification<number>.
type OpacityProp = "icon-opacity" | "fill-opacity" | "text-opacity";
type OpacityValue = AllPaintProperties[OpacityProp];

// Indoor layers carrying an `indoor` field: keep the filter's values vibrant, dim the rest
// per-feature (so e.g. the toilet room fill stays its bathroom colour while other rooms fade).
const PER_FEATURE_TARGETS = [
  { id: "indoor-pois", prop: "icon-opacity", type: "symbol" },
  { id: "indoor-rooms", prop: "fill-opacity", type: "fill" },
] as const satisfies readonly {
  readonly id: string;
  readonly prop: OpacityProp;
  readonly type: string;
}[];
// Indoor content with no per-feature meaning: dim wholesale while a filter is active.
const FLAT_TARGETS = [
  { id: "indoor-pois", prop: "text-opacity", type: "symbol" },
] as const satisfies readonly {
  readonly id: string;
  readonly prop: OpacityProp;
  readonly type: string;
}[];

// `shallowRef`: MapLibre owns its own deep state; Vue must not track it reactively.
const map = shallowRef<MapLibreMap | undefined>(undefined);
const mapContainer = ref<HTMLElement | undefined>(undefined);
const { supported: webglSupport, attach: attachWebglGuard } = useWebglGuard();
const { status, retry } = useMapLoad("browse", mapContainer, initMap);
const revealed = ref(false);
const currentZoom = ref(INITIAL_ZOOM);
// The floor control's active OSM level; `null` while all floors are hidden.
const currentLevel = ref<number | null>(null);
// Reassigned wholesale so the panel's `Set` prop changes identity.
const activeFilters = ref<Set<string>>(new Set());
const panelCollapsed = ref(false);
const eventsWindow = ref<EventsWindow>(DEFAULT_EVENTS_WINDOW);
const wcsWheelchair = ref(false);
// `null` selects all genders, i.e. no gender condition.
const wcsGender = ref<WcsGender | null>(null);

// The events filter gates the markers; the window toggle picks which single feed shows.
const eventsVisibleSources = computed<EventSourceId[]>(() =>
  activeFilters.value.has(EVENTS_FILTER_ID) ? [EVENT_SOURCE_BY_WINDOW[eventsWindow.value]] : []
);
const { activeEvent, markerScreenPos, closeActiveEvent, hasEventsInView } = useEventMarkers(map, {
  sources: ["events_active", "events_upcoming"],
  visibleSources: eventsVisibleSources,
});
// Below this zoom the panel asks to zoom in instead; "no events here" would contradict it.
const EVENTS_HINT_ZOOM =
  FILTER_REGISTRY.find((filter) => filter.id === EVENTS_FILTER_ID)?.hintBelowZoom ?? 0;
// An empty view is the moment to ask organisers for their events.
const showEventsTip = computed(
  () => hasEventsInView.value === false && currentZoom.value >= EVENTS_HINT_ZOOM
);
const {
  popupTarget,
  roomPopup,
  closeRoomPopup,
  openDomPopup,
  resolveRoomPopupFromClick,
  attachContextMenu,
} = useIndoorRoomPopup(map, {
  getZoom: () => currentZoom.value,
  getLevel: () => currentLevel.value ?? 0,
});

/** What `FreeRoomsPanel` exposes: it owns the free-room data, the map only draws it. */
interface FreeRoomsPanelHandle {
  readonly pins: readonly FreeRoomsMapPin[];
  readonly origin: LatLon | null;
  readonly originLabel: string;
  /** Rooms free now, or `null` while the first results load. */
  readonly freeCount: number | null;
  readonly night: boolean;
  selectBuilding(building: string): Promise<void>;
}
const freeRoomsPanel = ref<FreeRoomsPanelHandle | null>(null);
const freeRoomsHighlight = ref<string | null>(null);
// The answer in the sheet's header, so it stays in view when the sheet is folded or scrolled.
const panelStatus = computed(() => {
  const panel = freeRoomsPanel.value;
  if (!activeFilters.value.has(FREE_ROOMS_FILTER_ID) || panel?.freeCount == null) return null;
  return panel.night
    ? t("free_rooms_status.night", { n: panel.freeCount })
    : t("free_rooms_status.day", { n: panel.freeCount });
});

/** The map area the filter panel covers: a side card on wide screens, a bottom sheet on phones. */
function panelPadding(): MapInsets {
  const padding = { top: 0, bottom: 0, left: 0, right: 0 };
  const panel = document.getElementById("map-layer-panel")?.getBoundingClientRect();
  const container = mapContainer.value?.getBoundingClientRect();
  if (!panel || !container) return padding;
  if (panel.width < container.width * 0.8) padding.left = panel.right - container.left;
  else padding.bottom = container.bottom - panel.top;
  // The zoom, locate, and floor controls stack down the right edge.
  const controls = mapContainer.value?.querySelector(".maplibregl-ctrl-top-right");
  if (controls) padding.right = container.right - controls.getBoundingClientRect().left;
  // The legend floats over the map's top edge; pins under it would be unreadable.
  const legend = document.getElementById("free-rooms-legend")?.getBoundingClientRect();
  if (legend) padding.top = legend.bottom - container.top;
  return padding;
}

useFreeRoomMarkers(
  map,
  () => {
    const panel = freeRoomsPanel.value;
    if (status.value !== "ready" || !panel) return null;
    return {
      pins: panel.pins,
      origin: panel.origin,
      originLabel: panel.originLabel,
      highlight: freeRoomsHighlight.value,
    };
  },
  {
    onSelect: (building) => {
      // On a phone the sheet may be folded away; the room the pin points to is in it.
      panelCollapsed.value = false;
      void freeRoomsPanel.value?.selectBuilding(building);
    },
    padding: panelPadding,
  }
);

// Original paint values captured before the first dim, so toggling a filter off restores them.
const originalPaint = new Map<string, OpacityValue | undefined>();

/** Read a query value as a single string, distinguishing "absent" (null) from "present but empty" (""). */
function queryString(key: string): string | null {
  if (!(key in route.query)) return null;
  const raw = route.query[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value ?? "";
}

/** Update one query parameter in place, leaving MapLibre's `#zoom/lat/lng` hash untouched. */
function setQueryParam(key: string, value: string | null): void {
  const url = new URL(window.location.href);
  if (value === null) url.searchParams.delete(key);
  else url.searchParams.set(key, value);
  window.history.replaceState(window.history.state, "", url.toString());
}

/** The `indoor` values the active indoor filters keep vibrant. */
function vibrantIndoorValues(): string[] {
  return FILTER_REGISTRY.flatMap((f) =>
    f.kind === "indoor" && activeFilters.value.has(f.id) ? [...f.indoorValues] : []
  );
}

function rememberPaint(m: MapLibreMap, id: string, prop: OpacityProp): void {
  const key = `${id}::${prop}`;
  if (!originalPaint.has(key)) originalPaint.set(key, m.getPaintProperty(id, prop) ?? 1);
}

/** The id of the lowest indoor-source layer, used to slot the basemap scrim just beneath it. */
function firstIndoorLayerId(m: MapLibreMap): string | undefined {
  return m.getStyle().layers.find((l) => "source" in l && l.source === "indoor")?.id;
}

/** Highlight the active filters by dimming everything else; restore the original paint when none. */
function applyFilterDim(): void {
  const m = map.value;
  if (!m) return;
  const vibrant = vibrantIndoorValues();
  const active = vibrant.length > 0;

  // Fade the whole basemap a little with one scrim slotted beneath the indoor layers.
  const scrim = m.getLayer(SCRIM_LAYER);
  if (active && !scrim) {
    m.addLayer(
      { id: SCRIM_LAYER, type: "background", paint: { "background-color": BASEMAP_SCRIM } },
      firstIndoorLayerId(m)
    );
  } else if (!active && scrim) {
    m.removeLayer(SCRIM_LAYER);
  }

  const attributeConditions = activeFilters.value.has(WCS_FILTER_ID)
    ? wcsAttributeConditions({ wheelchair: wcsWheelchair.value, gender: wcsGender.value })
    : [];
  const indoorMatch: JsonExpression = ["in", ["get", "indoor"], ["literal", vibrant]];
  const vibrantPredicate = (
    attributeConditions.length === 0 ? indoorMatch : ["all", indoorMatch, ...attributeConditions]
  ) as ExpressionSpecification;

  for (const { id, prop, type } of PER_FEATURE_TARGETS) {
    if (m.getLayer(id)?.type !== type) continue;
    rememberPaint(m, id, prop);
    const original = originalPaint.get(`${id}::${prop}`);
    // The case-expression branch must be a concrete expression/literal - v6 rejects the legacy
    // `{ stops: ... }` form here. Our basemap publishes these as plain numbers, so fall back to 1
    // when the original is anything else.
    const vibrantValue = typeof original === "number" ? original : 1;
    m.setPaintProperty(id, prop, active ? ["case", vibrantPredicate, vibrantValue, DIM] : original);
  }
  for (const { id, prop, type } of FLAT_TARGETS) {
    if (m.getLayer(id)?.type !== type) continue;
    rememberPaint(m, id, prop);
    m.setPaintProperty(id, prop, active ? DIM : originalPaint.get(`${id}::${prop}`));
  }
}

function applyOverlayVisibility(): void {
  const m = map.value;
  if (!m) return;
  for (const filter of FILTER_REGISTRY) {
    if (filter.kind !== "overlay") continue;
    const visibility = activeFilters.value.has(filter.id) ? "visible" : "none";
    for (const layer of filter.styleLayers) {
      if (m.getLayer(layer)) m.setLayoutProperty(layer, "visibility", visibility);
    }
  }
}

function toggleFilter(id: string): void {
  const next = new Set(activeFilters.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  activeFilters.value = next;
  // Free rooms are a list first; switching them on must show it, not a folded sheet.
  if (id === FREE_ROOMS_FILTER_ID && next.has(id)) panelCollapsed.value = false;
}

watch(activeFilters, (filters) => {
  const serialized = serializeFilters(filters);
  browserLocalStorage()?.setItem(ACTIVE_FILTERS_STORAGE_KEY, serialized);
  // Drop the param when nothing is active (the default), so a bare /map URL stays clean.
  setQueryParam(FILTER_QUERY_PARAM, serialized || null);
  applyFilterDim();
  applyOverlayVisibility();
  // The popup belongs to the event markers; drop it when the filter switches them off.
  if (!filters.has(EVENTS_FILTER_ID)) closeActiveEvent();
});

watch(eventsWindow, (window) => {
  // Drop the param at the "now" default, so a bare /map URL stays clean.
  setQueryParam(EVENTS_WINDOW_QUERY_PARAM, window === DEFAULT_EVENTS_WINDOW ? null : window);
  // The shown feed changes, so the open popup may belong to the other one.
  closeActiveEvent();
});

watch([wcsWheelchair, wcsGender], ([wheelchair, gender]) => {
  // Drop each param at its "no condition" default, so a bare /map URL stays clean.
  setQueryParam(WCS_WHEELCHAIR_QUERY_PARAM, wheelchair ? "true" : null);
  setQueryParam(WCS_GENDER_QUERY_PARAM, gender);
  applyFilterDim();
});

watch(panelCollapsed, (collapsed) => {
  browserLocalStorage()?.setItem(PANEL_COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
});

// Card validators own a separate popup; route their clicks here before falling back to the
// shared room/POI popup.
function onIndoorClick(event: MapMouseEvent): void {
  const m = map.value;
  if (!m) return;

  if (m.getLayer(CARD_VALIDATORS_STYLE_LAYER)) {
    const validator = m.queryRenderedFeatures(event.point, {
      layers: [CARD_VALIDATORS_STYLE_LAYER],
    })[0];
    if (validator) {
      openValidatorPopup(validator, event.lngLat);
      return;
    }
  }

  resolveRoomPopupFromClick(event);
}

function buildValidatorPopupContent(
  feature: MapGeoJSONFeature,
  lng: number,
  lat: number
): HTMLElement {
  const props = feature.properties ?? {};
  const root = document.createElement("div");
  root.className = "flex flex-col gap-1 text-sm";

  const title = document.createElement("p");
  title.className = "map-popup-title font-semibold";
  title.textContent =
    typeof props.name === "string" && props.name ? props.name : t("validator.title");
  root.appendChild(title);

  const subtitle = document.createElement("p");
  subtitle.className = "opacity-70";
  subtitle.textContent = t("validator.subtitle");
  root.appendChild(subtitle);

  // Location-only OSM edit link; no element id flows through the tiles.
  const edit = document.createElement("a");
  edit.href = `https://www.openstreetmap.org/edit#map=21/${lat.toFixed(7)}/${lng.toFixed(7)}`;
  edit.target = "_blank";
  edit.rel = "noopener noreferrer";
  edit.className = "text-blue-600 underline";
  edit.textContent = t("edit_in_osm");
  root.appendChild(edit);

  return root;
}

// Reuses the shared popup instance so a validator and a room popup are never open at once.
function openValidatorPopup(feature: MapGeoJSONFeature, lngLat: LngLat): void {
  const [lng, lat] =
    feature.geometry.type === "Point"
      ? (feature.geometry.coordinates as [number, number])
      : [lngLat.lng, lngLat.lat];
  openDomPopup([lng, lat], buildValidatorPopupContent(feature, lng, lat));
}

function initMap(container: HTMLElement, style: StyleSpecification): MapLibreMap {
  // Not at setup: its constructor touches `document`, absent on the server.
  const uiStrings = mapUiStrings(locale.value);
  const floorControl = new FloorControl(uiStrings.floorControl);
  const m = new MapLibreMap({
    container,
    locale: uiStrings.maplibre,
    // Reflect the viewport in the URL hash so the map state is deep-linkable.
    hash: true,
    canvasContextAttributes: { antialias: true, preserveDrawingBuffer: false },
    style,
    transformRequest: mltTransformRequest,
    center: GARCHING_CENTER,
    zoom: INITIAL_ZOOM,
    validateStyle: import.meta.env.DEV,
  });
  attachWebglGuard(m);
  addRoadShields(m);

  m.on("zoom", () => {
    currentZoom.value = m.getZoom();
  });

  // `load` fires once the style is parsed, while tiles are still streaming in; revealing then showed the
  // map assembling itself tile by tile. Reveal on the first `idle` (all visible tiles drawn) instead,
  // capped so a slow tile never keeps the spinner up for long.
  m.once("idle", () => (revealed.value = true));
  m.on("load", () => {
    setTimeout(() => (revealed.value = true), 2500);
    // Seed from the hash-set zoom; `load` can precede the first `zoom` event.
    currentZoom.value = m.getZoom();
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    m.addControl(
      new GeolocateControl({
        positionOptions: { enableHighAccuracy: true },
        trackUserLocation: true,
      }),
      "top-right"
    );
    m.addControl(floorControl, "top-right");

    // Drop the legacy raster floor-plan overlays; they sit above the POIs and would hide them.
    // FloorControl's getLayer guards then skip them while still swapping the vector source per floor.
    for (const layer of m.getStyle().layers) {
      if (!layer.id.startsWith("indoor-raster-floor-")) continue;
      const source = "source" in layer ? layer.source : undefined;
      m.removeLayer(layer.id);
      if (typeof source === "string" && m.getSource(source)) m.removeSource(source);
    }

    // Ground floor by default.
    floorControl.setLevel(resolveLevel(queryString(LEVEL_QUERY_PARAM)));

    applyFilterDim();
    applyOverlayVisibility();

    m.on("click", onIndoorClick);
    attachContextMenu(m);
    for (const layer of [...INDOOR_INTERACTIVE_LAYERS, CARD_VALIDATORS_STYLE_LAYER]) {
      m.on("mouseenter", layer, () => {
        m.getCanvas().style.cursor = "pointer";
      });
      m.on("mouseleave", layer, () => {
        m.getCanvas().style.cursor = "";
      });
    }
  });

  floorControl.on("level-changed", (event: { level: number | null }) => {
    currentLevel.value = event.level;
    setQueryParam(LEVEL_QUERY_PARAM, event.level === null ? null : String(event.level));
  });

  map.value = m;
  return m;
}

onMounted(() => {
  if (!webglSupport.value) return;
  activeFilters.value = resolveActiveFilters({
    urlParam: queryString(FILTER_QUERY_PARAM),
    stored: browserLocalStorage()?.getItem(ACTIVE_FILTERS_STORAGE_KEY) ?? null,
  });
  eventsWindow.value = resolveEventsWindow(queryString(EVENTS_WINDOW_QUERY_PARAM));
  wcsWheelchair.value = parseWcsWheelchair(queryString(WCS_WHEELCHAIR_QUERY_PARAM));
  wcsGender.value = parseWcsGender(queryString(WCS_GENDER_QUERY_PARAM));
  panelCollapsed.value =
    browserLocalStorage()?.getItem(PANEL_COLLAPSED_STORAGE_KEY) === "1" &&
    !activeFilters.value.has(FREE_ROOMS_FILTER_ID);
});

onBeforeUnmount(() => {
  closeRoomPopup();
});
</script>

<template>
  <div
    class="relative h-[calc(100vh-60px)] w-full"
    :class="{ 'free-rooms-sheet-open': activeFilters.has(FREE_ROOMS_FILTER_ID) && !panelCollapsed }"
  >
    <h1 class="sr-only">{{ t("title") }}</h1>
    <ClientOnly>
      <template v-if="webglSupport">
        <!-- The basemap's land colour underneath (as on the detail map), then one fade once drawn. -->
        <div v-if="status !== 'failed' && !revealed" class="absolute inset-0 z-10 flex items-center justify-center bg-[#efefef] dark:bg-zinc-800" role="status">
          <Spinner class="h-12 w-12 text-blue-500 dark:text-blue-400" />
          <span class="sr-only">{{ t("loading") }}</span>
        </div>
        <MapLoadFailed v-if="status === 'failed'" class="map-load-failed bg-[#efefef] dark:bg-zinc-800" @retry="retry" />
        <div
          id="map-browse"
          ref="mapContainer"
          tabindex="-1"
          data-faro-user-action-name="main-map"
          class="relative h-full w-full transition-opacity duration-300 map-focus-target"
          :class="{ 'opacity-0': !revealed }"
        />
        <MapLayerPanel
          :filters="FILTER_REGISTRY"
          :active="activeFilters"
          :collapsed="panelCollapsed"
          :zoom="currentZoom"
          :list-filter-id="FREE_ROOMS_FILTER_ID"
          :status="panelStatus"
          @toggle="toggleFilter"
          @update:collapsed="(v) => (panelCollapsed = v)"
        >
          <template #filter-wcs>
            <div class="flex flex-col gap-2 px-2" role="group" :aria-label="t('wcs_filters.legend')">
              <div class="flex flex-wrap gap-2" role="group" :aria-label="t('wcs_filters.gender_legend')">
                <MapFilterChip
                  v-for="gender in [null, ...WCS_GENDERS]"
                  :key="gender ?? 'all'"
                  type="radio"
                  name="wcs-gender"
                  :selected="wcsGender === gender"
                  @change="wcsGender = gender"
                >
                  {{ gender === null ? t("wcs_filters.all_genders") : t(`gender.${gender}`) }}
                </MapFilterChip>
              </div>
              <div class="flex flex-wrap gap-2">
                <MapFilterChip :selected="wcsWheelchair" @change="wcsWheelchair = !wcsWheelchair">
                  {{ t("wcs_filters.wheelchair") }}
                </MapFilterChip>
              </div>
            </div>
          </template>
          <template #filter-free_rooms>
            <FreeRoomsPanel ref="freeRoomsPanel" v-model:highlight="freeRoomsHighlight" />
          </template>
          <template #filter-events>
            <div class="flex flex-wrap gap-2 px-2" role="group" :aria-label="t('events_window.legend')">
              <MapFilterChip
                v-for="window in EVENTS_WINDOWS"
                :key="window"
                type="radio"
                name="events-window"
                :selected="eventsWindow === window"
                @change="eventsWindow = window"
              >
                {{ t(`events_window.${window}`) }}
              </MapFilterChip>
            </div>
            <p v-if="showEventsTip" class="text-zinc-600 dark:text-zinc-300 px-2 text-sm" role="status">
              {{ t(`events_empty.${eventsWindow}`) }}
              {{ t("events_empty.organising") }}
              <NuxtLink
                to="https://clubs.tum.app"
                target="_blank"
                external
                class="text-blue-600 dark:text-blue-300 underline hover:no-underline"
              >
                {{ t("events_empty.add") }}
              </NuxtLink>
            </p>
          </template>
        </MapLayerPanel>
        <!-- Beside the panel on wide screens; over the map's top edge on phones. -->
        <FreeRoomsLegend
          v-if="activeFilters.has(FREE_ROOMS_FILTER_ID) && freeRoomsPanel"
          :night="freeRoomsPanel.night"
          class="absolute top-2 left-2 z-[5] me-16 md:top-4 md:left-[28rem]"
        />
        <EventPopupOverlay
          :event="activeEvent"
          :screen-pos="markerScreenPos"
          @close="closeActiveEvent"
        />
        <Teleport v-if="popupTarget && roomPopup" :to="popupTarget">
          <IndoorRoomPopup v-bind="roomPopup" />
        </Teleport>
      </template>
      <MapGLNotSupported v-else />
    </ClientOnly>
  </div>
</template>

<i18n lang="yaml">
de:
  title: Karte
  loading: Karte wird geladen…
  description: Durchsuche die TUM-Karte, finde freie Räume und filtere nach Orten wie Toiletten, Duschen und Veranstaltungen.
  events_window:
    legend: Zeitfenster für Veranstaltungen
    now: Gerade aktiv
    2weeks: Nächste 2 Wochen
  events_empty:
    now: Hier findet gerade keine Veranstaltung statt.
    2weeks: Hier gibt es in den nächsten 2 Wochen keine Veranstaltungen.
    organising: Du organisierst eine mit deiner studentischen Initiative?
    add: Trag sie im Club-Portal ein
  wcs_filters:
    legend: Filter für Toiletten & Duschen
    gender_legend: Geschlecht
    wheelchair: Nur rollstuhlgerecht
    all_genders: Alle Geschlechter
  edit_in_osm: In OpenStreetMap bearbeiten
  validator:
    title: Validierungsautomat
    subtitle: Studierendenausweis validieren
  gender:
    male: Herren
    female: Damen
    unisex: Geschlechtsneutral
  free_rooms_status:
    day: "{n} jetzt frei"
    night: "{n} nicht gebucht"
en:
  title: Map
  loading: Loading the map…
  description: Browse the TUM map, find free rooms, and filter for places such as toilets, showers, and events.
  events_window:
    legend: Time window for events
    now: Happening now
    2weeks: Next 2 weeks
  events_empty:
    now: No events here right now.
    2weeks: No events here in the next 2 weeks.
    organising: Organising one with your student club?
    add: Add it in the club portal
  wcs_filters:
    legend: Filters for toilets & showers
    gender_legend: Gender
    wheelchair: Wheelchair-accessible only
    all_genders: All genders
  edit_in_osm: Edit in OpenStreetMap
  free_rooms_status:
    day: "{n} free now"
    night: "{n} not booked"
  validator:
    title: Card validator
    subtitle: Validate your student card
  gender:
    male: Male
    female: Female
    unisex: Unisex
</i18n>

<style lang="postcss">
@import "maplibre-gl/dist/maplibre-gl.css";

/* Popup stays white in both themes; pin dark text so nightwind cannot invert it. */
.maplibregl-popup-content {
  background: var(--color-white);
  color: var(--color-zinc-800);
}

/*
 * On a phone the free-room sheet covers the lower floors of the floor control, leaving a stub that
 * cannot reach the ground floor. Free rooms are pinned per building, so floors do not matter
 * there; the control returns as soon as the sheet folds.
 */
@media (max-width: 767.98px) {
  .free-rooms-sheet-open .floor-ctrl {
    display: none;
  }

  /* The half-open sheet covers the lower 60% of the map, so the error goes into the strip above it. */
  .free-rooms-sheet-open .map-load-failed {
    align-items: flex-start;
    padding-top: calc(20dvh - 3rem);
  }
}
</style>
