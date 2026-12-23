## Design Summary

Status: **agreed by the owner on 2026-12-23**, with the table and every loss in `proposal.md`.
Input: https://github.com/raidenyn/agentic-development-skills/issues/22, read on 2026-12-23 against `main` at `c239c4e`.

Install the published harness release v5.0.0 in two pull requests, merged one after another, then onboard the board:

1. **Tools** (this change): archive `migrate-to-pnpm`; update `hook-runtime` and `verify-gate`; install `commits`,
   `instruction-files`, `rule-engine` and `hooked-rules`; remove husky and commitlint.
2. **Superspec and guards** (its own change): migrate the schema with no change open; install `superspec-guards` and
   `conductor-guards`; add the decision policy, with the conductor's rows.
3. **Board**: onboard Bank MCP, then prove it with one real task.

Superspec comes second because this change is planned on schema v4 and has to finish on it.

## Alternatives Considered

### Alternative A: everything in one pull request
- **Pros**: one review, one restart of the hosts.
- **Cons**: replaces the schema under this open change; mixes a large generated diff with the commit-policy cutover.
- **Why not chosen**: hard to review and hard to revert in part.

### Alternative B: one pull request per tool
- **Pros**: smallest diffs.
- **Cons**: eight reviews; every one touches `lock.json`, `harness.json`, CI and `AGENTS.md`.
- **Why not chosen**: the issue asks for as few as can be reviewed well.

## Agreed Approach

The two pull requests and the board step in the summary, one after another, never stacked.

## Key Decisions

- The table and losses L1 to L7 in `proposal.md` are agreed, so the verify gate gets two levels.
- The `localhost` test failure is fixed first, in a pull request of its own.
- Archived changes and `docs/superpowers/` keep their mentions of husky and commitlint.

## Evidence

- **Commit checkers.** `commits` 0.2.0 with the settings `harness-setup` suggests for line-mcp, against commitlint 21.2.1:
  the same verdict on all 171 commits of `main` (147 accepted, 24 rejected by both; `main` has fewer than the 200 the
  issue names) and on 31 seeded messages. The seeds cover all twelve rules, warnings included.
  As a PR title, the three exempt `Merge ...` forms pass commitlint and fail `lint --title`.
- **Rules.** `commitlint --print-config` shows the rules, levels and limits the issue lists.
- **Superspec.** The local schema equals fork commit `1d6c653` (v4). The only local edits rename
  `sdd-plus-superpowers` to `superspec` in `README.md` and `INTEGRATION.md`.
- **Timings, one run each.** Edit lint 4.1 s; `verify-changed` after a one-file package edit 12.4 s and 14.3 s;
  `pnpm run verify` 62 s.
- **Baseline.** `pnpm run verify` fails on the dev server before any change: 9 of 1132 tests, all in
  `packages/line-mcp/src/auth/oauth-router.test.ts`. Listening on `localhost` binds `::1`, connecting uses `127.0.0.1`.
  The file passes (76 of 76) with `NODE_OPTIONS=--dns-result-order=ipv4first`; the last CI run on `main` passed.
