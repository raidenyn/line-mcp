# Handoff — correct-payments

## Change

- Change id: `correct-payments`
- Change folder: `openspec/changes/correct-payments/`
- Task: https://github.com/raidenyn/line-mcp/issues/288 (`statement-reconciliation/m3/6`)

## State

- Current task: `1.1` — store a correction and show it; nothing is implemented yet
- Head commit: the commit that holds this file, on `feat/288-correct-the-amount-or-day-of-a-payment-a`
- Tasks: `0` of `11` complete

## Verified

- `pnpm exec openspec validate --all --strict` — passed
- A scratch database with better-sqlite3 — the SQL of step 24 runs, its indexes serve their searches, and its columns can be dropped in the order of `plan.md`, task 1.1

## Remaining

- All tasks of `tasks.md`

## Risks

- Those of `design.md`, Risks / Trade-offs
