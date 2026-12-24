## 1. Days and figures (`packages/bank-mcp`)

- [x] 1.1 Add `dayFinder` to `ledger/dates.ts`, the day on which the period filter puts an instant, and share the start of a week in `ledger/period.ts`: unit tests that compare it with `startOfDay` every 15 minutes around clock changes that skip or repeat midnight, a skipped day and the timezones furthest from UTC (design § Days; spec "Time buckets"). (evidence: lint, build, dates and period tests 185 passed at b180f04)
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/dates.test.ts packages/bank-mcp/src/ledger/period.test.ts && grep -q 'America/St_Johns' packages/bank-mcp/src/ledger/dates.test.ts`
- [x] 1.2 Let `LedgerStore.figures` read two breakdowns and `summarise` group by one or two: unit tests for inner groups chosen by each outer group, the same inner groups in fixed outer ones, and fixed inner ones; the existing tests of `ledger/figures.test.ts` and of the summary of the list stay as they are and pass (design § From rows to groups, Which groups are named). (evidence: lint, build, bank-mcp 1262 tests, list tests unchanged at 56aff4d)
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp && git diff --quiet origin/main -- packages/bank-mcp/src/tools/list-transactions.test.ts && grep -q 'summarise by two breakdowns' packages/bank-mcp/src/ledger/figures.test.ts`

## 2. The tool

- [x] 2.1 Take time buckets and two breakdowns in `analyze_transactions` (`ledger/buckets.ts`, `ledger/filter-sql.ts`, `ledger/ledger-store.ts`, `tools/analyze-transactions.ts`): tool tests with sums made by hand for each time bucket, open and cut periods, a clock change, nothing that counts, five pairs of breakdowns with the rows behind each inner group, the limit at both levels, the size of an answer and refused arguments (design § Request to Size of an answer; spec, all requirements). (evidence: lint, build, bank-mcp 1296 and server 108 tests at f04d991)
  Verify: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server && grep -q 'analyze_transactions over time' packages/bank-mcp/src/tools/analyze-transactions.test.ts && grep -q 'analyze_transactions by two breakdowns' packages/bank-mcp/src/tools/analyze-transactions.test.ts`

## 3. Documents and gate

- [x] 3.1 Describe time buckets and two breakdowns in the guide of the tool, with both examples of the RFC and the rule that the bucket before is the comparison, and in both overviews, `README.md` and `docs/ARCHITECTURE.md`. (evidence: register, composition and release tests 291, text checks at ace243c)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/register-tools.test.ts packages/server/src/composition.test.ts tests/release && grep -q '"categories": \["Car&Bike"\]' packages/bank-mcp/docs/guide/tools/analyze_transactions.md && grep -q 'The bucket before is the comparison' packages/bank-mcp/docs/guide/tools/analyze_transactions.md && grep -q 'dayFinder' docs/ARCHITECTURE.md && ! grep -rn 'one breakdown' README.md docs/ARCHITECTURE.md packages/*/docs`
- [x] 3.2 Commit, run the pre-PR gate on the clean checkout, and record the results, the change size and the changed existing assertions in `handoff.md` (template: `openspec/templates/handoff.md`); commit that and run the gate again before the push. When one of the tests named in the task fails, run its file alone first and do not weaken it. (evidence: ./verify task-end passed at 9e9a98a)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
