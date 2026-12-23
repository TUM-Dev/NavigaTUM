// Mirrors the Rust validators in `server/src/routes/feedback/proposed_edits/addition/`.
// Adding a kind means appending one variant block and one `additionRegistry` row.

import type { DeepWritable } from "ts-essentials";
import { z } from "zod";
import type { components } from "~/api_types";

type BuildingKind = components["schemas"]["BuildingKind"];
// openapi-typescript marks everything readonly, but the builders below produce fresh literals destined for the writable EditRequest map.
export type Addition = DeepWritable<
  components["schemas"]["LimitedHashMap_String_Addition"][string]
>;

const MAX_NAME_LEN = 200;
const MAX_POI_KEY_LEN = 64;

const ROOM_KEY_RE = /^[A-Za-z0-9.-]+$/;
const ARCH_NAME_RE = /^[A-Za-z0-9._-]+@\d{4}$/;
const POI_KEY_RE = /^[a-z0-9][a-z0-9_-]*$/;
const BUILDING_PREFIX_RE = /^\d{4}$/;

const coordsSchema = z.object({
  lat: z.number(),
  lon: z.number(),
  picked: z.literal(true, { message: "error.coords_required" }),
});

export const roomKeySchema = z
  .string()
  .min(1, "error.id_required")
  .refine((k) => k.split(".").length === 3, "error.id_room_incomplete")
  .refine((k) => k.split(".").every((p) => p.length > 0), "error.id_room_incomplete")
  .refine((k) => ROOM_KEY_RE.test(k), "error.id_room_format");

export const archNameSchema = z
  .string()
  .min(1, "error.arch_name_required")
  .refine((s) => ARCH_NAME_RE.test(s), "error.arch_name_format");

export const poiKeySchema = z
  .string()
  .min(1, "error.id_required")
  .max(MAX_POI_KEY_LEN, "error.poi_key_too_long")
  .refine((k) => POI_KEY_RE.test(k), "error.poi_key_format");

export const buildingPrefixSchema = z
  .string()
  .refine((p) => BUILDING_PREFIX_RE.test(p), "error.building_prefix_format");

export interface LinkDraft {
  text_de: string;
  text_en: string;
  url: string;
}

export interface GenericPropDraft {
  name_de: string;
  name_en: string;
  text: string;
}

export interface CoordsDraft {
  lat: number;
  lon: number;
  picked: boolean;
}

// `id` and `coords` live on every variant so the modal can read them without narrowing.
interface DraftBase {
  id: string;
  coords: CoordsDraft;
}

function freshCoords(): CoordsDraft {
  return { lat: 0, lon: 0, picked: false };
}

export interface NoKindDraft extends DraftBase {
  kind: null;
}

export interface RoomDraft extends DraftBase {
  kind: "room";
  parent_id: string;
  parent_name: string;
  alt_name: string;
  arch_name: string;
  usage_id: number | null;
  floor_type: string;
  floor_level: string;
  seats: { sitting: number | null; standing: number | null; wheelchair: number | null };
  room_links: LinkDraft[];
}

function emptyRoom(): RoomDraft {
  return {
    kind: "room",
    id: "",
    parent_id: "",
    parent_name: "",
    coords: freshCoords(),
    alt_name: "",
    arch_name: "",
    usage_id: null,
    floor_type: "",
    floor_level: "",
    seats: { sitting: null, standing: null, wheelchair: null },
    room_links: [],
  };
}

const roomSchema = z.object({
  kind: z.literal("room"),
  id: roomKeySchema,
  parent_id: z.string().min(1, "error.parent_required"),
  alt_name: z.string().min(1, "error.name_required").max(MAX_NAME_LEN, "error.name_too_long"),
  arch_name: archNameSchema,
  usage_id: z.number({ message: "error.usage_required" }).int().nonnegative(),
  coords: coordsSchema,
});

function buildRoom(draft: RoomDraft): Addition {
  const seats =
    draft.seats.sitting !== null || draft.seats.standing !== null || draft.seats.wheelchair !== null
      ? {
          sitting: draft.seats.sitting,
          standing: draft.seats.standing,
          wheelchair: draft.seats.wheelchair,
        }
      : null;
  const links = draft.room_links.filter((l) => l.url.trim());
  // Schema guarantees `usage_id`; cast keeps the build signature non-nullable.
  return {
    kind: "room",
    parent_building_id: draft.parent_id,
    alt_name: draft.alt_name,
    arch_name: draft.arch_name,
    usage_id: draft.usage_id as number,
    coords: { lat: draft.coords.lat, lon: draft.coords.lon },
    seats,
    floor_type: draft.floor_type || null,
    floor_level: draft.floor_level || null,
    // Address is inherited from the parent building on the server.
    address: null,
    links: links.length > 0 ? links : undefined,
  } as Addition;
}

export interface BuildingDraft extends DraftBase {
  kind: "building";
  parent_id: string;
  parent_name: string;
  name: string;
  short_name: string;
  node_kind: BuildingKind | null;
  building_prefixes: string[];
  internal_id: string;
  visible_id: string;
}

function emptyBuilding(): BuildingDraft {
  return {
    kind: "building",
    id: "",
    parent_id: "",
    parent_name: "",
    coords: freshCoords(),
    name: "",
    short_name: "",
    node_kind: null,
    building_prefixes: [],
    internal_id: "",
    visible_id: "",
  };
}

