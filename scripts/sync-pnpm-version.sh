#!/usr/bin/env bash
# Pins every pnpm version to the one in webclient/package.json, which Renovate
# bumps. Renovate skips tests/ (config:recommended ignores **/tests/**), and
# pnpm/action-setup refuses to run when its `version:` and the packageManager
# field it reads disagree, so a pin left behind breaks CI.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n 's/^\s*"packageManager": *"pnpm@\([^"]*\)".*$/\1/p' webclient/package.json)
if [[ -z $version ]]; then
    echo "ERROR: webclient/package.json has no pnpm packageManager" >&2
    exit 1
fi

sed -i -E "s/(\"packageManager\": *\"pnpm@)[^\"]*\"/\1$version\"/" tests/package.json
sed -i -E "s/(npm install --global pnpm@)[^ ]+/\1$version/" webclient/Dockerfile
for workflow in .github/workflows/*.yml; do
    # A step ends at the next list item that is not nested deeper, such as run_install's.
    awk -v version="$version" '
        match($0, /^ *- /) { indent = RLENGTH; if (indent <= step) pnpm = 0 }
        /uses: pnpm\/action-setup@/ { pnpm = 1; step = indent }
        pnpm && /^ +version: / { sub(/version: .*/, "version: " version) }
        { print }
    ' "$workflow" >"$workflow.tmp"
    mv "$workflow.tmp" "$workflow"
done

# pnpm records its own version in the lockfile, so `--frozen-lockfile` fails until it is refreshed.
locked=$(sed -n '/^ *packageManagerDependencies:/,/^ *version:/ s/^ *specifier: *//p' tests/pnpm-lock.yaml)
if [[ $locked != "$version" ]]; then
    npx --yes "pnpm@$version" install --lockfile-only --ignore-scripts --dir tests
fi
