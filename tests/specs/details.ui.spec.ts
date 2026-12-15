import type { Locator, Page } from "@playwright/test";
import { BASEMAP_STYLE_URL, expect, test } from "../fixtures";

test.describe("Details Page - Basic Functionality", () => {
  test("should load location details page with name", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");
    const heading = page.locator("h1, h2").first();
    await expect(heading).toBeVisible();
    await expect(heading).toContainText("MI");
    // await expect(page).toHaveScreenshot();
  });

  test("should return an 404 for non-existent location", async ({ page }) => {
    await page.goto("/building/nonexistent_location_12345", { waitUntil: "networkidle" });
    // no weird redirect

    await expect(page).toHaveURL("building/nonexistent_location_12345");
    const heading404 = page.getByRole("heading", { name: "Die angeforderte Seite wurde" });
    await expect(heading404).toBeVisible();
  });
});

test.describe("Details Page - Interactive Map", () => {
  test("should display interactive map with controls", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    const mapCanvas = page.getByRole("region", { name: "Karte" });
    await expect(mapCanvas).toHaveCount(1);
    await expect(mapCanvas).toBeVisible();

    await expect(page.getByRole("button", { name: "Vollbild aktivieren" })).toHaveCount(0);

    const zoomInButton = page.getByRole("button", { name: "Vergrößern" });
    await expect(zoomInButton).toBeVisible();
    await expect(zoomInButton).toHaveCount(1);

    const zoomOutButton = page.getByRole("button", { name: "Verkleinern" });
    await expect(zoomOutButton).toBeVisible();
    await expect(zoomOutButton).toHaveCount(1);

    // await expect(page).toHaveScreenshot();
  });
});

test.describe("Details Page - Map style failures", () => {
  const detailsMap = (page: Page) => page.locator("#interactive-legacy-map-container");
  const retryButton = (page: Page) =>
    detailsMap(page).getByRole("button", { name: "Erneut versuchen" });

  test("a style request that fails says so", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.abort("failed"));
    await page.goto("/building/mi");

    await expect(detailsMap(page).getByRole("alert")).toHaveText(
      "Die Karte konnte nicht geladen werden. Erneut versuchen"
    );
  });

  test("a style request that fails stops the spinner", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.abort("failed"));
    await page.goto("/building/mi");
    await expect(retryButton(page)).toBeVisible();

    await expect(detailsMap(page).getByRole("status")).toHaveCount(0);
  });

  test("a style request answered with a server error offers a retry", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) =>
      route.fulfill({ status: 504, body: "Gateway Timeout" })
    );
    await page.goto("/building/mi");

    await expect(retryButton(page)).toBeVisible();
  });

  test("retrying once the style request recovers shows the map", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.abort("failed"));
    await page.goto("/building/mi");
    await expect(retryButton(page)).toBeVisible();
    await page.unroute(BASEMAP_STYLE_URL);

    await retryButton(page).click();

    await expect(page.getByRole("button", { name: "Vergrößern" })).toBeVisible();
  });

  test("retrying while the style request still fails offers the retry again", async ({ page }) => {
    let requests = 0;
    await page.route(BASEMAP_STYLE_URL, (route) => {
      requests++;
      return route.abort("failed");
    });
    await page.goto("/building/mi");
    await retryButton(page).click();
    await expect.poll(() => requests).toBe(2);

    await expect(retryButton(page)).toBeVisible();
  });

  test("retrying moves the focus to the map", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.abort("failed"));
    await page.goto("/building/mi");
    await expect(retryButton(page)).toBeVisible();
    await page.unroute(BASEMAP_STYLE_URL);

    await retryButton(page).click();

    await expect(page.locator("#interactive-legacy-map")).toBeFocused();
  });

  test("a retry that fails again moves the focus back to the retry", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) => route.abort("failed"));
    await page.goto("/building/mi");

    await retryButton(page).click();

    await expect(retryButton(page)).toBeFocused();
  });

  test("a style MapLibre rejects offers a retry", async ({ page }) => {
    await page.route(BASEMAP_STYLE_URL, (route) =>
      route.fulfill({ json: { version: 8, sources: {}, layers: [{ id: "x", type: "nope" }] } })
    );
    await page.goto("/building/mi");

    await expect(retryButton(page)).toBeVisible();
  });
});

