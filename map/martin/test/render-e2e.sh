#!/usr/bin/env bash
# End-to-end render gate for the martin tile stack, run on a small real geofabrik clip:
# migrations -> osm2pgsql ingest -> bulk indoor tilesets -> bulk basemap -> boot martin -> request an indoor tile
# and render the static basemap. Both martin requests are how the indoor SRID bug surfaced in
# production (HTTP 500 on the tile, then on the render the location-preview endpoint depends on).
#
# Order matches a fresh prod bring-up: migrations run before osm2pgsql because 20240505 drops the
# legacy `rooms` metadata table, and osm2pgsql then creates the `rooms`/`doors` geometry tables
# the indoor_* functions query.
#
# Expects (from the workflow): PostGIS at $PGHOST:$PGPORT (db/user/password set), docker, cwd at
# the repository root.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$REPO_ROOT"

# -- tunables ----------------------------------------------------------------------------------
# Garching campus: densely indoor-mapped, so the clip has tiles with walls but no doors.
BBOX="${BBOX:-11.655,48.255,11.685,48.272}" # left,bottom,right,top
# MI building, above indoor_walls' minzoom (16.5).
RENDER_CAMERA="${RENDER_CAMERA:-11.6679,48.2627,18}"
RENDER_SIZE="${RENDER_SIZE:-600x400}"
FIXTURE_PBF="${FIXTURE_PBF:-/tmp/navigatum-e2e-fixture.osm.pbf}"
BASEMAP_OUT="${BASEMAP_OUT:-/tmp/navigatum-e2e-output.pmtiles}"
OSM2PGSQL_IMAGE="iboates/osm2pgsql:latest"   # same image as compose.yml
MARTIN_PORT=3001
# config.yaml serves every source under /martin (route_prefix), which prod no longer strips
# (compose.yml dropped the traefik stripprefix), so tile/style requests must keep the prefix.
# /health stays at the root; martin serves it there regardless of route_prefix.
MARTIN_BASE="http://localhost:${MARTIN_PORT}/martin"
DATABASE_URL="postgres://${PGUSER}:${PGPASSWORD}@${PGHOST}:${PGPORT}/${PGDATABASE}"
export PGPASSWORD

log() { echo "::group::$1"; }
endlog() { echo "::endgroup::"; }

log "apply server migrations"
# osm2pgsql needs PostGIS before it creates geometry columns.
psql -v ON_ERROR_STOP=1 -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" \
  -c "CREATE EXTENSION IF NOT EXISTS postgis;"
