import type { TransportItem } from "@grafana/faro-web-sdk";
import { describe, expect, it } from "vitest";
import {
  createSearchOutcomeTracker,
  IGNORED_ERRORS,
  type SearchOutcome,
  scrubText,
  scrubTransportItem,
} from "~/utils/qualityReports";

const fullMeta = {
  app: { name: "navigatum-webclient", version: "abc1234", environment: "production" },
  browser: {
    name: "Firefox",
    version: "133.0",
    os: "Linux unknown",
    mobile: false,
    userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
    language: "de-DE",
    viewportWidth: "1280",
    viewportHeight: "720",
    brands: "unknown",
  },
  page: {
    id: "view-id",
    url: "https://nav.tum.de/view/mi?q=klo",
    attributes: { language: "de", extra: "x" },
  },
  session: { id: "tab-1", attributes: { isSampled: "true" } },
  sdk: { name: "@grafana/faro-web-sdk", version: "2.16.0" },
  view: { name: "default" },
};

function item(type: string, payload: unknown): TransportItem {
  return { type, payload, meta: fullMeta } as unknown as TransportItem;
}

describe("scrubTransportItem", () => {
  it("removes queries, fragments, tile coordinates, and coordinate pairs from text", () => {
    expect(
      [
        '[GET] "https://nav.tum.de/api/search?q=kai+m%C3%BCller&lang=de": 500',
        "failed to load /map#17.5/48.26/11.67 and /navigate?from=48.1,11.5&to=mi",
        "Not Found (404): https://nav.tum.de/martin/tiles/14/8710/5680.pbf",
        "no route from 48.262, 11.668 to 48.149,11.567",
      ].map(scrubText)
    ).toMatchInlineSnapshot(`
      [
        "[GET] "https://nav.tum.de/api/search": 500",
        "failed to load /map and /navigate",
        "Not Found (404): https://nav.tum.de/martin/tiles/{z}/{x}/{y}.pbf",
        "no route from [coordinates] to [coordinates]",
      ]
    `);
  });

  it("sends only the meta the privacy policy lists", () => {
    expect(
      scrubTransportItem(item("event", { name: "search_outcome", attributes: {} }))?.meta
    ).toMatchInlineSnapshot(`
      {
        "app": {
          "name": "navigatum-webclient",
          "version": "abc1234",
        },
        "browser": {
          "mobile": false,
          "name": "Firefox",
          "os": "Linux unknown",
          "version": "133.0",
        },
        "page": {
          "attributes": {
            "language": "de",
          },
          "id": "view-id",
        },
        "session": {
          "id": "tab-1",
        },
      }
    `);
  });

  it("sends the static name of the clicked area, but no element details or loading time attribution", () => {
    const rageClick = scrubTransportItem(
      item("event", {
        name: "faro.frustration.rage_click",
        attributes: {
          target: "button",
          userActionName: "open-feedback",
          clickCount: "4",
          clientX: "120",
          clientY: "300",
          durationMs: "650",
        },
      })
    );
    const lcp = scrubTransportItem(
      item("measurement", {
        type: "web-vitals",
        values: { lcp: 1234.5 },
        context: {
          page: "view-id",
          element: "img.room-photo",
          resource_url: "https://nav.tum.de/cdn/lg/mi.webp",
        },
      })
    );
    expect([
      (rageClick?.payload as { attributes?: unknown } | undefined)?.attributes,
      (lcp?.payload as { context?: unknown } | undefined)?.context,
    ]).toMatchInlineSnapshot(`
      [
        {
          "clickCount": "4",
          "clientX": "120",
          "clientY": "300",
          "target": "button",
          "userActionName": "open-feedback",
        },
        {
          "page": "view-id",
        },
      ]
    `);
  });

  function sentSearch(attributes: Record<string, unknown>): unknown {
    const sent = scrubTransportItem(item("event", { name: "search_outcome", attributes }));
    return (sent?.payload as { attributes?: unknown } | undefined)?.attributes;
  }

  function sentQuery(query: string): unknown {
    return (sentSearch({ query }) as { query?: unknown } | undefined)?.query;
  }

  it("sends place queries as typed", () => {
    expect(
      [
        "5416.01.003",
        "0101.02.179",
        "0101 02 179",
        "0101-02-179",
        "0509 1234",
        "5606.EG.011",
        "MW1801",
        "mw 1801",
        "klo",
        "Boltzmannstr. 3",
        "Boltzmannstraße 3, 85748 Garching bei München",
        "Arcisstraße 21 80333 München",
        "Hörsaal 1 Interims Hörsaalgebäude Garching",
        "Rudolf-Mößbauer-Hörsaal",
        "mathe info bibliothek",
        "IN0001",
        "003@5416",
      ].map(sentQuery)
    ).toMatchInlineSnapshot(`
      [
        "5416.01.003",
        "0101.02.179",
        "0101 02 179",
        "0101-02-179",
        "0509 1234",
        "5606.EG.011",
        "MW1801",
        "mw 1801",
        "klo",
        "Boltzmannstr. 3",
        "Boltzmannstraße 3, 85748 Garching bei München",
        "Arcisstraße 21 80333 München",
        "Hörsaal 1 Interims Hörsaalgebäude Garching",
        "Rudolf-Mößbauer-Hörsaal",
        "mathe info bibliothek",
        "IN0001",
        "003@5416",
      ]
    `);
  });

  it("replaces email addresses, TUM IDs, phone numbers, long numbers, coordinates, and URL parameters in the search text", () => {
    expect(
      [
        "max.mustermann@tum.de",
        "Jürgen.Müller@mytum.de büro",
        "sprechstunde erika.musterfrau+lehre@example.org MI",
        "5416.01.003 max.mustermann@tum.de",
        "5606.EG.011,max.mustermann@tum.de",
        "max.mustermann(at)tum.de",
        "max.mustermann [at] tum.de",
        "ab12cde",
        "AB12CDE 5606.EG.011",
        "büro ab12cde",
        "+49 89 289 12345",
        "+4917612345678",
        "0049 176 12345678",
        "089/289-12345",
        "(089) 289 12345",
        "(0)89 289-12345",
        "0 89 289 12345",
        "0176 1234 5678 MI",
        "03712345",
        "48.2626715, 11.6680121",
        "https://nav.tum.de/view/mi?q=erika#map",
      ].map(sentQuery)
    ).toMatchInlineSnapshot(`
      [
        "[email]",
        "[email] büro",
        "sprechstunde [email] MI",
        "5416.01.003 [email]",
        "5606.EG.011,[email]",
        "[email]",
        "[email]",
        "[TUM ID]",
        "[TUM ID] 5606.EG.011",
        "büro [TUM ID]",
        "[number]",
        "[number]",
        "[number]",
        "[number]",
        "[number]",
        "[number]",
        "[number]",
        "[number] MI",
        "[number]",
        "[coordinates]",
        "https://nav.tum.de/view/mi",
      ]
    `);
  });

  it("replaces text longer than 8 words or 80 characters with a marker", () => {
    expect(
      [
        "Liebe Erika, das Treffen ist morgen um zehn im Raum 5606.EG.011. Viele Grüße, Max",
        "Hello Erika Musterfrau, please find the slides attached and send them back to me by Friday",
        "a".repeat(81),
        "one two three four five six seven eight nine",
        "a".repeat(80),
        "one two three four five six seven eight",
      ].map(sentQuery)
    ).toMatchInlineSnapshot(`
      [
        "[long text]",
        "[long text]",
        "[long text]",
        "[long text]",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "one two three four five six seven eight",
      ]
    `);
  });

  it("sends only the search attributes the privacy policy lists", () => {
    expect(
      sentSearch({
        outcome: "picked",
        query: "mi",
        results: "40",
        pick_kind: "result",
        pick_id: "mi",
        pick_facet: "buildings",
        pick_position: "0",
        referrer: "https://example.org/?name=max",
      })
    ).toMatchInlineSnapshot(`
      {
        "outcome": "picked",
        "pick_facet": "buildings",
        "pick_id": "mi",
        "pick_kind": "result",
        "pick_position": "0",
        "query": "mi",
        "results": "40",
      }
    `);
  });

  it("drops everything not on the list, and what it cannot scrub", () => {
    expect(
      [
        item("event", { name: "faro.frustration.dead_click", attributes: { target: "canvas" } }),
        item("event", { name: "faro.performance.navigation", attributes: {} }),
        item("log", { message: "hello", level: "info" }),
        item("trace", { resourceSpans: [] }),
        item("measurement", { type: "resource", values: { duration: 1 } }),
        item("exception", null),
        item("event", { name: "search_outcome", attributes: { query: 42 } }),
        item("event", { name: "search_outcome", attributes: { query: null } }),
      ].map(scrubTransportItem)
    ).toMatchInlineSnapshot(`
      [
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
      ]
    `);
  });
});

