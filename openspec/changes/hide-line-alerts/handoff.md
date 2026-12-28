# Handoff — hide-line-alerts

## Change

- Change id: `hide-line-alerts`
- Change folder: `openspec/changes/hide-line-alerts/`
- Task: https://github.com/raidenyn/line-mcp/issues/287 (`statement-reconciliation/m3/5`)

## State

- Current task: `none — change complete`; the whole-branch review, receipts and the pull request follow
- Head commit: the commit that holds this file, on `feat/287-hide-line-alerts-that-are-no-payments-an`
- Tasks: `11` of `11` complete

## Verified

- `./verify` — passed after each task
- `pnpm exec vitest run tests/smoke/statement-reconciliation.test.ts` — 26 of 26 passed
- `./verify task-end` — runs on the commit that holds this file; its result is in the pull request

## Remaining

- Whole-branch review, `apply.md`, `verify.md`, finalize and the pull request

## Risks

- Those of `design.md`, Risks / Trade-offs
- A version before step 23 keeps a hidden alert hidden and cannot restore it

### Older build

Rehearsal on 2026-12-28 with the build of `a0af8f6c9b9c625beba4f39f5a3c467b5ba61258` (merge base), on a copy of a synthetic
data root of this branch with one hidden, one marked and one linked alert with an accepted day; writes off, one server at a time.

- Old list: the hidden alert is listed with `hidden: true` only and is in no total (150.00, 2 payments); the marked one and the
  accepted one show `evidence_changed: false`.
- Old unmark: `classify_transactions` takes the mark off; the row then counts (250.00, 3 payments).
- Reopened: this branch reads the same rows, `hidden` list, total and `ledger_status`; the unmarked row has
  `evidence_changed: false`.
