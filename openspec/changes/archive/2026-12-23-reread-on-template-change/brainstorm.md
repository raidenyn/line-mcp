## Design Summary

A chat's template set (its templates and currency aliases) has a revision: a hash of its content. The ledger stores per
source the revision it applied last. When a refresh finds another one, it reads every recorded message of that source again
from the ledger's own copy: an open transaction takes the new facts (`revised`), a message that now produces a transaction
gets one (`new`), and a transaction whose message no template reads any more keeps its facts (`unreadable`). A template
gains an optional `timezone` for dates the message writes without an offset, and `manage_templates` gains `deactivate` and
`reactivate`. The template file stays one JSON file per chat that release v0.2.0 still reads.

Input: task `expense-ledger/m1-ledger/10`, https://github.com/raidenyn/line-mcp/issues/140.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at eba5c1c): no scope, criterion, dependency or contract has to change.

- Prerequisite: #136 merged as PR #178. #179 (failed catch-up), #180 (accounts) and #181 (base amounts) merged after it.
- Refresh entry point: `LedgerRefresher.refresh` in `packages/bank-mcp/src/ledger/refresh.ts` (a class since #179). The
  compare step is `readSource` there, with `compareMessages` in `ledger/compare.ts`; the write is `LedgerStore.publishRefresh`.
- Ledger schema steps: `packages/bank-mcp/src/ledger/schema.ts`; steps 1 to 5 are merged, this task adds step 6.
- "The `sources` column for the template revision last applied": `ledger_sources` has no such column yet, so step 6 adds it.
- `unreadable` exists since #136 for a message whose text changed; this task adds the template side.
- `parseDate` in `transaction-parser.ts` serves only `get_transactions` and `summarize_transactions`, which #142 removes.
  The ledger stores what `readDate` in `ledger/dates.ts` gives, so the template's timezone belongs there.
- `npm run verify` in the task is `pnpm run verify` / `./verify task-end` since the move to pnpm.
- The previous release is v0.2.0 (`gh release list`).

Assumptions, tested in a throwaway clone outside the worktree, where the change ran with the bank and server tests passing
except `regex-executor.test.ts` "does not spawn a replacement worker before termination settles", which PR #178 already reported as flaky:

- The old loader reads the new file — v0.2.0's `loadTemplates`, copied from the tag, returned the templates and aliases of a
  file with `timezone` and a deactivated template, and a message was parsed with them. It ignores fields it does not know and
  keeps them for the other templates when it writes.
- The old release does not know a flag, so it would read messages with a deactivated template again — it honours `valid_until`,
  so the file can end the template before every message.
- Reading a whole history in one refresh is fast enough — with the real regex workers and five templates: about 0.7 to 1.2 ms
  per message (5,000 messages 6 s, 15,000 messages 11 s), once per template change. The write blocked the event loop for
  1.4 to 1.7 s per 5,000 messages; with prepared statements reused it is 0.5 to 0.9 s, and 0.7 s for 15,000.
- A rescan can stop half way — the refresh ends a source after five failed reads in a row, so "revision applied" alone would
  start over at the same five messages for ever. A mark per message is needed; a test covers it.
- Nothing but the refresh and the tools reads template files — `grep` over `packages` and `tests`.

Constraints:
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — `openspec/specs/expense-ledger/spec.md`, `tests/architecture/import-boundaries.test.ts`.
- Schema steps are ordered and additive; merged steps are not edited — the same spec.
- All changes of one refresh are written in one database transaction — RFC, Publish-whole.
- A checked transaction keeps its facts — RFC, Checked-is-final. No tool can check one before M2.
- Templates stay shared per chat; every owner applies them to their own messages — RFC, Templates stay shared.
- After a format change the previous release still reads the template files, or an old-format copy is kept — RFC, Cross-cutting concerns.
- A stored transaction is never deleted; no new dependency; presets and aliases keep their behavior — the task, Out of scope.
- Log lines name no chat id, message text, pattern or file content — `expense-ledger` spec, Private failure log.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: hash of the content, one revision per source, a due mark per message.**

- *Revision as a counter in the file.* The old release drops unknown top-level fields when it writes, so the counter would
  restart after a rollback and could repeat a value with other content. A hand-edited file would not be noticed. The hash has neither problem.
- *Revision per message instead of a due mark.* It also resumes, but the value the contract names, the one of the source, would then decide nothing.
- *No mark, start over after an interruption.* Five messages that always fail would block the rest for ever.

**Template storage: the same file, additive fields.** Moving templates into `bank.db` would need an old-format copy kept in
step with it, for no gain in M1. Recorded as `openspec/archived/design/expense-ledger/adr-template-storage.md`.

**Deactivation: a flag, `active: false`.** Reusing `valid_until` alone would overwrite the template's own end, so it could not
be restored, and would not tell "ended" from "switched off". In the file a deactivated template carries both the flag and an end before
every message, so that after a rollback it stays off; its own end is kept beside it.

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **Revision**: SHA-256 of the canonical JSON of templates (in order, all fields) and aliases. A write that leaves the set as it
  was keeps the revision, because there is nothing to read again; so does undoing a change before a refresh saw it.
- **No revision stored yet** counts as another one: the first refresh after the upgrade reads the recorded messages again once.
- **Order of reading**: new and changed messages, then due ones, then at most five earlier failures; the limit of five failures
  in a row holds over all of them. A message is read once per refresh, with its newest text.
- **A read again uses the timezone in effect now**, of the template or the source, as a changed message does already.
- **`unreadable` is logged when a transaction becomes unreadable**, not again while it stays so; otherwise every later
  template edit would log it again and `changed_since` would return the row each time. This also covers a second changed text.
- **`timezone` applies only to a date written without an offset.** Its day is then the day as written. An instant and the time of the
  message keep the source's timezone. The two old tools keep reading dates as UTC.
- **A save does not reactivate.** `upsert` and `apply_preset` keep a deactivated template deactivated and say so; only `reactivate` turns it on.
- **An unknown timezone** is refused on save. In a file edited by hand it counts as templates that cannot be loaded: that source is skipped and logged.
- **`sample_messages`** still counts a deactivated template as saved, so it does not suggest the preset it came from.

## Work decisions

Design: detailed — the revision, the file format and the columns are used by later tasks, and the task's text allows incompatible choices.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning, and the tasks share files, so their order matters.

Execution: direct — each task builds on the code of the one before it, and 1.1 to 2.2 share files, so there is no work to run side by side.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: fails — a schema step extends tables that hold user data, and a template change replaces stored facts of a whole history.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- The template revision is a content hash: saving the same content again does not change it.
- The first refresh after the upgrade reads all recorded messages again once.
- `unreadable` is logged once per spell of unreadability, also for a message whose text changes twice.
- A template's timezone applies only to dates without an offset, and not to `get_transactions` and `summarize_transactions`.
- `upsert` and `apply_preset` do not reactivate a deactivated template.
- A template file with an unknown timezone makes the refresh skip that source, like a file that is not valid JSON.
- The write path of the ledger reuses its prepared statements, because a template change writes every message of a source.
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: deferred low: `ledger_status.md` says only a changed message can change the facts of an open transaction, not a template change.
- Apply, whole-branch review: deferred low: `get_transactions` still warns about an unreadable validity date of a deactivated template.
- Verify: two gate runs failed only in the untouched `regex-executor.test.ts` (10 ms regex limit, load about 24 on 6 cores); the run with `VITEST_MAX_WORKERS=2` passed.
- Merge: `main` (#182) took ledger schema step 6, so this change's columns are schema step 7; its conflicts were resolved by hand in `e203a54`.

## Open Questions

None.
- Head review round 1: no critical or high finding; its three low findings and the two deferred ones of the whole-branch review are fixed.
