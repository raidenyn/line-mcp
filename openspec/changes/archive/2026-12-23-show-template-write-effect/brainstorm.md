## Design Summary

Every writing action of `manage_templates` becomes two calls. The first returns the effect of the write on the messages the
writer's own ledger has recorded for the chat, with a `confirm_token`, and saves nothing. The second repeats the arguments with the token
and saves. The effect lists overlaps between a written template and other active ones, a few examples of newly read messages, and
the open transactions whose values would change. An overlap makes the confirmation fail. The tool moves into the envelope: structured results,
typed errors, paged lists, `idempotency_key` and `expected_revision` on the confirming call.

Input: task `expense-ledger/m1-ledger/11`, https://github.com/raidenyn/line-mcp/issues/141.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at dc75d31): no scope, criterion, dependency or contract has to change.

- Prerequisites: #140 merged as PR #183, #134 as PR #177.
- Template revision: `templateRevision(set)` in `packages/bank-mcp/src/template-store.ts`, a hash of the content. It is a text, so
  `expected_revision` of this tool is a text too; in `manage_accounts` it is a number. The envelope contract fixes only the name. Saving equal content does not change it.
- Compare step and reading: `readSource` in `ledger/refresh.ts`; the rules of a re-read are `LedgerStore.applyReread` in `ledger/ledger-store.ts`.
- Ingest record: `ledger_messages`, read by `LedgerStore.recordedMessages`.
- Envelope helper: `runTool`, `okResult` in `tools/envelope.ts`. Truncation rule: `truncateRawText` in `tools/raw-text.ts`.
- Idempotency: `LedgerStore.write` with `ledger_idempotency`, whose key has a `tool` column; only `manage_accounts` uses it so far.
- `npm run verify` in the task is `./verify task-end` since the move to pnpm.

Assumptions, tested:

- Checking a whole history on each call is fast enough — a scratch script on the built package: 5,000 messages against all eight SCB
  templates, one after the other in the regex workers, took 3.6 s (0.7 ms per message); a hash over 5,000 messages 17 ms. Running a message's templates side by side was not faster.
- The shipped presets do not overlap within themselves — each SCB pattern starts with another fixed text (read in `assets/presets/scb.json`); `cardx` has one template.
- A write to a file and the check before it can be one step — template reads and writes and better-sqlite3 are synchronous, and one process
  owns a data root (`AGENTS.md`, "Never run two servers against the same data root").

Constraints:
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — `openspec/specs/expense-ledger/spec.md`, `tests/architecture/import-boundaries.test.ts`.
- Only the refresh calls the source port — the same spec, Source port.
- Another owner's messages are never read for the check nor shown — RFC, Template rescan.
- Every argument rule is checked in the handler and answered in the envelope — the same spec, Validation inside the envelope.
- Raw text is shortened by the one helper — the same spec, Raw message text.
- Every match runs in the bounded executor, also over a whole history — the task, Starting points.
- Release v0.2.0 still reads the template files — the same spec, Template files after a rollback. The format does not change here.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- Existing tests are not changed to make them pass — the task. Tests that save with one call must take the second call, because the task changes that contract; their assertions on behavior stay.

## Approach and alternatives

**Chosen: a token that is a fingerprint of what the effect was computed from.** It covers the owner, the chat, the action, the template set
before and after, and the recorded messages with their transactions. The confirming call computes it again; another value is a `conflict`.

- *A pending write stored on the server.* The confirming call would need only an id, but it needs a table or memory with an expiry, and still the fingerprint to notice a change.
- *A `confirm: true` flag with `expected_revision` only.* It would not notice messages recorded in between, which the criteria require.

**Confirming checks again.** The confirming call works out the overlaps itself instead of trusting the token. The last effect of each owner is kept
in memory under its token, so paging and confirming normally cost no second check; after a restart the check runs again.

**First call refreshes the chat.** It brings the record up to date with the present templates first, as `ledger_status` does. Without that the effect would mix in
an earlier template write that no refresh has applied yet, and for a new source it would be empty. Pages and the confirming call do not refresh.

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **Overlap**: a message that a template of this write and another active template both read, each within its validity. Overlaps between templates
  the write does not touch exist already and do not block. A template that stays deactivated has none. Templates of one preset count against each other.
- **A preset is one write**: one effect, one confirmation, one replacement of the file.
- **Newly read**: recorded messages without a transaction that would get one. Up to three examples per template, newest first, 15 in all.
- **Changed**: the same comparison as a re-read makes, so a change of the base amount alone counts too. A rate the ledger does not have yet shows as no base amount.
- **No longer read**: a count of transactions that no template would read any more. They keep their facts, so they are not "changed", but a delete must not look harmless.
- **A template that fails to run** on five messages is not run on the rest. If this write saves it, the write is refused; if not, the effect names it. Otherwise one bad template would block even the write that removes another bad one.
- **A chat that is no source of the writer**, or an owner without a ledger, can still save, also in two calls. There is nothing recorded to check, and the effect says so. `get_transactions` works without a ledger today.
- **`idempotency_key` and `expected_revision`** belong to the confirming call; the first call refuses them. Only a saved write is remembered.
- **Pages of the changed transactions** come from repeating the first call with `cursor`. They carry no token: the one of the first page counts, and is refused if anything changed meanwhile.
- **`list`, `list_aliases` and `list_presets`** become paged and structured. `chatMid` keeps its name.
- **The effect is no transaction list**: it carries no `unvalued` and no `incomplete`, but the source's `last_caught_up_at` and `last_error`.

## Work decisions

Design: detailed — the token, the rules for overlaps and failing templates and the answer's fields allow incompatible choices.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning.

Execution: direct — the ledger part, the store part and the tool build on each other.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC and the task settle the behavior; what is open is local to one tool, and the one cost risk was measured.
- Reversible: holds — no schema step, no change of the file format, no removed or renamed requirement.
- No staged review required: holds — the one incompatible change, a write in two calls, is what the task asks for; no other row marks the planned work Ask or Stop.
Re-check: holds (apply)
Batched review: 3 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 3 rounds, clean
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- `expected_revision` of `manage_templates` is the text `revision` of the template set, not a number.
- The first call of a write refreshes the chat, so it can wait up to 15 seconds for LINE.
- A template that fails on five recorded messages cannot be saved; one that is already saved only gets named.
- A chat that is no source of the writer can still get templates; the effect says that nothing was checked.
- Fields an action does not use are refused; before, they were ignored.
- `failing_templates` of the answer holds template names only. A stale `expected_revision` answers `conflict` with `current_revision` and no `reason`.
- Apply review by claude-opus-5-6 at medium: 2 rounds. Both high findings of round 1 are fixed (a confirmation looks its key up before any check; missing tests added).
- Deferred low findings of the apply review: the advertised `template` schema forbids unknown fields that the handler drops; `preset_name: "constructor"` answers `internal_error`; the guide says a missing name is `not_found` on a confirming call, where it is `conflict`; two comments on idempotency keys are out of date; five `TemplateStore` write methods have no caller in production; a confirmation on a very long history blocks the event loop for a moment.

- Merged `origin/main` (#184, removal of three old tools): conflicts resolved in the tool, its guide, the docs, the specs and tests; tests of the merged tree adapted to the two-call write.
- Head review by claude-opus-5-6 at medium: round 1 clean, 3 low findings, all fixed (a timing-dependent test, a lost comma in the tool guide, stale counts in the handoff).

## Open Questions

None.
