# Handoff — record-manual-transactions

## Change

- Change id: `record-manual-transactions`
- Change folder: `openspec/changes/record-manual-transactions/`

## State

- Current task: `3.1 Gate`; after it the ship flow of the schema (review, receipt, verify, finalize)
- Head commit: the commit that adds this file, on `feat/255-record-and-undo-manual-ledger-entries`
- Tasks: `7` of `7` complete once the gate below passes

## Verified

Per acceptance criterion of the task:

- Added transaction scenarios 1 to 4: `pnpm exec vitest run packages/bank-mcp/src/tools/added-transactions.test.ts` — pass
- Skill check, two owners, rollback to the release before and the compiled server:
  `pnpm exec vitest run packages/server/src packages/bank-mcp/src tests/smoke/mock-line-smoke.test.ts` — 1787 passed
- Gate: `./verify task-end` and `pnpm run verify:all` run on the clean checkout of this commit; the result goes into the pull request

No complexity limit was raised; the one of `ledger/filter-sql.ts` in `biome.json` fell from 30 to 25.

What later tasks can use:

- `storeTransaction` and the write methods of `ledger/ledger-store.ts`
- the table `ledger_adjustments` and the column `revision`
- `visibilityConditions` of `ledger/filter-sql.ts`
- `requireReconciliationWrites(what)` for a further write of this kind
- `copyBeforeSteps` of `ledger/backup.ts`, which every later schema step gets by being a step

## Remaining

- Whole-branch review, `apply.md`, `verify.md`, archive and pull request

## Risks

- The Docker smoke and the live e2e were only edited by task 2.1; `verify:all` and the check `docker` run the first, the second is manual.
