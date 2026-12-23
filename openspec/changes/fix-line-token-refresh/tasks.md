## 1. Client

- [x] 1.1 Send the refresh authorized and signed through the shared request path, read the envelope, validate before changing credentials, map failures (D1-D4) and log the outcome (D7). (evidence: client.test.ts, 149 passed at the review fixes)
  Verify: `pnpm exec vitest run packages/line-client/src/client.test.ts`
- [x] 1.2 Renew and repeat a Talk request once on nested code 119, with the failure classes of D5, and let a late client take over a finished refresh (D6). (evidence: client.test.ts, 149 passed at the review fixes)
  Verify: `pnpm exec vitest run packages/line-client/src/client.test.ts`

## 2. Mock server and documents

- [x] 2.1 Make the mock LINE server require the real refresh request and answer with the envelope (D8), and update its contract tests; the seeded smoke tests pass against it. (evidence: smoke suite, 93 passed at d7d3821)
  Verify: `pnpm run test:smoke`
- [x] 2.2 Correct the refresh section and add code 119 in `specs/LINE_Chrome_API_Specification.md`, and update the refresh description in `docs/ARCHITECTURE.md`. (evidence: task-end checks passed on the commit before the last review fix)
  Verify: `pnpm run verify`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