test.describe("Details Page - POI Floor Inheritance", () => {
  // Regression for TUM-Dev/NavigaTUM#1696: POIs used to leave FloorControl empty
  // (every button dimmed), so the indoor overlay never showed. POIs now inherit
  // floors from their immediate parent in the data pipeline.
  test("room-parented POI auto-selects the room's floor", async ({ page }) => {
    await page.goto("/view/validierungsautomat-5", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("poi/validierungsautomat-5");

    const floorCtrl = page.locator(".floor-ctrl");
    await expect(floorCtrl).toBeVisible();

    // Single inherited floor → DetailsInteractiveMap auto-calls setLevel(EG.id)
    const egButton = floorCtrl.locator("button", { hasText: /^EG$/ });
    await expect(egButton).toHaveClass(/active/);
  });

  test("building-parented POI exposes building floors as clickable", async ({ page }) => {
    await page.goto("/view/validierungsautomat-9", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("poi/validierungsautomat-9");

    const floorCtrl = page.locator(".floor-ctrl");
    await expect(floorCtrl).toBeVisible();

    // Multiple inherited floors → no auto-select, EG button is enabled.
    const egButton = floorCtrl.locator("button", { hasText: /^EG$/ });
    await expect(egButton).toBeEnabled();
    await expect(egButton).not.toHaveCSS("cursor", "not-allowed");
  });
});

test.describe("Details Page - Images", () => {
  test("should display and interact with location images", async ({ page }) => {
    await page.goto("/view/chemie", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/chemie");

    const images = page.locator('img[src*="/cdn/"]');
    await expect(images).toHaveCount(1);

    // Test clicking image opens slideshow
    await images.first().click();
    const modal = page.getByRole("heading", { name: "Bilder-Showcase" });
    await expect(modal.first()).toBeVisible();
  });
});

test.describe("Details Page - Navigation Actions", () => {
  // Known-flaky: the "Navigation starten" click intermittently fails to land on
  // /navigate in CI (the client-side navigation occasionally never fires).
  test.skip("should have navigation button and navigate", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    const navButton = page.getByRole("link", { name: "Navigation starten" }).first();
    await expect(navButton).toBeVisible();
    await expect(navButton).toHaveCount(1);
    // Scroll element into view before clicking
    await navButton.scrollIntoViewIfNeeded();
    await navButton.click({ force: true });
    await expect(page).toHaveURL((url) => url.pathname === "/navigate");
    await expect(page).toHaveURL((url) => url.searchParams.get("coming_from") === "mi");
    await expect(page).toHaveURL((url) => url.searchParams.get("to") === "mi");
    await expect(page).toHaveURL((url) => !!url.searchParams.get("q_to"));
  });
});

test.describe("Details Page - Property Information", () => {
  test("should display location properties and address", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    await expect(page.locator("body")).toBeVisible();

    const address = page.getByText("Boltzmannstr. 3, 85748");
    await expect(address).toBeVisible();
    // await expect(page).toHaveScreenshot();
  });
});

test.describe("Details Page - Nearby Locations", () => {
  test.skip("should display nearby public transport with distances", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    const transport = page.getByText(/U-Bahn|S-Bahn|Bus|Tram|Station|Haltestelle/i);
    await expect(transport).toBeVisible();
  });
});

test.describe("Details Page - Calendar Integration", () => {
  test("should navigate to calendar page for rooms", async ({ page }) => {
    await page.goto("/view/5602.EG.001", { waitUntil: "networkidle" });
    // view -> room redirect
    await expect(page).toHaveURL("room/5602.EG.001");

    const calendarButton = page.getByRole("button", { name: "Kalender öffnen" });
    await expect(calendarButton).toHaveCount(1);
    await calendarButton.click();
    await expect(page).toHaveURL("/room/5602.EG.001?calendar[]=5602.EG.001");
  });
});

