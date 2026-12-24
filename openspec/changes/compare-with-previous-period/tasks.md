## 1. Periods and figures (`packages/bank-mcp`)

- [x] 1.1 Add `ledger/comparison.ts` with the previous period, the same span and the days passed, and `perDay` in `ledger/money.ts`: unit tests for a day, week, month, quarter, year, other ranges of the same length, a shorter previous month, open ends, the first day of the calendar and a half in both signs (design § Previous period and same span, Days of an average; spec "Previous period", "Same span of the previous period", "Daily average"). (evidence: lint, build, comparison/money/buckets tests 100 passed at c9832c9)
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/comparison.test.ts packages/bank-mcp/src/ledger/money.test.ts packages/bank-mcp/src/ledger/buckets.test.ts`
- [x] 1.2 Let `summarise` carry the figures of the previous period (`withPrevious` in `ledger/figures.ts`): unit test for the order, `other`, `total` and what is left out; the existing tests of `ledger/figures.test.ts` and those of the list stay as they are and pass (design § One grouping for both periods). (evidence: lint, build, figures and list and analyze tool tests 173 passed at 41e2f5c)
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/figures.test.ts packages/bank-mcp/src/tools/list-transactions.test.ts packages/bank-mcp/src/tools/analyze-transactions.test.ts && git diff --quiet origin/main -- packages/bank-mcp/src/tools/list-transactions.test.ts && grep -q "describe('withPrevious'" packages/bank-mcp/src/ledger/figures.test.ts`

## 2. The tool

- [ ] 2.1 Give `previous`, `previous_period`, `previous_same_span` and `daily_average` in `analyze_transactions` (`tools/analyze-transactions.ts`, `tools/envelope.ts`, `ledger/ledger-store.ts`): tool tests with a fixed clock and sums made by hand for the five finished periods with none, one and two breakdowns, time breakdowns, open ends, the 10th and the 31st, unvalued transactions of the previous period only, and averages of finished, unfinished, open and future periods, of buckets and in JPY; the exact answers in existing tests get the new fields (design § Answer; spec, all requirements).
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server tests/smoke/mock-line-smoke.test.ts && grep -q 'analyze_transactions beside the previous period' packages/bank-mcp/src/tools/analyze-transactions.test.ts && grep -q 'analyze_transactions per day' packages/bank-mcp/src/tools/analyze-transactions.test.ts`

## 3. Documents and gate

- [ ] 3.1 Describe the comparison, the same span and the daily average in the guide of the tool, both overviews, `README.md` and `docs/ARCHITECTURE.md`.
  Verify: `pnpm exec vitest run packages/bank-mcp/src/register-tools.test.ts packages/server/src/composition.test.ts tests/release && grep -q '^## Beside the period before' packages/bank-mcp/docs/guide/tools/analyze_transactions.md && grep -q '^## Per day' packages/bank-mcp/docs/guide/tools/analyze_transactions.md && grep -q 'comparison.ts' docs/ARCHITECTURE.md && grep -q 'previous_same_span' packages/bank-mcp/docs/guide/overview.md && grep -q 'previous_same_span' packages/server/docs/guide/overview.md && grep -q 'average per day' README.md`
- [ ] 3.2 Commit, run the pre-PR gate on the clean checkout, and record the results, the change size and the changed existing assertions in `handoff.md` (template: `openspec/templates/handoff.md`); commit that and run the gate again before the push. When one of the tests named in the task fails, run its file alone first and do not weaken it.
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
