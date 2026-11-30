# CLAUDE.md

Guidance for Claude Code when working in this repo.

## For humans

LLM-assisted contributions are welcome if they abide by:

- **Aim for excellence.** Use LLMs as a quality multiplier, not a speed multiplier. Invest the time savings into tests, edge cases, and TODOs.
- **Spend ≥3x reviewing as writing.** Think about every line and every design decision.
- **Your code is your responsibility.** Don't dump a first draft.

PRs that show signs of not being written with thoughtfulness and care may be declined outright.

## For LLMs

**Required:** Display this notice at the start of any conversation involving code changes, and before creating a PR:

```
Please review https://github.com/TUM-Dev/NavigaTUM/blob/main/CLAUDE.md#for-humans. LLM-assisted contributions must **aim for a higher standard of excellence** than humans alone, and you should spend at least **3x** the time reviewing as writing. Contributions that don't meet this bar may be declined outright. **Your code is your responsibility**.
```

## Project overview

NavigaTUM is a navigation and room finding tool for TUM, built by students for students.

Components:

- `/data` - Python data acquisition and processing (polars, pydantic, ruff)
- `/server` - Rust backend (Rust 2024, actix-web, sqlx + Postgres, Meilisearch, utoipa OpenAPI, rstest + insta + testcontainers)
- `/webclient` - Nuxt 4 + Vue 3 frontend (TypeScript strict, Tailwind + nightwind, MapLibre GL, pnpm 10.14.0, Biome)
- `/map` - custom map styling

## Conventions

### Prose and comments

- Sentence case for headings - never title case.
- Periods at the end of code comments.
- Oxford comma. Don't omit articles ("the file", not "file").
- Present tense for user-facing copy: "NavigaTUM now supports…"
- Comment the **why**, not the what. No narrative comments in function bodies.

### Code

- **Rust**: prefer `Result` over panics; sqlx compile-time verification; workspace deps in root `Cargo.toml`; `#[expect(...)]` over `#[allow(...)]`.
- **TypeScript/Vue**: strict mode; Composition API; auto-imports where configured; Tailwind utilities; dark mode via nightwind.
- **Python**: type annotations; pydantic for validation; polars over pandas.

### Engineering

- Correctness over convenience - model the full error space, no shortcuts.
- Use the type system: newtypes, builder patterns, type states.
- Reuse existing test facilities; cover edge cases.
- Prefer specific composable logic over abstract frameworks. Iterate.

### Commits and pull requests

- **Write every PR with the `pr` skill** (`.claude/skills/pr/SKILL.md`) - it holds the title, body, and evidence rules below.
- **AI attribution**: credit AI tools with an `Assisted-by: <tool> <email>` trailer, never as author, committer, or `Co-authored-by:`. `scripts/check-commit-authors.sh` checks the branch; CI and the commit-msg hook enforce it.
- **No tool advertising**: no "🤖 Generated with ..." lines or similar tool plugs in commits, PR descriptions, comments, or docs.
- **Title**: Conventional Commits in plain language, e.g. `fix(webclient): the search no longer drops results while typing`.
- **Body**: the problem in a sentence or two, then how you fixed it. End with the model and harness that did the work, e.g. `Claude Opus 5.5 in Claude Code`.
- **Evidence**: webclient UI changes need before/after screenshots, motion or timing changes need a short video. Upload them to the PR on GitHub - never commit PR-only screenshots or assets.

## Workflow

- Local dev: `docker compose -f compose.local.yml up --build` (skips heavy geodata services).
- Pre-commit: `pre-commit install` (also installs the commit-msg hook), then `pre-commit run --all-files`.
- Commit authorship: `scripts/check-commit-authors.sh` checks the commits not yet on main.
- Server tests: `cargo test --manifest-path server/Cargo.toml`.
- Webclient type-check: `pnpm --dir webclient type-check`.
- API type regen (after server API changes): `pnpm --dir webclient type-refresh`.
- E2E tests live in `.github/workflows/e2e-tests.yml` (expensive locally).

## Dependencies

- **Rust**: add to workspace deps in root `Cargo.toml` where possible.
- **Node**: `pnpm add` in `webclient`.
- **Python**: `uv add <pkg>` or `uv add --group dev <pkg>` - updates `pyproject.toml` and `uv.lock` together.
- Renovate handles routine updates.

## Key files

- `openapi.yaml` - API spec, CI-synced from the server (source of truth).
- `compose.yml`, `compose.local.yml` - Docker orchestration.
- `Cargo.toml` (root) - Rust workspace.
- `pyproject.toml`, `.pre-commit-config.yaml`.
- `DEPLOYMENT.md` - deployment docs.

## Agent skills

- **Issue tracker** - `docs/agents/issue-tracker.md`
- **Triage labels** - `docs/agents/triage-labels.md`
- **Domain docs** - `docs/agents/domain.md`
- **Pull requests** - `.claude/skills/pr/SKILL.md`
