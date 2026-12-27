import type { MapGeoJSONFeature, Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shallowRef, toValue } from "vue";

vi.mock("maplibre-gl", () => ({
  Popup: class {
    setLngLat = () => this;
    setDOMContent = () => this;
    addTo = () => this;
    on = () => this;
    remove = () => this;
    getElement = () => ({});
  },
}));

const { ROOM_LAYER, useIndoorRoomPopup } = await import("../app/composables/useIndoorRoomPopup");

const ROOM = { layer: { id: ROOM_LAYER }, properties: { ref_tum: "5606.EG.036" } };
const UNTAGGED_ROOM = { layer: { id: ROOM_LAYER }, properties: {} };

type Listener = (event: unknown) => void;

function mount(features: readonly object[] = []) {
  const listeners = new Map<string, Listener>();
  const map = {
    on: (type: string, listener: Listener) => listeners.set(type, listener),
    getLayer: () => ({}),
    queryRenderedFeatures: () => features as MapGeoJSONFeature[],
  } as unknown as MapLibreMap;
  const popup = useIndoorRoomPopup(map, { getZoom: () => 18, getLevel: () => 0 });
  map.on("click", popup.resolveRoomPopupFromClick);
  popup.attachContextMenu(map);

  const fire = (type: string) => {
    const preventDefault = vi.fn();
    listeners.get(type)?.({
      type,
      point: { x: 0, y: 0 },
      lngLat: { lat: 48.26, lng: 11.67 },
      originalEvent: { preventDefault },
    });
    return preventDefault;
  };
  return { fire, roomPopup: popup.roomPopup };
}

describe("useIndoorRoomPopup", () => {
  beforeEach(() => {
    vi.stubGlobal("shallowRef", shallowRef);
    vi.stubGlobal("toValue", toValue);
    vi.stubGlobal("document", { createElement: () => ({}) });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["click", "contextmenu"])("opens a tagged room on %s", (type) => {
    const { fire, roomPopup } = mount([ROOM]);
    fire(type);
    expect(roomPopup.value?.refTum).toBe("5606.EG.036");
  });

  it.each([
    ["the bare map", []],
    ["an untagged room", [UNTAGGED_ROOM]],
  ])("opens %s only on contextmenu, and a click closes it again", (_place, features) => {
    const { fire, roomPopup } = mount(features);
    fire("click");
    expect(roomPopup.value).toBeNull();

    fire("contextmenu");
    expect(roomPopup.value).toMatchObject({ refTum: null, lat: 48.26, lng: 11.67 });

    fire("click");
    expect(roomPopup.value).toBeNull();
  });

  it("suppresses the click that follows a long press, but not that of the next tap", () => {
    const { fire } = mount();
    fire("touchstart");
    fire("contextmenu");
    expect(fire("touchend")).toHaveBeenCalled();

    fire("touchstart");
    expect(fire("touchend")).not.toHaveBeenCalled();
  });

  it("does not suppress a tap that follows a right-click", () => {
    const { fire } = mount();
    fire("contextmenu");
    fire("touchstart");
    expect(fire("touchend")).not.toHaveBeenCalled();
  });
});
