## 1. Ledger (`packages/bank-mcp`)

- [x] 1.1 Add `fetchRange` to the source port and its LINE adapter, sharing client, deadline, stop signal and error mapping with `catchUp`, with tests for exact bounds, `reachedStart`, a truncated walk, a stopped fetch and missing credentials (design § Source port; spec Source port, Range fetch of the source port). (evidence: build and port, server, architecture tests 146 passed at 345c208)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/line-source-port.test.ts packages/server tests/architecture`
- [x] 1.2 Add schema step 6 with `ledger_found_messages`, let `LedgerStore.publishRefresh` store found messages and return the number of added transactions, add `LedgerStore.lastSeq`, and extend `NEEDS_REVIEW`, with tests for the step on databases at steps 1 to 5, a found transaction, one stored before the re-request, and a repeated find (design § Found messages; spec Ledger schema steps, Found by a re-request, Review and totals filters, Ledger status counts). (evidence: ledger and tools tests 592 passed at b034a14)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/tools`
- [x] 1.3 Add `LedgerRefresher.requestRange`: the shared re-request, the answer after the wait and its later pick-up, the order with catch-ups and other ranges, the compare after success and failure, and the end with `close()`, with tests on a controllable clock and for marks across a failed compare and the base amount of what is added (design § The re-request, Order of fetches; spec Effect of a re-request, Long re-request, Re-request and catch-up, One fetch per source, Found by a re-request, Private failure log, Stop during a refresh). (evidence: ledger and server tests 586 passed at d66afcf)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger packages/server`

## 2. Tool

- [x] 2.1 Add the action `request_range` to `manage_accounts` with its fields, checks, bounds, answer and descriptions, with tool tests for acceptance criteria 1 to 3, the `running` answer, `reached_start: false`, the arguments, another owner's source and days before 1970 (design § The action, Proof; spec Re-request of a time range, Arguments of a re-request, Answer of a re-request, Failed re-request, Long re-request). (evidence: bank-mcp tools tests 125 passed at 8f56753)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools`

## 3. Docs and gate

- [x] 3.1 Update the guides of `manage_accounts`, `ledger_status` and `list_transactions`, both overview guides, `README.md` and `docs/ARCHITECTURE.md`. (evidence: lint, composition and release tests, doc greps at d435509)
  Verify: `pnpm run lint && pnpm exec vitest run packages/server/src/composition.test.ts tests/release && for f in README.md docs/ARCHITECTURE.md packages/server/docs/guide/overview.md packages/bank-mcp/docs/guide/overview.md packages/bank-mcp/docs/guide/tools/manage_accounts.md packages/bank-mcp/docs/guide/tools/ledger_status.md packages/bank-mcp/docs/guide/tools/list_transactions.md; do grep -q request_range "$f" || exit 1; done && grep -q ledger_found_messages docs/ARCHITECTURE.md`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout and record the result and the change size in `handoff.md`. (evidence: ./verify task-end passed at 9a40d96)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