describe("createSearchOutcomeTracker", () => {
  function track(
    steps: (tracker: ReturnType<typeof createSearchOutcomeTracker>) => void
  ): SearchOutcome[] {
    const reports: SearchOutcome[] = [];
    steps(createSearchOutcomeTracker((outcome) => reports.push(outcome)));
    return reports;
  }

  it("reports the longer query as abandoned when the user deletes it", () => {
    expect(
      track((t) => {
        t.answered("k", 300, false);
        t.answered("kl", 12, false);
        t.answered("klo", 0, false);
        t.answered("kl", 12, false);
        t.answered("k", 300, false);
        t.closed();
      })
    ).toMatchInlineSnapshot(`
      [
        {
          "outcome": "abandoned",
          "query": "klo",
          "results": 0,
        },
      ]
    `);
  });

  it("reports each interaction once, and filtered searches not at all", () => {
    expect(
      track((t) => {
        t.answered("mi", 40, false);
        t.picked({ kind: "result", id: "mi", facet: "buildings", position: 0 });
        t.closed();
        t.answered("mensa", 8, false);
        t.submitted();
        t.closed();
        t.answered("hörsaal", 0, true);
        t.closed();
      })
    ).toMatchInlineSnapshot(`
      [
        {
          "outcome": "picked",
          "pick": {
            "facet": "buildings",
            "id": "mi",
            "kind": "result",
            "position": 0,
          },
          "query": "mi",
          "results": 40,
        },
        {
          "outcome": "submitted",
          "query": "mensa",
          "results": 8,
        },
      ]
    `);
  });
});

