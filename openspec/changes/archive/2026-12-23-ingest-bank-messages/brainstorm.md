## Design Summary

`ledger_status` refreshes the owner's sources before it answers. A refresh fetches new LINE messages through a source
port, compares the cached messages with the ledger's own record, and stores each message it has not seen: with a
transaction when a saved template reads it, without one otherwise. A message whose template failed to run is stored with a
marker and tried again by later refreshes. All writes of one refresh happen in one SQLite
transaction. The answer then carries, per source, the last successful catch-up and the number of open transactions and
of those that need review.

Input: task `expense-ledger/m1-ledger/3`, https://github.com/raidenyn/line-mcp/issues/133.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 6f93cab): no scope, criterion, dependency or contract has
to change.

- Prerequisites: #131 merged as PR #163, #132 merged as PR #168.
- Envelope helper: `packages/bank-mcp/src/tools/envelope.ts` (`runTool`).
- Ledger schema steps: `packages/bank-mcp/src/ledger/schema.ts` (`LEDGER_SCHEMA_STEPS`); step 1 is merged, this task adds step 2.
- Range fetch: `fetchMessageRange` in `packages/line-client/src/message-range.ts`; PR #163 tells the live catch-up to pass `rejectTruncated: true`.
- Ledger owner: `context.principal.subject`; for LINE it equals the MID that keys the message cache.
- `npm run verify` in the task is `pnpm run verify` / `./verify task-end` since the move to pnpm.

Assumptions:
- `ledger/` may use the parser and the template store without breaking the import boundary — the imports of `transaction-parser.ts`, `template-store.ts`, `regex-executor.ts` and `fx-rates.ts` were read: none reaches `@raidenyn/line-client`.
- The runtime cannot supply minor-unit digits — probe on 2026-12-23, Node 26: `Intl.NumberFormat` gives 0 digits for HUF and IDR, where ISO 4217 has 2. Disproved, so the digits come from a fixed table.
- `parseTransaction`'s date cannot be the stored date — `parseDate` in `transaction-parser.ts` puts local wall-clock fields into UTC, and for a date without a format uses `new Date(text)`, which a probe under `TZ=America/New_York` shows shifting with the process timezone. Disproved, so the ledger reads the captured date itself.
- A template match cannot run inside a better-sqlite3 transaction — `RegexExecutorPort.exec` is asynchronous (worker threads) and better-sqlite3 transactions are synchronous.
- An injected failure can be produced without a seam in production code — probe: a trigger with `RAISE(ABORT)` rolls back the whole better-sqlite3 transaction.
- Foreign keys are enforced — probe: `PRAGMA foreign_keys` is 1 by default in the installed better-sqlite3.
- The LINE mock can serve another bank chat without changing its contract tests — `handleRecent` and `handlePrevious` look the chat up in `messagesByChat`; the chat lists in `server.ts` are hard-coded and do not follow it.
- `createLineClient` already returns `LineReadClient` (`packages/line-client/src/index.ts`); only `RequestLineClient` in `line-mcp` types it more widely.

Constraints:
- `ledger/` never imports `@raidenyn/line-client`, also indirectly — `openspec/specs/expense-ledger/spec.md`, `tests/architecture/import-boundaries.test.ts`.
- `bank-mcp` never imports `line-mcp` — the same architecture test.
- Schema steps are ordered and additive; step 1 is not edited — `openspec/specs/expense-ledger/spec.md`.
- The LINE cache keeps its schema and the ledger only reads it — RFC, Cache-untouched.
- The five existing bank tools keep their behaviour; no new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: plan first, then write once.** The refresh fetches every source, reads the cached messages, parses the unseen
ones, and only then opens one write transaction that checks each planned message again: a new one is written only if it
is still unseen, a retried one only if its record still has `read_failed_at` and no transaction. An outcome that no
longer applies is dropped, so overlapping refreshes cannot store a transaction twice. This is the only order in which Publish-whole holds with an asynchronous parser.

- Parsing inside the write transaction is not possible (see Assumptions).
- One write transaction per source or per message would show a half-updated ledger, which Publish-whole forbids.

**Reading a message: share the template match, not the interpretation.** `parseTransaction` is split so that the match
(which template, which captures) is one exported function. The ledger turns the captures into facts itself, because a
stored amount must be exact and a stored date must not depend on the process timezone.

- Using the output of `parseTransaction` as it is would store the date shifts described above in a table that is frozen once M1 ships.
- Changing `parseTransaction`'s own dates would change the five existing tools, which is out of scope.

