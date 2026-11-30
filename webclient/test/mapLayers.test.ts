import { describe, expect, it } from "vitest";
import {
  categoriesForQuery,
  categoryForEntity,
  EVENT_SOURCE_BY_WINDOW,
  EVENTS_WINDOWS,
  eventsExpiryFilter,
  FILTER_REGISTRY,
  type FilterDef,
  parseEventsWindow,
  parseFilters,
  parseLevel,
  parseWcsGender,
  parseWcsWheelchair,
  resolveActiveFilters,
  resolveEventsWindow,
  resolveLevel,
  serializeFilters,
  wcsAttributeConditions,
} from "../app/composables/mapLayers";

// A two-filter registry to exercise ordering, unknown-id rejection, and multi-select without
// depending on the shipped registry only carrying WCs.
const REGISTRY: readonly FilterDef[] = [
  {
    id: "wcs",
    kind: "indoor",
    labelKey: "filters.wcs",
    icon: "M0",
    indoorValues: ["toilet", "shower"],
    hintBelowZoom: 17,
    keywords: ["wc", "toilet"],
  },
  {
    id: "elevators",
    kind: "indoor",
    labelKey: "filters.elevators",
    icon: "M1",
    indoorValues: ["elevator"],
    hintBelowZoom: 17,
    keywords: ["elevator", "aufzug"],
  },
];

describe("parseFilters", () => {
  it("keeps known ids and drops unknown ones", () => {
    expect(parseFilters("wcs,bogus,elevators", REGISTRY)).toEqual(new Set(["wcs", "elevators"]));
  });

  it("trims whitespace and de-duplicates", () => {
    expect(parseFilters(" wcs , wcs ", REGISTRY)).toEqual(new Set(["wcs"]));
  });

  it("treats an empty, whitespace-only, or nullish value as no filters", () => {
    for (const input of ["", "   ", null, undefined]) {
      expect(parseFilters(input, REGISTRY)).toEqual(new Set());
    }
  });

  it("recognises the shipped WCs filter by default", () => {
    expect(parseFilters("wcs")).toEqual(new Set(["wcs"]));
  });
});

describe("serializeFilters", () => {
  it("emits ids in registry order regardless of input order", () => {
    expect(serializeFilters(["elevators", "wcs"], REGISTRY)).toBe("wcs,elevators");
  });

  it("round-trips through parseFilters", () => {
    const set = parseFilters("elevators,wcs", REGISTRY);
    expect(parseFilters(serializeFilters(set, REGISTRY), REGISTRY)).toEqual(set);
  });

  it("serialises nothing for an empty selection", () => {
    expect(serializeFilters([], REGISTRY)).toBe("");
  });
});

describe("resolveActiveFilters precedence (URL > localStorage > default)", () => {
  it("uses the URL when present, ignoring localStorage", () => {
    expect(
      resolveActiveFilters({ urlParam: "wcs", stored: "elevators", registry: REGISTRY })
    ).toEqual(new Set(["wcs"]));
  });

  it("honours an explicit empty URL value as none active, beating localStorage", () => {
    expect(resolveActiveFilters({ urlParam: "", stored: "wcs", registry: REGISTRY })).toEqual(
      new Set()
    );
  });

  it("falls back to localStorage when the URL is absent", () => {
    expect(
      resolveActiveFilters({ urlParam: null, stored: "elevators", registry: REGISTRY })
    ).toEqual(new Set(["elevators"]));
  });

  it("defaults to no filter active when neither URL nor localStorage is set", () => {
    expect(resolveActiveFilters({ urlParam: null, stored: null, registry: REGISTRY })).toEqual(
      new Set()
    );
    expect(resolveActiveFilters({})).toEqual(new Set());
  });
});

describe("the shipped registry", () => {
  it("highlights toilets and showers under the WCs filter", () => {
    const wcs = FILTER_REGISTRY.find((f) => f.id === "wcs");
    expect(wcs?.kind).toBe("indoor");
    expect(wcs?.kind === "indoor" && [...wcs.indoorValues]).toEqual(["toilet", "shower"]);
  });

  it("models events as a JS-managed overlay with no baked style layers", () => {
    const events = FILTER_REGISTRY.find((f) => f.id === "events");
    expect(events?.kind).toBe("events");
    expect(events && "styleLayers" in events).toBe(false);
  });

  it("lists free rooms last, so their room list expands below the other toggles", () => {
    expect(FILTER_REGISTRY.at(-1)?.id).toBe("free_rooms");
    expect(FILTER_REGISTRY.at(-1)?.kind).toBe("free_rooms");
  });

  it("models card validators as an overlay flipping the baked card-validators layer", () => {
    const validators = FILTER_REGISTRY.find((f) => f.id === "card_validator");
    expect(validators?.kind).toBe("overlay");
    expect(validators?.kind === "overlay" && [...validators.styleLayers]).toEqual([
      "card-validators",
    ]);
  });
});

