import { useDocumentVisibility, useIntervalFn } from "@vueuse/core";
import { fetchBuildings } from "~/composables/freeRooms";
import { useIrisSnapshot } from "~/composables/irisSnapshot";
import type { LatLon } from "~/utils/freeRooms";
import type { IrisRoom } from "~/utils/iris";
import {
  type BuildingInfo,
  type NearbyLearningRoom,
  nearbyLearningRooms,
} from "~/utils/irisNearby";

// Iris recomputes room status roughly once a minute; the page is glanced at, not watched, so a
// slower poll keeps the (slow, ~5 s) roster request off the critical path.
const POLL_INTERVAL_MS = 120_000;

/**
 * Live Studentische Vertretung IRIS learning rooms near `origin`, plus a lookup of the live
 * status of any room by its `ARCH@BUILDING` name.
 *
 * Loads independently of the TUMonline schedules and degrades silently: if Iris is slow or down,
 * the rest of the page is unaffected and the section simply does not appear.
 */
export function useNearbyLearningRooms(origin: MaybeRefOrGetter<LatLon | null>) {
  const runtimeConfig = useRuntimeConfig();
  const snapshot = useIrisSnapshot();
  const buildings = shallowRef<ReadonlyMap<string, BuildingInfo>>(new Map());
  // True until the first roster request settles, so the section can show a placeholder.
  const loading = ref(true);
  // Alias → canonical NavigaTUM path, `null` once looked up and unmatched.
  const paths = ref<Record<string, string | null>>({});

  async function refresh() {
    const rooms = await snapshot.refresh();
    if (rooms) {
      const ids = [...new Set(rooms.map((r) => r.buildingId))];
      buildings.value = await fetchBuildings(runtimeConfig.public.apiURL, ids);
    }
    loading.value = false;
  }

  if (import.meta.client) {
    void refresh();
    const visibility = useDocumentVisibility();
    useIntervalFn(() => {
      if (visibility.value === "visible") void refresh();
    }, POLL_INTERVAL_MS);
  }

  const nearby = computed<NearbyLearningRoom[]>(() => {
    const o = toValue(origin);
    return o ? nearbyLearningRooms(snapshot.rooms.value, buildings.value, o) : [];
  });

  const byArchName = computed(
    () => new Map<string, IrisRoom>(snapshot.rooms.value.map((r) => [r.archName, r]))
  );

  /** Resolves the NavigaTUM page of the given rooms; rooms without one link to Iris instead. */
  async function resolvePaths(archNames: readonly string[]) {
    await Promise.all(
      archNames
        .filter((a) => !(a in paths.value))
        .map(async (archName) => {
          try {
            const res = await fetch(
              `${runtimeConfig.public.apiURL}/api/locations/${encodeURIComponent(archName)}`,
              { credentials: "omit" }
            );
            if (res.status === 404) {
              paths.value = { ...paths.value, [archName]: null };
              return;
            }
            if (!res.ok) return;
            const body = (await res.json()) as { id?: string; redirect_url?: string | null };
            paths.value = {
              ...paths.value,
              [archName]: body.redirect_url ?? (body.id ? `/room/${body.id}` : null),
            };
          } catch {
            // Transient; the row keeps its Iris link and a later call can retry.
          }
        })
    );
  }

  return {
    nearby,
    byArchName,
    loading,
    failed: snapshot.failed,
    paths,
    resolvePaths,
  };
}
