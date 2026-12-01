#!/usr/bin/env bash
# The indoor tiles (Dockerfile) and the basemap (compose.builder.yml) are rendered with the same martin binary that
# render-e2e.sh tests. Bumping one without the others makes the e2e gate test a different renderer than production.
set -euo pipefail
cd "$(dirname "$0")"

dockerfile_version="$(sed -n 's/^ARG MARTIN_VERSION=\(.*\)$/\1/p' Dockerfile)"
e2e_version="$(sed -n 's/^MARTIN_VERSION="\${MARTIN_VERSION:-\([^}]*\)}".*$/\1/p' test/render-e2e.sh)"
builder_version="$(sed -n 's/^ *MARTIN_VERSION: *\(.*\)$/\1/p' ../../compose.builder.yml)"

if [ -z "$dockerfile_version" ] || [ -z "$e2e_version" ] || [ -z "$builder_version" ]; then
  echo "ERROR: could not find MARTIN_VERSION in map/martin/Dockerfile, map/martin/test/render-e2e.sh or compose.builder.yml" >&2
  exit 1
fi
if [ "$dockerfile_version" != "$e2e_version" ] || [ "$dockerfile_version" != "$builder_version" ]; then
  echo "ERROR: MARTIN_VERSION differs: Dockerfile=$dockerfile_version, render-e2e.sh=$e2e_version, compose.builder.yml=$builder_version" >&2
  exit 1
fi
