import type { TransportItem } from "@grafana/faro-web-sdk";
import { describe, expect, it } from "vitest";
import {
  createSearchOutcomeTracker,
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

  it("drops everything not on the list, and what it cannot scrub", () => {
    expect(
      [
        item("event", { name: "faro.frustration.dead_click", attributes: { target: "canvas" } }),
        item("event", { name: "faro.performance.navigation", attributes: {} }),
        item("log", { message: "hello", level: "info" }),
        item("trace", { resourceSpans: [] }),
        item("measurement", { type: "resource", values: { duration: 1 } }),
        item("exception", null),
      ].map(scrubTransportItem)
    ).toMatchInlineSnapshot(`
      [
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
