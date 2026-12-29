# Handoff — investigate-differences

## Change

- Change id: `investigate-differences`
- Change folder: `openspec/changes/investigate-differences/`
- Issue: https://github.com/raidenyn/line-mcp/issues/289 (`statement-reconciliation/m3/7`)

## State

- Current task: none — planning is complete, implementation has not started; it waits for the apply instruction
- Head commit: the commit that adds this file, on `feat/289-investigate-a-differing-amount-and-recor`, on top of `acdd187`
- Tasks: 0 of 13 complete

## Verified

- `pnpm exec openspec validate --all --strict` — 14 passed, 0 failed
- Planning reviews of proposal, design, specs, tasks and plan — each ended without a critical or high finding (`brainstorm.md`, "Decided without you")
- Step 25 on the 24 steps with foreign keys on, in a scratch script with better-sqlite3 — applies, and its unique indexes refuse a second open investigation

## Remaining

- Task 1.1, then the others in the order of `plan.md`

## Risks

- To report in the pull request as extensions of the task: seven more refusals of `investigate` (`blocked`, `not_posted`, `entry_linked`, `transaction_linked`, `wrong_source`, `wrong_account`, `direction_differs`); one open investigation for an entry; `confirmed` refused for a hidden or marked row; a reopening without the entry when that has another payment or investigation; the first values of `added` at the upgrade; revision 2 of a confirmed added row
- From task 1.3 to 2.2 the smoke case that offers no investigation fails, as `plan.md` says

### Older build

Old commit: `acdd18720a9456026ea35099d97bd94d698746a7` (the merge base with `origin/main`), built from `git archive` in a scratch folder. The synthetic ledger had an account without LINE, an open investigation with an entry, one resolved as `different_payments` and a confirmed addition.

- Old list: with the writes off, the three payments without the field `investigation`, with the same links, revisions, history and statement. One difference besides: the payment under investigation had `needs_review: false`, since that build knows no investigation.
- Old total: outcome 610.00, income 0.00, count 3, the same as with this branch.
- Reopened: with this branch the answer was the same as before the old build opened the copy: rows, investigations, outcome, history and totals.
- After the old deletion: the old build, its writes on, deleted the statement; with this branch the open investigation was still open with `entry_id: null`, the resolved one kept its outcome without an entry, and the totals were the same.
