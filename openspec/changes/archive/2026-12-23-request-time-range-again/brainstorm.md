## Design Summary

`manage_accounts` gets the action `request_range`. It fetches one source again from LINE for whole days in the owner's
timezone, stores what LINE serves, and runs the usual compare. The call waits at most 15 seconds. A longer fetch goes on,
and repeating the call takes its result. Success, failure and "still running" are reported only in the call's own answer;
the source's last catch-up and last error stay as they are. Messages found this way are marked in the ledger, so a
transaction made from one needs review whatever its date.

Input: task `expense-ledger/m1-ledger/9`, https://github.com/raidenyn/line-mcp/issues/139.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at eba5c1c): no scope, criterion, dependency or contract has to change.

- Prerequisites #131, #135 (PR #179) and #136 (PR #178) are closed and merged.
- PR #181 (amounts in the base currency) merged during this planning. It took schema step 5 and gave the publish rates and late values, which a re-request uses unchanged; the prototype was ported to it and passed again.
- Refresh entry point: `LedgerRefresher` in `packages/bank-mcp/src/ledger/refresh.ts`. Compare step: `readSource` there and `ledger/compare.ts`.
- Range fetch: `fetchMessageRange` in `packages/line-client/src/message-range.ts`. Only `catchUp` in `line-source-port.ts` uses it.
- Envelope helper: `packages/bank-mcp/src/tools/envelope.ts`. "Needs review" is one SQL expression, `NEEDS_REVIEW` in `ledger/filter-sql.ts`.
- `npm run verify` in the task is `pnpm run verify` / `./verify task-end` since the move to pnpm.

Assumptions, tested in a throwaway copy of the repository outside the worktree, where the first three criteria passed as tool tests:
- LINE has no request for "messages before a date": every range fetch walks back from the newest message, so splitting a long
  range into parts saves nothing — `walkHistory` in `line-client/src/client.ts`. A long range therefore has to go on after the call.
- Nothing is written to the cache before the walk ends, so a fetch cut at 15 seconds would never finish — `message-range.ts`.
- A stopped read returns promptly and does not stop a LINE token refresh it has started, so pausing a fetch loses no token —
  `authenticateForRead` and `refreshLocks` in `client.ts`; the spec `line-message-read`, "Cancelled fetches write nothing".
- Another refresh can ingest the found messages before the re-request does, because it reads the same cache — reproduced by a prototype test.
- A found message can stay unrecorded after the re-request, when templates cannot be loaded or fail five times in a row — `readSource`; prototype test.

Constraints:
- One fetch runs per source at a time; a re-request never touches `last_caught_up_at` or `last_error`, and its failure is not remembered for later answers — RFC, Appendix B.
- The Tool envelope is frozen and has no code `unavailable`; the Source port's members are provisional and additive; ledger tables are additive and owner-scoped — RFC, Contracts.
- Nothing reachable from `ledger/` imports `@raidenyn/line-client`; tools never call the source port; all changes of a refresh are one database transaction; logs hold no chat id, message text, template or credential — `openspec/specs/expense-ledger/spec.md`.
- Merged schema steps are never edited — `ledger/schema.ts`.
- No resumable fetch state, no new dependency, no change of the live catch-up's warning — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: a second operation of `LedgerRefresher`, `requestRange`,** beside `refresh`. It shares the compare, the publish, the
owner's fetch queue and the stop with it.

Where a re-request and a live catch-up want the same source, the catch-up goes first: it stops the running range fetch, which starts
again afterwards.
- Letting the catch-up wait would make it miss its deadline during a long re-request, and `list_transactions` would then report
  `incomplete` because of the re-request, which criterion 2 forbids.
- Letting both run would break "one fetch runs per source at a time".

How a found message is remembered: a table of found message ids, each with the number of the owner's last transaction when the re-request started.
- A flag on the transaction, set by the re-request's own compare, misses a message that another refresh ingests first or that a
  template reads only later.
- Leaving that number out and deciding at the publish wrongly marks an old transaction whose imported message gets LINE's id only later (design review).
- A flag on the message record misses a found message that is not recorded yet.

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **Arguments**: `provider`, `source_id`, `date_from`, `date_to`: days in the owner's timezone, both included, as in the filter of
  `list_transactions`. Both are required. No length limit; `date_from` after `date_to` is `invalid_argument`.
- **No write keys**: the action changes no setting and is safe to repeat, so it refuses `idempotency_key` and `expected_revision`.
- **Answer**: `{ range: { provider, source_id, date_from, date_to, timezone, status, ... } }`, `status` being `done`, `failed` or `running`.
  `done` has `messages_found`, `transactions_added` and `reached_start`; `failed` has `error { code, message }`; `running` has a `message`.
- **A failure is not `isError`**: `unavailable` is no code of the frozen envelope. The typed error is nested, as in `last_error` and `incomplete`.
- **Long range**: the call answers `running` after 15 seconds. The fetch goes on for at most ten minutes and stores its result. The same
  call joins it, or takes its result once within ten minutes after it ended. This is kept in memory only.
- **`reached_start: false`** says that LINE serves nothing as old as `date_from`, so that the owner knows to import an export.
- **`transactions_added`** counts transactions of found messages stored since the re-request started, also by an overlapping refresh.
- **One range per owner is fetched at a time**, so that re-requests delay another chat's catch-up by at most five seconds.
- **A truncated walk is `unavailable`** and stores nothing, as in the catch-up.

## Work decisions

Design: detailed — two implementers could order a re-request and a catch-up, or store the mark, in ways that do not fit together.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning, and the tasks build on each other.

Execution: direct — each task needs the one before, so no part can be worked on concurrently.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the behaviour, and the approach ran as a working prototype.
- Reversible: fails — a schema step adds a table to the database that holds user data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

Catch-up review: 1 rounds, clean

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: 1 round, 0 critical, 0 high, 2 low. Deferred: a range that runs out of its ten minutes reports the generic "LINE unavailable: aborted" and the guide names no remedy; no test that repeated catch-ups end a re-request as unavailable.
- Implementation follows the throwaway prototype made during planning; each test was run and failed before its code was added, and tests for found messages in `ledger-store.test.ts` were written anew.
- Revision: proposal, design, specs, tasks, plan after their per-artifact reviews (PR #181 took schema step 5 and changed the publish)
- Catch-up review: 1 rounds, clean
- A re-request that takes longer than 15 seconds answers `running`; repeating the call takes the result, a failure included, once within
  ten minutes. This is the end of the same re-request, not a memory of a failed one: no other answer shows it.
- A live catch-up of the same source stops a running re-request, which then starts again within its ten minutes.
- The answer to a failed re-request is a normal result with a nested error, because `unavailable` is no envelope code.
- Schema step 6 adds the table `ledger_found_messages`. It is not in the RFC's outline of the data model; additive.
- A message that was stored without a transaction before counts as found when a re-request returns it. A transaction made from it later needs review.
- Two limits are accepted: a refresh interval shorter than the walk of a long range keeps it from finishing, and a re-request can delay another chat's catch-up by five seconds.
- If the server is killed, or the compare throws, between storing the fetched messages and publishing, a later refresh ingests them without the mark. A normal stop waits.
- Unrelated failing check: `packages/bank-mcp/src/regex-executor.test.ts` failed once in a `./verify task-end` run during verify and passed on the rerun; this change does not touch it.

## Open Questions

None.
