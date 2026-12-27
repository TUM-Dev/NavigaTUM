/** Which end of the route a place fills; doubles as the `/navigate` query parameter. */
export type RouteEndpoint = "from" | "to";

export interface RoutePlace {
  /** An entity id, or a {@link coordinateId} for a place without one. */
  readonly id: string;
  /** Shown in the search field of the endpoint. */
  readonly label: string;
}

/** The `/navigate` id of a bare point. Six decimals are about 10 cm, finer than a tap. */
export function coordinateId(lat: number, lng: number): string {
  return `coord:${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/**
 * Un-localized `/navigate` path with one endpoint filled in, leaving the other for the user.
 * `comingFrom` is the entity page to offer a way back to; `/navigate` ignores types without a page.
 */
export function navigateHerePath(
  endpoint: RouteEndpoint,
  place: RoutePlace,
  comingFrom?: { readonly id: string; readonly type: string }
): string {
  const params = new URLSearchParams({ [endpoint]: place.id, [`q_${endpoint}`]: place.label });
  if (comingFrom) {
    params.set("coming_from", comingFrom.id);
    params.set("coming_from_type", comingFrom.type);
  }
  return `/navigate?${params}`;
}
