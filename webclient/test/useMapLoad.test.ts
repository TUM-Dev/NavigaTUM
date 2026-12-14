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
  const remove = vi.fn();
  const map = {
    once: (_event: string, listener: () => void) => {
      onLoad = listener;
    },
    remove,
  } as unknown as MapLibreMap;
  return { map, remove, fireLoad: () => onLoad() };
}

function mount(element = document.createElement("div")) {
  const scope = effectScope();
  const maps: ReturnType<typeof fakeMap>[] = [];
  const create = vi.fn((_container: HTMLElement, _style: StyleSpecification) => {
    const fake = fakeMap();
    maps.push(fake);
    return fake.map;
  });
  const container = ref<HTMLElement | undefined>(element);
  const mapLoad = scope.run(() => useMapLoad("details", container, create));
  if (!mapLoad) throw new Error("the scope did not run");
  return {
    ...mapLoad,
    create,
    fireLoad: () => maps.at(-1)?.fireLoad(),
    maps,
    scope,
    container,
  };
}

const flush = async () => {
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve));
};

describe("useMapLoad", () => {
  beforeEach(() => {
    // Numbered, so two containers never compare equal.
    let elements = 0;
    vi.stubGlobal("document", { createElement: () => ({ id: `${++elements}`, focus: vi.fn() }) });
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

    expect(container.value?.focus).toHaveBeenCalledOnce();
  });

  it("ignores a retry while the map is still loading", async () => {
    const { retry, create } = mount();
    await flush();
    retry();
    await flush();

    expect(create).toHaveBeenCalledOnce();
  });

  it("ignores a retry once the map has loaded", async () => {
    const { retry, create, fireLoad } = mount();
    await flush();
    fireLoad();
    retry();
    await flush();

    expect(create).toHaveBeenCalledOnce();
  });

  it("builds a new map when the container renders again", async () => {
    const { create, container } = mount();
    await flush();
    const rerendered = document.createElement("div");
    container.value = rerendered;
    await flush();

    expect(create).toHaveBeenLastCalledWith(rerendered, STYLE);
  });

  it("removes the old map when the container renders again", async () => {
    const { maps, container } = mount();
    await flush();
    container.value = document.createElement("div");
    await flush();

    expect(maps[0]?.remove).toHaveBeenCalledOnce();
  });

  it("keeps the map while the container is gone", async () => {
    const { maps, container } = mount();
    await flush();
    container.value = undefined;
    await flush();

    expect(maps[0]?.remove).not.toHaveBeenCalled();
  });

  it("does not build a map in a container that rendered again while the style loaded", async () => {
    const { promise: style, resolve } = Promise.withResolvers<StyleSpecification>();
    loadBasemapStyle.mockReturnValue(style);
    const { create, container } = mount();
    const first = container.value;
    container.value = document.createElement("div");
    await flush();
    resolve(STYLE);
    await flush();

    expect(create).not.toHaveBeenCalledWith(first, STYLE);
  });

  it("removes the map when the component is gone", async () => {
    const { maps, scope } = mount();
    await flush();
    scope.stop();

    expect(maps[0]?.remove).toHaveBeenCalledOnce();
  });
});