test.describe("Details Page - Share and Actions", () => {
  test("should have share, QR code, and feedback options", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    const shareButton = page.getByRole("button", { name: "Teilen", exact: true });
    await shareButton.click();

    // Share tab is the default selected tab and now also lists external "Open in" links
    const googleMapsLink = page.getByRole("link", { name: "Google Maps" });
    await expect(googleMapsLink).toHaveCount(1);

    // QR code lives behind its own tab
    await page.getByRole("tab", { name: /QR-Code/i }).click();
    const qrImage = page.getByRole("img", { name: "QR-Code für diese Seite" });
    await expect(qrImage).toHaveCount(1);
  });

  test("share modal exposes a copyable iframe embed snippet", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("building/mi");

    const shareButton = page.getByRole("button", { name: "Teilen", exact: true });
    await shareButton.click();

    // share dialog uses tabs - switch to the Embed tab
    const embedTab = page.getByRole("tab", { name: /Einbetten/i });
    await expect(embedTab).toBeVisible();
    await embedTab.click();

    const snippet = page.locator("textarea[readonly]");
    await expect(snippet).toHaveCount(1);
    const value = await snippet.inputValue();
    expect(value).toContain('src="https://nav.tum.de/embed/mi"');
    expect(value).toContain("<iframe");
    expect(value).toContain('allow="fullscreen; geolocation"');

    const copyButton = page.getByRole("button", { name: /Einbettungs-Code kopieren/i });
    await expect(copyButton).toBeVisible();
  });
});

test.describe("Details Page - Action Toolbar", () => {
  test("action tiles expose their labels as visible text", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("building/mi");

    await expect(page.getByText("Teilen", { exact: true })).toBeVisible();
    await expect(page.getByText("Änderung vorschlagen", { exact: true })).toBeVisible();
  });

  test("suggest-a-change tile opens the edit modal with the lead question", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("building/mi");

    await page.getByRole("button", { name: "Änderung vorschlagen", exact: true }).click();

    await expect(page.getByRole("heading", { name: "Änderungen vorschlagen" })).toBeVisible();
    await expect(page.getByText("Was möchtest du ändern?")).toBeVisible();
  });

  test("report-a-problem link bridges from the edit modal to feedback", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("building/mi");

    await page.getByRole("button", { name: "Änderung vorschlagen", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Änderungen vorschlagen" })).toBeVisible();

    await page.getByRole("button", { name: /Melde einfach ein Problem/ }).click();

    // entry-feedback hint only renders for the "entry" category
    await expect(page.getByText("Möchtest du einen Eintrag korrigieren?")).toBeVisible();
  });
});