describe("parseEventsWindow", () => {
  it("accepts the two known windows", () => {
    expect(parseEventsWindow("now")).toBe("now");
    expect(parseEventsWindow("2weeks")).toBe("2weeks");
  });

  it("rejects unknown, empty, and absent values", () => {
    for (const input of ["24h", "2week", "NOW", "", null, undefined]) {
      expect(parseEventsWindow(input)).toBeNull();
    }
  });
});

describe("resolveEventsWindow", () => {
  it("defaults to 'now' when the value is unusable", () => {
    expect(resolveEventsWindow(null)).toBe("now");
    expect(resolveEventsWindow("bogus")).toBe("now");
    expect(resolveEventsWindow("2weeks")).toBe("2weeks");
  });
});

describe("EVENT_SOURCE_BY_WINDOW", () => {
  it("maps every window onto a tile feed, now → active and 2weeks → upcoming", () => {
    expect(EVENT_SOURCE_BY_WINDOW.now).toBe("events_active");
    expect(EVENT_SOURCE_BY_WINDOW["2weeks"]).toBe("events_upcoming");
    // Every selectable window resolves to a feed, so the visibility toggle can never read undefined.
    for (const window of EVENTS_WINDOWS) {
      expect(EVENT_SOURCE_BY_WINDOW[window]).toBeTruthy();
    }
  });
});

describe("eventsExpiryFilter", () => {
  // 2026-06-11T12:00:00Z, chosen arbitrarily; the filter only depends on the passed-in clock.
  const NOW_MS = 1781179200_000;
  const NOW_S = 1781179200;

  it("retires events whose end has passed, coercing the property to a number", () => {
    expect(eventsExpiryFilter(NOW_MS)).toEqual([
      ">=",
      ["to-number", ["get", "ends_at_epoch"]],
      NOW_S,
    ]);
  });

  it("truncates sub-second clocks towards the past so boundary events stay visible", () => {
    const [, , boundary] = eventsExpiryFilter(NOW_MS + 999);
    expect(boundary).toBe(NOW_S);
  });

  // Guards the `to-number` wrapper: MLT decodes `ends_at_epoch` as a `bigint` that expressions
  // reject as a non-number and filter out, so dropping the wrapper hides every marker. Runtime
  // evaluation is covered out-of-band; this module stays maplibre-free (no style-spec under node).
  it("coerces the bigint-decoded property so the comparison does not reject it", () => {
    const [, operand] = eventsExpiryFilter(NOW_MS);
    expect(operand).toEqual(["to-number", ["get", "ends_at_epoch"]]);
  });
});

describe("parseWcsGender", () => {
  it("accepts the three known genders", () => {
    expect(parseWcsGender("male")).toBe("male");
    expect(parseWcsGender("female")).toBe("female");
    expect(parseWcsGender("unisex")).toBe("unisex");
  });

  it("rejects unknown, empty, and absent values", () => {
    for (const input of ["MALE", "diverse", "", null, undefined]) {
      expect(parseWcsGender(input)).toBeNull();
    }
  });
});

describe("parseWcsWheelchair", () => {
  it("enables only on the literal 'true'", () => {
    expect(parseWcsWheelchair("true")).toBe(true);
    for (const input of ["TRUE", "1", "yes", "false", "", null, undefined]) {
      expect(parseWcsWheelchair(input)).toBe(false);
    }
  });
});

describe("wcsAttributeConditions", () => {
  it("yields no condition when no attribute is selected, leaving the indoor dim unrefined", () => {
    expect(wcsAttributeConditions({ wheelchair: false, gender: null })).toEqual([]);
  });

  it("requires the wheelchair flag when accessibility is selected", () => {
    expect(wcsAttributeConditions({ wheelchair: true, gender: null })).toEqual([
      ["get", "is_wheelchair_toilet"],
    ]);
  });

  it("maps male and female onto their tile flag", () => {
    for (const [gender, flag] of [
      ["male", "is_male_toilet"],
      ["female", "is_female_toilet"],
    ] as const) {
      expect(wcsAttributeConditions({ wheelchair: false, gender })).toEqual([["get", flag]]);
    }
  });

  it("encodes the unisex selection as both male and female", () => {
    expect(wcsAttributeConditions({ wheelchair: false, gender: "unisex" })).toEqual([
      ["all", ["get", "is_male_toilet"], ["get", "is_female_toilet"]],
    ]);
  });

  it("requires every selected attribute when combined", () => {
    expect(wcsAttributeConditions({ wheelchair: true, gender: "female" })).toEqual([
      ["get", "is_wheelchair_toilet"],
      ["get", "is_female_toilet"],
    ]);
  });
});

