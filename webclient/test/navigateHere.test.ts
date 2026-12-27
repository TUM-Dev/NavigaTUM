import { describe, expect, it } from "vitest";
import { coordinateId, navigateHerePath } from "../app/utils/navigateHere";

function queryOf(path: string): Record<string, string> {
  return Object.fromEntries(new URL(path, "https://nav.tum.de").searchParams);
}

describe("coordinateId", () => {
  it("puts the latitude first, as the route API expects", () => {
    expect(coordinateId(48.2624238, 11.6681858)).toBe("coord:48.262424,11.668186");
  });

  it("never falls back to exponent notation, which the route API would reject", () => {
    expect(coordinateId(0.0000001, -0.0000001)).toBe("coord:0.000000,-0.000000");
  });
});

describe("navigateHerePath", () => {
  const room = { id: "5606.EG.036", label: "5606.EG.036 (Büro)" };

  it.each(["from", "to"] as const)("fills only the %s endpoint", (endpoint) => {
    const path = navigateHerePath(endpoint, room);
    expect(path.startsWith("/navigate?")).toBe(true);
    expect(queryOf(path)).toEqual({ [endpoint]: room.id, [`q_${endpoint}`]: room.label });
  });

  it("keeps a label with URL syntax in one piece", () => {
    const label = "R&D #1 = 100% + more?";
    expect(queryOf(navigateHerePath("to", { id: "mi", label })).q_to).toBe(label);
  });

  it("carries the page to go back to", () => {
    const path = navigateHerePath("to", room, { id: "5606", type: "building" });
    expect(queryOf(path)).toMatchObject({ coming_from: "5606", coming_from_type: "building" });
  });
});
