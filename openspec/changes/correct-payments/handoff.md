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

### Older build

Old commit: `b97c8e5a014cfe6d76557a3758fc2424eec9f057` (merge base with `origin/main`), built from `git archive` in a scratch folder. This branch made a synthetic ledger with a corrected LINE alert (100.00 to 110.00), a corrected linked alert (50.00 to 51.00) and a corrected added payment (20.00 to 25.00); a copy was opened by the old build with `BANK_RECONCILIATION_WRITES=off`, then again by this branch.

- Old list: 100.00, 50.00 and 20.00 THB, the amounts of the messages and the addition; no row has `corrected`; the history of each row is complete.
- Old total: outcome 170.00 over 3 payments.
- Reopened: rows with their history, the summary and the total (outcome 186.00) are the same as before the copy.