const buildingSchema = z
  .object({
    kind: z.literal("building"),
    id: z.string().min(1, "error.id_required"),
    parent_id: z.string().min(1, "error.parent_required"),
    name: z.string().min(1, "error.name_required").max(MAX_NAME_LEN, "error.name_too_long"),
    node_kind: z.enum(["building", "joined_building", "area"], {
      message: "error.node_kind_required",
    }),
    building_prefixes: z.array(buildingPrefixSchema),
    coords: coordsSchema,
  })
  .superRefine((draft, ctx) => {
    const len = draft.building_prefixes.length;
    if (draft.node_kind === "building" && len !== 1) {
      ctx.addIssue({
        code: "custom",
        path: ["building_prefixes"],
        message: "error.building_needs_one_prefix",
      });
    }
    if (draft.node_kind === "joined_building" && len < 2) {
      ctx.addIssue({
        code: "custom",
        path: ["building_prefixes"],
        message: "error.joined_building_needs_multi_prefix",
      });
    }
  });

function buildBuilding(draft: BuildingDraft): Addition {
  // The schema guarantees `node_kind` is set.
  return {
    kind: "building",
    parent_id: draft.parent_id,
    name: draft.name,
    short_name: draft.short_name || null,
    node_kind: draft.node_kind as BuildingKind,
    building_prefixes: [...draft.building_prefixes],
    internal_id: draft.internal_id || null,
    visible_id: draft.visible_id || null,
    coords: { lat: draft.coords.lat, lon: draft.coords.lon },
  } as Addition;
}

export interface PoiDraft extends DraftBase {
  kind: "poi";
  parent_id: string;
  parent_name: string;
  name: string;
  usage_name: string;
  comment_de: string;
  comment_en: string;
  poi_links: LinkDraft[];
  generic_props: GenericPropDraft[];
}

function emptyPoi(): PoiDraft {
  return {
    kind: "poi",
    id: "",
    parent_id: "",
    parent_name: "",
    coords: freshCoords(),
    name: "",
    usage_name: "",
    comment_de: "",
    comment_en: "",
    poi_links: [],
    generic_props: [],
  };
}

const poiSchema = z.object({
  kind: z.literal("poi"),
  id: poiKeySchema,
  parent_id: z.string().min(1, "error.parent_required"),
  name: z.string().min(1, "error.name_required").max(MAX_NAME_LEN, "error.name_too_long"),
  usage_name: z.string().min(1, "error.usage_name_required"),
  coords: coordsSchema,
});

function buildPoi(draft: PoiDraft): Addition {
  const links = draft.poi_links
    .filter((l) => l.url.trim())
    .map((l) => ({ url: l.url, text: { de: l.text_de, en: l.text_en } }));
  const generic_props = draft.generic_props
    .filter((p) => p.name_de.trim() || p.name_en.trim() || p.text.trim())
    .map((p) => ({ name: { de: p.name_de, en: p.name_en }, text: p.text }));
  const comment =
    draft.comment_de.trim() || draft.comment_en.trim()
      ? { de: draft.comment_de, en: draft.comment_en }
      : null;
  return {
    kind: "poi",
    parent: draft.parent_id,
    name: draft.name,
    usage_name: draft.usage_name,
    coords: { lat: draft.coords.lat, lon: draft.coords.lon },
    comment,
    links: links.length > 0 ? links : undefined,
    generic_props: generic_props.length > 0 ? generic_props : undefined,
  } as Addition;
}

export type AdditionKind = "room" | "building" | "poi";
export type AdditionDraft = NoKindDraft | RoomDraft | BuildingDraft | PoiDraft;

interface AdditionRegistryEntry<K extends AdditionKind> {
  empty(): Extract<AdditionDraft, { kind: K }>;
  schema: z.ZodTypeAny;
  build(draft: Extract<AdditionDraft, { kind: K }>): Addition;
}

export const additionRegistry: { readonly [K in AdditionKind]: AdditionRegistryEntry<K> } = {
  room: { empty: emptyRoom, schema: roomSchema, build: buildRoom },
  building: { empty: emptyBuilding, schema: buildingSchema, build: buildBuilding },
  poi: { empty: emptyPoi, schema: poiSchema, build: buildPoi },
};

export function emptyAdditionDraft(): NoKindDraft {
  return { kind: null, id: "", coords: freshCoords() };
}

export type AdditionFieldErrors = Partial<Record<string, string>>;

export function validateAddition(draft: AdditionDraft): AdditionFieldErrors {
  if (draft.kind === null) return {};
  const result = additionRegistry[draft.kind].schema.safeParse(draft);
  if (result.success) return {};
  const errors: AdditionFieldErrors = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join(".") || "_";
    if (!errors[path]) errors[path] = issue.message;
  }
  return errors;
}

export function isAdditionValid(draft: AdditionDraft): boolean {
  if (draft.kind === null) return false;
  return additionRegistry[draft.kind].schema.safeParse(draft).success;
}

export function buildAddition(draft: AdditionDraft): Addition | null {
  if (draft.kind === null) return null;
  // TS can't narrow `draft` against the registry entry by the shared kind discriminant.
  return (additionRegistry[draft.kind].build as (d: AdditionDraft) => Addition)(draft);
}
