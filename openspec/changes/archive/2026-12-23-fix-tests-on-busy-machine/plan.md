Planning: detailed

# Fix Tests on a Busy Machine: Implementation Plan

> **For agentic workers:** implement task by task in this session (Execution: direct in `brainstorm.md`). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The five tests of issue #200 pass on a loaded machine, and the regex executor no longer reports false timeouts.

**Architecture:** The regex worker announces when it listens, and the executor decides on a timeout only after reading waiting replies. Tests get limits that match what they test; the smoke harness starts its readiness clock when the expected output has arrived.

**Tech Stack:** TypeScript, Node `worker_threads`, Vitest 4.

**Spec:** `design.md`, `specs/expense-ledger/spec.md` and `brainstorm.md` in this folder.

## Global Constraints

- No assertion is weakened, no test is skipped or retried automatically.
- The limit keeps its default of 100 ms and its range of 10–1000 ms.
- No new dependency.
- Run `./verify` after each task. Commits follow Conventional Commits and end with the attribution line of the session.
- Tick the box in `tasks.md` with `(evidence: <test> at <short commit>)`.

## Review Focus

- A worker that dies before it is ready: its waiting job must be rejected, not wait for ever. Task 1 rejects one queued job per failed start and tests it.
- `close()` while a job waits for a worker that is not ready: the job is rejected as `closed`. Covered by the existing "closes idempotently and rejects queued work".
- `close()` between the timer and the late decision: no second rejection, no replacement worker. The slot list is empty then, so the existing guard returns.
- A pattern that never ends is still stopped, and the next job runs. Covered by the existing "replaces a timed-out worker and runs the next normal job".
- Output of a child that arrives in pieces: `seen` checks for the end of the output, not for its start (Task 3).

Order: tasks 1 to 3 are independent and leave the tree green. Task 4 needs all three.

---

### Task 1 (tasks.md 1.1): Regex executor

**Files:**
- Modify: `packages/bank-mcp/src/regex-worker-source.ts` (end of the script)
- Modify: `packages/bank-mcp/src/regex-executor.ts` (`WorkerReply`, `spawn`, `dispatch`, `handleWorkerFailure`)
- Modify: `docs/ARCHITECTURE.md` (the `regex-executor.ts` entry)
- Test: `packages/bank-mcp/src/regex-executor.test.ts`

**Interfaces:**
- Produces: the worker message `{ ready: true }`. The public API of `RegexExecutor` does not change.

- [ ] **Step 1: Write the failing tests** (import `REGEX_WORKER_SOURCE` from `./regex-worker-source`)

```ts
/** Blocks the thread that runs it. */
const SPIN = 'const spin = (ms) => { const end = performance.now() + ms; while (performance.now() < end); };';

it('does not count the start of a worker against the limit', async () => {
  const executor = new RegexExecutor({ timeoutMs: 1000, workerSource: `${SPIN} spin(1500);\n${REGEX_WORKER_SOURCE}` });
  executors.push(executor);
  await expect(executor.test('safe', 's', 'safe', 'slow start')).resolves.toBe(true);
});

it('uses a reply that arrived while the main thread was blocked', async () => {
  const executor = createExecutor(1000);
  await executor.validate('safe', 's', 'warm worker');
  // From here the timer runs before the waiting reply is read.
  await new Promise((resolve) => setImmediate(resolve));
  const match = executor.test('safe', 's', 'safe', 'blocked');
  const end = performance.now() + 1500;
  while (performance.now() < end);
  await expect(match).resolves.toBe(true);
});

it('rejects a waiting job when a worker fails before it is ready', async () => {
  const executor = new RegexExecutor({ timeoutMs: 1000, workerSource: "throw new Error('start failed');" });
  executors.push(executor);
  await expect(executor.test('safe', 's', 'safe', 'failed start')).rejects.toMatchObject({ code: 'worker_failure' });
});
```

- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/bank-mcp/src/regex-executor.test.ts -t "does not count|uses a reply|rejects a waiting job"`. Expected: the first two FAIL with `Regex timeout … exceeded 1000 ms`. The third passes already; it guards against a job that waits for ever once jobs wait for the ready message.

- [ ] **Step 3: Implement.**
  - Worker script: `parentPort.postMessage({ ready: true });` as the last statement, after `parentPort.on('message', …)`.
  - `WorkerReply`: add `| { ready: true }`.
  - `spawn`: remove the `online` listener. In the `message` listener, a message with `ready` does what the `online` listener did (same guard, `slot.ready = true`, `dispatch()`); any other goes to `handleReply`, whose parameter becomes `Exclude<WorkerReply, { ready: true }>`.
  - `handleWorkerFailure`: when the slot is not ready, the job to reject is the first one of the queue instead of `slot.active`.
  - `dispatch`: the timer callback becomes `() => setImmediate(() => { … })` with the current body unchanged. One comment says why: a reply may already be waiting when the timer runs late.

- [ ] **Step 4: Give the existing tests room.** In `regex-executor.test.ts`:
  - `createExecutor(timeoutMs = 1000, …)`.
  - `createExecutor(10)` and `createExecutor(10, factory)` become 1000 in: "keeps the main event loop responsive during catastrophic matching", "replaces a timed-out worker and runs the next normal job", "does not spawn a replacement worker before termination settles", "does not admit jobs beyond the queue cap while a slot is replacing", "degrades on sync workerFactory error, terminating started workers". "times out catastrophic pattern" keeps 10: nothing has to succeed there.
  - "reports a worker crash": add `timeoutMs: 1000`, and end `crashSource` with `parentPort.postMessage({ ready: true });`.
  - Every `vi.waitFor(…)` gets `{ timeout: 10_000 }` as its second argument.

- [ ] **Step 5: Run the whole file.** `pnpm exec vitest run packages/bank-mcp/src/regex-executor.test.ts`. Expected: 31 passed.

- [ ] **Step 6: Update `docs/ARCHITECTURE.md`.** After "default 100 ms, clamped to 10–1000 ms)" in the `regex-executor.ts` entry add: the limit starts when the worker has said that it listens, so its start does not count, and a reply that waited behind a busy main thread still counts.

- [ ] **Step 7: `./verify`, then commit:** `fix(bank-mcp): stop reporting fast matches as timeouts on a busy machine`

---

### Task 2 (tasks.md 2.1): List tests

**Files:**
- Modify and test: `packages/bank-mcp/src/tools/list-transactions.test.ts`

**Interfaces:**
- Produces: `list(args): Promise<Body>`, which fails when the answer holds an error, and `refused(args): Promise<NonNullable<Body['error']>>`, which fails when it holds none.

- [ ] **Step 1: Split the helper.** Both use one function that calls the tool and keeps the check of `result.content` against `result.structuredContent`. `list` then asserts `expect(body.error, 'list_transactions returned an error').toBeUndefined()`; `refused` asserts `expect(body.error, `no error for ${JSON.stringify(args)}`).toBeDefined()` and returns the error.

- [ ] **Step 2: See the message.** Run `pnpm exec vitest run packages/bank-mcp/src/tools/list-transactions.test.ts`. Expected: the tests that read `.error` of `list` FAIL, and the output shows `code` and `message` of the returned error.

- [ ] **Step 3: Use `refused`** in all ten places that expect an error, with the same matchers: nine read `(await list(…)).error` (`toMatchObject(…)` on the result, `.code` where `.error?.code` was read), and "answers a name in %s with not_found, without a fetch" reads `const { error } = await list(…)`.

- [ ] **Step 4: Check the first page.** In "refuses a cursor of another list, filter or order", after the first `list({ limit: 1 })`, add `expect(typeof cursor).toBe('string');`. Without it a missing row passes the loop, because `cursor: null` is refused with the same error.

- [ ] **Step 5: Raise the limit.** `regex = new RegexExecutor({ timeoutMs: 1000 });` in `beforeEach`, with a comment: these tests do not test the limit, so load must not reach it.

- [ ] **Step 6: Run the file again.** Expected: 85 passed. Then `./verify` and commit: `test(bank-mcp): show the returned error in the list_transactions tests`

---

### Task 3 (tasks.md 3.1): Smoke harness

**Files:**
- Modify: `tests/support/process-harness.ts` (`SpawnOptions`, `spawnManagedNode`)
- Test: `tests/smoke/process-harness.test.ts`

**Interfaces:**
- Produces, in `SpawnOptions`:

```ts
/** Starts the readiness clock when `seen` returns true, not at the spawn. Fails after `timeoutMs` (default 30 s) without it. */
expectedOutput?: { seen: (stdout: string, stderr: string) => boolean; timeoutMs?: number };
```

- [ ] **Step 1: Write the failing tests**

```ts
it('starts the readiness clock when the expected output has arrived', async () => {
  await expect(spawnManagedNode({
    label: 'late-output-fixture', cwd: projectRoot,
    args: ['-e', "setInterval(() => {}, 1000); setTimeout(() => process.stderr.write('late output'), 1000)"],
    readyLine: line => line === 'ready',
    readyTimeoutMs: 100,
    expectedOutput: { seen: (_stdout, stderr) => stderr.endsWith('late output') },
  })).rejects.toThrow(/readiness timeout after 100ms[\s\S]*late output/);
});

