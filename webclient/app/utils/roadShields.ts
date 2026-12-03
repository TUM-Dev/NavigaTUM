import type { Map as MapLibreMap } from "maplibre-gl";
import { addMissingImageResolver } from "./mapImageResolvers";

/**
 * Prefix of the basemap's road shield `icon-image`, followed by `<kind>:<ref>` of the street.
 * See the `poi_label_street_shields` layer in `map/martin/styles/navigatum-basemap.json`.
 */
export const ROAD_SHIELD_IMAGE_PREFIX = "road-shield:";

// Landkreis Augsburg's Kreisstraßen are tagged like `A 12` too, so `A` means Autobahn only on these.
const AUTOBAHN_KINDS: ReadonlySet<string> = new Set(["motorway", "trunk"]);

export type RoadNetwork = "autobahn" | "bundesstrasse" | "europastrasse" | "other";

export interface RoadShield {
  readonly network: RoadNetwork;
  /** The text on the shield, which is only the number for Autobahnen and Bundesstraßen. */
  readonly label: string;
}

export interface RoadShieldLayout {
  /** In CSS pixels. */
  readonly width: number;
  readonly height: number;
  readonly shields: readonly {
    readonly shield: RoadShield;
    readonly x: number;
    readonly width: number;
  }[];
}

// Only German refs are told apart. Everything else (Staats-, Landes-, and Kreisstraßen such as
// `St 2350`, `L 1140`, or `M 13`) has no numbered sign, so it keeps its full ref on a neutral shield.
const NUMBERED_NETWORKS: readonly (readonly [RoadNetwork, RegExp, (number: string) => string])[] = [
  // StVO Zeichen 405 and 401 show only the number, such as `9` for `A 9` and `2R` for `B 2R`.
  ["autobahn", /^A\s*(\d+\s?[A-Za-z]?)$/, (number) => number],
  ["bundesstrasse", /^B\s*(\d+\s?[A-Za-z]?)$/, (number) => number],
  // StVO Zeichen 410 keeps the prefix.
  ["europastrasse", /^E\s*(\d+)$/, (number) => `E ${number}`],
];
const REF_SEPARATOR = /[\n;]/;
const WHITESPACE = /\s/g;

/**
 * Splits a street's `ref` (one ref per line, or `;`-separated as tagged in OSM) into shields.
 * `kind` is the street's `kind` in the tiles, such as `motorway`.
 */
export function parseRoadRefs(ref: string, kind: string): RoadShield[] {
  return ref
    .split(REF_SEPARATOR)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => classifyRoadRef(part, kind));
}

function classifyRoadRef(ref: string, kind: string): RoadShield {
  for (const [network, pattern, label] of NUMBERED_NETWORKS) {
    if (network === "autobahn" && !AUTOBAHN_KINDS.has(kind)) continue;
    const match = pattern.exec(ref);
    if (match?.[1]) return { network, label: label(match[1].replace(WHITESPACE, "")) };
  }
  return { network: "other", label: ref };
}

/** Reads `<kind>:<ref>` back from a road shield image id, or `undefined` for other images. */
export function parseRoadShieldImageId(id: string): RoadShield[] | undefined {
  if (!id.startsWith(ROAD_SHIELD_IMAGE_PREFIX)) return undefined;
  const rest = id.slice(ROAD_SHIELD_IMAGE_PREFIX.length);
  const separator = rest.indexOf(":");
  if (separator < 0) return undefined;
  return parseRoadRefs(rest.slice(separator + 1), rest.slice(0, separator));
}

const SHIELD_HEIGHT = 16;
const FONT_SIZE = 11;
const GAP = 2;
// The Autobahn hexagon narrows towards its ends, so its text needs more room at the sides.
const PADDING_X: Record<RoadNetwork, number> = {
  autobahn: 6,
  bundesstrasse: 4,
  europastrasse: 4,
  other: 3,
};
const MIN_WIDTH: Record<RoadNetwork, number> = {
  autobahn: 24,
  bundesstrasse: 20,
  europastrasse: 20,
  other: 16,
};

