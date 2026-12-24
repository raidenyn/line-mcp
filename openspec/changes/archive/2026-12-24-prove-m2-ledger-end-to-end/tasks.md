## 1. Tests

- [x] 1.1 Bring `packages/bank-mcp/src/contracts.test.ts` to the M2 shape: Classify request with every argument in one call and one bad part of each kind, every filter field with real names in one filter for the list, the summary and tagging, and the row (acceptance criterion 2). The tests fail when the merchant condition or the check of stale tokens is dropped. (evidence: 28 contract tests and eslint passed; the dropped merchant condition and the ignored stale tokens each failed one, at 44694d6)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/contracts.test.ts && pnpm exec eslint packages/bank-mcp/src/contracts.test.ts`
- [x] 1.2 Add the test "keeps every M2 decision while v0.2.0 uses the root in between" to `packages/server/src/ledger-rollback.test.ts` (spec Decisions after a rollback; acceptance criterion 3). The test fails when a start removes the owner's duplicate marks. (evidence: rollback tests and eslint passed; duplicate marks removed at a start failed the new one, at 60bbd32)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/ledger-rollback.test.ts packages/bank-mcp/src/template-rollback.test.ts && pnpm exec eslint packages/server/src/ledger-rollback.test.ts`
- [x] 1.3 Let the LINE mock deliver messages while it runs, and add the scenario "walks the daily report of M2" to `tests/smoke/mock-line-smoke.test.ts` without a change to an existing test (acceptance criterion 1). The scenario fails when marked duplicates count, and when a token acknowledges nothing. (evidence: 96 smoke tests and eslint passed; counted duplicates and tokens that acknowledge nothing each failed the scenario, at df8ae5d)
  Verify: `pnpm run test:smoke && pnpm exec eslint tests && grep -q 'walks the daily report of M2' tests/smoke/mock-line-smoke.test.ts`

## 2. Documents, measurement and gate

- [x] 2.1 Correct the guides, the README and `docs/ARCHITECTURE.md`: `add_source` before the templates, `duplicates` in the daily report, the new tests. (evidence: 235 composition and release tests passed and the two text checks, at d86f89a)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/composition.test.ts tests/release && ! grep -q 'Save and confirm a chat.s templates before the first call' packages/server/docs/guide/overview.md packages/bank-mcp/docs/guide/overview.md && grep -q 'complete M2 shape' docs/ARCHITECTURE.md`
- [x] 2.2 Measure the question rate on the owner's exports by the steps in `plan.md`, propose the counts per month as a clarification in the RFC under `## Amendments`, and delete the data root and the copies of the exports (acceptance criterion 4). (evidence: 1,387 transactions of one export measured, monthly sum equal to the list; the owner keeps the data root outside the repository; the RFC check and strict validation passed, at d4b7767)
  Verify: `git diff origin/main -- openspec/archived/design/expense-ledger/rfc-expense-ledger.md | grep -q '^+.*question rate' && pnpm exec openspec validate --all --strict`
- [x] 2.3 Run the pre-PR gate and `verify:all` on the committed, clean checkout, and record the results and the text for the pull request in `handoff.md` (acceptance criteria 5 and 6). (evidence: ./verify task-end and verify:all exit 0 at 8c7a9c8)
  Verify: `./verify task-end && pnpm run verify:all`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
