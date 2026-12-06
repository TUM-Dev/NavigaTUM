#!/usr/bin/env bash
# Builds the basemap tileset (martin source `shortbread`) with `martin cp --mode bulk` from shortbread.yaml.
#
#   build.sh <output.mbtiles>
#
# Downloads the OSM extract and the ocean polygons into $SOURCES_DIR, reusing them when present, renders into a
# temporary file next to the output, and only then moves it into place, so a running martin never serves a half-written
# tileset.
#
# Environment:
#   AREA         `planet`, or a Geofabrik region path such as `europe/germany/bayern` (default: planet).
#   OSM_PBF      An extract to use instead of downloading AREA.
#   SOURCES_DIR  Where downloads go (default: the output's directory + /sources).
#   TEMP_DIR     Where martin spills sorted runs and, for a large extract, node locations (default: the output's
#                directory + /tmp). The planet needs tens of GB here.
#   MARTIN       The martin binary (default: `martin` on the PATH).
#   BBOX         Only tiles touching min_lon,min_lat,max_lon,max_lat. Set it for an extract: the ocean polygons cover the
#                whole world, so without it even a small extract renders every low-zoom tile of the world.
#   MARTIN_ARGS  Extra arguments for `martin cp`, such as `--memory 8GiB --temp-dir /scratch`.
set -euo pipefail

OUT="${1:?usage: build.sh <output.mbtiles>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AREA="${AREA:-planet}"
SOURCES_DIR="${SOURCES_DIR:-$(dirname "$OUT")/sources}"
TEMP_DIR="${TEMP_DIR:-$(dirname "$OUT")/tmp}"
MARTIN="${MARTIN:-martin}"
PLANET_URL="${PLANET_URL:-https://planet.openstreetmap.org/pbf/planet-latest.osm.pbf}"
OCEAN_URL="https://osmdata.openstreetmap.de/download/water-polygons-split-3857.zip"

mkdir -p "$SOURCES_DIR" "$TEMP_DIR"

# Resumes partial downloads; osmdata.openstreetmap.de in particular is slow to answer.
download() {
  local url=$1 dest=$2
  if [ ! -s "$dest" ]; then
    wget --tries=5 --timeout=180 --waitretry=15 -c -nv -O "$dest.part" "$url"
    mv "$dest.part" "$dest"
  fi
}

if [ -z "${OSM_PBF:-}" ]; then
  if [ "$AREA" = planet ]; then
    OSM_PBF="$SOURCES_DIR/planet.osm.pbf"
    download "$PLANET_URL" "$OSM_PBF"
  else
    OSM_PBF="$SOURCES_DIR/$(basename "$AREA").osm.pbf"
    download "https://download.geofabrik.de/$AREA-latest.osm.pbf" "$OSM_PBF"
  fi
fi
export OSM_PBF
export OCEAN_ZIP="$SOURCES_DIR/water-polygons-split-3857.zip"
download "$OCEAN_URL" "$OCEAN_ZIP"

bbox_args=()
if [ -n "${BBOX:-}" ]; then
  bbox_args=(--bbox "$BBOX")
fi

# Keeps the extension, which tells martin the output format.
tmp="${OUT%.mbtiles}.tmp.mbtiles"
rm -f "$tmp"
# shellcheck disable=SC2086 # MARTIN_ARGS is a list of arguments.
"$MARTIN" cp --mode bulk --config "$HERE/shortbread.yaml" \
  --format mlt --min-zoom 0 --max-zoom 15 --temp-dir "$TEMP_DIR" "${bbox_args[@]}" ${MARTIN_ARGS:-} \
  --set-meta "name=Shortbread" \
  --set-meta "description=NavigaTUM's basemap in the Shortbread schema (https://shortbread-tiles.org/)" \
  --set-meta "attribution=<a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\">&copy; OpenStreetMap contributors</a>" \
  --output-file "$tmp"
mv "$tmp" "$OUT"
