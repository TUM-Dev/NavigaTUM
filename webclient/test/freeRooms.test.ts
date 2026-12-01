import { describe, expect, it } from "vitest";
import {
  ageOf,
  type BookingEvent,
  berlinDaysBetween,
  buildingIdOf,
  calendarWindowFor,
  computeAvailability,
  distanceMeters,
  formatClock,
  formatMeters,
  formatMinutes,
  isFreeFor,
  isFreeingSoon,
  isGenericRoomTitle,
  isNightInMunich,
  minutesUntilChange,
  opensLongEnough,
  parseLatLon,
  roomFigure,
  roomGroup,
  splitRoomName,
  splitRoomSubtext,
  tidyRoomTitle,
} from "../app/utils/freeRooms";

// Tests are written DAMP: every test spells out its own scenario in Munich wall-clock time, so it
// can be read on its own. The two builders below only remove timezone noise.

/** A wall-clock time in Munich on Tuesday, 1 December 2026 (CET, UTC+1), or on `day`. */
function munich(time: string, day = "2026-12-01"): Date {
  return new Date(`${day}T${time}:00+01:00`);
}

/** A TUMonline booking from `start` to `end`, Munich time, on 1 December 2026 unless given. */
function booking(start: string, end: string, title = "Lecture", day = "2026-12-01"): BookingEvent {
  return {
    start_at: munich(start, day).toISOString(),
    end_at: munich(end, day).toISOString(),
    title_de: title,
    title_en: title,
    entry_type: "lecture",
  };
}

describe("computeAvailability", () => {
  it("calls a room without any bookings free, with no end", () => {
    expect(computeAvailability([], munich("10:00"))).toEqual({
      kind: "free",
      until: null,
      next: null,
    });
  });

  it("calls a room free until its next booking starts", () => {
    const analysis = booking("12:00", "14:00", "Analysis 1");

    const availability = computeAvailability([analysis], munich("10:00"));

    expect(availability).toEqual({ kind: "free", until: munich("12:00"), next: analysis });
    expect(minutesUntilChange(availability, munich("10:00"))).toBe(120);
  });

  it("ignores bookings that are already over", () => {
    const morningLecture = booking("08:00", "09:00");

    expect(computeAvailability([morningLecture], munich("10:00")).kind).toBe("free");
  });

  it("calls a room busy at the start of a booking and free at its end", () => {
    const lecture = booking("10:00", "11:00");

    expect(computeAvailability([lecture], munich("10:00")).kind).toBe("busy");
    expect(computeAvailability([lecture], munich("11:00")).kind).toBe("free");
  });

  it("treats back-to-back and overlapping bookings as one busy block", () => {
    const bookings = [
      booking("10:00", "11:30", "Lecture A"),
      booking("11:30", "13:00", "Lecture B"),
      booking("12:30", "14:00", "Lecture C"),
    ];

    const availability = computeAvailability(bookings, munich("10:15"));

    expect(availability).toMatchObject({ kind: "busy", until: munich("14:00") });
  });

  it("treats a five-minute gap between bookings as no gap at all", () => {
    const bookings = [booking("10:00", "11:45"), booking("11:50", "13:00")];

    const availability = computeAvailability(bookings, munich("11:00"));

    expect(availability).toMatchObject({ kind: "busy", until: munich("13:00") });
  });

  it("keeps a half-hour gap between bookings free", () => {
    const bookings = [booking("10:00", "11:00"), booking("11:30", "13:00")];

    const availability = computeAvailability(bookings, munich("11:10"));

    expect(availability).toMatchObject({ kind: "free", until: munich("11:30") });
  });

  it("names the booking running right now, not the first one of the busy block", () => {
    const bookings = [
      booking("10:00", "11:00", "Lecture A"),
      booking("11:00", "12:00", "Lecture B"),
    ];

    const availability = computeAvailability(bookings, munich("11:15"));

    expect(availability.kind === "busy" && availability.current.title_en).toBe("Lecture B");
  });

  it("finds the next booking regardless of the order bookings arrive in", () => {
    const bookings = [booking("14:00", "15:00", "Late"), booking("12:00", "13:00", "Early")];

    const availability = computeAvailability(bookings, munich("10:00"));

    expect(availability.kind === "free" && availability.next?.title_en).toBe("Early");
  });

  it("ignores bookings with an unreadable start or no duration", () => {
    const unreadable = { ...booking("10:00", "11:00"), start_at: "not a date" };
    const zeroLength = booking("10:00", "10:00");

    expect(computeAvailability([unreadable, zeroLength], munich("10:00")).kind).toBe("free");
  });
});

