## Design Summary

A tool call waits at most 15 seconds for LINE and then answers from the stored ledger. The fetch it leaves behind goes
on, is shared by later calls, and its result is stored when it ends. A failure or a passed deadline is stored per source
as `last_error`, which `ledger_status` shows and the next success clears. `list_transactions` adds an `incomplete` entry
per affected source. The composed server refreshes every registered source once an hour, and on stop it ends running
fetches and waits for the refreshes before the databases close.

Input: task `expense-ledger/m1-ledger/5`, https://github.com/raidenyn/line-mcp/issues/135.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 7f74d8f): no scope, criterion, dependency or contract has
to change.

- Prerequisite: #134 merged as PR #177, #133 as PR #176. PR #176 reports that the refresh returns the typed error per
  source and takes a deadline that is `null` today.
- Refresh entry point: `refreshSources` in `packages/bank-mcp/src/ledger/refresh.ts`. It fetches without a deadline and
  returns the error, which no tool shows.
- Envelope helper: `packages/bank-mcp/src/tools/envelope.ts`. The code `line_session_expired` exists and is unused.
- The column `ledger_sources.last_error` exists since schema step 1 and `ledger_status` and `manage_accounts` already
  return it, always `null`. No schema step is needed.
- The compare already runs after a failed fetch, so criterion 2 needs a proof, not new behaviour.
- `npm run verify` in the task is `pnpm run verify` / `./verify task-end` since the move to pnpm.

Assumptions, tested in a throwaway copy of the repository outside the worktree (all four criteria passed there):
- A fetch cannot simply be cut at the tool's deadline — `fetchMessageRange` writes to the cache only after the whole walk,
  so a first catch-up of a long chat that takes longer than the deadline would never complete. The fetch must outlive the call.
- An aborted LINE read returns promptly and writes nothing to the cache — `getMessagesBetween` in `line-client/src/client.ts`, `message-range.ts`.
- One process owns a data root (`AGENTS.md`, Hard rules), so running fetches can be tracked in memory.
- Two clients of one account that refresh an expiring token share one refresh only while it runs (`refreshLocks` in
  `client.ts`); a client opened before it and used after it sends the old refresh token. Fetches of one owner therefore
  run one after another, as they do now.
- `setInterval` with more than 2^31-1 ms fires at once — documented by Node.js; the setting needs an upper bound.
- `complete_import` with a `chat_mid` needs no LINE request — `import-service.ts`; proved by the smoke prototype.
- A TCP gate between the server and the LINE mock can take LINE down and up without a change to the mock — smoke prototype.

Constraints:
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — `openspec/specs/expense-ledger/spec.md`, `tests/architecture/import-boundaries.test.ts`.
- Tools reach a source only through the refresh; all changes of a refresh are one database transaction — the same spec.
- Logs hold no chat id, message text, template or credential — the same spec, Private failure log.
- The Tool envelope is frozen, the Source port's members are provisional and additive — RFC, Contracts.
- The `line-mcp` sync loop is unchanged; no new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: one refresher object per server that owns the running fetches.** `LedgerRefresher` replaces the function
`refreshSources` and is injected into the tools, the timer and the server's stop. It is still the one entry point.

- Cutting the fetch at the deadline is simpler, but a long first catch-up would fail for ever, and the task asks that a
  second call during the fetch starts no second one.
- A module-level map would avoid the injection, but this package injects its state on purpose (`tools/deps.ts`).

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **Deadline**: 15 seconds for one call over all its sources. MCP clients commonly give up after 60 seconds.
- **Limit of a fetch**: 10 minutes, so that a hung connection cannot block a source for ever.
- **Late result**: when every caller has left, the fetch's own end runs the compare and stores the result.
- **Order of news**: an older failure or deadline never replaces a newer result of the same source.
- **Setting**: `BANK_REFRESH_INTERVAL_MS`, default 3,600,000, held between one minute and one day; not a number means the default.
- **First timed run** comes one interval after the start, because the sync loop already fetches at the start and tools refresh on their own.
- **Who is refreshed**: every owner and source in `ledger_sources`. An owner without credentials gets `line_session_expired` without a LINE request.
- **Codes**: `line_session_expired` for a displaced session; `unavailable`, the source port's own name, for everything else.
  `incomplete` entries and `last_error` are not envelope errors, so the frozen list of codes does not grow.
- **`incomplete` is absent** when nothing failed, so that its presence is the signal.
- **Stop**: ends running fetches instead of waiting for them. An ended fetch is not stored as an error.

## Work decisions

Design: detailed — two implementers could store a passed deadline, a shared fetch and a late result in ways that do not fit together.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning, and the tasks build on each other.

Execution: direct — each task needs the one before, so no part can be worked on concurrently.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC settles the behaviour, and the approach ran as a working prototype before the proposal was written.
- Reversible: holds — no schema step, no migration, no removed or renamed requirement; nothing is released before the end of M4.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

Re-check: holds (apply)
Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The source port's `catchUp` gets an optional third argument, a stop signal. Additive.
- `BankToolDeps.createSourcePort` is replaced by `refresher`; the wiring of existing test fixtures changes, their assertions do not.
- A fetch continues after the tool call's deadline, for at most 10 minutes, and its result is stored later. If it cannot be stored, that is logged and shown as `unavailable`.
- Changed after the apply review: fetches of one owner no longer wait for a slow one to end; the next starts after 5 seconds. Otherwise a healthy chat behind a slow one was stored as a LINE failure.
- Changed after the apply review: a late result is read with the source as it is when the fetch ends, so a timezone changed meanwhile is used.
- Apply review: two rounds, no critical or high finding open. Deferred low findings: a cache write error while a timed refresh shares a fetch leaves the "did not answer" text and drops the other sources' successes; with three or more slow chats ahead, a fourth is stored as late although LINE was not asked; a timezone changed while a long chat is being read still applies the old zone to the rest; no test for a port error shared by a timed refresh and an expired call.
- Accepted risk: a stop in the middle of a LINE token refresh may lose the new token; see design § Risks.
- The smoke scenario takes LINE down with a TCP gate in front of the mock, not by stopping the mock, whose request counts it still checks.
- Size: about 700 added lines in 19 files, plus docs, against about 550 in 9. More than half is tests; no size stop in a conductor run.
- Head review, round 1: `main` got #178 (read changed messages again). Merged it: its compare lock now also covers timed and late refreshes, held only for reading and writing, never while waiting for LINE. A tool call can therefore wait for a running compare of the same owner in addition to the 15 seconds, and a late result is stored after that compare.
- Head review, round 1: `list_transactions` and its guide no longer call a list without `incomplete` complete: bank messages that no template reads are not listed.

## Open Questions

None.
