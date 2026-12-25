## 1. Read flex messages

- [x] 1.1 The source port and `sample_messages` read a flex message as its short text in brackets with the merchant line, leave out its imported copy one for one, and survive broken cards. Verify: `pnpm exec vitest run packages/bank-mcp/src/flex-message.test.ts packages/bank-mcp/src/line-source-port.test.ts packages/bank-mcp/src/sample-messages.test.ts` (evidence: the Verify command passed at 17bc23d)
- [x] 1.2 A fetched card with a merchant line takes over the record of its one imported copy; equal copies are still kept and flagged. Verify: `pnpm exec vitest run packages/bank-mcp/src/ledger/refresh.test.ts` (evidence: the Verify command passed at 17bc23d)
- [x] 1.3 The `scb` preset reads the merchant line, and a debit and a credit without the balance. Verify: `pnpm exec vitest run packages/bank-mcp/src/preset-store.test.ts` (evidence: the Verify command passed at 17bc23d)

## 2. Prove and describe it

- [x] 2.1 Over the real cache and ledger, import then fetch, fetch then import and a data root that holds both give one transaction for each payment and keep the owner's answer, and the effect of a template write reads the card; the smoke test takes a flex message from the LINE mock to `list_transactions`. Verify: `pnpm run build && pnpm exec vitest run packages/server/src/ledger-import.test.ts tests/smoke/mock-line-smoke.test.ts` (evidence: the Verify command passed at 17bc23d)
- [x] 2.2 The guides, `README.md`, `docs/ARCHITECTURE.md` and the LINE protocol reference say what is true now. Verify: `./verify` (evidence: the Verify command passed at 17bc23d)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
