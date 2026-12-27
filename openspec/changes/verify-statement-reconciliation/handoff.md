# Handoff — verify-statement-reconciliation

## Change

- Change id: `verify-statement-reconciliation`
- Change folder: `openspec/changes/verify-statement-reconciliation/`
- Issue: https://github.com/raidenyn/line-mcp/issues/262 (task `statement-reconciliation/m1/9`)

## State

- Current task: `4.1`; then the whole-branch review, the receipt and `finalize`
- Head commit: the commit that holds this file, on `fix/262-verify-reconciliation-across-upgrades-an`
- Tasks: `4` of `4` complete with this commit

## Verified

- `./verify` — passed after each of tasks 1.1 to 3.1
- `pnpm exec vitest run tests/smoke/statement-reconciliation.test.ts` — 17 of 17
- The proof can fail: without the refund pairs in the totals scenario 4 fails, and without the transaction of a write
  the crash inside the links fails (on copies of the worktree)
- `./verify task-end` — run on the commit that holds this file (task 4.1)

## Acceptance criteria

1. Upgrade to reimport without lost history or duplicate spending: the "scenario 1" tests of the smoke file.
2. Two owners, failed refresh, late messages and rates, replay, no secrets, comments intact: the "scenario 2" tests.
   The repeat after two days stays in `statement-additions.test.ts` and `posted-entries.test.ts`, the messenger-only
   CLI in `tests/smoke/mock-line-smoke.test.ts`.
3. Backup and rollback, no M2 or M3 operation: the "scenario 3" tests and `README.md`. v1.1.0 itself was started once
   by hand on the restored and on the upgraded file (`prototype/rollback-v1.1.0.test.ts.txt`), not in CI.
4. A full refund across two months: the "scenario 4" test.
5. `./verify` and `./verify task-end`: task 4.1. Synthetic data only.

## Differences from the task

- The review of `activate` showed amounts in internal units; it now shows the row of `list_transactions`. The action
  is in no release.
- About 950 added lines in 10 files against an estimate of 450 in 7; 263 of them are the dump of the old ledger.

## Later tasks

- m2/1 and M3 have the smoke file as their tested baseline, and `ReviewItem.transaction` is a full ledger row.

## Remaining

- The whole-branch review, `apply.md`, `verify.md`, the pull request and its merge.

## Risks

- None known beyond those in `design.md`.