test.describe("Embed Page - Basic Rendering", () => {
  test("should render minimal embed view with map and CTA", async ({ page }) => {
    await page.goto("/embed/mi", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("/embed/mi");

    const mapCanvas = page.getByRole("region", { name: "Karte" });
    await expect(mapCanvas).toHaveCount(1);
    await expect(mapCanvas).toBeVisible();

    const detailsLink = page.getByRole("link", { name: /In NavigaTUM ansehen/i });
    await expect(detailsLink).toBeVisible();
    await expect(detailsLink).toHaveAttribute("target", "_blank");
    await expect(detailsLink).toHaveAttribute("href", "https://nav.tum.de/building/mi");

    // The embed layout strips the main app nav header
    await expect(page.locator("header")).toHaveCount(0);
  });

  test("should set noindex robots meta", async ({ page }) => {
    await page.goto("/embed/mi", { waitUntil: "networkidle" });
    const robots = await page.locator('meta[name="robots"]').getAttribute("content");
    expect(robots).toMatch(/noindex/i);
  });

  test("should 404 on non-existent location", async ({ page }) => {
    await page.goto("/embed/nonexistent_location_12345", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("/embed/nonexistent_location_12345");
    const heading404 = page.getByRole("heading", { name: "Die angeforderte Seite wurde" });
    await expect(heading404).toBeVisible();
  });

  test("should not be blocked by X-Frame-Options for iframe usage", async ({ page }) => {
    const response = await page.goto("/embed/mi", { waitUntil: "domcontentloaded" });
    expect(response).not.toBeNull();
    const xfo = response?.headers()["x-frame-options"];
    // route-rule clears X-Frame-Options so embed can be iframed by third parties
    expect(xfo === undefined || xfo === "").toBeTruthy();

    const csp = response?.headers()["content-security-policy"];
    if (csp) {
      expect(csp).toMatch(/frame-ancestors\s+\*/);
    }
  });
});

test.describe("Details Page - Building Overview", () => {
  test("should display rooms list and navigate to room", async ({ page }) => {
    await page.goto("/view/5602", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/5602");

    const roomLink = page.locator('a[href*="/room/5602."]').first();
    await expect(roomLink).toBeVisible();
    // await expect(page).toHaveScreenshot();
    await roomLink.click();
    await expect(page).toHaveURL(/\/(view|room)\/5602\./);
  });

  test.skip("should not display floor information", async ({ page }) => {
    await page.goto("/view/5602", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/5602");

    const floors = page.getByText(/OG|EG|UG|Erdgeschoss|Floor|Stockwerk/i).first();
    await expect(floors).not.toBeVisible();
  });
});

test.describe("Details Page - Breadcrumbs", () => {
  test("displays breadcrumbs and allows navigation to parent", async ({ page }) => {
    await page.goto("/view/5602.EG.001");

    // Redirect: view -> room
    await expect(page).toHaveURL("/room/5602.EG.001");

    const breadcrumbs = page.locator('nav[aria-label*="breadcrumb"], ol[typeof="BreadcrumbList"]');

    await expect(breadcrumbs).toBeVisible();

    // 4 ancestors + the current room appended as an aria-current item.
    const items = breadcrumbs.locator('li[typeof="ListItem"]');
    await expect(items).toHaveCount(5);
    await expect(items.nth(4).locator('[aria-current="page"]')).toHaveCount(1);

    // Assert immediate parent (building) breadcrumb label.
    await expect(items.nth(3)).toContainText("Hörsaal 1");

    // Click parent (building) breadcrumb.
    const parentLink = items.nth(3).locator('a[href="/building/5602"]');
    await expect(parentLink).toBeVisible();

    await parentLink.click();
    await expect(page).toHaveURL(/\/(view|building)\/5602$/);
  });
});

test.describe("Details Page - Accessibility", () => {
  test("should have proper heading hierarchy", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    const h1 = await page.locator("h1").count();
    expect(h1).toBeGreaterThanOrEqual(1);
  });

  test("should be keyboard navigable", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    await page.keyboard.press("Tab");
    const focusedElement = await page.evaluateHandle(() => document.activeElement);
    expect(focusedElement).toBeTruthy();
  });
});

test.describe("Details Page - Responsive Design", () => {
  test("should display correctly on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    await expect(page.locator("h1, h2").first()).toBeVisible();
  });

  test("should display correctly on desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    await expect(page.locator("h1, h2").first()).toBeVisible();
  });
});

test.describe("Details Page - SEO and Meta", () => {
  test("should have proper meta tags", async ({ page }) => {
    await page.goto("/view/mi", { waitUntil: "networkidle" });
    // view -> building redirect
    await expect(page).toHaveURL("building/mi");

    const title = await page.title();
    expect(title.length).toBeGreaterThan(0);

    const description = await page.locator('meta[name="description"]').getAttribute("content");
    expect(description).toBeTruthy();

    const ogTitle = await page.locator('meta[property="og:title"]').getAttribute("content");
    expect(ogTitle || description).toBeTruthy();
  });
});

