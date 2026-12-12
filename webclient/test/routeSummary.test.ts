import { describe, expect, it } from "vitest";
import { createI18n } from "vue-i18n";
import { routeDistance, routeDuration, routeMeters } from "../app/utils/routeSummary";

const { t } = createI18n({
  legacy: false,
  locale: "en",
  messages: {
    en: {
      minutes: "instant | one minute | {count} minutes",
      seconds: "instant | one second | {count} seconds",
      meters: "here | one meter | {count} meters",
      kilometers: "{0} kilometers",
    },
  },
}).global;

describe("vue-i18n plurals", () => {
  it("throw for a fractional count below two", () => {
    expect(() => t("seconds", 1.5)).toThrow(expect.objectContaining({ code: 24 }));
  });
});

describe("routeDuration", () => {
  it.each([
    [0.4, "instant"],
    [1, "one second"],
    [1.5, "2 seconds"],
    [45.283, "45 seconds"],
    [59.6, "one minute"],
    [60, "one minute"],
    [61, "2 minutes"],
  ])("formats %s s as %s", (seconds, expected) => {
    expect(routeDuration(t, seconds)).toBe(expected);
  });
});

describe("routeDistance", () => {
  it.each([
    [0.4, "here"],
    [1.4, "one meter"],
    [7.000000000000001, "7 meters"],
    [999.6, "1.0 kilometers"],
    [1234.5, "1.2 kilometers"],
  ])("formats %s m as %s", (meters, expected) => {
    expect(routeDistance(t, meters)).toBe(expected);
  });
});

describe("routeMeters", () => {
  it.each([
    [1.4, "one meter"],
    [1234.5, "1235 meters"],
  ])("formats %s m as %s", (meters, expected) => {
    expect(routeMeters(t, meters)).toBe(expected);
  });
});
