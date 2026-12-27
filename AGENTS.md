# AGENTS.md

Operational guide for agents working in this repository — the host-neutral
source of truth that `CLAUDE.md` imports. Architecture: `docs/ARCHITECTURE.md`.

This is a **LINE MCP server** — a pnpm-workspace monorepo of six TypeScript
packages (`packages/*`, `tsc -b`, CommonJS output) building two runnable
servers: the composed server (`@raidenyn/server`, seventeen tools) and the
standalone messenger server (`@raidenyn/line-mcp`, five tools).

## Commands

```bash
pnpm install         # install every workspace's deps from pnpm-lock.yaml (shared store, ~1 s when warm)
pnpm run build       # tsc -b — composite build of all six packages
pnpm run clean       # tsc -b --clean
pnpm start           # composed server: node packages/server/dist/cli.js (HTTP MCP on localhost:3000)
node packages/line-mcp/dist/cli.js                            # standalone messenger server
pnpm run lint        # eslint ., then the cognitive complexity check
pnpm run complexity [path]  # cognitive complexity per function; limit 15, see Code style
./verify             # after each logical step, once: the fast level, verify:changed and the complexity check
./verify task-end    # pre-PR gate, on a clean checkout: the fast level, then full lint, OpenSpec, rule checks and affected smoke tests
pnpm run verify      # everything, affected or not: lint, one tsc -b, strict OpenSpec validation, then unit/architecture/release/smoke
pnpm run verify:changed  # inner loop: changed/untracked .ts lint + affected tests
pnpm run verify:all  # verify + Docker smoke + packed line-client artifact check
pnpm run test:unit   # in-process unit / contract / migration + import-boundary tests
pnpm run test:smoke  # local LINE mock + compiled CLIs (no credentials, no Docker)
pnpm run test:e2e    # live LINE e2e (requires .line-auth.json; manual, pre-release only)
pnpm exec vitest run <file>                                    # single test file
pnpm exec vitest run tests/docker/docker-smoke.test.ts         # both Docker targets: healthz, tools/list, image layout
pnpm exec vitest run tests/artifacts/line-client-pack.test.ts  # packed line-client artifact check
node .agents/harness/commits/cli.mjs lint --range origin/main..HEAD   # validate the branch's commit messages
```

