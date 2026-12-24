## 1. Figures and filter (`packages/bank-mcp`)

- [x] 1.1 Generalise the figures from categories to any breakdown (`ledger/figures.ts`, `ledger/ledger-store.ts`, `ledger/filter-sql.ts`) and move the answer parts that two tools need to `tools/query.ts`: unit tests for the order, two values of one name, a transaction with several values once in `other` and `total`, and the rounding of a share; the answer of `include_summary` stays as it is, with its tests unchanged (design § Figures, Shared answer parts). (evidence: lint, build, bank-mcp 1210 tests, at b23e46c)
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp && git diff --quiet origin/main -- packages/bank-mcp/src/tools/list-transactions.test.ts && grep -q 'shareTenths' packages/bank-mcp/src/ledger/figures.test.ts`
- [x] 1.2 Add `has_account`, `has_card`, `has_merchant` and `has_tag` to the filter set (`ledger/filter.ts`, `ledger/filter-sql.ts`): tests for the declared fields, wrong types, and lists, the summary and tagging alike (design § Filter fields; spec "Filter set", "Transactions without a value in a filter"). (evidence: lint, build, bank-mcp 1214 tests, at c46de58)
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp && grep -q 'has_tag: false' packages/bank-mcp/src/contracts.test.ts`

## 2. The tool

- [ ] 2.1 Add `analyze_transactions` with its guide, its registration and its place in every list of tools and guides: tool tests with sums made by hand for the totals, each of the seven breakdowns with the rows behind each group after midnight, two tags, the limit, nothing that counts, an outage, two owners, setup and refused arguments; the isolation test of the composed server (design § Request to Rows behind a figure; spec, all added requirements).
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server tests/architecture tests/smoke/mock-line-smoke.test.ts && grep -q 'analyze_transactions' packages/server/src/ledger-isolation.test.ts && grep -q 'analyze_transactions' tests/docker/docker-smoke.test.ts`

## 3. Compiled server, documents and gate

- [ ] 3.1 Ask for the figures in the daily report of the smoke test, and describe the tool in the overviews, the guide of `list_transactions`, `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md` and the comments of `Dockerfile`, `docker-compose.yml` and `ci.yml`, with every count of tools and guides brought up to date.
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp/src/register-tools.test.ts packages/server/src/composition.test.ts tests/release tests/smoke/mock-line-smoke.test.ts && for f in README.md docs/ARCHITECTURE.md packages/bank-mcp/docs/guide/overview.md packages/bank-mcp/docs/guide/tools/list_transactions.md packages/line-mcp/docs/guide/overview.md packages/server/docs/guide/overview.md tests/smoke/mock-line-smoke.test.ts; do grep -q 'analyze_transactions' "$f" || exit 1; done && ! grep -rniE 'thirteen|eight bank' README.md AGENTS.md docs/ARCHITECTURE.md Dockerfile docker-compose.yml .github/workflows packages/*/docs`
- [ ] 3.2 Commit, run the pre-PR gate on the clean checkout and `pnpm run verify:all`, because `Dockerfile` and `docker-compose.yml` are touched, and record the results, the change size and the changed existing assertions in `handoff.md` (template: `openspec/templates/handoff.md`); commit that and run the gate again before the push. When one of the tests named in the task fails, run its file alone first and do not weaken it.
  Verify: `./verify task-end && pnpm run verify:all`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
