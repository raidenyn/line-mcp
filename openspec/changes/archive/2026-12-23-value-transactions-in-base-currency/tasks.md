## 1. Values (`packages/bank-mcp`)

- [x] 1.1 Add the exact conversion helpers to `ledger/money.ts`, the optional abort signal to `getHistoricalRate`, and `ledger/rates.ts` with `askRates` and its time limits, each with unit tests; no test waits in real time or uses the network (design § Base amount, Rates; spec Conversion, Bounded rate lookup). (evidence: money, rates and fx-rates tests 69/69 and ./verify at 47b0922)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/money.test.ts packages/bank-mcp/src/ledger/rates.test.ts packages/bank-mcp/src/fx-rates.test.ts`
- [x] 1.2 Make `readFacts` return the account figures next to the facts, and add the pure `ledger/valuation.ts` with `valueOf` and `balanceDisagrees`, with a test for every row of the base-amount table and every condition of the cross-check; the refresh behaves as before (design § Reading a message, Base amount, Balance cross-check; spec Base amount, Balance cross-check, Transactions that can be cross-checked, Currency of a balance). (evidence: ledger tests 411/411 and ./verify at d0897cb)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger`
- [x] 1.3 Add schema step 4, and value transactions in the refresh: `ratesToAsk`, stored rates, the value of new and re-read transactions, late valuation with `valued`, the base amount and rate in the log and in the log values that `list_transactions` returns, and the required dependency `rates` wired to `getHistoricalRate` in the composed server and to stubs in every test, the mock-LINE smoke test included (design § Schema step 4, Rates, Publishing, Proof; spec Ledger schema steps, Stored rates, Rates asked for, Base amount follows the facts, Late valuation, Transactions, Revised transaction, Change log in the list). (evidence: pnpm vitest run bank-mcp, server, architecture, mock-LINE smoke 866/866 at 2985fbe)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src packages/server/src tests/architecture tests/smoke/mock-line-smoke.test.ts`
- [x] 1.4 Store the balance and its currency, and flag a new converted transaction by the cross-check, with refresh tests for a flagged and an unflagged row, a late message, two sources with one identifier, an account in another currency, a possible duplicate and a late valuation (design § Balance cross-check, Publishing; spec Balance cross-check and the two after it; acceptance criterion 3). (evidence: pnpm vitest run packages/bank-mcp/src 752/752 at ee2de99)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger`

## 2. List

- [x] 2.1 Show the money fields on the rows of `list_transactions`, and the base currency and the unvalued remainder on every page, built by `transactionsResult` in `tools/envelope.ts`, with tool tests for acceptance criteria 1 and 2 and for a revised foreign amount (design § list_transactions; spec Money fields of a row, Unvalued remainder, Transaction list, Transaction row). (evidence: pnpm vitest run bank-mcp tools, server, mock-LINE smoke 218/218 at e458869)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools packages/bank-mcp/src/register-tools.test.ts packages/server/src tests/smoke/mock-line-smoke.test.ts`

## 3. Docs and gate

- [x] 3.1 Update the guides of `list_transactions` and `manage_templates`, the tool descriptions, `README.md` and `docs/ARCHITECTURE.md` for base amounts, rates, the two flags, the unvalued remainder, and what the captures `amount`, `currency` and `balance` do in the ledger. (evidence: lint, build, composition and release tests, doc greps at 4598a5d)
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/server/src/composition.test.ts tests/release && grep -q 'valuation.ts' docs/ARCHITECTURE.md && grep -q 'ledger_fx_rates' docs/ARCHITECTURE.md && grep -q 'balance_mismatch' packages/bank-mcp/docs/guide/tools/list_transactions.md && grep -q 'base amount' packages/bank-mcp/docs/guide/tools/manage_templates.md && grep -q 'unvalued gives' packages/bank-mcp/src/tools/list-transactions.ts && grep -q 'unvalued' README.md`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, and record in `handoff.md` its result, the change size, the changed existing assertions and the provider coverage table of `brainstorm.md` for the pull request (acceptance criteria 4 and 5). (evidence: ./verify task-end passed at 0df8f68)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
