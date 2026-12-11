import type { TransportItem } from "@grafana/faro-web-sdk";
import { describe, expect, it } from "vitest";
import {
  createSearchOutcomeTracker,
  type SearchOutcome,
  scrubText,
  scrubTransportItem,
  searchOutcomeAttributes,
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

describe("scrubText", () => {
  it("cuts URLs before the query and the fragment", () => {
    expect(
      scrubText(
        '[GET] "https://nav.tum.de/api/search?q=kai+m%C3%BCller&lang=de": 500 Internal Server Error'
      )
    ).toMatchInlineSnapshot(`"[GET] "https://nav.tum.de/api/search": 500 Internal Server Error"`);
    expect(
      scrubText("failed to load /map#17.5/48.26/11.67 and /navigate?from=48.1,11.5&to=mi")
    ).toMatchInlineSnapshot(`"failed to load /map and /navigate"`);
  });

  it("removes tile coordinates and coordinate pairs", () => {
    expect(
      scrubText("AJAXError: Not Found (404): https://nav.tum.de/martin/tiles/14/8710/5680.pbf")
    ).toMatchInlineSnapshot(
      `"AJAXError: Not Found (404): https://nav.tum.de/martin/tiles/{z}/{x}/{y}.pbf"`
    );
    expect(scrubText("no route from 48.262, 11.668 to 48.149,11.567")).toMatchInlineSnapshot(
      `"no route from [coordinates] to [coordinates]"`
    );
  });

  it("leaves ordinary messages alone", () => {
    expect(scrubText("Cannot read properties of undefined (reading 'id')")).toMatchInlineSnapshot(
      `"Cannot read properties of undefined (reading 'id')"`
    );
  });
});

describe("scrubTransportItem", () => {
  it("keeps exceptions, scrubbed, without context", () => {
    expect(
      scrubTransportItem(
        item("exception", {
          type: "FetchError",
          value: '[GET] "https://nav.tum.de/api/locations/mi?lang=de": 404',
          timestamp: "2026-12-11T10:00:00.000Z",
          fingerprint: "abc",
          context: { url: "https://nav.tum.de/view/mi?q=klo" },
          stacktrace: {
            frames: [
              {
                filename: "https://nav.tum.de/_nuxt/entry.js?v=1",
                function: "load",
                lineno: 1,
                colno: 42,
              },
            ],
          },
        })
      )
    ).toMatchInlineSnapshot(`
      {
        "meta": {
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
        },
        "payload": {
          "stacktrace": {
            "frames": [
              {
                "colno": 42,
                "filename": "https://nav.tum.de/_nuxt/entry.js",
                "function": "load",
                "lineno": 1,
              },
            ],
          },
          "timestamp": "2026-12-11T10:00:00.000Z",
          "type": "FetchError",
          "value": "[GET] "https://nav.tum.de/api/locations/mi": 404",
        },
        "type": "exception",
      }
    `);
  });

  it("keeps search outcomes as they are", () => {
    expect(
      scrubTransportItem(
        item("event", {
          name: "search_outcome",
          domain: "browser",
          timestamp: "2026-12-11T10:00:00.000Z",
          attributes: { outcome: "abandoned", query: "klo", results: "0" },
        })
      )?.payload
    ).toMatchInlineSnapshot(`
      {
        "attributes": {
          "outcome": "abandoned",
          "query": "klo",
          "results": "0",
        },
        "name": "search_outcome",
        "timestamp": "2026-12-11T10:00:00.000Z",
      }
    `);
  });

  it("keeps only the element kind, click count and position of frustration signals", () => {
    expect(
      scrubTransportItem(
        item("event", {
          name: "faro.frustration.rage_click",
          timestamp: "2026-12-11T10:00:00.000Z",
          attributes: {
            target: "button",
            userActionName: "open-feedback",
            clickCount: "4",
            clientX: "120",
            clientY: "300",
            durationMs: "650",
          },
        })
      )?.payload
    ).toMatchInlineSnapshot(`
      {
        "attributes": {
          "clickCount": "4",
          "clientX": "120",
          "clientY": "300",
          "target": "button",
        },
        "name": "faro.frustration.rage_click",
        "timestamp": "2026-12-11T10:00:00.000Z",
      }
    `);
  });

  it("drops dead clicks on the map, other events, logs, traces, and other measurements", () => {
    const deadMapClick = item("event", {
      name: "faro.frustration.dead_click",
      timestamp: "2026-12-11T10:00:00.000Z",
      attributes: { target: "canvas", clickCount: "1", clientX: "1", clientY: "1" },
    });
    const otherEvent = item("event", {
      name: "faro.performance.navigation",
      timestamp: "",
      attributes: {},
    });
    const log = item("log", { message: "hello", level: "info", timestamp: "" });
    const trace = item("trace", { resourceSpans: [] });
    const resourceTiming = item("measurement", {
      type: "resource",
      values: { duration: 1 },
      timestamp: "",
    });
    expect(
      [deadMapClick, otherEvent, log, trace, resourceTiming].map(scrubTransportItem)
    ).toMatchInlineSnapshot(`
      [
        null,
        null,
        null,
        null,
        null,
      ]
    `);
  });

  it("keeps web vitals with only the landing page as context", () => {
    expect(
      scrubTransportItem(
        item("measurement", {
          type: "web-vitals",
          values: { lcp: 1234.5 },
          timestamp: "2026-12-11T10:00:00.000Z",
          context: {
            page: "view-id",
            element: "img.room-photo",
            resource_url: "https://nav.tum.de/cdn/lg/mi.webp",
          },
        })
      )?.payload
    ).toMatchInlineSnapshot(`
      {
        "context": {
          "page": "view-id",
        },
        "timestamp": "2026-12-11T10:00:00.000Z",
        "type": "web-vitals",
        "values": {
          "lcp": 1234.5,
        },
      }
    `);
  });

  it("drops an item it cannot scrub instead of sending it unscrubbed", () => {
    expect(scrubTransportItem(item("exception", null))).toMatchInlineSnapshot("null");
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

  it("reports a pick once, and the dropdown closing afterwards not as abandoned", () => {
    expect(
      track((t) => {
        t.answered("m", 120, false);
        t.answered("mi", 40, false);
        t.picked({ kind: "result", id: "mi", facet: "buildings", position: 0 });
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
      ]
    `);
  });

  it("reports the longer query as abandoned when the user deletes it", () => {
    expect(
      track((t) => {
        t.answered("k", 300, false);
        t.answered("kl", 12, false);
        t.answered("klo", 0, false);
        t.answered("kl", 12, false);
        t.answered("k", 300, false);
        t.closed();
        t.answered("wc", 3000, false);
        t.closed();
      })
    ).toMatchInlineSnapshot(`
      [
        {
          "outcome": "abandoned",
          "query": "klo",
          "results": 0,
        },
        {
          "outcome": "abandoned",
          "query": "wc",
          "results": 3000,
        },
      ]
    `);
  });

  it("reports going to the search page, and nothing for filtered or unanswered searches", () => {
    expect(
      track((t) => {
        t.answered("mensa", 8, false);
        t.submitted();
        t.answered("hörsaal", 0, true);
        t.closed();
        t.closed();
      })
    ).toMatchInlineSnapshot(`
      [
        {
          "outcome": "submitted",
          "query": "mensa",
          "results": 8,
        },
      ]
    `);
  });
});

describe("searchOutcomeAttributes", () => {
  it("flattens a pick into string attributes", () => {
    expect(
      searchOutcomeAttributes({
        outcome: "picked",
        query: "mw 1801",
        results: 3,
        pick: { kind: "result", id: "5510.EG.001", facet: "rooms", position: 2 },
      })
    ).toMatchInlineSnapshot(`
      {
        "outcome": "picked",
        "pick_facet": "rooms",
        "pick_id": "5510.EG.001",
        "pick_kind": "result",
        "pick_position": "2",
        "query": "mw 1801",
        "results": "3",
      }
    `);
  });
});
