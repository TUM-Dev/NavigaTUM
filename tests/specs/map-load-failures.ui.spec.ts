import type { Page } from "@playwright/test";
import { BASEMAP_STYLE_URL, expect, test } from "../fixtures";

// A click before hydration picks nothing, so click until the form with the picker appears.
async function openRoomForm(page: Page): Promise<void> {
  await page.goto("/propose");
  await expect(async () => {
    await page.getByRole("radio", { name: "Raum" }).click();
    await expect(page.locator(".location-picker")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
}

test.describe("Route map (/navigate)", () => {
  test("shows no WebGL notice when the map loads", async ({ page }) => {
    await page.goto("/navigate");
    await expect(page.locator("#interactive-indoor-map .maplibregl-canvas")).toHaveCount(1);

    await expect(page.getByText("WebGL 2 ist erforderlich")).toHaveCount(0);
  });

  test("a style request that fails offers a retry", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.abort("failed"));
    await page.goto("/navigate");

    await expect(page.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
  });

  test("retrying once the style request recovers shows the map", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.abort("failed"));
    await page.goto("/navigate");
    const retry = page.getByRole("button", { name: "Erneut versuchen" });
    await expect(retry).toBeVisible();
    await page.unroute(BASEMAP_STYLE_URL);

    await retry.click();

    await expect(page.locator("#interactive-indoor-map .maplibregl-canvas")).toHaveCount(1);
  });
});

test.describe("Location picker (/propose)", () => {
  test("a style request that fails offers a retry", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.abort("failed"));
    await openRoomForm(page);

    await expect(page.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
  });

  test("a style request that fails hides the hint to click the map", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.abort("failed"));
    await openRoomForm(page);
    await expect(page.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();

    await expect(page.getByText("Klick auf die Karte, um die Position zu wählen")).toHaveCount(0);
  });
});
