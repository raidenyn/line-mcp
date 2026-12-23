## 1. Compare and re-read (`packages/bank-mcp`)

- [x] 1.1 Add schema step 3 to `ledger/schema.ts` and the per-owner queue `LedgerStore.oneAtATime`, with tests for a ledger that already has messages, the recorded steps, and the queue after a failure and across owners (design § Schema step 3, Refresh; spec Ledger schema steps, One compare per owner at a time). (evidence: ledger-store.test.ts 29/29 and ./verify at 3102cfd)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts`
- [x] 1.2 Add `ledger/compare.ts` and use it in the refresh, and write its outcomes in the store: changed, unreadable, failed and gone messages, the id-change rule and the possible-duplicate groups, with a refresh test for every row of the compare table and of the outcome table (design § Compare, Refresh, Writing an outcome, Change log; spec Changed message, Revised transaction, Changed message that no template reads, Failed re-read, One compare per owner at a time, Gone message, Imported message served by LINE, Possible duplicates, Ingest record, Bounded retries, Transactions, Date of a transaction; acceptance criterion 4). (evidence: ledger and tools tests 438/438 and ./verify at 08aa995)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/tools`

## 2. List

- [x] 2.1 Add `possible_duplicates`, `include_changes` and the filter `changed_since` to `list_transactions`, with tool tests for a revised, an unreadable and a flagged row, the owner's midnight and refused arguments (design § list_transactions; spec Change log in the list, Changed since a day, Possible duplicates, Transaction row, Filter set, Cursor of another query; acceptance criterion 3). (evidence: filter, tools and register-tools tests 148/148 and ./verify at 21e1e92)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/filter.test.ts packages/bank-mcp/src/tools packages/bank-mcp/src/register-tools.test.ts`
- [x] 2.2 Prove the id-change rule from an imported export to the listed rows, with the real export parser, LINE cache, source port and tool, in `packages/server/src/ledger-import.test.ts` (design § Proof; spec Imported message served by LINE, Possible duplicates; acceptance criteria 1 and 2). (evidence: ledger-import and ledger-isolation tests 7/7 at e818cd3)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/ledger-import.test.ts packages/server/src/ledger-isolation.test.ts`

## 3. Docs and gate

- [x] 3.1 Update the guides of `list_transactions`, `ledger_status` and `manage_accounts`, `README.md` and `docs/ARCHITECTURE.md` for re-reads, possible duplicates, the change log and `changed_since`. (evidence: lint, composition and release tests, grep checks at d9d14b9)
  Verify: `pnpm run lint && pnpm exec vitest run packages/server/src/composition.test.ts tests/release && grep -q 'compare.ts' docs/ARCHITECTURE.md && ! git grep -n -i -E 'and not read again|not available yet' -- README.md docs/ARCHITECTURE.md packages`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, and record its result, the change size and the changed existing assertions in `handoff.md`. (evidence: ./verify task-end passed at abe72c6)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