it('says so when the expected output never arrives', async () => {
  await expect(spawnManagedNode({
    label: 'silent-fixture', cwd: projectRoot,
    args: ['-e', 'setInterval(() => {}, 1000)'],
    readyLine: line => line === 'ready',
    readyTimeoutMs: 100,
    expectedOutput: { seen: stdout => stdout !== '', timeoutMs: 300 },
  })).rejects.toThrow(/expected output missing after 300ms/);
});
```

- [ ] **Step 2: Run them.** `pnpm exec vitest run tests/smoke/process-harness.test.ts -t "expected output"`. Expected: both FAIL; the error is `readiness timeout after 100ms` with empty output.

- [ ] **Step 3: Implement** as design decision 3 says. The failure goes through `failSpawn('expected output missing after <n>ms')`, so the child is terminated as today. Check `seen` after both the stdout and the stderr buffer have been updated, only while the spawn is not settled, and at most until it was true once.

- [ ] **Step 4: Use it in the five cases with `readyTimeoutMs: 500`.** The limit, the message and all assertions stay.

| Test | `seen` |
|---|---|
| terminates the child and rejects when readiness never arrives | `stdout => stdout.includes('not-ready\n')` |
| redacts MOCK_LINE_CONTROL_TOKEN from readiness-timeout error output | `stdout => stdout.includes('not-ready\n')` |
| redacts credential-bearing forms … | `(_stdout, stderr) => stderr.endsWith(jwtValue)` |
| redacts escaped and truncated quoted credentials … | `(_stdout, stderr) => stderr.endsWith(endTruncated)` |
| redacts quoted credentials when the stdioCap tail slice splits a credential | `(_stdout, stderr) => stderr.endsWith(sentinel)` |

- [ ] **Step 5: Run the file.** `pnpm exec vitest run tests/smoke/process-harness.test.ts`. Expected: all passed, two more than before. Then `./verify` and commit: `test: wait for the child's output in the process harness tests`

---

### Task 4 (tasks.md 4.1, 4.2): Proof under load

**Files:**
- Create: `openspec/changes/fix-tests-on-busy-machine/tools/loaded-runs.sh`, `openspec/changes/fix-tests-on-busy-machine/handoff.md`

- [ ] **Step 1: Write the script.** `loaded-runs.sh <runs> <loops>`: start `<loops>` processes `timeout 1800 node -e 'for(;;);'`; kill them in an `EXIT` trap; then `<runs>` times in a row run `pnpm exec vitest run --reporter=dot` on the three files `packages/bank-mcp/src/regex-executor.test.ts`, `packages/bank-mcp/src/tools/list-transactions.test.ts` and `tests/smoke/process-harness.test.ts`. Print one line per run with its number, the result and `/proc/loadavg`. On the first failure print the output of that run and exit 1.

- [ ] **Step 2: Try it with `1 2`.** Expected: one passing line, and `pgrep -fc 'for[(];;[)]'` prints 0 afterwards.

- [ ] **Step 3: Run `20 18` in the background** and wait for its end. Expected: 20 passing lines, exit 0. A failure is a finding: find its cause, do not raise a limit blindly, and start again from run 1.

- [ ] **Step 4: Write `handoff.md`** from `openspec/templates/handoff.md`, with the command, the core count, the load averages and the result. The pull request repeats them.

- [ ] **Step 5: `pnpm run verify`.** Expected: exit 0. Commit: `test: prove the fixed tests under load`
