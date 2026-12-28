# Handoff — adopt-original-amounts

## Change

- Change id: `adopt-original-amounts`
- Change folder: `openspec/changes/adopt-original-amounts/`
- Task: https://github.com/raidenyn/line-mcp/issues/282 (`statement-reconciliation/m2/6`)

## State

- Current task: verify and finalize; all tasks are done and the branch review ended at round 2
- Head commit: the commit that holds this file, on `feat/282-adopt-a-bill-s-foreign-amount-for-a-baht`
- Tasks: `11` of `11` complete

## Verified

- `pnpm exec openspec validate --all --strict` — passed
- Planning reviews of proposal, design, specs, tasks and plan — each ended without a critical or high finding; `brainstorm.md` has the rounds
- `./verify` after each task — passed; `tests/smoke/statement-reconciliation.test.ts` — passed

### Older build

Run on 2026-12-28 against a build of `aa077686dc252a9e62aaa6c8259f0bf8ccc0c2ec` (the merge base with `origin/main`), on copies of a
synthetic data root with a standalone account and a purchase of 1,200.00 THB that took 35.00 USD and was settled at 1,250.00 THB.

- Old list: showed 1,200.00 THB at the billed value 1,250.00, `settlement.original: null`, the link, and the same total.
- Old unset: answered `internal_error`; the database refused the write and the row and the totals did not change.
- Old delete: the statement and its link went; the row kept 1,200.00 THB at 1,250.00, with a warning that names `revert`.
- Reopened: this branch showed 35.00 USD with the original 1,200.00 THB and the settlement on both copies, total 1,250.00.

All four are what `design.md` § Migration Plan and § Risks / Trade-offs name.

## Remaining

- Verify (`./verify task-end` on the clean checkout), finalize, the pull request and its head review

## Risks

- Those of `design.md` § Risks / Trade-offs
