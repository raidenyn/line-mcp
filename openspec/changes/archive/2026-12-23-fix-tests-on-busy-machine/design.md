## Context

The causes, the evidence and the rejected alternatives are in `brainstorm.md` (Design: inline). This file only says how the parts fit together.

## Goals / Non-Goals

**Goals:**
- A match that is fast enough is not reported as a timeout because its worker was starting or the main thread was busy.
- The five tests of issue #200 pass on a loaded machine, and say what went wrong when they fail.

**Non-Goals:**
- Protection against a worker that gets no CPU for longer than the limit. The limit stays wall time; the ledger retries such a message.
- Other test files that use the default limit.
- A new default or range of the limit.

## Decisions

1. **Ready message.** `REGEX_WORKER_SOURCE` ends with `parentPort.postMessage({ ready: true })`, after the `message` handler is registered. `WorkerReply` gets the member `{ ready: true }`. The executor marks the slot ready and dispatches on that message and no longer listens to `online`. A worker that fails before it is ready has no active job, because jobs now wait for the ready message. `handleWorkerFailure` then rejects the first queued job with `worker_failure`, as a job given out at `online` was rejected before. Otherwise a script that fails at every start would leave its jobs waiting without an end.
2. **Late decision.** The timer callback of `dispatch()` calls `setImmediate`, and the existing check and rejection run there. Node reads waiting messages before `setImmediate` callbacks, so a reply that has arrived settles the job first. The existing guard (`slot.active?.id !== job.id`) then ends the callback, also after `close()` and `degrade()`.
3. **Smoke harness.** With `expectedOutput`, `spawnManagedNode` first starts a timer of `expectedOutput.timeoutMs` (default 30 s), checks `seen` after each stdout or stderr chunk, and on the first `true` replaces that timer by the one of `readyTimeoutMs`. A ready line or an exit before that works as today. Without the option nothing changes.
4. **Test limits.** Where a match must succeed, the limit is 1000 ms, the highest allowed. A test that waits for a real timeout then takes one second.

## Risks / Trade-offs

- [A worker script that never posts the ready message leaves its jobs waiting] → only tests pass a custom script; the one that does is changed in the same task.
- [`regex-executor.test.ts` takes about 7 s longer] → test files run in parallel, and the time buys a limit that load does not reach.
- [A timeout is reported one event loop turn later] → no practical effect; the worker is still replaced.
