import { test as base } from "@playwright/test";

export { expect } from "@playwright/test";

export const BASEMAP_STYLE_URL = "https://nav.tum.de/martin/style/navigatum-basemap.json";
const EMPTY_BASEMAP_STYLE = JSON.stringify({ version: 8, sources: {}, layers: [] });
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

function isExternal(url: URL): boolean {
  return (url.protocol === "http:" || url.protocol === "https:") && !LOCAL_HOSTS.has(url.hostname);
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await context.route(isExternal, (route) =>
      route.request().url() === BASEMAP_STYLE_URL
        ? route.fulfill({ status: 200, contentType: "application/json", body: EMPTY_BASEMAP_STYLE })
        : route.abort("blockedbyclient")
    );
    await use(context);
  },
});
