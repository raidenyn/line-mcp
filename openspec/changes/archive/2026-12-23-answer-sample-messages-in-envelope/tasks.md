## 1. Typed read and pages

- [x] 1.1 Export `classifyLineReadError`, `LineHttpError` and `LineNotAuthenticatedError` from `line-client`, and throw the last one with the present text when an account has no credentials, with a test (design § Errors; spec Failed read of a message sample).
  Verify: `pnpm run build && pnpm exec vitest run packages/line-client packages/line-mcp` (evidence: line-client and line-mcp tests at 59b2a07)
- [x] 1.2 Add the date check, the order by time and id, the page function and `parseLimit`'s optional bounds, with unit tests; the tool does not use them yet (design § Arguments, Read and page; spec Pages of a message sample, Cursor of a message sample, Arguments of a message sample).
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/sample-messages.test.ts packages/bank-mcp/src/ledger/validation.test.ts` (evidence: sample-messages and validation tests at 74bce52)

## 2. The tool

- [x] 2.1 Answer `sample_messages` in the envelope with pages, shortened text, suggestions as a field and typed errors, with tool tests; adapt the two timeout tests and the smoke scenario with its LINE route count; rewrite the guide of the tool (design; every requirement of the spec delta; acceptance criteria 1 to 3).
  Verify: `pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server/src/legacy-categories.test.ts tests/architecture && pnpm exec vitest run tests/smoke/mock-line-smoke.test.ts` (evidence: bank-mcp, architecture and mock smoke tests at afc92d7)

- [x] 2.2 Accept only ISO 8601 dates, read a time without an offset as UTC, end a bare year in `until` with it, test a rejecting reader, and correct the guide's advice on a failing template (design § Arguments; spec Arguments of a message sample).
  Verify: `pnpm run build && TZ=Asia/Bangkok pnpm exec vitest run packages/bank-mcp` (evidence: bank-mcp tests in Asia/Bangkok at 51917cb)

## 3. Docs and gate

- [x] 3.1 Update `README.md`, the bank overview, the guide of `get_messages` and `docs/ARCHITECTURE.md`, and pass the full gate on the committed tree (acceptance criterion 4).
  Verify: `grep -q 'line-read-failure' docs/ARCHITECTURE.md && ! grep -q 'still returns the full text' docs/ARCHITECTURE.md && ./verify task-end && pnpm exec vitest run tests/artifacts/line-client-pack.test.ts` (evidence: ./verify task-end and pack test at 5029ab8)

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
