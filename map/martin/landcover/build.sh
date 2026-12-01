#!/usr/bin/env bash
# Regenerates the land cover underlay (martin sources `landcover_global` and `landcover_region`) from VersaTiles'
# land cover vectors (https://github.com/versatiles-org/landcover-vectors): ESA WorldCover 2021 with OSM's land use
# burned in, in one `landcover` layer with Shortbread's kinds. Both files are committed; rerun this only to pick up
# a new release of the land cover.
#
#   map/martin/landcover/build.sh
#
# The whole planet up to zoom 10 is 4.4 GB, so this keeps two tiers of about 8 MB each:
#   landcover_global.pmtiles  zooms 0-5, the whole planet, which MapLibre overzooms beyond zoom 5.
#   landcover_region.pmtiles  zooms 6-10 around the sites in data/sources/01_areas-extended.yaml (47.49-49.15 N and
#                             9.21-12.58 E), plus 0.6 degrees.
# Every tier is a source of its own because MapLibre draws nothing for a tile its source lacks, instead of
# overzooming a lower one. The style fades the global tier out between zooms 11 and 12: the region tier is opaque
# and hides it until then, and fades out itself from zoom 12, which would otherwise show the coarse global tier
# through it. Past the region's edge the land cover ends at zoom 12, where a 1920 px wide map reaches 0.17 degrees
# either side of its centre.
#
# Only reads the blocks it needs from download.versatiles.org, which takes seconds. Needs docker.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# The release has no dated name; the probe below prints the build time and git hash of the one it reads.
SOURCE=https://download.versatiles.org/landcover-vector/landcover-vector.versatiles
REGION_BBOX=8.6,46.9,13.2,49.8
# renovate: datasource=docker depName=versatiles/versatiles
VERSATILES_IMAGE=versatiles/versatiles:v5.16.0

versatiles() {
  docker run --rm -u "$(id -u):$(id -g)" -v "$HERE":/out "$VERSATILES_IMAGE" "$@"
}

versatiles probe "$SOURCE" 2>&1 | grep -E '"landcover:(buildtime|githash)"'
# MVT, not MLT: martin's static renderer cannot parse the FastPFOR-encoded MLT versatiles writes, and martin turns
# MVT into MLT itself for the webclient, which asks for MLT (mltTransformRequest in webclient/app/utils/map.ts).
versatiles convert --max-zoom 5 -c gzip "$SOURCE" /out/landcover_global.pmtiles
versatiles convert --min-zoom 6 --max-zoom 10 --bbox "$REGION_BBOX" -c gzip "$SOURCE" /out/landcover_region.pmtiles
