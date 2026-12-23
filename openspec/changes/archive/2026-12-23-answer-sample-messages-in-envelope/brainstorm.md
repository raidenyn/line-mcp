## Design Summary

`sample_messages` keeps its purpose, its arguments and its selection of messages (except for the date rule below), and answers in the Tool envelope: a list
of messages with their times and shortened text, `next_cursor`, and `preset_suggestions` as a field. `count` (default 20,
at most 50) is the most messages of any answer. With `since` the messages come in pages that a cursor continues. A wrong
argument is `invalid_argument`, a displaced LINE session `line_session_expired`, any other failed read `internal_error`
with a reason.

Input: task `expense-ledger/m1-ledger/14`, https://github.com/raidenyn/line-mcp/issues/143.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at db219e1): no scope, criterion, dependency or contract has to
change.

- Prerequisite: #134 merged as PR #177. `manage_templates` moved to the envelope in PR #185 (#141).
- Envelope helper: `runTool` in `packages/bank-mcp/src/tools/envelope.ts`; typed errors are `LedgerError` in `ledger/errors.ts`.
- Truncation rule: `truncateRawText` in `packages/bank-mcp/src/tools/raw-text.ts`, 500 characters.
- Cursor: `encodeCursor`, `decodeCursor`, `queryHash` in `packages/bank-mcp/src/ledger/cursor.ts`.
- `npm run verify` in the task is `pnpm run verify` / `./verify task-end` since the move to pnpm.

Assumptions, tested in a throwaway clone outside the worktree, where the whole change was built:
- The cached read of `MessageReader` rejects with the errors of `line-client`, and its `classifyLineReadError` maps them to
  `session_expired` or `unavailable` with fixed texts — `packages/line-client/src/client.ts`; it is not exported yet.
- An account without stored credentials fails in `createRequestClientFactory` with a plain `Error`, which would classify as
  `unavailable`. `LineNotAuthenticatedError` with the same text classifies as `session_expired` — `packages/line-mcp/src/request-client.ts`; existing `line-mcp` tests pass with it.
- The cache orders messages by time only, so equal times have no fixed order; the cursor needs the id as a second key — `packages/line-client-sqlite/src/sqlite-message-cache.ts`.
- `new Date('2026-02-31')` is 3 March and not an invalid date — probed.
- The smoke history gives five pages of 50, and each page costs one LINE request: `recent` goes from 9 to 13 in the composed smoke scenario — run.

Constraints:
- The Tool envelope is frozen: six codes, no `unavailable` among them — RFC, Contracts.
- Every argument rule is checked in the handler — `openspec/specs/expense-ledger/spec.md`, Validation inside the envelope.
- Nothing reachable from `ledger/` imports `@raidenyn/line-client`, and `bank-mcp` never imports `line-mcp` — the same spec and `tests/architecture/import-boundaries.test.ts`.
- No text of a message or of a failure reaches an answer or stderr — the same spec, Unexpected failures and Private failure log; `openspec/specs/line-message-read/spec.md`, Failure messages carry no secrets.
- Messenger tools behave as before; no new dependency — RFC, Goals; the task.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: page the result of the cached read.** The tool reads as today, sorts by time and id, and cuts one page after the
position in the cursor. Nothing is stored on the server.

**Errors: classify what the cached read throws.** The alternative is the typed range fetch of the ledger's source port. It
would change which range is fetched and the port of every caller, for one gain: a 401 after a token refresh that failed with
5xx would be named an outage and not an expired session. That case is accepted (see Risks in `design.md`).

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **Bound**: `count` is the most messages of any answer, 1 to 50, default 20, also with `since`, where it was ignored
  before. Without `since` it keeps its meaning: the newest `count` messages, those that are not text left out.
- **Cursor**: only with `since`. It is bound to the chat, `since` and `until`; `count` may change between pages.
- **Every page reads LINE** through the cache, as every call of the tool does today.
- **Row**: `{ time, raw_text }`. `time` is ISO 8601 text in UTC, as today, because the reader compares dates of format changes
  and `since` takes it back. `raw_text` is the name the other bank tools use.
- **Suggestions** cover the messages of the answer, as today, so each page has its own. They match the full text.
- **Failure of LINE that is no expired session**: `internal_error` with `details.reason: line_unavailable`. The contract has no
  code for an outage, and the tool has no stored rows to answer from like `list_transactions`.
- **Template or preset that cannot be run**: `internal_error` with `details.reason: template_check_failed` and the name of the
  template, as the text named it before.
- **Unknown argument**: refused, like in `list_transactions`; it was dropped before.
- **Day that does not exist** (31 February): `invalid_argument`; it was read as 3 March before. So is a date that is not
  ISO 8601, such as `2026/02/28`; the argument was always described as an ISO date.

- **Time without an offset**: UTC, as the guide says; the runtime would use the server's zone.
- **Bare year in `until`**: the whole year, like a month or a day.

## Work decisions

Design: detailed — the row, the bound, the cursor and the error mapping allow incompatible readings of the task's text.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.

Execution: direct — the tasks build on each other, so no part can be worked on concurrently.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the whole change ran as a prototype before the proposal was written, so no open decision carries the later artifacts.
- Reversible: holds — no stored data, no migration, no removed or renamed requirement; nothing is released before the end of M4.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)
Catch-up review: 2 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- `count` now also bounds a call with `since`: 20 messages by default, 50 at most, the rest by the cursor.
- A LINE outage answers `internal_error` with `details.reason: line_unavailable`, because the frozen contract has no code for it.
- An unknown argument, a day that does not exist and a date that is not ISO 8601 are refused; before, the first was dropped and the others were read by the runtime's rules.
- `@raidenyn/line-client` exports three more names, and a missing LINE credential is a `LineNotAuthenticatedError` with the same text.
- Two existing tests expected the answer of a failed preset check to be no JSON; they now check the typed error. The smoke test follows the cursor, so its pinned count of LINE reads grows from 9 to 13.
- Apply review by claude-opus-5-6 at medium: round 1 had 0 critical, 0 high, 5 low, none deferred any more; round 2, after task 2.2, found all five addressed. One point stays: fractional seconds of any length are accepted and cut to milliseconds.
- Revision: design, specs after batched review (a date that is no ISO 8601 is accepted, and a time without offset depends on the server's zone), receipt iteration 1. Review mode is now `per-artifact`.
- Catch-up review: 2 rounds, clean
- Head review by claude-opus-5-6 at medium: round 1, 0 critical, 0 high, 2 low, both fixed (an `until` year before 100 now stays in its year; `handoff.md` names the archived folder).

## Open Questions

None.