describe("isFreeFor", () => {
  it("accepts a room that stays free at least as long as asked", () => {
    const at = munich("10:15");
    const availability = computeAvailability([booking("11:00", "12:00")], at);

    expect(isFreeFor(availability, at, 45)).toBe(true);
    expect(isFreeFor(availability, at, 60)).toBe(false);
  });

  it("accepts a room without any further bookings for any duration", () => {
    const at = munich("10:15");

    expect(isFreeFor(computeAvailability([], at), at, 600)).toBe(true);
  });
});

describe("isFreeingSoon", () => {
  it("matches a booked room whose booking ends within the threshold", () => {
    const at = munich("11:40");
    const availability = computeAvailability([booking("11:00", "12:00")], at);

    expect(isFreeingSoon(availability, at, 30)).toBe(true);
  });

  it("does not match a booked room whose booking runs longer than the threshold", () => {
    const at = munich("11:00");
    const availability = computeAvailability([booking("11:00", "12:00")], at);

    expect(isFreeingSoon(availability, at, 30)).toBe(false);
  });

  it("does not match a room that is already free", () => {
    const at = munich("10:00");
    const availability = computeAvailability([booking("11:00", "12:00")], at);

    expect(isFreeingSoon(availability, at, 30)).toBe(false);
  });
});

describe("opensLongEnough", () => {
  it("measures the free window that opens when the current booking ends", () => {
    // Booked until 12:00, booked again from 12:20: a 20-minute window.
    const bookings = [booking("11:00", "12:00"), booking("12:20", "13:00")];
    const availability = computeAvailability(bookings, munich("11:30"));

    expect(opensLongEnough(bookings, availability, 20)).toBe(true);
    expect(opensLongEnough(bookings, availability, 21)).toBe(false);
  });

  it("accepts a booked room with nothing booked after the current booking", () => {
    const bookings = [booking("11:00", "12:00")];
    const availability = computeAvailability(bookings, munich("11:30"));

    expect(opensLongEnough(bookings, availability, 600)).toBe(true);
  });

  it("accepts a room that is not booked right now", () => {
    const bookings = [booking("11:00", "12:00")];
    const availability = computeAvailability(bookings, munich("10:00"));

    expect(opensLongEnough(bookings, availability, 600)).toBe(true);
  });
});

describe("roomGroup", () => {
  it("files a room without a calendar under 'unscheduled'", () => {
    expect(roomGroup(null, null, munich("10:00"), 30, 30)).toBe("unscheduled");
  });

  it("files a room with a calendar but no bookings under 'unscheduled'", () => {
    const at = munich("10:00");

    expect(roomGroup([], computeAvailability([], at), at, 30, 30)).toBe("unscheduled");
  });

  it("files a room free for longer than the minimum under 'free'", () => {
    const bookings = [booking("11:00", "12:00")];
    const at = munich("10:00");

    expect(roomGroup(bookings, computeAvailability(bookings, at), at, 30, 30)).toBe("free");
  });

  it("files a room free for less than the minimum under 'later'", () => {
    // Free from 10:45, but booked from 11:00: only 15 minutes.
    const bookings = [booking("11:00", "12:00")];
    const at = munich("10:45");

    expect(roomGroup(bookings, computeAvailability(bookings, at), at, 30, 30)).toBe("later");
  });

  it("files a room whose booking ends within the threshold under 'soon'", () => {
    const bookings = [booking("11:00", "12:00")];
    const at = munich("11:40");

    expect(roomGroup(bookings, computeAvailability(bookings, at), at, 30, 30)).toBe("soon");
  });

  it("files a room booked for longer than the threshold under 'later'", () => {
    const bookings = [booking("11:00", "12:00")];
    const at = munich("11:10");

    expect(roomGroup(bookings, computeAvailability(bookings, at), at, 30, 30)).toBe("later");
  });

  it("does not call a room 'soon' if it is booked again shortly after", () => {
    // Frees at 12:00 but is booked again at 12:15: shorter than the 30-minute minimum.
    const bookings = [booking("11:00", "12:00"), booking("12:15", "13:00")];
    const at = munich("11:40");

    expect(roomGroup(bookings, computeAvailability(bookings, at), at, 30, 30)).toBe("later");
  });

  it("calls a room 'soon' if the window that opens is exactly the minimum", () => {
    const bookings = [booking("11:00", "12:00"), booking("12:30", "13:00")];
    const at = munich("11:40");

    expect(roomGroup(bookings, computeAvailability(bookings, at), at, 30, 30)).toBe("soon");
  });
});

