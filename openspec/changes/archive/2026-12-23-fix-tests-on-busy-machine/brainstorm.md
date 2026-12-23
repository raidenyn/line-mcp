## Design Summary

Issue #200: five tests fail now and then on a busy machine. Three causes were found, two of them in the product:

1. **The regex executor counts the start of a worker as match time.** A worker counts as ready at Node's `online` event, which comes before the worker script has run. The first job of a new worker therefore pays for the rest of the start. Fix: the worker script says when it listens, and only then does it get a job.
2. **The regex executor discards a reply that has already arrived.** When the main thread was blocked past the limit, the timer can run before the waiting reply is read, so a finished match is reported as a timeout. Fix: when the timer fires, read waiting replies first, then decide.
3. **Tests put a short time limit on work that must succeed.** `regex-executor.test.ts` gives normal jobs 10 ms, `list-transactions.test.ts` uses the product default of 100 ms, and the smoke tests give a child process 500 ms to start and print. Fix: the highest limit of the executor where a match must succeed; in the smoke tests, start the readiness clock when the expected output has arrived.

How a false timeout becomes the reported `list-transactions` failure: the refresh records the message as failed, the list misses a row, `next_cursor` is `null`, and the later call with `cursor: null` is refused with `invalid_argument`. The loop before it expects exactly that error, so the test only fails at its last line.

## Outcome

Outcome: ready
Authority: issue #200 settles the scope and the acceptance criteria ("If the cause is in the product and not in the test, fix it there"). The rest is internal structure and names, which `openspec/decision-policy.md` lets the agent decide.
Assumptions (probes of 2026-12-23 on `eb52aab`, 6 cores, Node 26.15.1; load = 18 busy `node` loops):
- One regex timeout causes the reported `list-transactions` failure: with the first or second `exec` rejected as `timeout`, "refuses a cursor …" fails with the same `TypeError` at the same two places as in the issue. "counts an unvalued row …" fails with the first, second or third rejected.
- `online` comes before the script has run: with a worker script that first spins for 300 ms and a limit of 100 ms, the current executor reports `timeout`; with a ready message from the script the job succeeds. Under load, a limit of 10 ms gave 45 false timeouts in 650 jobs before and 11 in 625 after this fix alone.
- A waiting reply can lose to the timer: with a limit of 100 ms, a job sent from a `setImmediate` callback that then blocks the main thread for 200 ms timed out 5 times of 5. With the decision moved to a `setImmediate` in the timer callback it succeeded 5 of 5. Started from a timer or a file callback, it succeeded before and after.
- Fixing the product is not enough for the tests: under load a round trip to a warm worker took up to 72 ms and to a new one up to 68 ms, so 10 ms is too short and 100 ms has little room.
- `regex-executor.test.ts` fails under load because of its 10 ms limit: 1 of 8 runs failed with `Regex timeout in warm worker: compilation or execution exceeded 10 ms`. The test the issue names warms its workers with the same limit.
- The catastrophic patterns run far longer than the highest limit of 1000 ms: `(a|aa)+$` on 40 characters did not finish in 5 s.
- The smoke cause is known from the issue: stdout and stderr were empty after 500 ms.
Constraints:
- No assertion is weakened, no test is skipped or retried automatically (issue #200).
- The limit is clamped to 10–1000 ms, with a default of 100 ms (`normalizeRegexTimeoutMs`, `docs/ARCHITECTURE.md`). It does not change.
- A structural change updates `docs/ARCHITECTURE.md` in the same pull request; one Verify line per task; Conventional Commits (`AGENTS.md`).
- `./verify` after each logical step, `./verify task-end` before the pull request (`AGENTS.md`).

## Approach and alternatives

Fix both product causes and give the tests time that matches what they test. Rejected:

- **Raise the default limit of 100 ms.** It hides the cause and lets a bad pattern hold a worker longer.
- **Measure the CPU time of the worker instead of wall time.** It would also cover a worker that gets no CPU, but needs a second clock, and the ledger already retries a failed message.
- **A larger `readyTimeoutMs` in the smoke tests.** Every run would wait the full time, and it is still a guess.
- **Let the smoke children exit after printing.** That tests the early-exit error, not the readiness timeout.

## Key Decisions

- The worker script posts `{ ready: true }` after it has registered its message handler. A custom `workerSource` must do the same; only tests pass one. A worker that fails before that rejects one waiting job, so no job waits for ever.
- `SpawnOptions` of the smoke harness gets an optional `expectedOutput: { seen(stdout, stderr): boolean; timeoutMs?: number }`. The readiness clock starts when `seen` returns true. When that does not happen within `timeoutMs` (default 30 s), the spawn fails with `expected output missing after <n>ms`.
- All five cases with 500 ms use `expectedOutput`, not only the two that failed: the other three pass without having tested anything when the child is slow.
- In `list-transactions.test.ts`, `list` fails with the returned error, and a new helper `refused` returns the error of a call that must fail.

## Work decisions

Design: inline — the decisions above fix the message, the option and the helpers; nothing is left that two implementers would do incompatibly.
Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.
Execution: direct — four small tasks, one of which only checks the others; no gain from splitting.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the causes are proven by probes, and each fix stands alone.
- Reversible: holds — no removed or renamed requirement, no migration, no stored data.
- No staged review required: holds — no planned work falls under an Ask or Stop row, and the owner asked for no staged review.

Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode `batch` (criteria).
- Re-check: holds
- Batched review: 1 rounds, clean
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The fix changes the product too: the regex executor has two faults that report a timeout for a match that was fast enough.
- Eight other test files use the default limit of 100 ms. They gain from the product fix and are otherwise left alone, because the issue names three files.
- Apply, whole-branch review: clean in 1 round (0 critical, 0 high, 4 low). Three low findings fixed in the load script and `handoff.md`. Deferred: `expectedOutput` without `readyLine` is ignored (test harness only, no caller does it).
- Retrospective skipped: a small bug fix.
- Merged `main` (#201) into the branch: both sides' new requirements kept in `expense-ledger`; the one new expected-error call of #201 in `list-transactions.test.ts` now uses `refused`. Load proof repeated on the merged tree: 20 of 20.
- The required `check` job failed once on `oauth-router.test.ts` ("automatically starts QR login with the only saved certificate"), which this change does not touch; it passed on one rerun.
- Head review: clean in 1 round (0 critical, 0 high, 1 low). The low finding, a stale `handoff.md`, is fixed.

## Open Questions

None.