# sqlx applies migrations in version-prefix order, which is filename order.
for f in $(ls server/migrations/*.sql | sort); do
  echo "-> $f"
  psql -v ON_ERROR_STOP=1 -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" -f "$f"
done
endlog

log "osm2pgsql ingest"
# osm2pgsql-init flags from compose.yml (smaller --cache); --network host reaches PostGIS on localhost.
docker run --rm \
  --network host \
  -e PGPASSWORD \
  -v "$(dirname "$FIXTURE_PBF")":/data:ro \
  -v "$REPO_ROOT/map/osm2pgsql":/map/osm2pgsql:ro \
  "$OSM2PGSQL_IMAGE" \
  osm2pgsql --create --slim --cache 512 \
    --database "$PGDATABASE" --user "$PGUSER" --host localhost --port "$PGPORT" \
    "/data/$(basename "$FIXTURE_PBF")" \
    --output=flex --style /map/osm2pgsql/style.lua
endlog

# Guard against an empty clip: a render over zero rooms would pass vacuously.
log "sanity-check ingested indoor data"
rooms=$(psql -tA -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" -c "SELECT count(*) FROM rooms;")
echo "rooms ingested: $rooms"
if [ "$rooms" -eq 0 ]; then
  echo "ERROR: fixture clip produced 0 rooms; the render gate would pass vacuously." >&2
  exit 1
fi
endlog

# Same per-level bulk render the image's indoor-builder stage runs (map/martin/Dockerfile).
log "bulk-render indoor tilesets"
INDOOR_OUT="${INDOOR_OUT:-/tmp/navigatum-e2e-indoor}"
# renovate: datasource=github-releases depName=maplibre/martin extractVersion=^martin-v(?<version>.+)$
MARTIN_VERSION="${MARTIN_VERSION:-2.1.0}" # keep in sync with map/martin/Dockerfile
rm -rf "$INDOOR_OUT" /tmp/martin-bin && mkdir -p "$INDOOR_OUT" /tmp/martin-bin
wget -q -O /tmp/martin.tar.gz \
  "https://github.com/maplibre/martin/releases/download/martin-v${MARTIN_VERSION}/martin-x86_64-unknown-linux-musl.tar.gz"
tar -xzf /tmp/martin.tar.gz -C /tmp/martin-bin martin
PATH="/tmp/martin-bin:$PATH" DATABASE_URL="$DATABASE_URL" OUT_DIR="$INDOOR_OUT" LEVELS="0" \
  bash map/martin/indoor/generate.sh
test -s "$INDOOR_OUT/indoor_level_0.mbtiles" || { echo "ERROR: no indoor tileset" >&2; exit 1; }
endlog

# Same bulk render as compose.builder.yml, on the clip. build.sh keeps the slow-to-fetch ocean shapefile in
# BASEMAP_SOURCES, which the workflow caches.
log "bulk-render basemap"
PATH="/tmp/martin-bin:$PATH" OSM_PBF="$FIXTURE_PBF" BBOX="$BBOX" \
  SOURCES_DIR="${BASEMAP_SOURCES:-data/sources}" TEMP_DIR="$(mktemp -d)" \
  bash map/martin/basemap/build.sh "$BASEMAP_OUT"
# The PMTiles v3 header stores the number of addressed tiles as a little-endian u64 at byte 72.
tiles="$(od -An -t u8 -j 72 -N 8 --endian=little "$BASEMAP_OUT" | tr -d ' ')"
[ "$tiles" -gt 0 ] || { echo "ERROR: no basemap tiles written" >&2; exit 1; }
endlog

# Rebuild the prod image's /map from the checkout and mount it into the -full base it is built from,
# which skips rebuilding the image and its indoor render.
log "assemble martin runtime /map"
RUNDIR=/tmp/martin-run
rm -rf "$RUNDIR" && cp -r map/martin "$RUNDIR"
# Keep these in sync with map/martin/Dockerfile.
wget -q -O /tmp/roboto.zip https://github.com/googlefonts/roboto/releases/download/v2.138/roboto-android.zip
mkdir -p "$RUNDIR/fonts" && unzip -q -o /tmp/roboto.zip -d "$RUNDIR/fonts/"
wget -q -O "$RUNDIR/fonts/NotoSans-Regular.ttf" https://raw.githubusercontent.com/notofonts/notofonts.github.io/28b15b4b43b7bed62b5cf6e6b0b5ff5846270535/fonts/NotoSans/hinted/ttf/NotoSans-Regular.ttf
echo "478c558ea716033cd60c03438f628dfa75694dcf6b5f6d505a2f05fd2b4f3823  $RUNDIR/fonts/NotoSans-Regular.ttf" | sha256sum -c -
wget -q -O /tmp/maki.zip https://github.com/mapbox/maki/zipball/main
rm -rf /tmp/maki && mkdir -p /tmp/maki "$RUNDIR/sprites/maki" && unzip -q /tmp/maki.zip -d /tmp/maki
mv /tmp/maki/mapbox-maki-*/icons/* "$RUNDIR/sprites/maki/"
# The style's martin sources are absolute prod URLs; the renderer fetches tiles over HTTP, so
# point them at this martin instead of production, keeping the /martin prefix it serves under.
# localhost:3001 works both from the runner (curl) and inside the container (the renderer
# self-fetches). The /cdn natural-earth raster is low-zoom only and unused at z18, so it's left alone.
sed -i "s#https://nav.tum.de/martin#${MARTIN_BASE}#g" "$RUNDIR/styles/navigatum-basemap.json"
endlog

log "run martin"
# RUST_LOG as in compose.yml; martin's default filter hides MapLibre Native's warnings, which the render checks read.
docker run -d --name martin-e2e \
  --network host \
  -e DATABASE_URL="$DATABASE_URL" \
  -e RUST_LOG=info \
  -v "$RUNDIR":/map:ro \
  -v "$BASEMAP_OUT":/data/output.pmtiles:ro \
  -v "$INDOOR_OUT":/indoor:ro \
  "ghcr.io/maplibre/martin:${MARTIN_VERSION}-full" --config /map/config.yaml
endlog

cleanup() {
  echo "--- martin logs ---"
  docker logs martin-e2e 2>&1 | tail -50 || true
  docker rm -f martin-e2e >/dev/null 2>&1 || true
}
trap cleanup EXIT

log "wait for martin health"
for i in $(seq 1 30); do
  if curl -fsS "http://localhost:${MARTIN_PORT}/health" >/dev/null 2>&1; then
    echo "martin healthy after ${i}s"; break
  fi
  [ "$i" -eq 30 ] && { echo "ERROR: martin never became healthy" >&2; exit 1; }
  sleep 1
done
endlog

# Curl up to 5 times: pass on 2xx, fail on 5xx (the failure the SRID bug produced), retry
# otherwise (transient timeout, http 000).
assert_serves() {
  local url=$1 out=${2:-/dev/null} code i
  for i in 1 2 3 4 5; do
    code=$(curl -s -o "$out" -w "%{http_code}" --max-time 30 "$url" || echo 000)
    echo "  attempt $i: http=$code"
    case "$code" in
      2*) return 0 ;;
      5*) echo "ERROR: $url returned $code" >&2; return 1 ;;
    esac
    sleep $((i * 2))
  done
  echo "ERROR: $url never succeeded" >&2; return 1
}

# Slippy x and y of the tile holding a point: tile_xy <lon> <lat> <zoom>.
tile_xy() {
  awk -v lon="$1" -v lat="$2" -v z="$3" 'BEGIN {
    n = 2 ^ z; pi = atan2(0, -1); rad = lat * pi / 180
    printf "%d %d\n", int((lon + 180) / 360 * n), int((1 - log(sin(rad)/cos(rad) + 1/cos(rad)) / pi) / 2 * n)
  }'
}

# Slippy z/x/y of the render camera, for the indoor-tile request.
IFS=, read -r clon clat czoom <<<"$RENDER_CAMERA"
read -r tx ty < <(tile_xy "$clon" "$clat" "$czoom")
log "assert indoor tile $czoom/$tx/$ty"
assert_serves "${MARTIN_BASE}/indoor_level_0/${czoom}/${tx}/${ty}" /tmp/indoor-tile.pbf
# Martin answers 204 for a tile outside the archive's coverage, which assert_serves accepts.
[ -s /tmp/indoor-tile.pbf ] || { echo "ERROR: no indoor tile at the render camera" >&2; exit 1; }
endlog

log "assert static basemap render"
assert_serves "${MARTIN_BASE}/style/navigatum-basemap/static/${RENDER_CAMERA}/${RENDER_SIZE}.png" /tmp/render.png
[ -s /tmp/render.png ] || { echo "ERROR: render returned an empty image" >&2; exit 1; }
endlog

# The land cover PMTiles hold MVT; the webclient asks for MLT, which martin has to convert them to.
read -r lx ly < <(tile_xy "$clon" "$clat" 10)
log "assert land cover tile 10/$lx/$ly as MLT"
type=$(curl -fsS -o /tmp/landcover-tile.mlt -w "%{content_type}" -H "Accept: application/vnd.maplibre-tile" \
  "${MARTIN_BASE}/landcover_region/10/${lx}/${ly}")
[ "$type" = application/vnd.maplibre-tile ] && [ -s /tmp/landcover-tile.mlt ] \
  || { echo "ERROR: no MLT land cover tile at the render camera (content type: $type)" >&2; exit 1; }
endlog

# At zoom 9 the clip's OSM data is a speck, so the render is mostly land cover. MapLibre Native skips a tile it cannot
# parse, such as MLT it lacks a decoder for, with only a warning, so its log is the check.
log "assert land cover render"
assert_serves "${MARTIN_BASE}/style/navigatum-basemap/static/${clon},${clat},9/${RENDER_SIZE}.png" /tmp/render-landcover.png
if docker logs martin-e2e 2>&1 | grep -F "parse failed"; then
  echo "ERROR: martin's renderer could not parse some tiles" >&2; exit 1
fi
endlog

echo "render-e2e passed"
