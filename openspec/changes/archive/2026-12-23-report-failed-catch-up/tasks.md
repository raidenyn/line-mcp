## 1. Refresh (`packages/bank-mcp`)

- [x] 1.1 Store and clear a source's `last_error` in `LedgerStore.publishRefresh`, map codes with `fetchError`, list owners with `LedgerStore.owners`, and let the source port and its LINE adapter take a stop signal, with tests for both signals, the mapping, the time and an unchanged revision (design § Last error, A fetch; spec Last fetch error, Source attributes, Source port). (evidence: ledger and line-source-port suites, 327 passed, at 1765b30)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/line-source-port.test.ts`
- [x] 1.2 Replace `refreshSources` by `LedgerRefresher` in every caller and fixture: shared fetches, the deadline, late results, order of news, the timer and `close`, with tests on a controllable clock (design § The refresher, A fetch, A refresh, Last error, Timer, Stop; spec One fetch per source, Fetch deadline of a tool call, Last fetch error, Latest result wins, Timed refresh, Private failure log; acceptance criterion 3). (evidence: bank-mcp, server and architecture suites, 753 passed, lint clean, at 90610f8)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server tests/architecture`
- [x] 1.3 Add the `incomplete` entries to `list_transactions`, with tests for two sources, one named source, a displaced session and recovery, and for `last_error` in `ledger_status` (design § Answers; spec Incomplete transaction list, Transaction list, Ledger status counts). (evidence: tools suites, 94 passed, lint clean, at 72840ff)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools`

## 2. Server and outage proof

- [x] 2.1 Start the timer in the composed server with `BANK_REFRESH_INTERVAL_MS` and close the refresher first on stop, with tests for the default and a set interval, and for the order of closing during a refresh (design § Timer, Stop; spec Timed refresh, Stop during a refresh; acceptance criterion 4). (evidence: server suite, 96 passed, order test fails with the close moved, at c2ea44d)
  Verify: `pnpm run build && pnpm exec vitest run packages/server`
- [x] 2.2 Add the smoke scenario: LINE goes down, the stored rows come with `incomplete`, an export imported during the outage is ingested, LINE comes back and the entry is gone (design § Proof; spec Incomplete transaction list; acceptance criteria 1 and 2). (evidence: seeded smoke, 6 passed, and fails without the outage, at bf122ec)
  Verify: `pnpm run build && pnpm exec vitest run tests/smoke/mock-line-smoke.test.ts`

## 3. Docs and gate

- [x] 3.1 Update the guides of `ledger_status`, `list_transactions` and `manage_accounts`, both overviews, the two tool descriptions, `README.md` (behaviour and setting) and `docs/ARCHITECTURE.md`. (evidence: verify command, 247 passed and greps ok, at 618d4ef)
  Verify: `pnpm run lint && pnpm exec vitest run packages/server/src/composition.test.ts tests/release && grep -q BANK_REFRESH_INTERVAL_MS README.md && grep -q LedgerRefresher docs/ARCHITECTURE.md && ! git grep -n -E 'refreshSources|createSourcePort|always .null. for now' -- docs/ARCHITECTURE.md README.md packages`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout and record the result and the change size in `handoff.md`. (evidence: ./verify task-end passed, at a674f18)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
