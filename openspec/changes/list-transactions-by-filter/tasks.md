## 1. Building blocks (`packages/bank-mcp`)

- [x] 1.1 Add `ledger/period.ts` and the day, amount-text and amount-bound functions of `ledger/dates.ts` and `ledger/money.ts`, with tests for every preset, the Saturday week in two timezones, clock changes at midnight, and currencies with zero to four digits (design § Period, Amount range; spec Periods).
  Verify: `pnpm exec vitest run packages/bank-mcp/src/ledger/period.test.ts packages/bank-mcp/src/ledger/dates.test.ts packages/bank-mcp/src/ledger/money.test.ts` (evidence: period, dates and money tests at 7724abe)
- [x] 1.2 Add the shared argument checks, `ledger/cursor.ts`, `ledger/filter.ts` and `tools/raw-text.ts`, and rename `parseReviewFrom` to `parseDay`, with tests for every filter field, equal filters in one form, refused cursors and shortened text (design § Request, Cursor, Row; spec Filter set, Cursor of another query, Raw message text).
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/tools` (evidence: ledger and tools tests at a5d5d38)

## 2. Lists

- [x] 2.1 Page the source lists of `ledger_status` and `manage_accounts` with `tools/paging.ts` and `LedgerStore.sourcePage`, with tests for 51 sources, one added between pages and refused arguments (design § Source lists; spec Paged source lists; acceptance criterion 1, second half).
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools packages/bank-mcp/src/register-tools.test.ts` (evidence: source list tests at 73407d3)
- [x] 2.2 Add `list_transactions` with `ledger/filter-sql.ts`, the store reads, its guide and its place in every tool and resource list, with tool tests for paging, each filter alone and combined, the review start, periods, raw text and arguments (design § Request to Row; spec Transaction list, Transaction row, Filter set, Review and totals filters, Names in a filter, Periods, Order and cursor, Cursor of another query, Raw message text, Bank tool envelope, Setup required before the first source, Ledger lifecycle in the composed server; acceptance criteria 1 to 4).
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server/src/composition.test.ts tests/architecture` (evidence: bank-mcp, composition and architecture tests at 366cd4e)
- [x] 2.3 Prove the tool across owners and through the compiled server: the two-principal test over HTTP, and calls in the two seeded composed smoke scenarios with their new LINE route counts (design § Proof; spec Names in a filter; acceptance criterion 5).
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/ledger-isolation.test.ts tests/smoke` (evidence: two-owner HTTP test and smoke at 99ebf1a)

## 3. Docs and gate

- [x] 3.1 Update the guides of the two paged tools and of `manage_templates`, both overviews, `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, and the tool count in comments (`Dockerfile`, `docker-compose.yml`, `ci.yml`, `packages/server`).
  Verify: `pnpm run lint && pnpm exec vitest run packages/server/src/composition.test.ts tests/release && grep -q 'filter-sql' docs/ARCHITECTURE.md && ! git grep -n -i -E '\btwelve\b|seven (bank|tool)' -- README.md AGENTS.md Dockerfile docker-compose.yml .github docs/ARCHITECTURE.md packages tests` (evidence: lint, composition, release tests and count grep at 4832e66)
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, then the Docker and packaging checks that a changed `Dockerfile` needs, and record both results and the change size in `handoff.md`.
  Verify: `./verify task-end && pnpm run verify:all` (evidence: ./verify task-end and pnpm run verify:all at 0f0b7cb)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
