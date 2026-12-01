#!/usr/bin/env bash
# The server tests start their own Meilisearch container. Renovate only bumps the image in the
# compose files, so without this the test snapshots silently describe an older engine than the
# one users get. compose.yml is the source of truth; the test tag is rewritten to match it.
set -euo pipefail
cd "$(dirname "$0")/.."

tests_file="server/src/setup/tests.rs"
image_pattern='s/^[[:space:]]*image: getmeili\/meilisearch:\([^[:space:]]*\)[[:space:]]*$/\1/p'
# The tag that follows the Meilisearch container constructor, not the Postgres one.
tests_range='/meilisearch::Meilisearch::default()/,/\.with_tag(/'

compose_version="$(sed -n "$image_pattern" compose.yml)"
compose_local_version="$(sed -n "$image_pattern" compose.local.yml)"
tests_version="$(sed -n "${tests_range}s/^[[:space:]]*\.with_tag(\"\([^\"]*\)\")[[:space:]]*$/\1/p" "$tests_file")"

if [ -z "$compose_version" ] || [ -z "$compose_local_version" ] || [ -z "$tests_version" ]; then
  echo "ERROR: could not find the Meilisearch version in compose.yml, compose.local.yml, or $tests_file" >&2
  exit 1
fi
# Which file is right is a judgement call, so this mismatch is reported instead of fixed.
if [ "$compose_version" != "$compose_local_version" ]; then
  echo "ERROR: Meilisearch version differs: compose.yml=$compose_version, compose.local.yml=$compose_local_version" >&2
  exit 1
fi
if [ "$tests_version" != "$compose_version" ]; then
  sed -i "${tests_range}s/\.with_tag(\"[^\"]*\")/.with_tag(\"$compose_version\")/" "$tests_file"
  echo "Updated the Meilisearch test container in $tests_file from $tests_version to $compose_version"
  exit 1
fi
