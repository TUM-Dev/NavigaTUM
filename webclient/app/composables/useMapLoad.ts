import { faro } from "@grafana/faro-web-sdk";
import { type Ref, readonly, ref } from "vue";

export type MapLoadStatus = "loading" | "failed" | "ready";

export interface MapLoad {
  readonly status: Readonly<Ref<MapLoadStatus>>;
  load(): Promise<void>;
  retry(): void;
}

/**
 * Tracks a map from `init` until `init`'s `ready` callback fires. The first failure is reported
 * under `name`, so the reports say which map failed and a user retrying does not add more.
 */
export function useMapLoad(
  name: string,
  container: Readonly<Ref<HTMLElement | undefined>>,
  init: (ready: () => void) => Promise<void>
): MapLoad {
  const status = ref<MapLoadStatus>("loading");
  let reported = false;

  async function load(): Promise<void> {
    status.value = "loading";
    try {
      await init(() => {
        status.value = "ready";
      });
    } catch (error) {
      status.value = "failed";
      if (reported) return;
      reported = true;
      faro.api.pushError(error instanceof Error ? error : new Error(String(error)), {
        context: { map: name },
      });
    }
  }

  function retry(): void {
    container.value?.focus();
    void load();
  }

  return { status: readonly(status), load, retry };
}
