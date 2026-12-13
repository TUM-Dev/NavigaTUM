# End-to-End Tests

E2E tests for NavigaTUM using [Playwright](https://playwright.dev/), testing the full Docker stack.

In CI, the local Compose server and webclient images are built once from the tested
revision and shared with the API and UI jobs. Each job loads those images and pulls
only the local database and Meilisearch dependencies before starting the stack.
The image artifact is retained for one day.

## Quick Start

```bash
cd tests/e2e
pnpm install
pnpm test
```

This automatically starts Docker containers, runs tests, and generates a report.

## Commands

```bash
pnpm test                  # Run all tests (API + UI, auto-starts containers)
pnpm test:api              # Run API tests only
pnpm test:ui               # Run UI tests in Chromium
pnpm test:ui:chromium      # Run UI tests in Chromium (alias)
pnpm test:ui:headed        # Run UI tests with browser visible
pnpm test:interactive      # Interactive mode with UI
pnpm test:report           # View last test report
pnpm update-screenshots    # Update all screenshot baselines
```

## OpenStreetMap fixture

Floors take their map level from OpenStreetMap. CI imports [`fixtures/garching-mi.osm.pbf`](./fixtures/garching-mi.osm.pbf), the mapped rooms of building 5601, into the running stack:

```bash
docker compose -f ../compose.local.yml run --rm osm2pgsql
docker compose -f ../compose.local.yml restart server
```

To regenerate it from an extract such as Geofabrik's Oberbayern, run `uv run fixtures/extract-osm.py oberbayern-latest.osm.pbf`.

## Test Against Running Containers

```bash
SKIP_WEBSERVER=true pnpm test
```

## Test Against Production

```bash
SKIP_WEBSERVER=true BASE_URL=https://nav.tum.de pnpm test
```
