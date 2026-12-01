#!/usr/bin/env bash
# Entry point of the basemap builder in compose.builder.yml: installs the martin release $MARTIN_VERSION into a plain
# Debian image, then runs build.sh with the same arguments.
set -euo pipefail

: "${MARTIN_VERSION:?MARTIN_VERSION must name a martin release, such as 2.0.0-beta.8}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

apt-get update -qq
apt-get install -qq --no-install-recommends --yes ca-certificates wget >/dev/null
bin="$(mktemp -d)"
wget -q -O "$bin/martin.tar.gz" \
  "https://github.com/maplibre/martin/releases/download/martin-v${MARTIN_VERSION}/martin-x86_64-unknown-linux-musl.tar.gz"
tar -xzf "$bin/martin.tar.gz" -C "$bin" martin

MARTIN="$bin/martin" exec bash "$HERE/build.sh" "$@"