test.describe("Details Page - Browse map bridges", () => {
  test("a toilet room offers the Category bridge into the filtered Browse map", async ({ page }) => {
    await page.goto("/view/5606.EG.015", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("room/5606.EG.015");

    const bridge = page.getByRole("link", { name: "Alle Toiletten auf der Karte anzeigen" });
    await expect(bridge).toBeVisible();
    await bridge.click();
    await expect(page).toHaveURL(/\/map\?filter=wcs/);
  });

  test("a non-sanitary room offers no Category bridge", async ({ page }) => {
    await page.goto("/view/5602.EG.001", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("room/5602.EG.001");

    await expect(
      page.getByRole("link", { name: "Alle Toiletten auf der Karte anzeigen" }),
    ).toHaveCount(0);
  });

  test("a building's rooms listing offers the Explore-here bridge framed on the building", async ({ page }) => {
    await page.goto("/view/5606", { waitUntil: "networkidle" });
    await expect(page).toHaveURL("building/mi06");

    const bridge = page.getByRole("link", { name: "Auf der Karte anzeigen" });
    await expect(bridge).toBeVisible();
    await bridge.click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/map" && /^#17\/48\.\d+\/11\.\d+$/.test(url.hash)
    );
  });
});

test.describe("Details Page - Indoor room popup", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  const ROOM_ID = "5602.EG.001";
  const ROOM_LNG = 11.669094;
  const ROOM_LAT = 48.262445;
  const OTHER_ROOM_ID = "5602.EG.002";
  const OTHER_ROOM_OFFSET_PX = 600;

  const ring = (halfLng: number, halfLat: number) => [
    [ROOM_LNG - halfLng, ROOM_LAT - halfLat],
    [ROOM_LNG + halfLng, ROOM_LAT - halfLat],
    [ROOM_LNG + halfLng, ROOM_LAT + halfLat],
    [ROOM_LNG - halfLng, ROOM_LAT + halfLat],
    [ROOM_LNG - halfLng, ROOM_LAT - halfLat],
  ];
  const ROOM_RING = ring(0.0007, 0.0005);

  const STYLE_WITH_TWO_ROOMS = {
    version: 8,
    sources: {
      "test-rooms": {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { ref_tum: ROOM_ID },
              geometry: { type: "Polygon", coordinates: [ROOM_RING] },
            },
            {
              type: "Feature",
              properties: { ref_tum: OTHER_ROOM_ID },
              geometry: { type: "Polygon", coordinates: [ring(0.5, 0.5), ROOM_RING] },
            },
          ],
        },
      },
    },
    layers: [{ id: "indoor-rooms", type: "fill", source: "test-rooms" }],
  };

  async function openPopup(page: Page, roomId: string, offsetX: number): Promise<Locator> {
    await page.route(BASEMAP_STYLE_URL, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(STYLE_WITH_TWO_ROOMS),
      })
    );
    await page.goto(`/room/${ROOM_ID}`);
    const marker = page.locator("#interactive-legacy-map .maplibregl-marker");
    await expect(marker).toBeAttached();
    await expect(page.locator("#interactive-legacy-map-container").getByRole("status")).toBeHidden();

    const popup = page.locator(".maplibregl-popup-content");
    await expect(async () => {
      const at = await marker.boundingBox();
      if (!at) throw new Error("The room marker is not on the map.");
      await page.mouse.click(at.x + offsetX, at.y);
      await expect(popup).toContainText(roomId, { timeout: 1000 });
    }).toPass();
    return popup;
  }

  test("the popup of the room the page shows says it is this room", async ({ page }) => {
    const popup = await openPopup(page, ROOM_ID, 0);
    await expect(popup.getByText("Dieser Raum")).toBeVisible();
  });

  test("the popup of the room the page shows offers no link to open it", async ({ page }) => {
    const popup = await openPopup(page, ROOM_ID, 0);
    await expect(popup.getByRole("link", { name: "Raum öffnen" })).toHaveCount(0);
  });

  test("the popup of another room links to that room", async ({ page }) => {
    const popup = await openPopup(page, OTHER_ROOM_ID, OTHER_ROOM_OFFSET_PX);
    await expect(popup.getByRole("link", { name: "Raum öffnen" })).toHaveAttribute(
      "href",
      `/room/${OTHER_ROOM_ID}`
    );
  });

  test("the close button is a 28 px square", async ({ page }) => {
    const popup = await openPopup(page, ROOM_ID, 0);
    const close = popup.getByRole("button", { name: "Popup schließen" });
    await expect
      .poll(async () => {
        const box = await close.boundingBox();
        return box && [box.width, box.height];
      })
      .toEqual([28, 28]);
  });

  test("the close button dismisses the popup", async ({ page }) => {
    const popup = await openPopup(page, ROOM_ID, 0);
    await popup.getByRole("button", { name: "Popup schließen" }).click();
    await expect(popup).toHaveCount(0);
  });
});