describe("parseLevel", () => {
  it("parses known integer floors including negatives and ground", () => {
    expect(parseLevel("0")).toBe(0);
    expect(parseLevel("3")).toBe(3);
    expect(parseLevel("-1")).toBe(-1);
  });

  it("tolerates a trailing .0 from the tile-source convention", () => {
    expect(parseLevel("2.0")).toBe(2);
  });

  it("rejects out-of-range, fractional, non-numeric, and absent values", () => {
    for (const input of ["7", "-2", "1.5", "abc", "", "  ", null, undefined]) {
      expect(parseLevel(input)).toBeNull();
    }
  });
});

describe("resolveLevel", () => {
  it("returns the parsed floor when valid", () => {
    expect(resolveLevel("3")).toBe(3);
    expect(resolveLevel("-1")).toBe(-1);
  });

  it("defaults to the ground floor when the value is unusable", () => {
    for (const input of ["7", "abc", "", null, undefined]) {
      expect(resolveLevel(input)).toBe(0);
    }
  });
});

describe("categoriesForQuery", () => {
  it("fires on natural queries against the shipped registry", () => {
    for (const query of ["toilets", "Klo", "find toilet", "WC", "toliet", "nearest restroom"]) {
      expect(categoriesForQuery(query)).toEqual(["wcs"]);
    }
  });

  it("requires exact token equality, not substrings", () => {
    for (const query of ["GWC 101", "wcs-something", "toilettenpapier", "showering"]) {
      expect(categoriesForQuery(query)).toEqual([]);
    }
  });

  it("returns nothing for empty or whitespace-only queries", () => {
    expect(categoriesForQuery("")).toEqual([]);
    expect(categoriesForQuery("   ")).toEqual([]);
  });

  it("returns multiple matches in registry order regardless of token order", () => {
    expect(categoriesForQuery("veranstaltung toilette")).toEqual(["wcs", "events"]);
    expect(categoriesForQuery("toilette veranstaltung")).toEqual(["wcs", "events"]);
  });

  it("fires the free-rooms shortcut on free-room queries in both languages", () => {
    for (const query of ["freier raum", "free room", "Freie Räume", "lernraum", "Lernplätze"]) {
      expect(categoriesForQuery(query)).toEqual(["free_rooms"]);
    }
  });

  it("does not fire the free-rooms shortcut on plain room searches", () => {
    for (const query of ["raum", "room 101", "MW 0001", "Hörsaal"]) {
      expect(categoriesForQuery(query)).toEqual([]);
    }
  });

  it("fires the card-validators shortcut on validator queries", () => {
    for (const query of ["validierungsautomat", "Validator", "tumcard", "studierendenausweis"]) {
      expect(categoriesForQuery(query)).toEqual(["card_validator"]);
    }
  });
});

describe("categoryForEntity", () => {
  it("maps sanitary usage names to the WCs Category in both locales", () => {
    for (const name of [
      "WC",
      "WC Herren",
      "WC Men",
      "WC Damen",
      "WC Women",
      "WC Barrierefrei",
      "WC Barrier-free",
      "WC Vorraum",
      "WC Anteroom",
      "WC-Damen",
      "Dusche",
      "Shower",
    ]) {
      expect(categoryForEntity({ type: "room", type_common_name: name })).toBe("wcs");
    }
  });

  it("accepts poi-typed entities as Category members", () => {
    expect(categoryForEntity({ type: "poi", type_common_name: "Dusche" })).toBe("wcs");
  });

  it("maps non-sanitary usages to no Category", () => {
    for (const name of ["Büro", "Office", "Seminarraum", "Validierungsautomat", "Waschraum"]) {
      expect(categoryForEntity({ type: "room", type_common_name: name })).toBeNull();
    }
  });

  it("rejects usage names that merely contain a sanitary term", () => {
    for (const name of ["WCetera", "Vorraum WC", "Duschen", "Showers"]) {
      expect(categoryForEntity({ type: "room", type_common_name: name })).toBeNull();
    }
  });

  it("never maps container types, whatever their common name", () => {
    for (const type of ["building", "joined_building", "site", "campus", "area"]) {
      expect(categoryForEntity({ type, type_common_name: "WC" })).toBeNull();
    }
  });
});
