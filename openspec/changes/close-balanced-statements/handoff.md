# Handoff — close-balanced-statements

## Change

- Change id: `close-balanced-statements` (issue #290, task `statement-reconciliation/m3/8`)
- Change folder: `openspec/changes/close-balanced-statements/`

## State

- Current task: `1.1 Store closures and deferrals and show them` (planning is complete, nothing is implemented)
- Head commit: the commit that adds this file, on `feat/290-close-a-balanced-statement-and-reopen-it`
- Tasks: `0` of `11` complete

## Verified

- `pnpm exec openspec validate --all --strict` — 14 passed, 0 failed
- Reviews of proposal, design, specs, tasks and plan — each ended without a critical or high finding; the rounds are in `brainstorm.md`, "Decided without you"

## Remaining

- Tasks 1.1 to 3.2 in their order, by `plan.md`

## Risks

- Every write that changes something judges each closed bill again, about 14 ms for 100 entries: accepted in `design.md`, measured in task 3.1
- After task 1.4 and before 1.5 a closed bill does not open again when something changes: do not release or push for review in between

### Older build

Run on 2026-12-29 against a build of `bdf0969df57ef8afbf0baa01e4e6ea28b0d30772` (the merge base with `origin/main`), on copies of a
synthetic data root with standalone accounts: a closed bill, an open one and one opened again by an unlink, each with a deferral.

- Old list: with the writes off, showed the closed bill as `reconciled` and the other two as `open`, without `closed_at`, reasons or deferrals.
- Old total: the same outcome of 10,515.00 THB over 6 payments, and this branch then showed states, rows, deferrals and totals unchanged.
- Reopened: the bill opened again by this branch stayed `open` in the old build, at the same revision, with no reasons shown.
- After the old changes: the old unlink and correction left `reconciled`; here the bill was `open` (`linked_row_changed`, `entry_open`, `linked_difference`) and the deferral was gone.
- Write time: median 338 ms of ten `hide` and `restore` writes on 24 closed bills of 100 entries, each judging all 24.
- Refresh time: median 9.6 ms of twenty refreshes that brought nothing on the same ledger, and no bill was judged.

