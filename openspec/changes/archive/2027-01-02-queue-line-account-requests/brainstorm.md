## Design Summary

Issue #308: every LINE account gets one session object, which holds its only current login and a queue. A turn of the queue is one HTTP request with its signing, and with the renewal and the repeat that it needs. A new QR login goes through the same queue and is saved and installed by one turn, so a renewal that was still running cannot undo it. Every request, image download, long poll and sandbox command has a time limit, and a turn that is over can do nothing more.

## Outcome

Outcome: ready
Authority: issue #308, a task file of the accepted RFC `line-hermes-interpreter` (M1 Read), which `openspec/decision-policy.md` trusts as owner approval. It fixes the rules of the queue, the time limits and the criteria, and leaves open the class and its interface, where the one session per account is kept, how a client joins it, and the texts of the two new failures.
Assumptions, each probed 2027-01-02 at `28c6c7b` with a complete prototype in a scratch clone outside the repository:
- The task matches the code: the login in use is `LineSession.auth`, the shared renewal is `refreshLocks` and `lastRenewals` in `session.ts`, the router saves with `saveAtomic` and then calls `recordRefreshedAuth`. Issue #307 is merged (#312). No starting point moved.
- The queue breaks exactly the tests that the issue foresees: 5 of `line-client`, 10 of `recordRefreshedAuth` and the freshness map, 6 that pin the wiring of the client factories, and two assertions on arguments (`transport.test.ts`, `oauth-router.test.ts`). `design.md` lists each with its successor.
- The design meets the criteria: with the tests written anew, all 4,641 tests of the packages, the 135 smoke tests, and the architecture, complexity and packed-package tests pass. The two new smoke tests are among them.
- Each step can stand alone: after the sandbox step, and after the step that changes only `line-client`, build, lint, complexity and the tests of `line-client`, `line-mcp` and `server` pass.
- Switching the sandbox's key by the whole key material is safe: the real WASM accepts another key for the same account and goes back to the first one.
- A signature does not show which key was loaded: with the real WASM the HMAC was the same with no key, with the account's key and with another one. So a test must record the key that the sandbox was given, as the issue says.
- The time limits of the issue contradict nothing in the code: LINE's long-poll window in `transport.ts` is 150 seconds, below the limit of 180.
- The tests of a late signature and a late renewal do test the check: both fail when `Turn.check()` does nothing.
Constraints:
- No change of what the tools answer, apart from the texts for a time limit and a broken sandbox; `createLineClient` and `LineClient` keep their signatures, additions allowed; no new dependency; no module-level map of sessions (issue #308).
- No test waits for real time; no unit test takes over 500 ms (issue #308, `.agents/hooked-rules/repo-one-test-run.md`). The smoke tests are not unit tests.
- "Cancelled fetches write nothing" and "Demanded refresh decides the failure class" of `line-message-read` stay true (issue #308).
- No new entry in `biome.json`, no raised limit, no suppression comment (`AGENTS.md`, Code style).
- Never edit `packages/line-client/assets/ltsm/*` (`AGENTS.md`, Hard rules).
- Structural changes update `docs/ARCHITECTURE.md` in the same PR; every task ends with `Verify: ./verify`; Conventional Commits; `./verify task-end` before the pull request (`AGENTS.md`).

## Approach and alternatives

Chosen: an `AccountSession` in `line-client` that owns the login and the queue, kept per account by the `LineAuthProvider` of one server. A client gets the session through an option; without it, it makes one of its own.

- The queue in `LineTransport`, with the login left in each client: rejected. Two clients of one account would still hold two logins, which is the fault to remove.
- Sessions in a module-level map keyed by account: rejected by the issue, because two data roots in one process must stay apart (#79).
- Abort a renewal when a new login arrives, without a queue: rejected. LINE may have replaced the tokens already, and M2 and M3 need the order anyway.

## Key Decisions

- **Time limit per turn, not per HTTP request.** The 60 seconds cover a request with its signing, its renewal and its repeat together. Otherwise one turn could block the account for three minutes.
- **One rule against late work.** `Turn.check()` throws when the turn is over. It stands directly before each submit, each change of the login and each write. Nobody has to cancel anything.
- **Two exceptions, as in the issue.** A renewal that has begun goes on when its caller leaves. A write that has begun is finished also when the time limit passes, and a login whose write ends after the limit counts as installed.
- **Logins are replaced, never changed in place.** A turn that read a login keeps exactly that one, so a request cannot carry a token it was not signed with.
- **A request that must not be repeated reports LINE's demand itself**, whatever became of the renewal, a passed time limit included. Only a caller that gives up gets its own reason. So M2 can sort an unfinished send without guessing.
- **The sandbox fails for good.** After one missing answer, a late one could be taken for the answer of another command. Only a restart helps, and the texts say so.

## Work decisions

Design: detailed — the rules for a turn that ends while a renewal or a write runs can be read in two ways, and the next tasks build on the interface.
Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.
Execution: direct — each step starts from the result of the one before; no split passes the delegation test.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — a prototype proved the whole change step by step, so no open decision can invalidate later work.
- Reversible: holds — no stored format, configuration or data migration, and no requirement is removed or renamed; reverting the commits undoes it.
- No staged review required: holds — no Ask or Stop row applies to the planned work, and the owner asked for no staged review.

Re-check: holds
Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode `batch` (criteria).
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Batched review, round 1: 0 critical, 0 high, 2 low, both fixed: a request marked as not to be repeated reports LINE's demand also when its renewal runs into the time limit, and a login dropped during an early renewal ends the request before it is sent. Both have a test in the plan.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for planning reviews (owner instruction: "Review rounds: 5")
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for apply reviews, head review (owner instruction: "Review rounds: 5")
- The open choices of the issue: the class is `AccountSession` in `packages/line-client/src/account-session.ts`; `LineAuthProvider` keeps one per account in an instance map; a client joins through `LineClientOptions.session` or a fifth, optional constructor parameter of `LineClient`.
- The new texts: `LINE did not answer within 60 seconds` and `LINE requests can no longer be signed; restart the server`; for the typed read `LINE unavailable: no answer in time` and `LINE unavailable: requests can no longer be signed; restart the server`.
- The 60 seconds are one limit for the whole turn, renewal and repeat included.
- `recordRefreshedAuth` is removed without a replacement of the same kind: a renewal is saved by the session's turn, a login by `install()`. In the factories `resolveSession` takes the place of `resolveCredentials` and `onAuthRefreshed`. These packages are not published, so nothing outside the repository uses the old options.
- The entry of `signer.ts` leaves `biome.json`: its start had to be divided for the time limit, and no function is above 15 any more.
- A test proposed by #307 is added: `getCompletedAuth()` shows the tokens of a later renewal.

## Questions to the owner

None.

## Open Questions

None.
- Apply review: 2 rounds, clean; round 1 had 2 high and 1 low, all fixed. `list_chats` now asks LINE for one thing at a time, contact batches included, so a call that has failed leaves nothing in the account's queue; a second `login()` drops only the session the client made itself.
- The implementation was taken from the plan and the planning prototype; each test file was put in place and seen failing before its source (smoke tests of task 1.4 excepted: they prove finished code).
- Head review, round 1: 0 critical, 0 high, 2 low, both fixed: a broken sandbox is now one line in the server's log, and two tests pass the base URL in its own parameter. The login page keeps its general failure text.