**Setup.** pnpm is the package manager, pinned exactly by `packageManager` in the root `package.json` (12.18.0).
Install it once with `npm install -g pnpm@12.18.0`. A different pnpm on `PATH` downloads and runs the pinned
version (`pmOnFail: download`, pnpm's default). Configuration lives in `pnpm-workspace.yaml`:
- `allowBuilds` is the reviewed list of dependency build scripts; an install
  that meets any other build script fails.
- `overrides` lists security overrides, each tied to one exact dependent version;
  `tests/release/package-manager.test.ts` holds the reviewed list.
- `verifyDepsBeforeRun: false` means `pnpm run`/`pnpm exec` never install
  implicitly.

For the fast install in a fresh worktree, pnpm's shared store (default `~/.local/share/pnpm/store`) must be on
the same filesystem as the worktrees, so it can hardlink instead of copying. A checkout that still has an
npm-installed tree must run `rm -rf node_modules packages/*/node_modules` once before its first `pnpm install`.
Installing over the npm tree leaves undeclared packages and old package-local binaries resolvable.

`LINE_API_BASE_URL` repoints the LINE client at a different gateway — tests and development only. Production
leaves it unset; any override still receives real LINE authorization headers, so only point it at a trusted endpoint.

## Workflow

**Branching**

- Start every new brainstorming/feature session on a fresh `type/<topic>`
  branch (`feat/`, `fix/`, `docs/`, `chore/`, …) created from `origin/main`.
- Never commit directly to `main`.
- Worktrees are created by the host: T3 Code can create one per thread, and
  `claude --worktree` starts Claude Code in one. Work in the checkout the
  host gave you; do not create ad-hoc `git worktree` checkouts.
- If `origin/master` is requested but absent, use `origin/main`.

**Change type → required process**

| Change type | Required process |
| --- | --- |
| typo, docs, dependency bump | no spec |
| bug fix | `openspec-propose` (quick path), or a regression test referenced in the PR |
| feature, protocol or auth change | full OpenSpec flow: `openspec-new-change` → `openspec-continue-change` (through plan) → `openspec-apply-change` → `openspec-verify-change` → `openspec-continue-change` (finalize: archives, then carries the PR to its merge) |

Other types (refactor, test, ci, build, perf): match the risk row; release/publish changes count as features; unsure → heavier row.

**Commits & PR titles — Conventional Commits, semver-mapped**

- Format `type(scope?): subject`. Allowed types: `feat`, `fix`, `refactor`,
  `test`, `docs`, `chore`, `ci`, `build`, `perf`.
- Breaking changes: `!` after the type/scope, or a `BREAKING CHANGE:` footer.
- Semver mapping: `feat` → minor, `fix` / `perf` → patch, breaking → major.
- The `commit-msg` hook in `.githooks/` (switched on by `pnpm install`) checks
  local commits; CI checks every PR commit and the PR title, so `--no-verify`
  cannot bypass repository enforcement.
- **Name every PR in the identical format** — squash-merge turns the PR
  title into the commit subject on `main`.

**Pre-PR gate (mandatory)**

- Run `./verify` once after each logical step, and no lint, build or suite beside
  it. Ticked tasks and turn ends run it too, and repeat nothing that passed.
- Before creating any PR, a draft included: commit, run `./verify task-end` on
  the clean checkout (shell timeout at least 320 s), push that commit, and check
  that the remote branch holds it and the PR targets `main`. Run it again before
  you update a PR. Agents cannot push without a current fast pass, nor run
  `gh pr create` without a full one.
- Touched `Dockerfile` or `docker-compose.yml`, or line-client packaging,
  vendoring, or `assets` → also run `pnpm run verify:all`: it adds the Docker
  smoke and the packed-artifact checks.

**Verification ladder** — run the cheapest rung that covers the change.

| Rung | Command | When | Measured wall time |
| --- | --- | --- | --- |
| 0 | `./verify` (`pnpm run verify:changed`) | Each logical step (`./verify` adds the complexity check): for the files that changed since the last pass, at first those that differ from `origin/main`: lint, `tsc -b` when package sources changed, then the affected tests | 30–50 s for a source of `bank-mcp` or a whole branch, less for others; the limit is 60 s; ~0.3 s with no changes |
| 1 | `./verify task-end` | Before opening or updating a PR | ~40–65 s (warm cache) |
| 2 | `pnpm run verify:all` | `Dockerfile`/`docker-compose.yml` or line-client packaging/vendoring/`assets` changed | Always rebuilds both images (fails without a daemon), then runs the smoke and pack checks; pack rung ~35 s |
| 3 | `pnpm run test:e2e` | Manual, pre-release only (needs `.line-auth.json`) | not measured |

Affected tests are those that import a changed file, also from another package through `dist`, and those that read
it from disk. A new test that reads files needs a line in `READERS` of `scripts/verify-changed.mjs`. CI runs every test.
Measured on a 4-core Linux container with a warm `node_modules`.

**Code review**

- A PR with an OpenSpec change is reviewed by the schema's own flow, which
  records a `Head review:` line in the PR. The rest of this section is for
  other PRs.
- Independent review before human review for any change over ~100 changed lines (lockfiles excluded) or
  touching more than one package. The reviewer starts with fresh context — a new session or a subagent — and
  gets only the issue and `git diff origin/main...HEAD`, never the implementer's narrative. Use whatever the host
  offers, e.g. Claude Code's `/code-review`, or `superpowers:requesting-code-review` where Superpowers is installed.
- Open the PR as a draft, post the findings inline (below), fix them, then
  mark it ready for human review.
- If a PR already exists for the branch, post review findings as inline
  comments anchored to the relevant lines of that PR; report in chat only
  when there is no PR.

## Code style

`pnpm run lint` must pass. Match the conventions of the file you are editing.

Every function in `packages/`, `scripts/` and `tests/` has a cognitive complexity of at most 15, tests included:
split a function instead of raising a limit. Files listed in `overrides` of `biome.json` keep the limit given there,
which may only go down (lower it in the same step as the code). Biome suppression comments fail the check.

## Agent hooks

The tools in `.agents/harness/` are copies of a published release (settings in
`.agents/harness.json`; never edit the copies, `update` brings new versions). On
Claude Code (`.claude/settings.json`) and OpenCode (`opencode.json`) they:

- run the fast level, the complexity check included, after a ticked task in `openspec/changes/*/tasks.md` and at
  every turn end; a failure blocks up to three times, an unchanged tree runs nothing.
  If a test or gate file changed after a failure, the owner or a non-editing reviewer
  must accept it before a pass counts;
- deliver the rules below at their moments, and deny what a rule gates.

`.claude/hooks/session-context.mjs` adds up to 30 lines at session start
(branch, status, diff, OpenSpec changes, CI); on OpenCode through `.opencode/plugin/line-mcp-harness.ts`.

`.claude/settings.json` only allow-lists safe commands; it has no `ask` or `deny`
rules. Personal overrides go in the untracked `.claude/settings.local.json`.

Before starting an agent in a clone you do not trust, read
`.claude/settings.json`, `opencode.json`, `.agents/harness.json`,
`.agents/harness/`, `.agents/hooked-rules/`, `scripts/verify-changed.mjs`, `scripts/complexity.mjs` and
`biome.json`: they run on every tool call and turn end.

## Hard rules

- Never edit `packages/line-client/assets/ltsm/*` (proprietary LINE artifacts); edit tools are denied there.
- Never `npm publish` or `pnpm publish` any package — public npm distribution is not approved.
  Public **container images** are approved: the owner accepted the LINE LTSM
  redistribution risk permanently on 2026-11-16 (see
  `packages/line-client/THIRD_PARTY_NOTICES.md`), and the `Publish Docker`
  workflow publishes them to public GHCR with `GITHUB_TOKEN`.
- Never run two servers against the same data root.

## Doc map

- `AGENTS.md` — this file; the host-neutral agent guide that `CLAUDE.md` imports.
- `README.md` — user-facing overview, tool tables, Docker usage, security notes.
- `docs/ARCHITECTURE.md` — packages, guides, auth, persistence, Docker, test
  details. **Update it in the same PR as any structural change.**
- `specs/*.md` — reverse-engineered LINE protocol reference.
- `openspec/specs/*` — behavioral source of truth, validated in CI with `pnpm exec openspec validate --all --strict`.
- `openspec/changes/*` — active designs and implementation plans; new designs go here; keep each change's `handoff.md` current before ending a session (template: `openspec/templates/handoff.md`).
- `docs/superpowers/specs/` + `docs/superpowers/plans/` — frozen archive; do not add new designs here.
- `.agents/skills/` + `.claude/skills/` — `openspec-*` skills; the latter links the former for Claude Code.
- `packages/line-client/THIRD_PARTY_NOTICES.md` — LTSM distribution policy.
- `docs/RELEASING.md` — commit enforcement, version policy, release workflow,
  and the one-time `v0.1.0` bootstrap runbook.

## Hook-delivered rules
<!-- hooked-rules:begin -->
- Conventional Commits for commits and PR titles — .agents/hooked-rules/commit-types.md
- In a conductor run, hand off the phase before you stop; see task-run. — .agents/harness/conductor-guards/rules/conductor-run.md
- Never edit .agents/harness/: it is an installed release of the tools — .agents/harness/hooked-rules/rules/harness-read-only.md
- Ready and merge need a Head review line that covers the PR head — .agents/harness/conductor-guards/rules/head-review-ready.md
- Push only after verify passed for the current tree — .agents/harness/hooked-rules/rules/push-verified.md
- Auto-merge: required checks of `main` enforce `./verify task-end` and `verify:all` — .agents/hooked-rules/repo-auto-merge.md
- Cognitive complexity of a function: at most 15; split it, never raise a limit — .agents/hooked-rules/repo-complexity-limit.md
- A structural change updates docs/ARCHITECTURE.md in the same PR — .agents/hooked-rules/repo-docs-in-same-pr.md
- Never publish an npm package — .agents/hooked-rules/repo-no-publish.md
- Tests: one `./verify` per step; no unit test waits for real time or takes over 500 ms — .agents/hooked-rules/repo-one-test-run.md
- Verify the committed head before creating a PR — .agents/hooked-rules/repo-pr-verified.md
- Never edit LTSM assets, credentials, `.git/` or `data/` — .agents/hooked-rules/repo-protected-paths.md
- Search: repo-search first for where/why; grep for exact strings, YAML and extensionless files — .agents/harness/hooked-rules/rules/search-first.md
- Superspec: before each step reread its instructions; decide by openspec/decision-policy.md — .agents/hooked-rules/superspec-reminder.md
<!-- hooked-rules:end -->
