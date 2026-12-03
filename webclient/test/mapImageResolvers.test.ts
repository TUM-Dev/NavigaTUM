import type { MissingStyleImageResolver } from "maplibre-gl";
import { describe, expect, it } from "vitest";
import {
  addMissingImageResolver,
  type MissingImageResolverHost,
} from "../app/utils/mapImageResolvers";

function fakeMap() {
  const installs: (MissingStyleImageResolver | null)[] = [];
  const map: MissingImageResolverHost = {
    setMissingStyleImageResolver(resolver) {
      installs.push(resolver);
      return this as never;
    },
  };
  const resolve = async (id: string) => {
    const installed = installs.at(-1);
    if (installed) await installed(id);
  };
  return { map, installs, resolve };
}

describe("addMissingImageResolver", () => {
  // The road shields and the event photos share a map, and MapLibre keeps only one resolver.
  it("lets two features resolve images on the same map", async () => {
    const { map, installs, resolve } = fakeMap();
    const resolved: string[] = [];
    addMissingImageResolver(map, "road-shield:", (id) => {
      resolved.push(`shield ${id}`);
    });
    // The event photos load asynchronously, and MapLibre has to wait for them.
    addMissingImageResolver(map, "event-", async (id) => {
      await Promise.resolve();
      resolved.push(`event ${id}`);
    });
    await resolve("road-shield:motorway:A 9");
    await resolve("event-42");
    await resolve("bus-munich");
    expect(resolved).toEqual(["shield road-shield:motorway:A 9", "event event-42"]);
    expect(installs).toHaveLength(1);
  });

  // useEventMarkers removes its resolver when its map goes away, which must not take the shields along.
  it("removes only the resolver it returned the remover for", async () => {
    const { map, resolve } = fakeMap();
    const resolved: string[] = [];
    addMissingImageResolver(map, "road-shield:", (id) => {
      resolved.push(id);
    });
    const removeEvents = addMissingImageResolver(map, "event-", (id) => {
      resolved.push(id);
    });
    removeEvents();
    await resolve("event-42");
    await resolve("road-shield:primary:B 13");
    expect(resolved).toEqual(["road-shield:primary:B 13"]);
  });

  it("keeps a newer resolver for the same prefix when the older one is removed", async () => {
    const { map, resolve } = fakeMap();
    const resolved: string[] = [];
    const removeOld = addMissingImageResolver(map, "event-", () => {
      resolved.push("old");
    });
    addMissingImageResolver(map, "event-", () => {
      resolved.push("new");
    });
    removeOld();
    await resolve("event-1");
    expect(resolved).toEqual(["new"]);
  });

  it("keeps maps apart", async () => {
    const first = fakeMap();
    const second = fakeMap();
    const resolved: string[] = [];
    addMissingImageResolver(first.map, "event-", (id) => {
      resolved.push(id);
    });
    await second.resolve("event-1");
    expect(second.installs).toHaveLength(0);
    expect(resolved).toEqual([]);
  });
});
