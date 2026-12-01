import { describe, expect, it } from "vitest";
import type { IrisRoom } from "../app/utils/iris";
import {
  groupByBuilding,
  isAvailable,
  learningRoomRank,
  nearbyLearningRooms,
} from "../app/utils/irisNearby";

// Tests are written DAMP: each one names the rooms and buildings it uses, so it reads on its own.

/** An IRIS learning room; `occupancy` is the Wi-Fi-counted share in use, for `WAAS` rooms. */
function learningRoom(
  name: string,
  buildingId: string,
  status: string,
  occupancy?: number
): IrisRoom {
  return {
    archName: `${name}@${buildingId}`,
    name,
    code: name,
    buildingId,
    status,
    bookedBy: null,
    bookedUntil: null,
    occupancy: occupancy === undefined ? null : { percent: occupancy, color: "#5cb85c" },
  };
}

// The student stands at the Stammgelände campus centre.
const stammgelaendeCentre = { lat: 48.149, lon: 11.5675 };

describe("learningRoomRank", () => {
  it("prefers free rooms, then emptier sensor rooms, then unknown, then booked", () => {
    const fromBestToWorst = [
      learningRoom("Free", "0201", "frei"),
      learningRoom("Nearly empty", "0201", "WAAS", 0.1),
      learningRoom("Nearly full", "0201", "WAAS", 0.9),
      learningRoom("Unknown", "0201", "unbekannt"),
      learningRoom("Booked", "0201", "belegt"),
    ];

    const ranks = fromBestToWorst.map(learningRoomRank);

    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it("treats a sensor room without a reading like a full one", () => {
    expect(learningRoomRank(learningRoom("No reading", "0201", "WAAS"))).toBe(2);
  });
});

describe("nearbyLearningRooms", () => {
  it("keeps rooms within walking distance and drops the ones in Garching", () => {
    const buildings = new Map([
      ["0201", { lat: 48.15, lon: 11.5675, name: "StudiTUM Innenstadt" }],
      ["5532", { lat: 48.2654, lon: 11.6715, name: "StudiTUM Garching" }],
    ]);
    const rooms = [
      learningRoom("Innenstadt room", "0201", "frei"),
      learningRoom("Garching room", "5532", "frei"),
    ];

    const nearby = nearbyLearningRooms(rooms, buildings, stammgelaendeCentre);

    expect(nearby.map((r) => r.name)).toEqual(["Innenstadt room"]);
    expect(nearby[0]?.buildingName).toBe("StudiTUM Innenstadt");
  });

  it("drops rooms whose building position is unknown", () => {
    const rooms = [learningRoom("Somewhere", "9999", "frei")];

    expect(nearbyLearningRooms(rooms, new Map(), stammgelaendeCentre)).toEqual([]);
  });

  it("lists a free room further away before a booked room next door", () => {
    const buildings = new Map([
      ["next-door", { lat: 48.15, lon: 11.5675, name: "Next door" }],
      ["five-minutes", { lat: 48.154, lon: 11.5675, name: "Five minutes away" }],
    ]);
    const rooms = [
      learningRoom("Booked next door", "next-door", "belegt"),
      learningRoom("Free five minutes away", "five-minutes", "frei"),
      learningRoom("Free next door", "next-door", "frei"),
    ];

    const nearby = nearbyLearningRooms(rooms, buildings, stammgelaendeCentre);

    expect(nearby.map((r) => r.name)).toEqual([
      "Free next door",
      "Free five minutes away",
      "Booked next door",
    ]);
  });
});

describe("isAvailable", () => {
  it("counts a free room as available", () => {
    expect(isAvailable(learningRoom("Free", "0201", "frei"))).toBe(true);
  });

  it("counts a sensor room as available only while it is less than half full", () => {
    expect(isAvailable(learningRoom("A third full", "0201", "WAAS", 0.3))).toBe(true);
    expect(isAvailable(learningRoom("Half full", "0201", "WAAS", 0.5))).toBe(false);
    expect(isAvailable(learningRoom("No reading", "0201", "WAAS"))).toBe(false);
  });

  it("does not count booked or unknown rooms as available", () => {
    expect(isAvailable(learningRoom("Booked", "0201", "belegt"))).toBe(false);
    expect(isAvailable(learningRoom("Unknown", "0201", "unbekannt"))).toBe(false);
  });
});

describe("groupByBuilding", () => {
  it("puts a building with space before a closer building without any", () => {
    const buildings = new Map([
      ["next-door", { lat: 48.15, lon: 11.5675, name: "Next door" }],
      ["five-minutes", { lat: 48.154, lon: 11.5675, name: "Five minutes away" }],
    ]);
    const rooms = [
      learningRoom("Booked next door", "next-door", "belegt"),
      learningRoom("Free", "five-minutes", "frei"),
      learningRoom("A fifth full", "five-minutes", "WAAS", 0.2),
      learningRoom("Nearly full", "five-minutes", "WAAS", 0.9),
    ];

    const grouped = groupByBuilding(nearbyLearningRooms(rooms, buildings, stammgelaendeCentre));

    expect(grouped.map((b) => [b.buildingName, b.available, b.rooms.length])).toEqual([
      ["Five minutes away", 2, 3],
      ["Next door", 0, 1],
    ]);
  });

  it("lists each building's best room first", () => {
    const buildings = new Map([["0201", { lat: 48.15, lon: 11.5675, name: "StudiTUM" }]]);
    const rooms = [
      learningRoom("Nearly full", "0201", "WAAS", 0.9),
      learningRoom("Free", "0201", "frei"),
    ];

    const [studitum] = groupByBuilding(nearbyLearningRooms(rooms, buildings, stammgelaendeCentre));

    expect(studitum?.rooms[0]?.name).toBe("Free");
  });

  it("orders buildings that both have space by distance", () => {
    const buildings = new Map([
      ["next-door", { lat: 48.15, lon: 11.5675, name: "Next door" }],
      ["five-minutes", { lat: 48.154, lon: 11.5675, name: "Five minutes away" }],
    ]);
    const rooms = [
      learningRoom("Free five minutes away", "five-minutes", "frei"),
      learningRoom("Free next door", "next-door", "frei"),
    ];

    const grouped = groupByBuilding(nearbyLearningRooms(rooms, buildings, stammgelaendeCentre));

    expect(grouped.map((b) => b.buildingName)).toEqual(["Next door", "Five minutes away"]);
  });
});
