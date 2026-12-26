# Handoff — clear-dependabot-alerts

## Change

- Change id: `clear-dependabot-alerts`
- Change folder: `openspec/changes/archive/2026-12-26-clear-dependabot-alerts/`

## State

- Current task: `none — change complete`
- Head commit: `99cb37d` on `fix/248-clear-the-open-dependabot-alerts-in-pnpm` (code and ticks)
- Tasks: `4` of `4` complete

## Verified

- `pnpm run verify:all` — pass (2549 tests, both images, packed artifact)
- Open alert ranges against the lockfile — all 24 exclude the locked versions
- Whole-branch review — 0 critical, 0 high, 2 low

## Remaining

- Head review, ready and merge of https://github.com/raidenyn/line-mcp/pull/249

## Risks

- `ws` 8.21.0 advisory: alert 132 is auto-dismissed and outside this issue.
