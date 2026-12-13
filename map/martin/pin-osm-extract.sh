#!/usr/bin/env bash
# Pins the indoor features of geofabrik's newest Oberbayern extract in osm-extract.sha256 and uploads
# them to the release that map/martin/Dockerfile downloads them from. Needs osmium and a `gh` that may
# write to the repository.
set -euo pipefail

repo=TUM-Dev/NavigaTUM
tag=osm-extracts
latest=https://download.geofabrik.de/europe/germany/bayern/oberbayern/oberbayern-latest.osm.pbf

pin="$(dirname "${BASH_SOURCE[0]}")/osm-extract.sha256"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

url=$(curl -fsS --retry 5 --retry-all-errors -o /dev/null -w '%{redirect_url}' "$latest")
case "$url" in
  https://download.geofabrik.de/*/oberbayern-[0-9][0-9][0-9][0-9][0-9][0-9].osm.pbf) ;;
  *) echo "geofabrik redirected $latest to '$url' instead of a dated extract" >&2; exit 1 ;;
esac
source=${url##*/}
name=${source%.osm.pbf}-indoor.osm.pbf

curl -fsSL --retry 5 --retry-all-errors -o "$dir/$source" "$url"
curl -fsSL --retry 5 --retry-all-errors -o "$dir/$source.md5" "$url.md5"
(cd "$dir" && md5sum --check --quiet "$source.md5")
osmium tags-filter "$dir/$source" n/entrance nwr/indoor nwr/level -o "$dir/$name"
sha256=$(sha256sum "$dir/$name" | cut -d' ' -f1)

if ! gh release view "$tag" --repo "$repo" > /dev/null 2>&1; then
  gh release create "$tag" --repo "$repo" --prerelease \
    --title "OpenStreetMap extracts for CI" \
    --notes "The indoor features of Geofabrik's Oberbayern extracts, for map/martin/Dockerfile to build the indoor tiles from. © OpenStreetMap contributors, ODbL 1.0. Not a release of NavigaTUM."
fi
have=$(gh release view "$tag" --repo "$repo" --json assets --jq '.assets[].name')
if ! grep -qxF "$name" <<< "$have"; then
  gh release upload "$tag" --repo "$repo" "$dir/$name"
fi

echo "$sha256  $name" > "$pin"
