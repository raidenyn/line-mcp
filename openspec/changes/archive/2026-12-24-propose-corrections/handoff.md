# Handoff — propose-corrections

## Change

- Change id: `propose-corrections`
- Change folder: `openspec/changes/propose-corrections/`

## State

- Current task: none — the tasks are complete; next are the whole-branch review, the receipt, verify and finalize
- Head commit: `0a09309` on `feat/196-propose-a-correction-when-a-checked-tran` (the gate ran on it; this file is committed after it)
- Tasks: 3 of 3 complete

## Verified

- `./verify task-end` — passed (lint, openspec, instructions, rules, tests) on a clean checkout of `0a09309`
- Task 1.1: lint, build, `vitest run packages/bank-mcp packages/server tests/smoke/mock-line-smoke.test.ts` — 1257 passed
- Task 2.1: composition, register-tools and release tests — 248 passed
- Size: `git diff --shortstat origin/main...HEAD -- . ':!openspec'` — 30 files, 960 insertions, 101 deletions (estimate of the task: about 1,200 lines, 14 files)

## Changed existing assertions

- `ledger/refresh.test.ts`, "never replaces the facts of a checked transaction" and "never changes a checked transaction": the facts are still unchanged; the change log now has one `correction_proposed` entry instead of none
- `ledger/template-check.test.ts`, "leaves out a checked transaction" is now "gives other facts of a checked transaction as a proposal, unless they are pending or rejected"
- Only the new field, table or step: step lists and counts in `ledger/ledger-store.test.ts`; `kind` in one effect of `template-check.test.ts`; `proposed_corrections: 0` in the `ledger-store`, `refresh`, `refresher`, `ledger-tools` and smoke tests; `correction: null` in `list-transactions.test.ts`; the table in `contracts.test.ts`

## For the next task (#197)

- Table `ledger_corrections` (step 12); `LedgerStore.correctionOf` is the one place a read becomes a proposal
- Rejections in force are those after the last accepted `seq` (`IN_FORCE` in `ledger-store.ts`), so deciding in `seq` order matters

## Remaining

- Whole-branch review, apply receipt, verify, pull request

## Risks

- Existing tests that can fail on a busy machine: see "Dependencies and intermediate states" in `plan.md`
