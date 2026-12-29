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
