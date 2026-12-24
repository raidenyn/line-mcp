## 1. Tests

- [x] 1.1 Bring `packages/bank-mcp/src/contracts.test.ts` to the M3 shape: the arguments and the fields of an answer of `analyze_transactions`, each of the 22 filter fields with each of the 12 breakdowns, the rows behind every group, and the case Nothing counts (acceptance criterion 2). A wrong filter for the transactions without a card fails it. (evidence: contracts.test.ts 65 passed, has_card break fails it, at 92659cb)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/contracts.test.ts && pnpm exec eslint packages/bank-mcp/src/contracts.test.ts && grep -q "contract: Analytics" packages/bank-mcp/src/contracts.test.ts`
- [x] 1.2 Add the scenario "answers the weekly report, a category by month and a trip of M3, the same after a restart" to `tests/smoke/mock-line-smoke.test.ts` without a change to an existing test (spec Repeated analysis; acceptance criterion 1). A truncated share and a same span that is one day too long each fail it. (evidence: test:smoke 97 passed, both breaks fail the scenario, at 7c49e89)
  Verify: `pnpm run test:smoke && pnpm exec eslint tests && grep -q 'a trip of M3' tests/smoke/mock-line-smoke.test.ts`

## 2. Documents, real data and gate

- [x] 2.1 Correct both overviews, the guide of `manage_categories` and the README, and describe the new tests in `docs/ARCHITECTURE.md`. (evidence: composition and release tests 278 passed, at 87b1db6)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/composition.test.ts tests/release && grep -q 'complete M3 shape' docs/ARCHITECTURE.md && grep -q 'such as a trip by' packages/server/docs/guide/overview.md && grep -q 'such as a trip by' packages/bank-mcp/docs/guide/overview.md`
- [x] 2.2 Run the test on real data once more on the code of this branch by the steps in `plan.md`, and propose its result as a clarification in the RFC under `## Amendments` (acceptance criterion 3). (evidence: real-data test PASS, 1551 answers, openspec validate 13/13, at 8d2d48a)
  Verify: `git diff origin/main -- openspec/archived/design/expense-ledger/rfc-expense-ledger.md | grep -q '^+.*Filter set on real data' && pnpm exec openspec validate --all --strict`
- [x] 2.3 Run the pre-PR gate and `verify:all` on the committed, clean checkout, and record the results and the text for the pull request in `handoff.md` (acceptance criteria 4 and 5). (evidence: task-end passed at 973081e, verify:all passed at 648034f, docs only since)
  Verify: `./verify task-end && pnpm run verify:all`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
