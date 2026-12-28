# Handoff — hide-line-alerts

## Change

- Change id: `hide-line-alerts`
- Change folder: `openspec/changes/hide-line-alerts/`
- Task: https://github.com/raidenyn/line-mcp/issues/287 (`statement-reconciliation/m3/5`)

## State

- Current task: `1.1`, not started; the planning files are complete
- Head commit: the commit that holds this file, on `feat/287-hide-line-alerts-that-are-no-payments-an`
- Tasks: `0` of `11` complete

## Verified

- `pnpm exec openspec validate --all --strict` — passed
- Planning reviews of proposal, design, specs, tasks and plan — each ended without a critical or high finding; `brainstorm.md` has the rounds
- The SQL of step 23 and of the changed evidence — tried in a scratch script on a synthetic ledger; no test or product code is written yet

## Remaining

- All tasks of `tasks.md`, by `plan.md`, Execution `direct`

## Risks

- Those of `design.md`, Risks / Trade-offs

### Older build

Rehearsal on 2026-12-28 with the build of `a0af8f6c9b9c625beba4f39f5a3c467b5ba61258` (merge base), on a copy of a synthetic
data root of this branch with one hidden, one marked and one linked alert with an accepted day; writes off, one server at a time.

- Old list: the hidden alert is listed with `hidden: true` only and is in no total (150.00, 2 payments); the marked one and the
  accepted one show `evidence_changed: false`.
- Old unmark: `classify_transactions` takes the mark off; the row then counts (250.00, 3 payments).
- Reopened: this branch reads the same rows, `hidden` list, total and `ledger_status`; the unmarked row has
  `evidence_changed: false`.
