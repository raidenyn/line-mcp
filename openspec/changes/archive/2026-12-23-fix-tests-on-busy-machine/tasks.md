## 1. Regex executor

- [x] 1.1 The start of a worker and a blocked main thread no longer cause a timeout, proven by one new test each; a worker that fails before it is ready rejects a waiting job; the limits in `regex-executor.test.ts` leave room for load; `docs/ARCHITECTURE.md` says what the limit counts. (evidence: regex-executor.test.ts 31/31 and ./verify at 1ff9786)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/regex-executor.test.ts`

## 2. List tests

- [x] 2.1 `list` in `list-transactions.test.ts` fails with the returned error, `refused` returns an expected one, and the executor uses a limit of 1000 ms. (evidence: list-transactions.test.ts 85/85 and ./verify at d88896a)
  Verify: `pnpm exec vitest run packages/bank-mcp/src/tools/list-transactions.test.ts`

## 3. Smoke harness

- [x] 3.1 The five cases of `process-harness.test.ts` with a 500 ms limit wait for the child's output first, and a child without output fails with `expected output missing`, proven by two new tests. (evidence: process-harness.test.ts 14/14 and ./verify at 209516c)
  Verify: `pnpm exec vitest run tests/smoke/process-harness.test.ts`

## 4. Proof under load

- [x] 4.1 The three files pass 20 times in a row while 18 busy loops run; the command and the result are in `handoff.md` for the pull request. (evidence: loaded-runs.sh 20 18: 20/20 passed at 01808a3)
  Verify: `bash openspec/changes/fix-tests-on-busy-machine/tools/loaded-runs.sh 20 18`
- [x] 4.2 Lint, build, specs and all suites pass. (evidence: ./verify task-end (runs pnpm run verify) passed at 01808a3)
  Verify: `pnpm run verify`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
