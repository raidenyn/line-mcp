# Handoff — keep-accounts-and-cards

## Change

- Change id: `keep-accounts-and-cards`
- Change folder: `openspec/changes/keep-accounts-and-cards/`
- Task: https://github.com/raidenyn/line-mcp/issues/138 (key `expense-ledger/m1-ledger/8`)

## State

- Current step: tasks done; whole-branch review next
- Branch: `feat/138-keep-accounts-and-their-cards`
- Tasks: 5 of 5 complete

## Verified

- `openspec validate keep-accounts-and-cards --strict` — valid
- The tests of `plan.md` were run in a throwaway copy at `7e8c902` with a working implementation, and pass.
- `pnpm run verify` on that copy, twice: 1611 of 1612 passed. Each time one 10 ms timing test of `regex-executor.test.ts`
  failed, a different one; that file is not touched here and passes alone (3 of 3 runs). One run of `7e8c902` itself passed.
- `./verify task-end` at `616c325` on a clean checkout: passed (75.9 s).
- Change size under `packages/` without documents: 13 files, +704/-26 (of it source without tests: 10 files, +380/-17).
- Changed existing assertions: `ledger-store.test.ts` expects schema steps 1 to 4 and the two new tables; its step 3 upgrade
  test now stops at step 3; `list-transactions.test.ts` gives its pattern an account identifier and expects the row's
  `account` and `card`.

## Remaining

- Whole-branch review, apply receipt, verify, finalize, pull request.

## Risks

- Name in the pull request: the calls listed under "Decided without you" in `brainstorm.md`.
- `regex-executor.test.ts` measures milliseconds and fails now and then on a busy machine, as the last three pull requests
  report. The gate needs a passing run: run it again when only that file fails.
