## 1. Tests

- [x] 1.1 Add `packages/bank-mcp/src/contracts.test.ts`: the Source port, the Tool envelope, the Filter set and the Ledger data model in their complete M1 shape (acceptance criterion 4). The filter test fails when the account filter is ignored. (evidence: 17 contract tests and eslint passed; the account filter break failed one, at 33f9e5b)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/contracts.test.ts && pnpm exec eslint packages/bank-mcp/src/contracts.test.ts`
- [x] 1.2 Add `packages/server/src/ledger-rollback.test.ts` (spec Databases after a rollback; acceptance criterion 2). The test fails when the message cache gets another index. (evidence: rollback test and eslint passed; the extra index failed it, at c99075d)
  Verify: `pnpm run build && pnpm exec vitest run packages/server/src/ledger-rollback.test.ts && pnpm exec eslint packages/server/src/ledger-rollback.test.ts`
- [x] 1.3 Add the scenario "walks the whole M1 flow" to `tests/smoke/mock-line-smoke.test.ts` without a change to an existing test (acceptance criterion 1). The scenario fails when no transaction is revised. (evidence: test:smoke 91 passed and eslint; the revision break failed the scenario, at 88c354f)
  Verify: `pnpm run test:smoke && pnpm exec eslint tests/smoke/mock-line-smoke.test.ts && grep -q 'walks the whole M1 flow' tests/smoke/mock-line-smoke.test.ts`

## 2. Report and gate

- [x] 2.1 Measure the compare step with the script in `plan.md`, and record the four assumptions of M1 in the RFC under `## Amendments`, with the owner's deferral of Session error and Hourly fetch (acceptance criterion 5). Describe the tests and the compare cost in `docs/ARCHITECTURE.md`, and correct both guide overviews. (evidence: lint and 249 tests of the Verify command and its greps passed at e84cf18)
  Verify: `pnpm run lint && pnpm exec vitest run packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts tests/release && grep -q 'Defer both checks' openspec/archived/design/expense-ledger/rfc-expense-ledger.md && grep -q 'contracts.test.ts' docs/ARCHITECTURE.md && ! grep -q 'data/cache/messages.db' packages/server/docs/guide/overview.md`
- [x] 2.2 Run the pre-PR gate and `verify:all` on the committed, clean checkout, and record the results and the text for the pull request in `handoff.md` (acceptance criteria 3 and 6). (evidence: ./verify task-end and verify:all exit 0 at ac75955)
  Verify: `./verify task-end && pnpm run verify:all`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
