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
 * A failure is logged and reported under `name`, so the reports say which map failed.
 */
export function useMapLoad(
  name: MapName,
  container: Readonly<Ref<HTMLElement | undefined>>,
  create: (container: HTMLElement, style: StyleSpecification) => MapLibreMap
): MapLoad {
  const status = ref<MapLoadStatus>("loading");
  let disposed = false;
  onScopeDispose(() => {
    disposed = true;
  });

  function fail(error: unknown): void {
    status.value = "failed";
    console.error(error);
    faro.api.pushError(error instanceof Error ? error : new Error(String(error)), {
      context: { map: name },
    });
  }

  async function load(element: HTMLElement): Promise<void> {
    status.value = "loading";
    let style: StyleSpecification;
    try {
      style = await loadBasemapStyle();
    } catch (error) {
      if (!disposed) fail(error);
      return;
    }
    if (disposed) return;
    try {
      const map = create(element, style);
      map.once("load", () => {
        status.value = "ready";
      });
    } catch (error) {
      fail(error);
    }
  }

  let started = false;
  watch(
    container,
    (element) => {
      if (!element || started) return;
      started = true;
      void load(element);
    },
    { immediate: true, flush: "post" }
  );

  function retry(): void {
    const element = container.value;
    if (!element) return;
    element.focus();
    void load(element);
  }

  return { status: readonly(status), retry };
}