describe("roomFigure", () => {
  it("separates a room without a calendar from a room without bookings", () => {
    const at = munich("14:00");

    expect(roomFigure(null, null, at, 30)).toEqual({ kind: "no_calendar" });
    expect(roomFigure([], computeAvailability([], at), at, 30)).toEqual({ kind: "unscheduled" });
  });

  it("shows a free span of two hours as a duration", () => {
    const bookings = [booking("16:00", "17:00")];
    const at = munich("14:00");

    expect(roomFigure(bookings, computeAvailability(bookings, at), at, 30)).toEqual({
      kind: "free_for",
      minutes: 120,
      until: munich("16:00"),
    });
  });

  it("shows a free span of seven hours as an end time on the same day", () => {
    const bookings = [booking("21:00", "22:00")];
    const at = munich("14:00");

    expect(roomFigure(bookings, computeAvailability(bookings, at), at, 30)).toMatchObject({
      kind: "free_until",
      days: 0,
    });
  });

  it("flags a free span that ends on the next day in Munich", () => {
    const tomorrowsLecture = booking("13:15", "14:00", "Lecture", "2026-12-02");
    const lateEvening = munich("23:30");

    expect(
      roomFigure(
        [tomorrowsLecture],
        computeAvailability([tomorrowsLecture], lateEvening),
        lateEvening,
        30
      )
    ).toMatchObject({ kind: "free_until", days: 1 });
  });

  it("calls a gap shorter than the minimum brief", () => {
    const bookings = [booking("14:20", "15:00")];
    const at = munich("14:00");

    expect(roomFigure(bookings, computeAvailability(bookings, at), at, 30)).toEqual({
      kind: "brief",
      minutes: 20,
      until: munich("14:20"),
    });
  });

  it("calls a room with no further bookings free for the rest of the day", () => {
    const bookings = [booking("09:00", "10:00")];
    const at = munich("14:00");

    expect(roomFigure(bookings, computeAvailability(bookings, at), at, 30)).toEqual({
      kind: "free_rest",
    });
  });

  it("counts down to the end of a booking with nothing after it", () => {
    const bookings = [booking("13:00", "14:30")];
    const at = munich("14:00");

    expect(roomFigure(bookings, computeAvailability(bookings, at), at, 30)).toEqual({
      kind: "free_in",
      minutes: 30,
      at: munich("14:30"),
      until: null,
    });
  });

  it("reports how long a room stays free once its booking ends", () => {
    const bookings = [booking("13:00", "14:30"), booking("15:45", "17:00")];
    const at = munich("14:00");

    expect(roomFigure(bookings, computeAvailability(bookings, at), at, 30)).toMatchObject({
      kind: "free_in",
      at: munich("14:30"),
      until: munich("15:45"),
    });
  });

  it("shows when a room frees up if the booking runs for many more hours", () => {
    const bookings = [booking("13:00", "19:30")];
    const at = munich("14:00");

    expect(roomFigure(bookings, computeAvailability(bookings, at), at, 30)).toMatchObject({
      kind: "free_from",
      days: 0,
    });
  });

  it("does not count down to a closing booking that runs until midnight", () => {
    // TUMonline closes rooms for the day with bookings like 14:00-23:59.
    const closedForTheDay = booking("14:00", "23:59", "Hörsaal steht nicht mehr zur Verfügung");
    const at = munich("14:30");

    expect(
      roomFigure([closedForTheDay], computeAvailability([closedForTheDay], at), at, 30)
    ).toEqual({ kind: "booked_rest" });
  });
});

