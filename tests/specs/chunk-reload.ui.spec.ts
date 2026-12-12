import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

// Chunk file names are content hashes, so each chunk is found by its text, searching outward
// from the chunks the home page preloads. Of the layouts, only the home page's own is preloaded.
const LAYOUT_CHUNK = "Zum Hauptinhalt springen";
const FEEDBACK_CHUNK = "Feedback-Kategorie";
const DETAILS_PAGE_CHUNK = "Detailansicht umschalten";

async function findChunk(request: APIRequestContext, marker: string): Promise<string> {
  const html = await (await request.get("/")).text();
  const queue = [
    ...html.matchAll(/<link rel="modulepreload"[^>]* href="\/_nuxt\/([\w-]+\.js)"/g),
  ].map(([, file]) => file as string);
  const seen = new Set(queue);
  for (const file of queue) {
    const body = await (await request.get(`/_nuxt/${file}`)).text();
    if (body.includes(marker)) return file;
    for (const [, next] of body.matchAll(/\.\/([\w-]+\.js)/g)) {
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  throw new Error(`No chunk contains "${marker}"`);
}

async function failChunk(page: Page, marker: string, failOnLoad: (load: number) => boolean) {
  const chunk = await findChunk(page.request, marker);
  const result = { loads: 0, failedOnLoads: [] as number[] };
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) result.loads++;
  });
  await page.route(`**/_nuxt/${chunk}`, async (route) => {
    if (!failOnLoad(result.loads)) return route.continue();
    result.failedOnLoads.push(result.loads);
    await route.abort("failed");
  });
  return result;
}

async function openFeedback(page: Page) {
  await page.locator("footer").getByRole("button", { name: "Feedback senden" }).click();
}

test.describe("Chunk load failures", () => {
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("a layout chunk that fails on the first load is recovered by one reload", async ({
    page,
  }) => {
    const chunk = await failChunk(page, LAYOUT_CHUNK, (load) => load === 1);

    await page.goto("/");

    await expect.poll(() => chunk.loads).toBe(2);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("h1")).toContainText(/Standorte|Sites/);
    expect(chunk.failedOnLoads).toContain(1);
    expect(chunk.loads).toBe(2);
  });

  test("a layout chunk that keeps failing causes only one reload", async ({ page }) => {
    const chunk = await failChunk(page, LAYOUT_CHUNK, () => true);

    await page.goto("/");

    await expect.poll(() => chunk.failedOnLoads).toContain(2);
    await page.waitForTimeout(2000);
    expect(chunk.loads).toBe(2);
  });

  test("a dialog whose chunk failed opens after the reload", async ({ page }) => {
    const chunk = await failChunk(page, FEEDBACK_CHUNK, (load) => load === 1);
    await page.goto("/", { waitUntil: "networkidle" });

    await openFeedback(page);
    await expect.poll(() => chunk.loads).toBe(2);
    await page.waitForLoadState("networkidle");
    await openFeedback(page);

    await expect(page.getByRole("dialog")).toContainText("Betreff");
    expect(chunk.failedOnLoads).toContain(1);
    expect(chunk.loads).toBe(2);
  });

  test("a failure 30 seconds after the last reload does not reload", async ({ page }) => {
    await page.clock.install();
    const chunk = await failChunk(page, FEEDBACK_CHUNK, () => true);
    await page.goto("/", { waitUntil: "networkidle" });

    await openFeedback(page);
    await expect.poll(() => chunk.loads).toBe(2);
    await page.waitForLoadState("networkidle");
    await page.clock.fastForward("00:30");
    await openFeedback(page);

    await expect.poll(() => chunk.failedOnLoads).toContain(2);
    await page.waitForTimeout(2000);
    expect(chunk.loads).toBe(2);
  });

  test("a failure more than a minute after the last reload reloads again", async ({ page }) => {
    await page.clock.install();
    const chunk = await failChunk(page, FEEDBACK_CHUNK, (load) => load <= 2);
    await page.goto("/", { waitUntil: "networkidle" });

    await openFeedback(page);
    await expect.poll(() => chunk.loads).toBe(2);
    await page.waitForLoadState("networkidle");
    await page.clock.fastForward("01:01");
    await openFeedback(page);
    await expect.poll(() => chunk.loads).toBe(3);

    expect(chunk.failedOnLoads).toContain(2);
  });

  test("a page chunk that fails during navigation reloads once at the target page", async ({
    page,
  }) => {
    const chunk = await failChunk(page, DETAILS_PAGE_CHUNK, (load) => load === 1);
    await page.goto("/", { waitUntil: "networkidle" });

    await page.locator('a[href="/campus/garching"]').first().click();

    await expect(page).toHaveURL(/\/campus\/garching$/);
    await expect(page.locator("h1")).toContainText("Garching");
    await page.waitForLoadState("networkidle");
    expect(chunk.failedOnLoads).toContain(1);
    expect(chunk.loads).toBe(2);
  });

  test("failed link prefetches do not reload the page", async ({ page }) => {
    const chunk = await failChunk(page, DETAILS_PAGE_CHUNK, () => true);

    await page.goto("/");

    await expect.poll(() => chunk.failedOnLoads.length).toBeGreaterThan(0);
    await page.waitForTimeout(2000);
    expect(chunk.loads).toBe(1);
  });

  test("an offline browser is not reloaded", async ({ page, context }) => {
    const chunk = await failChunk(page, FEEDBACK_CHUNK, () => true);
    await page.goto("/", { waitUntil: "networkidle" });
    await context.setOffline(true);

    await openFeedback(page);

    await expect.poll(() => chunk.failedOnLoads).toContain(1);
    await page.waitForTimeout(2000);
    expect(chunk.loads).toBe(1);
  });

  test("a browser without session storage is not reloaded", async ({ page }) => {
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === window.sessionStorage) throw new DOMException("blocked", "SecurityError");
        setItem.call(this, key, value);
      };
    });
    const chunk = await failChunk(page, LAYOUT_CHUNK, () => true);

    await page.goto("/");

    await expect.poll(() => chunk.failedOnLoads).toContain(1);
    await page.waitForTimeout(2000);
    expect(chunk.loads).toBe(1);
  });
});