**Getting the client to the adapter: a second factory next to the message reader.** `BankToolDeps` gains
`createSourcePort(principal)`; the composed server builds it from the request-client factory and the shared cache.

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **First catch-up**: with no earlier success, the fetch starts at the beginning of the history LINE serves, as the cache-backed reader does today for an empty cache. `review_from` is no lower bound: the RFC stores and counts older transactions. Every later fetch starts ten minutes before `last_caught_up_at` (RFC, Appendix B).
- **`last_caught_up_at`** is the end of the fetched range, taken before the fetch starts, so a message that arrives during the fetch is not skipped.
- **A failed fetch** does not fail the refresh. The source keeps its `last_caught_up_at`, its cached messages are still compared, the other sources go on, and the refresh returns the typed error for that source. A signed-in owner without LINE credentials is `session_expired`. `ledger_status` answers from the stored ledger and does not show the error; storing and reporting it belongs to "Report a failed catch-up and refresh hourly". Until then a line on stderr is the only trace.
- **Owner-facing revision**: a refresh changes neither `revision` nor `updated_at` of a source, or every status call would make the caller's `expected_revision` stale.
- **Deadline parameter**: `catchUp(source, deadlineMs)` has the shape of the contract. `null` means no deadline, and the refresh passes `null`: the value and the waiting rule belong to "Report a failed catch-up and refresh hourly".
- **Sources to refresh**: the tool passes them; `ledger_status` passes all sources of the owner.
- **Amounts** are stored as a non-negative integer in the minor unit plus a direction, `in` or `out`. Digits beyond the minor unit round half up on the magnitude. A currency outside the table has two digits.
- **Which amount**: the captures `original_amount` and `original_currency`. An account-currency `amount` that a template also captures is not stored; valuing is a later task.
- **Sign**: a sign in the captured text wins, then the template's `amount_sign`, else `in`, as today. An amount that is not a number gives no transaction; the message is recorded as unread.
- **Dates**: `date` is the calendar day in the source's timezone, and `occurred_at` the instant when the message gives one. A message that states only a day has no instant. A captured date without an offset is wall-clock time in the source's timezone. A date without a `date_format` is read by a small closed grammar, not by the runtime's lenient parser. With no captured date, or one that cannot be read, both come from the message's own time, as today.
- **Merchant code**: outer whitespace is removed and inner runs become one space; nothing else changes.
- **Transaction id**: a random UUID, so an id tells nothing about other owners.
- **Text messages only**: `read` returns messages with content type 0 and a non-empty text, the condition `parseTransaction` applies. Nothing else can be read by a template, and there is no text to keep.
- **A template that fails to run** (`RegexExecutionError`) does not lose or block anything. Later templates are not tried for that message, because the first match in saved order decides. The message is recorded with its text and the time of the failed read (`read_failed_at`), distinct from a message no template matches. Each refresh reads the never-tried messages first, oldest first, and then retries at most five recorded failures per source, the least recently tried first. A retry that succeeds adds the transaction and clears the marker; one that matches no template only clears it; one that fails moves the time forward. The write transaction applies a retry's outcome only while the record still has the marker and no transaction. A message record holds at most one transaction, which the schema enforces. Five failures in a row end the reading of that source for this refresh, which bounds the cost of a broken template; the failures are recorded, so the next refresh goes on after them and new messages always make progress. Each affected source gets one stderr line with the count, and the refresh returns the count. Recording such a message as plainly unread would lose a transaction silently, and failing the refresh would let one bad template block every source.

## Work decisions

Design: detailed — the port, the tables and the refresh order are contracts that later tasks build on, and the text of the task leaves room for incompatible choices.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning, and the order of the tasks and the exact amount and date rules matter.

Execution: direct — tasks 2.1 to 4.2 form a chain in which each needs the one before, so no part can be worked on concurrently.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: fails — a mistake in the data model or the port invalidates the specs, the tasks and eight later tasks of M1.
- Reversible: fails — schema step 2 creates tables that hold user data and are frozen once M1 ships.
- No staged review required: holds — no policy row marks the planned work Ask or Stop.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- The ledger reads captured dates and amounts itself instead of taking `parseTransaction`'s result, which the task names as the starting point; see Approach.
- A captured date more than 366 days from its message (for example the Buddhist-era year 2569) is not stored; the message's own time is used and the year is not converted. From the apply review.
- A source whose template file cannot be loaded is skipped by the compare of that refresh; the others go on.
- Messages that are not text are not recorded, an interpretation of the RFC's "a message no template could read is recorded too".
- Minor-unit digits come from a fixed ISO 4217 table, not from the runtime.
- A failed fetch is returned by the refresh and logged, but `ledger_status` does not show it yet.
- Size: about 1,600 lines of code and tests in 28 files plus the docs, measured in a prototype, against the task's ~1,000. Half is tests, which the review rounds added cases to. `openspec/decision-policy.md`: no size stop in a conductor run. There is no clean split: the port, the refresh and its first use are one behaviour.
- The existing composed smoke scenario changes its pinned LINE route counts, because `ledger_status` now calls LINE.

## Open Questions

None.
