import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { calendarEventEndLabel } from "../app/utils/datetime";

// Pin the zone so the rendered times are deterministic regardless of where the suite runs.
const original = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Europe/Berlin";
});
afterAll(() => {
  process.env.TZ = original;
});

describe("calendarEventEndLabel", () => {
  // #3424: FullCalendar nulls `end` for zero-duration events (e.g. "2331.EG.113"),
  // and the template used to call `.toLocaleTimeString` on it directly, crashing the calendar.
  it("returns an empty string when end is null", () => {
    expect(calendarEventEndLabel(null)).toBe("");
  });

  it("renders a ` - HH:MM` suffix for a real end", () => {
    expect(calendarEventEndLabel(new Date("2026-07-06T08:00:00Z"))).toBe(" - 10:00");
  });
});
