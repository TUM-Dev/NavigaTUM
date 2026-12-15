import { afterEach, describe, expect, it, vi } from "vitest";
import type { components } from "../app/api_types";
import { browseMapUrl, floorLevels, zoomForLocationType } from "../app/utils/map";

describe("zoomForLocationType", () => {
  it("frames buildings and rooms tighter than container types", () => {
    expect(zoomForLocationType("building")).toBe(17);
    expect(zoomForLocationType("room")).toBe(18);
    for (const type of ["site", "campus", "poi", undefined] as const) {
      expect(zoomForLocationType(type)).toBe(16);
    }
  });
});

describe("browseMapUrl", () => {
  it("builds the MapLibre hash with the type-appropriate zoom", () => {
    expect(browseMapUrl({ lat: 48.266921, lon: 11.670099 }, "building")).toBe(
      "/map#17/48.26692/11.67010"
    );
  });

  it("frames sites at the container zoom", () => {
    expect(browseMapUrl({ lat: 48.1, lon: 11.5 }, "site")).toBe("/map#16/48.10000/11.50000");
  });
});

describe("floorLevels", () => {
  const floor = (level: number | null): components["schemas"]["FloorResponse"] => ({
    id: 1,
    floor: "1",
    name: "1. Obergeschoss",
    tumonline: "01",
    type: "upper",
    level,
  });

  it("keeps the ground floor and mezzanine levels", () => {
    expect(floorLevels([floor(0), floor(0.5)])).toEqual([0, 0.5]);
  });

  it("skips floors no mapped room is on", () => {
    expect(floorLevels([floor(null), floor(2)])).toEqual([2]);
  });

  it("has no levels without floors", () => {
    expect(floorLevels(undefined)).toEqual([]);
  });
});

describe("loadBasemapStyle", () => {
  const STYLE = { version: 8, sources: { indoor: { type: "vector", url: "x" } }, layers: [] };

  async function freshLoadBasemapStyle() {
    vi.resetModules();
    return (await import("../app/utils/map")).loadBasemapStyle;
  }

  function serve(...bodies: (() => Response)[]) {
    const fetch = vi.fn<() => Promise<Response>>();
    for (const body of bodies) fetch.mockImplementationOnce(() => Promise.resolve(body()));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("marks vector sources as MLT", async () => {
    serve(() => Response.json(STYLE));
    const loadBasemapStyle = await freshLoadBasemapStyle();

    expect((await loadBasemapStyle()).sources.indoor).toEqual({
      type: "vector",
      url: "x",
      encoding: "mlt",
    });
  });

  it("fetches the style once for every map", async () => {
    const fetch = serve(() => Response.json(STYLE));
    const loadBasemapStyle = await freshLoadBasemapStyle();
    await loadBasemapStyle();
    await loadBasemapStyle();

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("hands every map its own copy, which MapLibre may mutate", async () => {
    serve(() => Response.json(STYLE));
    const loadBasemapStyle = await freshLoadBasemapStyle();
    const first = await loadBasemapStyle();
    delete first.sources.indoor;

    expect(Object.keys((await loadBasemapStyle()).sources)).toEqual(["indoor"]);
  });

  it("names the style when the network fails, keeping the original error", async () => {
    const offline = new TypeError("Failed to fetch");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(offline))
    );
    const loadBasemapStyle = await freshLoadBasemapStyle();

    await expect(loadBasemapStyle()).rejects.toMatchObject({
      message: "failed to load basemap style: TypeError: Failed to fetch",
      cause: offline,
    });
  });

  it("names the status of a failed response", async () => {
    serve(() => new Response("", { status: 504, statusText: "Gateway Timeout" }));
    const loadBasemapStyle = await freshLoadBasemapStyle();

    await expect(loadBasemapStyle()).rejects.toThrow(
      "failed to load basemap style: 504 Gateway Timeout"
    );
  });

  it("names the style when the response is not JSON", async () => {
    serve(() => new Response("<html>"));
    const loadBasemapStyle = await freshLoadBasemapStyle();

    await expect(loadBasemapStyle()).rejects.toThrow("failed to load basemap style: SyntaxError");
  });

  it("names the style when the response is JSON but not a style", async () => {
    serve(() => Response.json({}));
    const loadBasemapStyle = await freshLoadBasemapStyle();

    await expect(loadBasemapStyle()).rejects.toThrow(
      'failed to load basemap style: missing required property "version"'
    );
  });

  it("rejects a style whose layers are not a list", async () => {
    serve(() => Response.json({ version: 8, sources: {}, layers: {} }));
    const loadBasemapStyle = await freshLoadBasemapStyle();

    await expect(loadBasemapStyle()).rejects.toThrow(
      "failed to load basemap style: layers: array expected, object found"
    );
  });

  it("rejects a style MapLibre would not load, such as one with an unknown layer type", async () => {
    serve(() => Response.json({ version: 8, sources: {}, layers: [{ id: "x", type: "nope" }] }));
    const loadBasemapStyle = await freshLoadBasemapStyle();

    await expect(loadBasemapStyle()).rejects.toThrow("layers[0].type: expected one of [fill, line");
  });

  it("gives up on a request that hangs for 10 seconds", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, { signal }: RequestInit) =>
          new Promise((_resolve, reject) =>
            signal?.addEventListener("abort", () => reject(signal.reason))
          )
      )
    );
    const loadBasemapStyle = await freshLoadBasemapStyle();
    const pending = loadBasemapStyle();
    const rejection = expect(pending).rejects.toThrow(
      "failed to load basemap style: TimeoutError: signal timed out"
    );

    await vi.advanceTimersByTimeAsync(10_000);

    await rejection;
  });

  it("fetches again after a response that was not JSON", async () => {
    serve(
      () => new Response("<html>"),
      () => Response.json(STYLE)
    );
    const loadBasemapStyle = await freshLoadBasemapStyle();
    await loadBasemapStyle().catch(() => {});

    await expect(loadBasemapStyle()).resolves.toMatchObject({ version: 8 });
  });

  it("fetches again after a style MapLibre would not load", async () => {
    serve(
      () => Response.json({ version: 8, sources: {}, layers: [{ id: "x", type: "nope" }] }),
      () => Response.json(STYLE)
    );
    const loadBasemapStyle = await freshLoadBasemapStyle();
    await loadBasemapStyle().catch(() => {});

    await expect(loadBasemapStyle()).resolves.toMatchObject({ version: 8 });
  });

  it("fetches again after a response that was not a style", async () => {
    serve(
      () => Response.json({}),
      () => Response.json(STYLE)
    );
    const loadBasemapStyle = await freshLoadBasemapStyle();
    await loadBasemapStyle().catch(() => {});

    await expect(loadBasemapStyle()).resolves.toMatchObject({ version: 8 });
  });
});
