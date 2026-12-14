import type { Page } from "@playwright/test";
import { BASEMAP_STYLE_URL, expect, test } from "../fixtures";

// Valid JSON with a version, sources, and layers, but a layer type MapLibre does not know.
const MAPLIBRE_INVALID_STYLE = { version: 8, sources: {}, layers: [{ id: "x", type: "nope" }] };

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

  test("a style MapLibre rejects offers a retry", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.fulfill({ json: MAPLIBRE_INVALID_STYLE }));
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

test.describe("Location picker in the edit form (room page)", () => {
  test("shows the map again when opened a second time", async ({ page }) => {
    await page.goto("/room/5606.EG.011");
    await expect(async () => {
      await page.getByRole("button", { name: "Änderung vorschlagen", exact: true }).click();
      await expect(page.getByText("Raum ist falsch positioniert")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15000 });
    const picker = page.getByRole("dialog", { name: "Standort auswählen" });
    await page.getByText("Raum ist falsch positioniert").click();
    await expect(picker.locator(".maplibregl-canvas")).toBeVisible();
    await picker.getByRole("button", { name: "Abbrechen" }).click();
    await expect(picker).toHaveCount(0);

    await page.getByText("Raum ist falsch positioniert").click();

    await expect(picker.locator(".maplibregl-canvas")).toBeVisible();
  });
});
