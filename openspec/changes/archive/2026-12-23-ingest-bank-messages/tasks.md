## 1. Building blocks (`packages/bank-mcp`)

- [x] 1.1 Add `ledger/money.ts` (minor-unit digits, exact amounts) and `ledger/dates.ts` (captured date to day and instant) with tests over currencies with zero, two, three and four digits, half-up rounding, every date form, and three process timezones (design § Reading a message; spec Amount of a transaction, Date of a transaction, Reading a captured date, Fallback to the message time; acceptance criterion 5). (evidence: the Verify command at 37133f8)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/ledger/money.test.ts packages/bank-mcp/src/ledger/dates.test.ts`
- [x] 1.2 Append schema step 2 (`ledger_transactions`, `ledger_messages`, `ledger_changes`) to `LEDGER_SCHEMA_STEPS` and move the step assertions of `ledger-store.test.ts` to two steps, with a case that upgrades a database at step 1 and keeps its rows (design § Schema step 2; spec Ledger schema steps). (evidence: the Verify command at f76c4fb)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts`
- [x] 1.3 Split `matchTemplate` out of `parseTransaction` with no change to its results; the existing parser and tool tests pass unedited (design § Reading a message). (evidence: the Verify command at 1e651c3)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/transaction-parser.test.ts packages/bank-mcp/src/register-tools.test.ts`

## 2. Port and refresh (`packages/bank-mcp`)

- [x] 2.1 Add `ledger/source-port.ts`, `ledger/facts.ts`, the ingest reads and the one publishing write of `LedgerStore`, and `ledger/refresh.ts`, with tests for a repeated refresh, order, two owners, an amount that cannot be read, a later timezone change, a failed fetch, the last catch-up time, a failure injected while writing, overlapping refreshes and retries, bounded retries, unloadable templates, a closed executor and the private log (design § Source port, Refresh; spec Refresh, Last catch-up time, Ingest record, Failed template reads, Bounded retries, Unloadable templates, Transactions, Direction and currency, Merchant code and account, Private failure log, Source attributes, and the scenarios "Not a number" and "Timezone changed later"; acceptance criterion 3). (evidence: the Verify command at c746751)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/ledger tests/architecture/import-boundaries.test.ts`
- [x] 2.2 Add the LINE adapter `line-source-port.ts` outside `ledger/`, export it, and test the fetched range, the overlap, a truncated walk, missing credentials, the deadline signal and `read` (design § LINE adapter; spec Source port, LINE catch-up range). (evidence: the Verify command at cc35fc7)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/line-source-port.test.ts`

## 3. Wiring and `ledger_status`

- [x] 3.1 Give the ledger tools a source port per signed-in owner: `LineReadRequestClient` in `@raidenyn/line-mcp` and in the wrapper of `packages/server`, `BankToolDeps.createSourcePort`, `server.ts`, and the fixtures `test-support.ts` and `register-tools.test.ts`. No tool behaves differently yet (design § LINE adapter). (evidence: the Verify command at 24269b8)
  Verify: `pnpm run build && pnpm exec vitest run packages/server packages/line-mcp packages/bank-mcp/src/register-tools.test.ts`
- [x] 3.2 Make `ledger_status` refresh and report the counts, with tool tests over the real adapter (three transactions once, the review start, LINE unavailable, no fetch before setup), a two-principal test over HTTP, a smoke scenario on a new mock chat that compares the stored ids, and the raised route counts of the composed smoke scenario (design § `ledger_status`, Proof; spec Ledger status counts, Transactions; acceptance criteria 1, 2 and 4). (evidence: the Verify command at ab4215c)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools packages/server/src/ledger-isolation.test.ts tests/smoke`

## 4. Docs and gate

- [x] 4.1 Update the guides `ledger_status.md`, `manage_templates.md` (date forms, failed templates) and `manage_accounts.md` (templates before the first `ledger_status`, freshness fields), both overviews, `README.md` and `docs/ARCHITECTURE.md` (design § Guides). (evidence: the Verify command at df84a30)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/register-tools.test.ts packages/server/src/composition.test.ts && grep -q 'Dates in the ledger' packages/bank-mcp/docs/guide/tools/manage_templates.md && grep -q needs_review packages/bank-mcp/docs/guide/tools/ledger_status.md && grep -q line-source-port docs/ARCHITECTURE.md`
- [x] 4.2 Run the pre-PR gate on the committed, clean checkout and record its result and the change size in `handoff.md`. (evidence: ./verify task-end at 9a87881)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
