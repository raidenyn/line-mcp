## Why

Five tests fail now and then on a busy machine and block `./verify task-end` for unrelated changes. Two of the three causes are product faults: the regex executor reports a timeout for matches that were fast enough, so on a busy server a bank message can be recorded as failed although its template reads it. The third is tests that give work which must succeed only 10, 100 or 500 ms.

## What Changes

- **Time limit of a template match**
  - From: the limit also counts the rest of a new worker's start, and a reply that waited while the main thread was blocked can be dropped as a timeout.
  - To: the limit starts when the worker can take the job, and a reply that has arrived counts.
  - Impact: non-breaking. The default (100 ms) and the range (10–1000 ms) stay; a slow pattern is still stopped.
- `regex-executor.test.ts` and `list-transactions.test.ts` use the highest limit where a match must succeed.
- The helpers of `list-transactions.test.ts` show the returned error when a call fails.
- The smoke harness can wait for the output of a child before the readiness clock starts, and says so when the output never comes. All five cases with a 500 ms limit use it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: adds what the time limit of a template match counts.

## Impact

- Product: `packages/bank-mcp/src/regex-executor.ts`, `packages/bank-mcp/src/regex-worker-source.ts`.
- Tests: `packages/bank-mcp/src/regex-executor.test.ts`, `packages/bank-mcp/src/tools/list-transactions.test.ts`, `tests/support/process-harness.ts`, `tests/smoke/process-harness.test.ts`.
- Documentation: `docs/ARCHITECTURE.md`.
- No new dependency, no change of a tool, a setting or stored data.
