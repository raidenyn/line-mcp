## 1. Ledger and store (`packages/bank-mcp`)

- [x] 1.1 Give `template-store.ts` pure changes of a `TemplateSet` and `TemplateStore.save`, and `LedgerStore` the read and write parts of the check: `findOwnSource`, `checkedRecords`, `rereadValues`, `newValues`, `replayed`, public `write` and an idempotency key per tool. The refresh and `manage_accounts` behave as before (design § Files, Interfaces; spec Idempotent writes). (evidence: build and 571 tests of the Verify command at a281fb8)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/template-store.test.ts packages/bank-mcp/src/template-rollback.test.ts packages/bank-mcp/src/ledger`
- [x] 1.2 Add `ledger/template-check.ts` with `snapshotWrite` and `checkWrite`, and `LedgerRefresher.templateEffect`, which runs the check, holds back `close()` and keeps the last effect of each owner (design § Token, Check, Flow of a write; spec Overlaps block a template write, Newly read messages in the effect, Changed transactions in the effect, Template that fails in the check). (evidence: build and 565 ledger and architecture tests at 3731c11)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger tests/architecture && test -s packages/bank-mcp/src/ledger/template-check.test.ts`

## 2. Tool (`packages/bank-mcp`, `packages/server`, `tests`)

- [x] 2.1 Rewrite `manage_templates` on the envelope with the two calls, the effect, the refusals, the paged lists and the guidance, prove acceptance criteria 1 to 5 in `tools/manage-templates.test.ts`, and let the existing tests of the package confirm their writes (design § Flow of a write, Arguments, Answers; every requirement of the spec delta). (evidence: build and packages/bank-mcp tests with composition test, 941 passed at d363aa2)
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp && test -s packages/bank-mcp/src/tools/manage-templates.test.ts`
- [x] 2.2 Let the server tests and the smoke tests confirm their writes, and prove with two principals over HTTP that an effect shows only the caller's messages, with the test "shows each owner the effect on their own messages only" in `packages/server/src/ledger-isolation.test.ts` (spec Basis of the effect; acceptance criterion 2). (evidence: server tests 101 passed, smoke 90 passed at 4ecd952; the new test fails without the owner filter)
  Verify: `pnpm run build && pnpm exec vitest run packages/server && pnpm run test:smoke && grep -q 'effect on their own messages only' packages/server/src/ledger-isolation.test.ts`

## 3. Docs and gate

- [x] 3.1 Update the guide of `manage_templates`, the guides and overviews that describe a template save, `README.md` and `docs/ARCHITECTURE.md` for the two calls, the effect, the refusals and `template-check.ts`. (evidence: lint, 254 tests and the greps of the Verify command at 18d8e49)
  Verify: `pnpm run lint && pnpm exec vitest run packages/server/src/composition.test.ts packages/bank-mcp/src/register-tools.test.ts tests/release && grep -q 'confirm_token' packages/bank-mcp/docs/guide/tools/manage_templates.md && grep -q 'template-check.ts' docs/ARCHITECTURE.md && grep -q 'confirm' README.md`
- [x] 3.2 Run the pre-PR gate on the committed, clean checkout, and record its result, the change size and the changed existing assertions in `handoff.md`. (evidence: ./verify task-end passed at ca8a287)
  Verify: `./verify task-end`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
