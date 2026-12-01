// Ranking of Studentische Vertretung IRIS learning rooms for the free-rooms page.
//
// Pure (no Nuxt auto-imports, no network) so the ordering stays unit-testable; the fetch and
// polling live in `useNearbyLearningRooms`.
import { distanceMeters, type LatLon } from "~/utils/freeRooms";
import type { IrisRoom } from "~/utils/iris";

export interface BuildingInfo extends LatLon {
  name: string;
}

export interface NearbyLearningRoom extends IrisRoom {
  distance: number;
  buildingName: string;
}

// Beyond this a learning room is a trip, not a walk, and would crowd out closer lecture halls.
export const LEARNING_ROOM_RADIUS_M = 1500;

/**
 * How promising a room is to walk to: free first, then sensor-counted rooms by how empty they
 * are, then unknown, then booked. Lower is better.
 */
export function learningRoomRank(room: IrisRoom): number {
  switch (room.status) {
    case "frei":
      return 0;
    case "WAAS":
      // 1..2, so a 10 % full room beats a 90 % full one but both beat "unknown".
      return 1 + (room.occupancy?.percent ?? 1);
    case "belegt":
      return 4;
    default:
      return 3;
  }
}

export interface LearningBuilding {
  buildingId: string;
  buildingName: string;
  distance: number;
  /** Best first, as ranked by {@link learningRoomRank}. */
  rooms: NearbyLearningRoom[];
  /** Rooms that are free or, by Wi-Fi count, less than half full. */
  available: number;
}

// Below this Wi-Fi occupancy a room counts as available; Wi-Fi counts are too rough to be finer.
const AVAILABLE_BELOW = 0.5;

export function isAvailable(room: IrisRoom): boolean {
  if (room.status === "frei") return true;
  return room.status === "WAAS" && (room.occupancy?.percent ?? 1) < AVAILABLE_BELOW;
}

/**
 * Groups learning rooms by building: study rooms come in clusters (StudiTUM has a dozen), and a
 * student picks the building first and the room on arrival.
 */
export function groupByBuilding(rooms: readonly NearbyLearningRoom[]): LearningBuilding[] {
  const byId = new Map<string, LearningBuilding>();
  for (const room of rooms) {
    const building = byId.get(room.buildingId) ?? {
      buildingId: room.buildingId,
      buildingName: room.buildingName,
      distance: room.distance,
      rooms: [],
      available: 0,
    };
    building.rooms.push(room);
    if (isAvailable(room)) building.available += 1;
    byId.set(room.buildingId, building);
  }
  // `rooms` arrives best-first, so each building's first room is its best one.
  return [...byId.values()].sort(
    (a, b) =>
      Number(b.available > 0) - Number(a.available > 0) ||
      a.distance - b.distance ||
      b.available - a.available
  );
}

/** Learning rooms within walking range of `origin`, best first, then nearest first. */
export function nearbyLearningRooms(
  rooms: readonly IrisRoom[],
  buildings: ReadonlyMap<string, BuildingInfo>,
  origin: LatLon,
  radius = LEARNING_ROOM_RADIUS_M
): NearbyLearningRoom[] {
  const nearby: NearbyLearningRoom[] = [];
  for (const room of rooms) {
    const building = buildings.get(room.buildingId);
    if (!building) continue;
    const distance = distanceMeters(origin, building);
    if (distance > radius) continue;
    nearby.push({ ...room, distance, buildingName: building.name });
  }
  return nearby.sort(
    (a, b) => learningRoomRank(a) - learningRoomRank(b) || a.distance - b.distance
  );
}
