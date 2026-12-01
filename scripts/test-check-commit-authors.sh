#!/usr/bin/env bash
# Tests scripts/check-commit-authors.sh on identities and trailers it must
# reject or let through, in a scratch repository.

set -euo pipefail

check=$(cd "$(dirname "$0")" && pwd)/check-commit-authors.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GIT_AUTHOR_NAME='Jane Doe' GIT_AUTHOR_EMAIL=jane@example.com
export GIT_COMMITTER_NAME='Jane Doe' GIT_COMMITTER_EMAIL=jane@example.com
git init -q "$tmp/repo"
cd "$tmp/repo"
git() { command git -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"; }
failed=0
expect() {
    local want=$1 got=pass
    shift
    "$check" "$@" >/dev/null 2>&1 || got=fail
    if [[ $got != "$want" ]]; then
        echo "expected $want, got $got: check-commit-authors.sh $*" >&2
        failed=1
    fi
}
message() {
    printf 'feat: add a thing\n\n%s\n' "$1" >"$tmp/msg"
    echo "$tmp/msg"
}

expect pass --message "$(message 'Assisted-by: Claude Opus 5.5 <noreply@anthropic.com>')"
expect pass --message "$(message 'Co-authored-by: Jane Roe <jane.roe@example.com>')"
expect pass --message "$(message 'Co-authored-by: Claude Monet <claude@example.com>')"
expect pass --message "$(message '# Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>')"
expect fail --message "$(message 'Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>')"
expect fail --message "$(message 'co-authored-by: Claude <noreply@anthropic.com>')"
expect fail --message "$(message 'Co-authored-by: GitHub Copilot <copilot@github.com>')"
expect fail --message "$(message 'Co-authored-by: Cursor Agent <cursoragent@cursor.com>')"
expect fail --message "$(message 'Co-authored-by: GPT-5 <someone@example.com>')"
GIT_AUTHOR_NAME='Claude Code' GIT_AUTHOR_EMAIL=noreply@anthropic.com \
    expect fail --message "$(message 'Assisted-by: Claude Code <noreply@anthropic.com>')"
GIT_COMMITTER_NAME=Copilot GIT_COMMITTER_EMAIL=198982749+Copilot@users.noreply.github.com \
    expect fail --message "$(message '')"

expect pass --author '<1234567+jane-doe@users.noreply.github.com>'
expect pass --author '<29139614+renovate[bot]@users.noreply.github.com>'
expect fail --author '<209825114+claude[bot]@users.noreply.github.com>'
expect fail --author '<198982749+copilot-swe-agent[bot]@users.noreply.github.com>'

: >"$tmp/empty"
expect pass --squash-message "$tmp/empty"
expect pass --squash-message "$(message 'Assisted-by: Claude Opus 5.5 <noreply@anthropic.com>')"
expect fail --squash-message "$(message 'Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>')"

git commit -q --allow-empty -m 'feat: a human commit'
git commit -q --allow-empty -m 'feat: an assisted commit' -m 'Assisted-by: Claude Opus 5.5 <noreply@anthropic.com>'
expect pass HEAD~1..HEAD
git commit -q --allow-empty -m 'feat: a co-authored commit' -m 'Co-authored-by: Claude Opus 5.5 <noreply@anthropic.com>'
expect fail HEAD^!
git reset -q --hard HEAD~1
GIT_AUTHOR_NAME=Claude GIT_AUTHOR_EMAIL=noreply@anthropic.com git commit -q --allow-empty -m 'feat: an AI-authored commit'
expect fail HEAD^!
expect pass HEAD~1^!

expect fail --bogus
exit "$failed"
