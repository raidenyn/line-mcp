## Why

line-mcp runs two harness tools from November (`hook-runtime` 0.1.6, `verify-gate` 0.2.4) beside husky, commitlint and
rules that exist only as prose. Nothing stops an agent from pushing or opening a pull request without verification, no
harness version reaches telemetry, and the Bank MCP board names a conductor that no longer exists. Harness v5.0.0 covers
most of this. This change replaces what it covers, keeps the rest on purpose, and records each decision and loss.

## What Changes

Status of this table: **agreed by the owner on 2026-12-23**, with every loss L1 to L7.
The PR column refers to the slices in `brainstorm.md`.

| # | Today | Harness v5.0.0 | Decision | Lost | PR |
|---|---|---|---|---|---|
| 1 | `hook-runtime` 0.1.6, `verify-gate` 0.2.4, both checked in CI | 0.11.0, 0.9.1 | replace (update) | nothing | 1 |
| 2 | One verify command on edit, ticked task and turn end | gate levels `turn-end` and `task-end` | replace: `turn-end` runs `scripts/verify-changed.mjs`, limit 60 s | **L1** | 1 |
| 3 | `pnpm run verify` before a PR, by prose | `task-end`, plus the rule `repo-pr-verified` | replace the prose; keep the script for people | nothing | 1 |
| 4 | `pnpm run verify:all`, live e2e | none | keep, by hand | nothing | - |
| 5 | `.husky/commit-msg`, `@commitlint/*`, its config, the `commitlint` script | `commits` | replace | nothing: same verdicts | 1 |
| 6 | CI job `commit-policy`, four checks, required by the ruleset | `commits lint` | replace the commands; keep the job name and the four checks | **L2** | 1 |
| 7 | `.husky/pre-commit`, gitleaks on staged changes | none | keep, moved to `.githooks/pre-commit` | nothing | 1 |
| 8 | husky's `prepare` switches hooks on at `pnpm install` | none | keep: `prepare` sets `core.hooksPath` to `.githooks` | **L3** | 1 |
| 9 | gitleaks in CI, `.gitleaks.toml` | none | keep | nothing | - |
| 10 | `AGENTS.md` (187 lines), `CLAUDE.md` as its import, unchecked | `instruction-files` | add: import mode, no node files, cap 200 | nothing | 1 |
| 11 | Commit, push and search rules as prose | `commit-types`, `push-verified`, `search-first`, `harness-read-only` | replace; own copy of `commit-types`, because the shipped text allows `style` and `revert`, which are rejected here | **L4** | 1 |
| 12 | Hard rule: never edit the LTSM assets, prose | a rule with `protects` | replace with an enforced rule | nothing | 1 |
| 13 | Hard rules: never publish; one server per data root | a gate can deny a publish once, not always | keep the prose; add a deny-once gate for publishing | nothing | 1 |
| 14 | Superspec v4, no stamp | the fork's v6, `superspec-setup`, `superspec-guards`, decision policy | replace | **L5** | 2 |
| 15 | `config.yaml`: `Verify:` line per task (tested), TDD, `handoff.md` | none | keep | nothing | 2 |
| 16 | `AGENTS.md`: run apply in the host's worktree, finalize by hand | v6 stays in the session's worktree and has its own ship flow | drop | **L6** | 2 |
| 17 | Change type → process table, review rules | v6 reviews; `head-review-ready` for PRs that touch `openspec/changes/` | keep the table and the review rule for other PRs | nothing | 2 |
| 18 | Session context at start, both hosts | none | keep | nothing | - |
| 19 | `.claude/settings.json` allow-list and plugins, with their tests | none | keep; the runtime owns only its hook entries | nothing | - |
| 20 | `openspec-*` skills, `regex-from-messages`, repo-search index rules, devcontainer, release tooling, CODEOWNERS | none | keep | nothing | - |
| 21 | No harness versions in telemetry | the updated runtime | add; no address committed | nothing | 1 |
| 22 | Board 4 with an earlier conductor | `project-conductor`, `task-run`, `conductor-guards` | replace | **L7** | 2, board |

### Losses agreed

- **L1: lint on every edit.** With two levels an edit starts no check, so `eslint --fix` no longer runs after each edit.
  Lint errors arrive at the next ticked task or turn end. In return each edit is about 4 s faster and a direct
  `gh pr create` is denied until `task-end` has passed. The alternative keeps one command and leaves the pre-PR check
  as prose.
- **L2: `Merge ...` PR titles.** commitlint exempts them; the new title check rejects them. Commit messages stay exempt.
- **L3: hooks in other worktrees.** All 22 worktrees share one `core.hooksPath`. Once one installs the new `main`,
  branches without `.githooks/` run no local hooks until they take `main`; an old branch's `pnpm install` switches it back.
  CI still checks commits and secrets. This ends when the old branches are gone.
- **L4: rules always in context.** The rule text arrives at its moment; `AGENTS.md` keeps one pointer line per rule.
- **L5: Superspec v4 text.** `README.md` and `INTEGRATION.md` go; their only local edits are a rename. `design` becomes
  required for every change.
- **L6: the finalize exception.** The local rule for writing and pushing `finalize.md` by hand goes; v6's flow
  archives, opens the draft PR and follows it to the merge.
- **L7: the old conductor.** Its thread can no longer run the board. #133 is assigned to it with no work on its branch
  and needs a restart or a release by the owner.

### What is left of #104

- Covered: the turn-end gate; protected LTSM assets, `.git/`, `.env`, `.line-auth.json`, `.line-mcp-tokens.json` and
  `data/` against edit tools, if added to the rule of row 12.
- Covered on the server: direct and forced pushes to `main`, by the ruleset.
- Left: `.env.*` variants (`protects` has no patterns), shell writes to protected paths, a hard deny of publishing,
  `curl | sh`, and `rm -rf` outside the repository.

Closing or changing #104 is the owner's decision.

### Before the first replacement

- Archive `migrate-to-pnpm`: merged in #162, all tasks done, never finalized. Its unsynced spec requires husky and
  commitlint, so it is synced first and then changed here.
- Mentions of husky and commitlint stay in history: `openspec/changes/archive/` and the frozen `docs/superpowers/`.
  The issue's search criterion is read as "outside those two folders".

## Capabilities

### New Capabilities

- `commit-policy-checks`: which commit messages and PR titles are accepted, and where they are checked.
- `agent-rule-delivery`: which rules reach an agent at which moment, and which commands and paths they deny.

### Modified Capabilities

- `agent-verify-hooks`: two levels instead of one command; no edit trigger; more copied tools checked in CI.
- `workspace-package-management`: commit messages are no longer checked through husky and commitlint.

## Impact

- `.agents/`, `.claude/settings.json`, `opencode.json`, `.githooks/`, `.husky/`, `package.json`, `pnpm-lock.yaml`,
  `.github/workflows/ci.yml`, `scripts/`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/RELEASING.md`.
- Tests that pin the replaced files change with them: `agent-policy`, `commit-policy`, `ci-commit-policy`,
  `verify-entrypoint` and `lint-file`. Their accept and reject cases stay.
- No product code. Three development dependencies fewer (husky and two commitlint packages); none added.
- Contributors run `pnpm install` once; agent hosts restart after each PR.
