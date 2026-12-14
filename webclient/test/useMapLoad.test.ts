import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";

const pushError = vi.hoisted(() => vi.fn());
const loadBasemapStyle = vi.hoisted(() => vi.fn<() => Promise<StyleSpecification>>());
vi.mock("@grafana/faro-web-sdk", () => ({ faro: { api: { pushError } } }));
vi.mock("~/utils/map", () => ({ loadBasemapStyle }));

const { useMapLoad } = await import("../app/composables/useMapLoad");

const STYLE: StyleSpecification = { version: 8, sources: {}, layers: [] };
const STYLE_FAILURE = new Error("failed to load basemap style: 504 Gateway Timeout");

function fakeMap() {
  let onLoad = () => {};
  const map = {
    once: (_event: string, listener: () => void) => {
      onLoad = listener;
    },
  } as unknown as MapLibreMap;
  return { map, fireLoad: () => onLoad() };
}

function mount(container = document.createElement("div")) {
  const scope = effectScope();
  const { map, fireLoad } = fakeMap();
  const create = vi.fn(() => map);
  const mapLoad = scope.run(() => useMapLoad("details", ref(container), create));
  if (!mapLoad) throw new Error("the scope did not run");
  return { ...mapLoad, create, fireLoad, scope, container };
}

const flush = async () => {
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve));
};

describe("useMapLoad", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({ focus: vi.fn() }) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    loadBasemapStyle.mockResolvedValue(STYLE);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    pushError.mockClear();
    loadBasemapStyle.mockReset();
  });

  it("is loading until the map has loaded", async () => {
    const { status } = mount();
    await flush();

    expect(status.value).toBe("loading");
  });

  it("is ready once the map has loaded", async () => {
    const { status, fireLoad } = mount();
    await flush();
    fireLoad();

    expect(status.value).toBe("ready");
  });

  it("fails when the style cannot be loaded", async () => {
    loadBasemapStyle.mockRejectedValue(STYLE_FAILURE);
    const { status } = mount();
    await flush();

    expect(status.value).toBe("failed");
  });

  it("fails when the map cannot be built", async () => {
    const { status, create } = mount();
    create.mockImplementation(() => {
      throw STYLE_FAILURE;
    });
    await flush();

    expect(status.value).toBe("failed");
  });

  it("reports a failure with the name of the map", async () => {
    loadBasemapStyle.mockRejectedValue(STYLE_FAILURE);
    mount();
    await flush();

    expect(pushError).toHaveBeenCalledWith(STYLE_FAILURE, { context: { map: "details" } });
  });

  it("logs a failure, which is the only trace where no reports are sent", async () => {
    loadBasemapStyle.mockRejectedValue(STYLE_FAILURE);
    mount();
    await flush();

    expect(console.error).toHaveBeenCalledWith(STYLE_FAILURE);
  });

  it("does not build a map for a component that is gone", async () => {
    const { create, scope } = mount();
    scope.stop();
    await flush();

    expect(create).not.toHaveBeenCalled();
  });

  it("does not report a failure for a component that is gone", async () => {
    loadBasemapStyle.mockRejectedValue(STYLE_FAILURE);
    const { scope } = mount();
    scope.stop();
    await flush();

    expect(pushError).not.toHaveBeenCalled();
  });

  it("loads the map again on retry", async () => {
    loadBasemapStyle.mockRejectedValueOnce(STYLE_FAILURE);
    const { retry, create } = mount();
    await flush();
    retry();
    await flush();

    expect(create).toHaveBeenCalledOnce();
  });

  it("moves the focus to the map on retry", async () => {
    loadBasemapStyle.mockRejectedValueOnce(STYLE_FAILURE);
    const { retry, container } = mount();
    await flush();
    retry();

    expect(container.focus).toHaveBeenCalledOnce();
  });
});