describe("calendarWindowFor", () => {
  it("asks for the same window all afternoon, so the HTTP cache is hit", () => {
    expect(calendarWindowFor(munich("13:00"))).toEqual(calendarWindowFor(munich("18:59")));
  });

  it("moves the window at the six-hour boundary", () => {
    // Buckets are aligned to UTC: 19:00 in Munich is 18:00 UTC.
    expect(calendarWindowFor(munich("18:59"))).not.toEqual(calendarWindowFor(munich("19:00")));
  });

  it("reaches at least 18 hours back and 24 hours ahead", () => {
    for (const at of [munich("13:00"), munich("18:59")]) {
      const window = calendarWindowFor(at);
      expect(at.getTime() - Date.parse(window.start_after)).toBeGreaterThanOrEqual(18 * 3_600_000);
      expect(Date.parse(window.end_before) - at.getTime()).toBeGreaterThanOrEqual(24 * 3_600_000);
    }
  });
});

describe("Munich calendar helpers", () => {
  it("counts calendar days in Munich, not in UTC", () => {
    // 23:30 UTC on 30 November is already 00:30 on 1 December in Munich.
    const lateNovemberEveningUtc = new Date("2026-11-30T22:00:00Z");
    const afterMidnightInMunich = new Date("2026-11-30T23:30:00Z");

    expect(berlinDaysBetween(lateNovemberEveningUtc, afterMidnightInMunich)).toBe(1);
    expect(berlinDaysBetween(munich("09:00"), munich("21:00"))).toBe(0);
  });

  it("considers 22:00 to 07:00 Munich time night, in winter and summer", () => {
    expect(isNightInMunich(munich("00:56"))).toBe(true);
    expect(isNightInMunich(munich("07:00"))).toBe(false);
    expect(isNightInMunich(munich("21:59"))).toBe(false);
    expect(isNightInMunich(new Date("2026-06-30T22:00:00+02:00"))).toBe(true);
  });
});

describe("formatting", () => {
  it("formats durations compactly", () => {
    expect(formatMinutes(0)).toBe("0 min");
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(60)).toBe("1 h");
    expect(formatMinutes(80)).toBe("1 h 20 min");
  });

  it("shows clock times in Munich time regardless of the visitor's zone", () => {
    // 13:00 UTC is 14:00 CET in winter and 15:00 CEST in summer.
    expect(formatClock(new Date("2026-11-30T13:00:00Z"), "de")).toBe("14:00");
    expect(formatClock(new Date("2026-06-30T13:00:00Z"), "en")).toBe("15:00");
  });

  it("reports the data age in the coarsest sensible unit", () => {
    const now = munich("14:50");

    expect(ageOf(munich("14:45"), now)).toEqual({ n: 5, unit: "min" });
    expect(ageOf(munich("09:45"), now)).toEqual({ n: 5, unit: "h" });
    expect(ageOf(munich("14:50", "2026-11-28"), now)).toEqual({ n: 3, unit: "d" });
  });

  it("does not report a sync slightly ahead of the local clock as in the future", () => {
    expect(ageOf(munich("14:52"), munich("14:50"))).toEqual({ n: 0, unit: "min" });
  });

  it("rounds distances so they do not pretend to be precise", () => {
    expect(formatMeters(3, "en")).toBe("10 m");
    expect(formatMeters(347, "en")).toBe("350 m");
    expect(formatMeters(1240, "de")).toBe("1,2 km");
    expect(formatMeters(14_600, "en")).toBe("15 km");
  });
});

describe("geometry helpers", () => {
  it("measures Stammgelände to Garching as roughly 15 km", () => {
    const stammgelaende = { lat: 48.14903, lon: 11.56735 };
    const garching = { lat: 48.26538, lon: 11.67152 };

    const distance = distanceMeters(stammgelaende, garching);

    expect(distance).toBeGreaterThan(14_500);
    expect(distance).toBeLessThan(15_500);
  });

  it("measures no distance from a point to itself", () => {
    expect(distanceMeters({ lat: 48, lon: 11 }, { lat: 48, lon: 11 })).toBe(0);
  });

  it("takes the building from a room code", () => {
    expect(buildingIdOf("0506.01.601")).toBe("0506");
    expect(buildingIdOf("5304")).toBe("5304");
  });

  it("parses a 'lat,lon' pair", () => {
    expect(parseLatLon("48.1,11.5")).toEqual({ lat: 48.1, lon: 11.5 });
  });

  it("rejects anything that is not a 'lat,lon' pair", () => {
    expect(parseLatLon("nope")).toBeNull();
    expect(parseLatLon("48.1")).toBeNull();
  });
});

