import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";

const pushError = vi.hoisted(() => vi.fn());
vi.mock("@grafana/faro-web-sdk", () => ({ faro: { api: { pushError } } }));

const { useMapLoad } = await import("../app/composables/useMapLoad");

const failing = () =>
  Promise.reject(new Error("failed to load basemap style: 504 Gateway Timeout"));

describe("useMapLoad", () => {
  afterEach(() => pushError.mockClear());

  it("is loading until the map says it is ready", async () => {
    const { status, load } = useMapLoad("details", ref(), async () => {});
    await load();

    expect(status.value).toBe("loading");
  });

  it("is ready once the map says so", async () => {
    const { status, load } = useMapLoad("details", ref(), async (ready) => ready());
    await load();

    expect(status.value).toBe("ready");
  });

  it("fails when the map cannot be set up", async () => {
    const { status, load } = useMapLoad("details", ref(), failing);
    await load();

    expect(status.value).toBe("failed");
  });

  it("reports a failure with the name of the map", async () => {
    const { load } = useMapLoad("details", ref(), failing);
    await load();

    expect(pushError).toHaveBeenCalledWith(
      new Error("failed to load basemap style: 504 Gateway Timeout"),
      { context: { map: "details" } }
    );
  });

  it("reports a map that keeps failing only once", async () => {
    const { load } = useMapLoad("details", ref(), failing);
    await load();
    await load();

    expect(pushError).toHaveBeenCalledTimes(1);
  });

  it("loads again on retry", async () => {
    const init = vi.fn<(ready: () => void) => Promise<void>>().mockRejectedValueOnce(new Error());
    init.mockImplementationOnce((ready) => Promise.resolve(ready()));
    const { status, load, retry } = useMapLoad("details", ref(), init);
    await load();
    retry();
    await vi.waitFor(() => expect(status.value).toBe("ready"));
  });

  it("moves the focus to the map on retry", () => {
    const focus = vi.fn();
    const { retry } = useMapLoad("details", ref({ focus } as unknown as HTMLElement), failing);
    retry();

    expect(focus).toHaveBeenCalledOnce();
  });
});
