## 1. LINE login

- [x] 1.1 Add tests for the untested branches of `completeLogin`. Outcome: 24 new tests in `client.test.ts` pass on the unchanged `client.ts`, and the highest score of the test file stays 25. (evidence: client.test.ts 183/183 and ./verify at 5e0d14e)
  Verify: `pnpm exec vitest run packages/line-client/src/client.test.ts && node scripts/complexity.mjs --check`
- [x] 1.2 Split `completeLogin` and lower the limit of `client.ts` to 24. Outcome: every function that comes out of it scores 15 or less, as `pnpm run complexity packages/line-client/src/client.ts` shows, and all tests of the file pass unchanged. (evidence: client.test.ts and complexity test 216/216, walkHistory 24 highest, ./verify at 293eee4)
  Verify: `pnpm exec tsc -b && pnpm exec vitest run packages/line-client/src/client.test.ts tests/release/complexity.test.ts && node scripts/complexity.mjs --check`

## 2. Template check

- [x] 2.1 Add tests for overlap pairs, unread messages and a later failing template. Outcome: 3 new tests pass on the unchanged `template-check.ts`. (evidence: template-check.test.ts 26/26 and ./verify at cc69e4c)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/ledger/template-check.test.ts`
- [x] 2.2 Split `checkWrite` and remove the entry of its file from `biome.json`. Outcome: every function of the file scores 15 or less, and its tests pass unchanged. (evidence: template-check, manage-templates and complexity tests 118/118, checkWrite 14, ./verify at 57601b3)
  Verify: `pnpm exec tsc -b && pnpm exec vitest run packages/bank-mcp/src/ledger/template-check.test.ts packages/bank-mcp/src/tools/manage-templates.test.ts tests/release/complexity.test.ts && node scripts/complexity.mjs --check`

## 3. Bank tools

- [x] 3.1 Add tests for one-sided periods and the texts of refused arguments. Outcome: 3 new tests pass on the unchanged `list-transactions.ts`. (evidence: list-transactions.test.ts 101/101 and ./verify at 721ae65)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/tools/list-transactions.test.ts`
- [x] 3.2 Split the handler of `list_transactions` and remove the entry of its file. Outcome: every function of the file scores 15 or less, and the tool's tests pass unchanged. (evidence: bank-mcp tools and complexity tests 383/383, highest 7, ./verify at f1feaff)
  Verify: `pnpm exec tsc -b && pnpm exec vitest run packages/bank-mcp/src/tools tests/release/complexity.test.ts && node scripts/complexity.mjs --check`
- [x] 3.3 Add tests for a provider without a source, a changed card identifier alone and a range of one day. Outcome: 2 new tests pass on the unchanged `manage-accounts.ts`. (evidence: ledger-tools.test.ts 47/47 and ./verify at 37b3d03)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/tools/ledger-tools.test.ts`
- [x] 3.4 Split `planAction` and remove the entry of its file. Outcome: every function of the file scores 15 or less, and the tool's tests pass unchanged. (evidence: ledger-tools and complexity tests 80/80, highest 5, ./verify at 875e590)
  Verify: `pnpm exec tsc -b && pnpm exec vitest run packages/bank-mcp/src/tools/ledger-tools.test.ts tests/release/complexity.test.ts && node scripts/complexity.mjs --check`

## 4. Proof

- [x] 4.1 Record the scores before and after of every function that came out of the four, and the limits, in `handoff.md` for the pull request text. Outcome: the table holds measured values and no limit in `biome.json` is higher than on `origin/main`. (evidence: biome.json diff and ./verify at 8dd7029)
  Verify: `git diff origin/main -- biome.json && ./verify`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
