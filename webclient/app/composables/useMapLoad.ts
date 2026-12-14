import { faro } from "@grafana/faro-web-sdk";
import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import { onScopeDispose, type Ref, readonly, ref, watch } from "vue";
import { loadBasemapStyle } from "~/utils/map";
import type { MapName } from "~/utils/qualityReports";

export type MapLoadStatus = "loading" | "failed" | "ready";

export interface MapLoad {
  readonly status: Readonly<Ref<MapLoadStatus>>;
  retry(): void;
}

/**
 * Builds a map with `create` once `container` is rendered, and tracks it until MapLibre's `load` event.
 * Owns the map: removes it when the container renders again and when the component unmounts.
 * A failure is logged and reported under `name`, so the reports say which map failed.
 */
export function useMapLoad(
  name: MapName,
  container: Readonly<Ref<HTMLElement | undefined>>,
  create: (container: HTMLElement, style: StyleSpecification) => MapLibreMap
): MapLoad {
  const status = ref<MapLoadStatus>("loading");
  // A newer load, for a re-rendered container or a retry, supersedes the one still in flight.
  let generation = 0;
  let loadedElement: HTMLElement | undefined;
  let map: MapLibreMap | undefined;
  let disposed = false;
  onScopeDispose(() => {
    disposed = true;
    map?.remove();
  });

  function fail(error: unknown): void {
    status.value = "failed";
    console.error(error);
    faro.api.pushError(error instanceof Error ? error : new Error(String(error)), {
      context: { map: name },
    });
  }

  async function load(element: HTMLElement): Promise<void> {
    const current = ++generation;
    status.value = "loading";
    let style: StyleSpecification;
    try {
      style = await loadBasemapStyle();
    } catch (error) {
      if (!disposed && current === generation) fail(error);
      return;
    }
    if (disposed || current !== generation) return;
    try {
      map = create(element, style);
      map.once("load", () => {
        if (current === generation) status.value = "ready";
      });
    } catch (error) {
      fail(error);
    }
  }

  // A container that renders again, as in a modal opened a second time, gets a map of its own.
  watch(
    container,
    (element) => {
      if (!element || element === loadedElement) return;
      map?.remove();
      map = undefined;
      loadedElement = element;
      void load(element);
    },
    { immediate: true, flush: "post" }
  );

  function retry(): void {
    const element = container.value;
    if (!element || status.value !== "failed") return;
    element.focus();
    void load(element);
  }

  return { status: readonly(status), retry };
}