/** Places the shields side by side, each as wide as its label needs. */
export function layoutRoadShields(
  shields: readonly RoadShield[],
  measureText: (label: string) => number
): RoadShieldLayout {
  let x = 0;
  const placed = shields.map((shield) => {
    const textWidth = Math.ceil(measureText(shield.label));
    const width = Math.max(MIN_WIDTH[shield.network], textWidth + 2 * PADDING_X[shield.network]);
    const slot = { shield, x, width };
    x += width + GAP;
    return slot;
  });
  return { width: Math.max(0, x - GAP), height: SHIELD_HEIGHT, shields: placed };
}

// Colours taken from the StVO sign renders on Wikimedia Commons.
const AUTOBAHN_BLUE = "#154889";
const BUNDESSTRASSE_YELLOW = "#f0ca00";
const EUROPASTRASSE_GREEN = "#008754";
const FONT = `600 ${FONT_SIZE}px ui-sans-serif, system-ui, sans-serif`;

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawShield(
  ctx: CanvasRenderingContext2D,
  shield: RoadShield,
  x: number,
  w: number,
  h: number
) {
  let textColor: string;
  switch (shield.network) {
    case "autobahn": {
      // A blue hexagon, pointed at the top and bottom centre, on a white plate.
      ctx.fillStyle = "#ffffff";
      roundedRect(ctx, x, 0, w, h, 2.5);
      ctx.fill();
      const inset = 1.2;
      const left = x + inset;
      const right = x + w - inset;
      const top = inset;
      const bottom = h - inset;
      const rise = (bottom - top) * 0.14;
      const centre = x + w / 2;
      ctx.fillStyle = AUTOBAHN_BLUE;
      ctx.beginPath();
      ctx.moveTo(left, top + rise);
      ctx.lineTo(centre, top);
      ctx.lineTo(right, top + rise);
      ctx.lineTo(right, bottom - rise);
      ctx.lineTo(centre, bottom);
      ctx.lineTo(left, bottom - rise);
      ctx.closePath();
      ctx.fill();
      textColor = "#ffffff";
      break;
    }
    case "bundesstrasse":
      ctx.fillStyle = BUNDESSTRASSE_YELLOW;
      roundedRect(ctx, x, 0, w, h, 3);
      ctx.fill();
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 1.2;
      roundedRect(ctx, x + 1.6, 1.6, w - 3.2, h - 3.2, 2);
      ctx.stroke();
      textColor = "#000000";
      break;
    case "europastrasse":
      ctx.fillStyle = EUROPASTRASSE_GREEN;
      roundedRect(ctx, x, 0, w, h, 3);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1;
      roundedRect(ctx, x + 1.5, 1.5, w - 3, h - 3, 2);
      ctx.stroke();
      textColor = "#ffffff";
      break;
    case "other":
      ctx.fillStyle = "#ffffff";
      roundedRect(ctx, x + 0.5, 0.5, w - 1, h - 1, 2.5);
      ctx.fill();
      ctx.strokeStyle = "#52525b";
      ctx.lineWidth = 1;
      ctx.stroke();
      textColor = "#27272a";
      break;
  }
  ctx.fillStyle = textColor;
  ctx.fillText(shield.label, x + w / 2, h / 2 + 0.5);
}

let canvas: HTMLCanvasElement | undefined;

function renderRoadShields(
  shields: readonly RoadShield[],
  pixelRatio: number
): ImageData | undefined {
  canvas ??= document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || shields.length === 0) return undefined;
  ctx.font = FONT;
  const layout = layoutRoadShields(shields, (label) => ctx.measureText(label).width);
  canvas.width = Math.ceil(layout.width * pixelRatio);
  canvas.height = Math.ceil(layout.height * pixelRatio);
  // Resizing the canvas resets its state.
  ctx.scale(pixelRatio, pixelRatio);
  ctx.font = FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const { shield, x, width } of layout.shields)
    drawShield(ctx, shield, x, width, layout.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * Draws the basemap's road shields on demand, like OpenStreetMap Americana does, but with the
 * German signs. Server-side renders of the style have no such hook and leave the shields out.
 */
export function addRoadShields(map: MapLibreMap): void {
  addMissingImageResolver(map, ROAD_SHIELD_IMAGE_PREFIX, (id) => {
    const shields = parseRoadShieldImageId(id);
    if (!shields || map.hasImage(id)) return;
    const pixelRatio = window.devicePixelRatio || 1;
    const image = renderRoadShields(shields, pixelRatio);
    if (image) map.addImage(id, image, { pixelRatio });
  });
}