describe("isGenericRoomTitle", () => {
  it.each([
    "Hörsaal",
    "HS",
    "Seminarraum",
    "Hörsaal-eben",
    "Hörsaal C",
    "Hörsaal-D",
    "Kleiner Hörsaal",
    "Hör-/Lehrsaal eben",
  ])("needs the building to tell %j apart", (title) => {
    expect(isGenericRoomTitle(title)).toBe(true);
  });

  it.each([
    "Carl-von-Linde-Hörsaal",
    "Audimax, Werner-von-Siemens-Hörsaal",
    "Theresianum, 1601, Hörsaal eben",
    "Wilhelm-Nusselt-Hörsaal",
    "Friedrich von Thiersch Hörsaal",
  ])("recognises %j as a name on its own", (title) => {
    expect(isGenericRoomTitle(title)).toBe(false);
  });
});

describe("tidyRoomTitle", () => {
  it.each([
    ["Theresianum, 1601, Hörsaal eben, ohne exp. Bühne", "Theresianum, 1601, Hörsaal eben"],
    ["Theresianum, 0602, Hörsaal ansteigend, ohne exp. B", "Theresianum, 0602, Hörsaal ansteigend"],
    ["Hörsaal o. Exp.-Bühne", "Hörsaal"],
    ["Hör-/Lehrsaal eben o.Exp.Bühne", "Hör-/Lehrsaal eben"],
    ["Hörsaal m. Exp.-Bühne", "Hörsaal"],
    ["Hörsaal mit exp. Bühne", "Hörsaal"],
    ["Hörsaal-eben m.exp.-Bühne", "Hörsaal-eben"],
  ])("drops the experiment-stage note from %j", (input, expected) => {
    expect(tidyRoomTitle(input)).toBe(expected);
  });

  it("leaves titles without a stage note alone", () => {
    expect(tidyRoomTitle("Audimax, Werner-von-Siemens-Hörsaal")).toBe(
      "Audimax, Werner-von-Siemens-Hörsaal"
    );
    expect(tidyRoomTitle("Bühnenbildwerkstatt")).toBe("Bühnenbildwerkstatt");
  });

  it("keeps the original title if nothing else would remain", () => {
    expect(tidyRoomTitle("ohne exp. Bühne")).toBe("ohne exp. Bühne");
  });
});

describe("splitRoomName", () => {
  it("leads with the readable part and keeps the room code separately", () => {
    expect(splitRoomName("0506.01.601 (Theresianum, 1601, Hörsaal eben)", "0506.01.601")).toEqual({
      title: "Theresianum, 1601, Hörsaal eben",
      code: "0506.01.601",
    });
  });

  it("keeps parentheses that belong to the name", () => {
    expect(splitRoomName("5602.EG.001 (MI HS 1 (Bauer))", "5602.EG.001").title).toBe(
      "MI HS 1 (Bauer)"
    );
  });

  it("uses the full name when it does not start with the room code", () => {
    expect(splitRoomName("Some Room", "1234.EG.001")).toEqual({
      title: "Some Room",
      code: "1234.EG.001",
    });
  });

  it("does not repeat the code when the name is just the code", () => {
    expect(splitRoomName("1234.EG.001", "1234.EG.001")).toEqual({ title: "1234.EG.001", code: "" });
  });

  it("uses the full name when the parentheses are empty", () => {
    expect(splitRoomName("1234.EG.001 ()", "1234.EG.001").title).toBe("1234.EG.001 ()");
  });
});

describe("splitRoomSubtext", () => {
  it("turns the Stammgelände slug into its display name", () => {
    expect(splitRoomSubtext("stammgelände, Wienandsbau")).toEqual({
      building: "Wienandsbau",
      site: "Stammgelände",
    });
  });

  it("turns the Biederstein slug into its short display name", () => {
    expect(splitRoomSubtext("am-biederstein-mri-außenstelle, Bau 603").site).toBe("Biederstein");
  });

  it("title-cases an unknown site slug and keeps commas in the building name", () => {
    expect(splitRoomSubtext("some-new-site, Bau 1, Nord")).toEqual({
      building: "Bau 1, Nord",
      site: "Some New Site",
    });
  });

  it("treats a subtext without a site as just the building", () => {
    expect(splitRoomSubtext("Wienandsbau")).toEqual({ building: "Wienandsbau", site: "" });
  });
});
