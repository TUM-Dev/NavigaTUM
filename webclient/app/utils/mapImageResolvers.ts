import type { Map as MapLibreMap, MissingStyleImageResolver } from "maplibre-gl";

/** The part of a MapLibre map that the resolvers need, so tests can stand in for it. */
export type MissingImageResolverHost = Pick<MapLibreMap, "setMissingStyleImageResolver">;

// A map holds a single missing image resolver, so each feature that draws images on demand
// registers under its own id prefix, and one resolver per map hands each id to its owner.
const resolversByMap = new WeakMap<
  MissingImageResolverHost,
  Map<string, MissingStyleImageResolver>
>();

/**
 * Resolves the map's missing images whose id starts with `prefix`, such as `road-shield:`.
 * Unlike a `styleimagemissing` listener, an image added here reaches the tile that asked for it.
 * Returns a function that removes the resolver again.
 */
export function addMissingImageResolver(
  map: MissingImageResolverHost,
  prefix: string,
  resolver: MissingStyleImageResolver
): () => void {
  let resolvers = resolversByMap.get(map);
  if (!resolvers) {
    const byPrefix = new Map<string, MissingStyleImageResolver>();
    resolversByMap.set(map, byPrefix);
    map.setMissingStyleImageResolver((id) => {
      for (const [ownPrefix, ownResolver] of byPrefix) {
        if (id.startsWith(ownPrefix)) return ownResolver(id);
      }
    });
    resolvers = byPrefix;
  }
  const byPrefix = resolvers;
  byPrefix.set(prefix, resolver);
  return () => {
    // A later registration for the same prefix stays in place.
    if (byPrefix.get(prefix) === resolver) byPrefix.delete(prefix);
  };
}
