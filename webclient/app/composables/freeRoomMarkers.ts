import { LngLatBounds, type Map as MapLibreMap, Marker } from "maplibre-gl";
import type { ShallowRef } from "vue";
import { distanceMeters, type LatLon, type RoomGroup } from "~/utils/freeRooms";

export interface FreeRoomsMapPin extends LatLon {
  building: string;
  /** Short building name for the pin label, e.g. `Z6` or `Wienandsbau`. */
  name: string;
  /** The best state of any room in the building, which decides the pin style. */
  group: RoomGroup;
  /** Number of rooms free now. */
  free: number;
  /** Accessible description, e.g. `Z6: 2 free`. */
  label: string;
}

/** Pixels of the map hidden behind overlays on each side. */
export interface MapInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface FreeRoomMarkersSource {
  pins: readonly FreeRoomsMapPin[];
  origin: LatLon | null;
  originLabel: string;
  /** Building of the room the user is hovering or focusing in the list. */
  highlight: string | null;
}

/** How many of the nearest answer buildings the first view frames. */
const FRAME_NEAREST = 4;
/** Answers within this walk (or twice the nearest one's) count as "near"; the rest stay a pan away. */
const FRAME_MIN_REACH_M = 400;

// Only buildings with a free room get a label: they are what the user walks to, and labelling
// more makes neighbouring labels collide on a dense campus.
const isProminent = (pin: FreeRoomsMapPin) => pin.group === "free";

function pinElement(pin: FreeRoomsMapPin, onSelect: (building: string) => void): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  el.setAttribute("aria-label", pin.label);
  el.title = pin.label;
  el.className = `free-rooms-pin free-rooms-pin--${pin.group}`;
  el.dataset.free = String(pin.free);
  if (isProminent(pin)) {
    const name = document.createElement("span");
    name.className = "free-rooms-pin__name";
    name.textContent = pin.name;
    el.appendChild(name);
    if (pin.free > 0) {
      const count = document.createElement("span");
      count.className = "free-rooms-pin__count";
      count.textContent = String(pin.free);
      el.appendChild(count);
    }
  }
  el.addEventListener("click", (e) => {
    // The map's own click handler would otherwise open the indoor room popup underneath.
    e.stopPropagation();
    onSelect(pin.building);
  });
  return el;
}

function originElement(label: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "free-rooms-origin";
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", label);
  return el;
}

/**
 * Draws the free-room building pins and the search origin on the browse map, and frames them.
 * The view is reframed only when the origin changes or the first results arrive: a refreshed
 * status every minute must not yank the map away from where the user panned it.
 */
export function useFreeRoomMarkers(
  map: ShallowRef<MapLibreMap | undefined>,
  source: () => FreeRoomMarkersSource | null,
  opts: {
    onSelect: (building: string) => void;
    /** Room the panel takes up over the map, so pins are never framed underneath it. */
    padding: () => MapInsets;
  }
): void {
  const markers = new Map<string, { marker: Marker; el: HTMLElement }>();
  let originMarker: Marker | undefined;
  let framedOrigin: string | null = null;

  function clear(): void {
    for (const { marker } of markers.values()) marker.remove();
    markers.clear();
    originMarker?.remove();
    originMarker = undefined;
  }

  function frame(target: MapLibreMap, pins: readonly FreeRoomsMapPin[], origin: LatLon): void {
    const answers = pins.filter((p) => p.group === "free" || p.group === "soon");
    // The nearest few answers, not all: one far-off building would zoom the whole campus out.
    const byDistance = (answers.length ? answers : pins)
      .map((pin) => ({ pin, d: distanceMeters(origin, pin) }))
      .sort((a, b) => a.d - b.d);
    const reach = Math.max(FRAME_MIN_REACH_M, 2 * (byDistance[0]?.d ?? 0));
    const focus = byDistance
      .filter(({ d }, i) => i === 0 || d <= reach)
      .slice(0, FRAME_NEAREST)
      .map(({ pin }) => pin);
    const bounds = new LngLatBounds([origin.lon, origin.lat], [origin.lon, origin.lat]);
    for (const pin of focus) bounds.extend([pin.lon, pin.lat]);
    // Labels extend sideways from their point, so leave more room left and right.
    const panel = opts.padding();
    target.fitBounds(bounds, {
      padding: {
        top: panel.top + 48,
        bottom: panel.bottom + 48,
        left: panel.left + 96,
        right: panel.right + 72,
      },
      maxZoom: 17,
      duration: 400,
    });
  }

  /**
   * Folds a label down to its count badge where it would cover a label already placed. Buildings
   * with more free rooms are placed first, so the most useful labels stay readable.
   */
  function declutter(): void {
    const labelled = [...markers.values()]
      .filter(({ el }) => el.classList.contains("free-rooms-pin--free"))
      .sort((a, b) => Number(b.el.dataset.free) - Number(a.el.dataset.free));
    for (const { el } of labelled)
      el.classList.remove("free-rooms-pin--folded", "free-rooms-pin--dot");
    const placed: DOMRect[] = [];
    const collides = (rect: DOMRect) =>
      placed.some(
        (p) =>
          rect.left < p.right && rect.right > p.left && rect.top < p.bottom && rect.bottom > p.top
      );
    // Full label, else just the count badge, else a plain dot: a pin never covers a busier one.
    for (const { el } of labelled) {
      if (!collides(el.getBoundingClientRect())) {
        placed.push(el.getBoundingClientRect());
        continue;
      }
      el.classList.add("free-rooms-pin--folded");
      if (collides(el.getBoundingClientRect())) el.classList.add("free-rooms-pin--dot");
      else placed.push(el.getBoundingClientRect());
    }
  }

  function applyHighlight(highlight: string | null): void {
    for (const [building, { el }] of markers) {
      el.classList.toggle("free-rooms-pin--active", building === highlight);
      el.style.zIndex = building === highlight ? "2" : "";
    }
  }

  watch(
    [map, () => source()?.pins, () => source()?.origin, () => source()?.originLabel],
    () => {
      const target = map.value;
      const s = source();
      clear();
      if (!(target && s?.origin)) {
        framedOrigin = null;
        return;
      }
      originMarker = new Marker({ element: originElement(s.originLabel) })
        .setLngLat([s.origin.lon, s.origin.lat])
        .addTo(target);
      // Context dots first, so labelled pins are drawn on top of them.
      const sorted = [...s.pins].sort((a, b) => Number(isProminent(a)) - Number(isProminent(b)));
      for (const pin of sorted) {
        const el = pinElement(pin, opts.onSelect);
        markers.set(pin.building, {
          marker: new Marker({ element: el }).setLngLat([pin.lon, pin.lat]).addTo(target),
          el,
        });
      }
      applyHighlight(s.highlight);
      declutter();
      const originKey = `${s.origin.lat},${s.origin.lon}`;
      if (s.pins.length && framedOrigin !== originKey) {
        framedOrigin = originKey;
        frame(target, s.pins, s.origin);
      }
    },
    { immediate: true }
  );
  // Re-run after every pan and zoom: labels that collide far out may fit side by side closer in.
  watch(
    map,
    (target, previous) => {
      previous?.off("moveend", declutter);
      target?.on("moveend", declutter);
    },
    { immediate: true }
  );
  watch(
    () => source()?.highlight ?? null,
    (highlight) => applyHighlight(highlight)
  );
  onBeforeUnmount(() => {
    map.value?.off("moveend", declutter);
    clear();
  });
}
