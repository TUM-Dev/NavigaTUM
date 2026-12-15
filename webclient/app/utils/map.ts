import type { Map as MapLibreMap, RequestTransformFunction, StyleSpecification } from "maplibre-gl";

import type { components } from "~/api_types";

type LocationType = components["schemas"]["LocationTypeResponse"];
type Floor = components["schemas"]["FloorResponse"];

// martin vector tiles (…/martin/<source>/<z>/<x>/<y>); skips TileJSON.
const MARTIN_VECTOR_TILE = /\/martin\/[^/]+\/\d+\/\d+\/\d+/;

// Asks martin for MLT instead of MVT. Needs the sources marked encoding:"mlt" (see loadBasemapStyle),
// or MapLibre feeds the MLT bytes to the MVT parser.
export const mltTransformRequest: RequestTransformFunction = (url) => {
  if (MARTIN_VECTOR_TILE.test(url))
    return { url, headers: { Accept: "application/vnd.maplibre-tile" } };
  return { url };
};

const BASEMAP_STYLE_URL = "https://nav.tum.de/martin/style/navigatum-basemap.json";
const BASEMAP_STYLE_TIMEOUT_MS = 10_000;

let basemapStyleText: Promise<string> | undefined;

// Keeps the text, not the parsed style, so every map parses its own copy to mutate.
async function fetchBasemapStyleText(): Promise<string> {
  // `AbortSignal.timeout` needs Safari 16; we still support 15.
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new DOMException("signal timed out", "TimeoutError")),
    BASEMAP_STYLE_TIMEOUT_MS
  );
  let response: Response;
  let text: string;
  let style: unknown;
  let validateStyleMin: typeof import("@maplibre/maplibre-gl-style-spec").validateStyleMin;
  try {
    // Loaded on demand: the validator is about 34 kB gzipped, and pages without a map need none of it.
    [validateStyleMin, response] = await Promise.all([
      import("@maplibre/maplibre-gl-style-spec").then((spec) => spec.validateStyleMin),
      fetch(BASEMAP_STYLE_URL, { signal: controller.signal }),
    ]);
    text = await response.text();
    if (response.ok) style = JSON.parse(text);
  } catch (error) {
    throw new Error(`failed to load basemap style: ${String(error)}`, { cause: error });
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok)
    throw new Error(`failed to load basemap style: ${response.status} ${response.statusText}`);
  // MapLibre never fires `load` for a style it rejects, so such a style would leave the map loading forever.
  const errors = validateStyleMin(style as StyleSpecification);
  if (errors.length > 0)
    throw new Error(`failed to load basemap style: ${errors.map((e) => e.message).join("; ")}`);
  return text;
}

// Defaults vector sources to encoding:"mlt" so MapLibre decodes the MLT mltTransformRequest asks for,
// leaving a source that already names its encoding, such as the MLT-stored basemap, untouched.
export async function loadBasemapStyle(): Promise<StyleSpecification> {
  if (!basemapStyleText) {
    const pending = fetchBasemapStyleText();
    // Drop a failed fetch so the next map retries instead of reusing the rejection.
    pending.catch(() => {
      if (basemapStyleText === pending) basemapStyleText = undefined;
    });
    basemapStyleText = pending;
  }
  const style: StyleSpecification = JSON.parse(await basemapStyleText);
  for (const source of Object.values(style.sources)) {
    if (source.type === "vector") source.encoding ??= "mlt";
  }
  return style;
}

// The basemap style fades the floors in just below this zoom, so from here on they are drawn in full.
const FLOORS_ZOOM = 17;

/** Zooms in to where the floors are drawn, so a floor picked while zoomed out does not show nothing. */
export function zoomToFloors(map: MapLibreMap): void {
  if (map.getZoom() < FLOORS_ZOOM) map.easeTo({ zoom: FLOORS_ZOOM, duration: 750 });
}

export function floorLevels(floors: readonly Floor[] | undefined): number[] {
  return floors?.flatMap((floor) => (floor.level == null ? [] : [floor.level])) ?? [];
}

/** Zoom level for framing a single location of the given type. */
export function zoomForLocationType(type: LocationType | undefined): number {
  if (type === "building") return 17;
  if (type === "room") return 18;
  return 16;
}

/** Deep link to the Browse map, framed via the MapLibre `#zoom/lat/lng` hash so `/map` needs no API call. */
export function browseMapUrl(
  coords: { readonly lat: number; readonly lon: number },
  type: LocationType | undefined
): string {
  return `/map#${zoomForLocationType(type)}/${coords.lat.toFixed(5)}/${coords.lon.toFixed(5)}`;
}