describe("scrubTransportItem for errors", () => {
  const error = (context?: Record<string, string>) =>
    item("exception", {
      type: "Error",
      value: "failed to load basemap style: 504 Gateway Timeout",
      timestamp: "2026-12-14T00:00:00.000Z",
      context,
    });

  it("sends which map failed to load", () => {
    expect(scrubTransportItem(error({ map: "details" }))?.payload).toMatchInlineSnapshot(`
      {
        "context": {
          "map": "details",
        },
        "stacktrace": undefined,
        "timestamp": "2026-12-14T00:00:00.000Z",
        "type": "Error",
        "value": "failed to load basemap style: 504 Gateway Timeout",
      }
    `);
  });

  it("drops a map name that is not on the list", () => {
    expect(scrubTransportItem(error({ map: "room 5606.EG.011" }))?.payload).toMatchInlineSnapshot(`
      {
        "stacktrace": undefined,
        "timestamp": "2026-12-14T00:00:00.000Z",
        "type": "Error",
        "value": "failed to load basemap style: 504 Gateway Timeout",
      }
    `);
  });

  it("drops any other context", () => {
    expect(scrubTransportItem(error({ query: "klo" }))?.payload).toMatchInlineSnapshot(`
      {
        "stacktrace": undefined,
        "timestamp": "2026-12-14T00:00:00.000Z",
        "type": "Error",
        "value": "failed to load basemap style: 504 Gateway Timeout",
      }
    `);
  });
});

describe("IGNORED_ERRORS", () => {
  // Faro tests the exception API against "message name stack" and the error click against the bare message.
  const ignored = (text: string) => IGNORED_ERRORS.some((pattern) => pattern.test(text));
  const loop = "ResizeObserver loop completed with undelivered notifications.";

  it("ignores the ResizeObserver loop as an exception and as the cause of an error click", () => {
    expect(
      ignored(`${loop} Error Error: ${loop}\n  at ? (https://nav.tum.de/room/4101.01.129:0:0)`)
    ).toBe(true);
    expect(ignored(loop)).toBe(true);
  });

  it("still reports other errors that mention ResizeObserver", () => {
    expect(ignored("ResizeObserver is not defined ReferenceError")).toBe(false);
    expect(ignored(`Cannot read properties of undefined Error at handler (${loop})`)).toBe(false);
  });
});
