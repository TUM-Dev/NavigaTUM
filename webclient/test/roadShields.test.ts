import { describe, expect, it } from "vitest";
import {
  layoutRoadShields,
  parseRoadRefs,
  parseRoadShieldImageId,
  type RoadShield,
} from "../app/utils/roadShields";

describe("parseRoadRefs", () => {
  // StVO Zeichen 405 and 401 carry only the number, so the prefix must not end up on the shield.
  it("shows only the number for Autobahnen and Bundesstraßen", () => {
    expect(parseRoadRefs("A 9", "motorway")).toEqual([{ network: "autobahn", label: "9" }]);
    expect(parseRoadRefs("A 99", "motorway")).toEqual([{ network: "autobahn", label: "99" }]);
    expect(parseRoadRefs("B 471", "primary")).toEqual([{ network: "bundesstrasse", label: "471" }]);
  });

  it("keeps the letter suffix of a number", () => {
    // Munich's Mittlerer Ring.
    expect(parseRoadRefs("B 2R", "primary")).toEqual([{ network: "bundesstrasse", label: "2R" }]);
    expect(parseRoadRefs("B 2 R", "primary")).toEqual([{ network: "bundesstrasse", label: "2R" }]);
  });

  it("accepts refs tagged without the space", () => {
    expect(parseRoadRefs("A9", "motorway")).toEqual([{ network: "autobahn", label: "9" }]);
  });

  // Landkreis Augsburg's county code is `A`, so its Kreisstraßen read like an Autobahn.
  it("takes `A` for an Autobahn only on motorways and trunk roads", () => {
    expect(parseRoadRefs("A 96", "trunk")).toEqual([{ network: "autobahn", label: "96" }]);
    expect(parseRoadRefs("A 12", "secondary")).toEqual([{ network: "other", label: "A 12" }]);
    expect(parseRoadRefs("A 12", "")).toEqual([{ network: "other", label: "A 12" }]);
  });

  // Bundesstraßen are built to every standard, up to motorways such as parts of the Mittlerer Ring.
  it("takes `B` for a Bundesstraße on any kind of road", () => {
    expect(parseRoadRefs("B 2", "motorway")).toEqual([{ network: "bundesstrasse", label: "2" }]);
  });

  // StVO Zeichen 410 keeps the prefix.
  it("keeps the prefix on Europastraßen", () => {
    expect(parseRoadRefs("E 45", "motorway")).toEqual([
      { network: "europastrasse", label: "E 45" },
    ]);
  });

  it("keeps the full ref of roads without a numbered sign", () => {
    expect(parseRoadRefs("St 2350", "secondary")).toEqual([{ network: "other", label: "St 2350" }]);
    expect(parseRoadRefs("M 13", "secondary")).toEqual([{ network: "other", label: "M 13" }]);
    expect(parseRoadRefs("L 1140", "secondary")).toEqual([{ network: "other", label: "L 1140" }]);
  });

  // Prefixes that merely start with a network's letter must not be taken for it.
  it("does not mistake county prefixes for a network", () => {
    expect(parseRoadRefs("AÖ 5", "motorway")).toEqual([{ network: "other", label: "AÖ 5" }]);
    expect(parseRoadRefs("BGL 2", "primary")).toEqual([{ network: "other", label: "BGL 2" }]);
    expect(parseRoadRefs("ED 5", "primary")).toEqual([{ network: "other", label: "ED 5" }]);
  });

  // The tiles join a way's refs with a newline; OSM tags them `;`-separated.
  it("gives each ref of a road its own shield", () => {
    const expected: RoadShield[] = [
      { network: "autobahn", label: "9" },
      { network: "europastrasse", label: "E 45" },
    ];
    expect(parseRoadRefs("A 9\nE 45", "motorway")).toEqual(expected);
    expect(parseRoadRefs("A 9;E 45", "motorway")).toEqual(expected);
    expect(parseRoadRefs(" A 9 ; ;E 45 ", "motorway")).toEqual(expected);
  });

  it("gives no shield for an empty ref", () => {
    expect(parseRoadRefs("", "motorway")).toEqual([]);
    expect(parseRoadRefs("\n;", "motorway")).toEqual([]);
  });
});

describe("parseRoadShieldImageId", () => {
  // The id the style builds: `road-shield:<kind>:<ref>`.
  it("reads the kind and the ref", () => {
    expect(parseRoadShieldImageId("road-shield:motorway:A 9")).toEqual([
      { network: "autobahn", label: "9" },
    ]);
    expect(parseRoadShieldImageId("road-shield:secondary:A 12")).toEqual([
      { network: "other", label: "A 12" },
    ]);
  });

  // A ref may itself contain a colon; only the first one separates the kind.
  it("splits at the first colon only", () => {
    expect(parseRoadShieldImageId("road-shield:primary:X:1")).toEqual([
      { network: "other", label: "X:1" },
    ]);
  });

  it("leaves the basemap's other images alone", () => {
    expect(parseRoadShieldImageId("bus-munich")).toBeUndefined();
    expect(parseRoadShieldImageId("road-shield:A 9")).toBeUndefined();
  });
});

describe("layoutRoadShields", () => {
  const sixPxPerChar = (label: string) => label.length * 6;

  it("fits each shield to its label", () => {
    const layout = layoutRoadShields([{ network: "other", label: "St 2350" }], sixPxPerChar);
    expect(layout.shields[0]?.width).toBe(7 * 6 + 2 * 3);
    expect(layout.width).toBe(layout.shields[0]?.width);
  });

  it("keeps short shields from getting narrower than the sign", () => {
    const layout = layoutRoadShields([{ network: "autobahn", label: "9" }], sixPxPerChar);
    expect(layout.shields[0]?.width).toBe(24);
  });

  it("places several shields side by side", () => {
    const layout = layoutRoadShields(
      [
        { network: "autobahn", label: "99" },
        { network: "europastrasse", label: "E 45" },
      ],
      sixPxPerChar
    );
    const [first, second] = layout.shields;
    expect(first?.x).toBe(0);
    expect(second?.x).toBe((first?.width ?? 0) + 2);
    expect(layout.width).toBe((second?.x ?? 0) + (second?.width ?? 0));
  });

  it("is empty without shields", () => {
    expect(layoutRoadShields([], sixPxPerChar).width).toBe(0);
  });
});
