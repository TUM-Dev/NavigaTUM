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

let basemapStyleText: Promise<string> | undefined;

function fetchBasemapStyle(): Promise<string> {
  const pending = fetch("https://nav.tum.de/martin/style/navigatum-basemap.json").then(
    (response) => {
      if (!response.ok)
        throw new Error(`failed to load basemap style: ${response.status} ${response.statusText}`);
      return response.text();
    },
    (error: unknown) => {
      throw new Error(`failed to load basemap style: ${String(error)}`, { cause: error });
    }
  );
  // Drop a failed fetch so the next map retries instead of reusing the rejection.
  pending.catch(() => {
    if (basemapStyleText === pending) basemapStyleText = undefined;
  });
  return pending;
}

// Defaults vector sources to encoding:"mlt" so MapLibre decodes the MLT mltTransformRequest asks for,
// leaving a source that already names its encoding, such as the MLT-stored basemap, untouched.
// Fresh object per call (MapLibre mutates it).
export async function loadBasemapStyle(): Promise<StyleSpecification> {
  basemapStyleText ??= fetchBasemapStyle();
  const pending = basemapStyleText;
  const style: StyleSpecification = JSON.parse(await pending);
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
