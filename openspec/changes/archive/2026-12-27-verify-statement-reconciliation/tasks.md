## 1. The review in decimals

- [x] 1.1 Return the transaction of a link to review as `list_transactions` returns it, in `packages/bank-mcp/src/tools/reconcile-transactions.ts` with the types of `packages/bank-mcp/src/ledger/statement-replacement.ts`, and say so in the guide `packages/bank-mcp/docs/guide/tools/reconcile_transactions.md`. Test "shows the transaction of a link to review as the list does, with decimal amounts" in `packages/bank-mcp/src/contracts.test.ts` (spec Review of a staged version). (evidence: ./verify at 113e1cb)
  Verify: `./verify`

## 2. The proof of M1

- [x] 2.1 Add `tests/smoke/statement-reconciliation.test.ts` with the ledger `tests/support/ledger-v1.1.0.sql` and the preloaded scripts `tests/support/crash-in-write.cjs` and `tests/support/shifted-clock.cjs`: verified M1 scenarios 1 to 4 on the compiled server, 17 tests, and describe it in the smoke tests of `docs/ARCHITECTURE.md` (specs Interrupted work on a statement, Review of a staged version; acceptance criteria 1 to 4). (evidence: ./verify, smoke file 17/17 at 3ae921a; both breaks of plan step 4 fail it)
  Verify: `./verify && pnpm exec vitest run tests/smoke/statement-reconciliation.test.ts && grep -q 'statement-reconciliation.test.ts' docs/ARCHITECTURE.md`

## 3. The way back

- [x] 3.1 Say in "The copy before an upgrade" of `README.md` everything that a restore loses, how to try it on a copy of the data root and what that means for the LINE sign-in, and what an older version shows without the restore (acceptance criterion 3). (evidence: ./verify at 673bd96)
  Verify: `./verify && grep -q 'Try it on a copy first' README.md && grep -q 'refund pairs and hidden payments' README.md`

## 4. Gate

- [x] 4.1 Bring `handoff.md` of this change up to date with the evidence for each acceptance criterion, commit, and run the pre-PR gate on the clean checkout (acceptance criterion 5). (evidence: ./verify task-end on this commit)
  Verify: `grep -q 'task-end' openspec/changes/verify-statement-reconciliation/handoff.md && ./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
