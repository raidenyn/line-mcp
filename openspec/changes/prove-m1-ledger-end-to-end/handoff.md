# Handoff — prove-m1-ledger-end-to-end

## Change

- Change id: `prove-m1-ledger-end-to-end`
- Change folder: `openspec/changes/prove-m1-ledger-end-to-end/`

## State

- Current task: `none — all tasks complete`; next: whole-branch review, receipt, verify, finalize
- Head commit: `ac75955` plus this record on `fix/144-prove-the-m1-ledger-end-to-end`
- Tasks: `5` of `5` complete

## Verified

- `./verify task-end` at `ac75955` — passed
- `pnpm run verify:all` at `ac75955` — passed (1870 tests, Docker smoke 8, packed line-client 7)

## Remaining

- Whole-branch review, apply receipt, verification, pull request

## Risks

- Session error and Hourly fetch are not observed; the owner deferred both on 2026-12-23 to before the M4 release

## For the pull request

Acceptance criteria:

1. Whole flow: `walks the whole M1 flow` in `tests/smoke/mock-line-smoke.test.ts`; it fails when no transaction is revised.
2. Rollback: `packages/server/src/ledger-rollback.test.ts`; it fails when the message cache gets another index.
3. Messenger suites unchanged: `verify:all` passed; no existing test changed (the branch only adds tests).
4. Four contracts: `packages/bank-mcp/src/contracts.test.ts`, 17 tests.
5. Compare cost, median with nothing new: 17 / 121 / 626 ms for 1,000 / 10,000 / 50,000 cached messages; first read 0.4 / 4.0 / 21.0 s (Node 26.15.1, development container). FX coverage: no KWD, CLF, BHD, VND. Session error and Hourly fetch: not observed, deferred by the owner on 2026-12-23 to before the M4 release, recorded under `## Amendments` of the RFC.
6. `./verify task-end` and `verify:all` passed.

Contracts changed: none. Areas changed: tests and documents, no product code.

Differences from the task: `pnpm run` for `npm run`; the table `fx_rates` is `ledger_fx_rates`; `request_range` takes no write keys; the branch is `fix/…`; the overview of the composed server keeps the words "bank transaction", which an existing test asserts.

Effects on later tasks: M2 to M4 extend `contracts.test.ts`.

Proposed new task: observe Session error and Hourly fetch on a real account before the M4 release.

Size: 730 lines added under `packages` and `tests`, in 5 files.
