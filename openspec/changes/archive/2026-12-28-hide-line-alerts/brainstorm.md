## Design Summary

The owner can hide a LINE alert that is no payment with `hide` of `adjust_transactions`, and bring it back with `restore`, as an added payment today. A hiding remembers what the message said. When the message says something else later, the row is found by `needs_review: true` with `evidence_changed: true`, and stays hidden and out of every total. A duplicate mark on a LINE row remembers the message in the same way.

A new operation `accept_evidence` lets the owner say that a changed message is known and changes no decision. It makes the present message the evidence of all that was decided about the row (a link, an assignment, what a deleted statement left, a hiding, a mark) and changes nothing that is shown or counted.

## Outcome

Outcome: ready
Authority: the task file `statement-reconciliation/m3/5` (issue #287) of the accepted RFC `openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`; `openspec/decision-policy.md`, first row, trusts it as the owner's approval for the scope it settles.
Assumptions:
- The contracts of M1 and M2 are merged and the last schema step is 22 — `packages/bank-mcp/src/ledger/schema.ts` at a0af8f6 (PR #286).
- The hidden flag is one column for every origin, and every reader of it (lists, figures, late alerts, refund pairs, comparison candidates) asks for the flag and not for the origin — read in `filter-sql.ts`, `ledger-store.ts`, `refund-pairs.ts`, `statement-match.ts`, `statement-comparison.ts`. The one place that refuses a LINE row is `hidingRefusal` in `ledger-store.ts`.
- No read of a message writes `hidden`, `duplicate_of` or the evidence tables — `applyReread` and `replaceFacts` in `ledger-store.ts`; `overrides.ts` is the only writer of `ledger_decided_evidence`.
- The one column `account` of `ledger_decided_evidence` cannot say both "tied to card A" and "the message naming card B is accepted" — `EVIDENCE_CHANGED` in `filter-sql.ts` compares the named record with that column, and it is `NOT NULL`.
- An additive step can hold both, with the upgrade putting no row in review — tried in a scratch script against the schema of this repository with better-sqlite3: a marked row takes its facts at the upgrade and is unchanged; another amount, currency, direction, day, card or a lost identifier is reported and the old text ends it; an identifier that is given to a card later is no change; an accepted other card is not reported, and a lost or unknown identifier after it is.
- An older build ignores a step it does not know and additive columns — `applySchemaSteps` and the round trip in `packages/server/src/ledger-rollback.test.ts`; a run of a real older build is a rehearsal of the apply phase.
Constraints:
- Isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible — issue #287, Design constraints.
- Only the owner hides, never automatically; no interface change of `classify_transactions`; no new dependency — issue #287, Out of scope.
- Steps are ordered and additive, in one module — `openspec/specs/expense-ledger/spec.md`, "Ledger schema steps".
- Cognitive complexity of at most 15 for each function; `docs/ARCHITECTURE.md` in the same pull request; synthetic test data only — `AGENTS.md`, issue #287.

## Approach and alternatives

**Chosen: a table of what the message said at a hiding and at a mark, and three columns for an accepted message beside the evidence of a link.** `ledger_message_evidence` has one row for each transaction and decision. `EVIDENCE_CHANGED` becomes true when any of the evidences no longer fits. `ledger_decided_evidence` keeps the record that the decision tied the row to, and next to it what the accepted message names.

**One evidence row for everything.** Hiding a linked row would write over the evidence of its link, and `restore` could not give it back. Rejected.

**Columns on `ledger_transactions`.** Twelve columns that are empty on nearly every row, and more with the correction of `m3/6`. Rejected.

**Taking the present record as the new `account` of the evidence.** An accepted message that names card B would say that the link rests on card B, so a later settlement and the check of the link would read the wrong record. Rejected.

## Key Decisions

Contracts of the task are not repeated here. What the task leaves open is decided so:

**What counts as another message**
- After a hiding or a mark: another amount, currency, direction or day, exactly, since there is no bill whose days could give room; another identifier that is not one of the same record. The same identifier never counts, also when the owner gives it to a card later.
- After a link the days of the pair still give room, also after an acceptance, and a message that names the very card of the tie fits.
- A decision that is gone counts no more: `restore` and unmarking delete their evidence. Pointing a mark elsewhere takes the present facts; sending the same mark again changes nothing.
- A mark takes the facts after the corrections that the same call accepts.

**Review**
- A pending correction or changed evidence needs review, whether the row is hidden or not and whichever decision the evidence belongs to. A linked row whose changed message was not accepted before it is hidden stays in review until it is.
- `needs_review: true` finds such hidden rows without `hidden: true`; `hidden: false` beside it leaves them out. `evidence_changed: true` alone leaves hidden rows out, as every other filter does.
- `ledger_status` counts them in `needs_review` and `proposed_corrections`, so that each count stays the size of its list. `open` never counts a hidden row.
- A page token of such a page checks its hidden `auto` rows as it checks marked ones today: the owner saw them. The token covers the hidden flag, named only for a hidden row, so that tokens of other pages stay as they are.
- `evidence_changed` has one meaning everywhere. A linked row that is also hidden or marked has it as a reason in a comparison and in the review of a newer bill, whichever evidence no longer fits; accepting the message ends it.

**`accept_evidence`**
- Refused in this order: `stale`, `correction_pending`, `no_change`, then for a linked row the reason of the link.
- The check of the link is the one that `link` itself uses, on the row as it is, with its link: only its three reasons about facts count, so a hidden or marked linked row can be accepted.
- What a link keeps for its unlink is not touched. An unlink can therefore report an old assignment again.
- A later link, move, confirmed settlement or assignment keeps what was accepted about the account, so that the same message is not reported twice; a link, move or assignment only while the message still says it. Deleting the statement keeps it too.
- The answer has `evidence_changed: false`; the history has `evidence_changed` before and after.

**Possible duplicates**
- A hidden row is not named in `possible_duplicates` of others, neither as a late alert (as today) nor as a copy of a message (new): a mark that points to it is refused anyway. The hidden row itself still names its copies.

## Work decisions

Design: detailed — which facts count as changed for which decision, and how an acceptance outlives later links, are contracts that `m3/6` to `m3/8` build on.
Planning: detailed — the decision policy has no row that allows tasks-only planning.
Execution: direct — the tasks share `overrides.ts`, `filter-sql.ts` and `ledger-store.ts` and build on each other's interfaces, so no split has write scopes of its own.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step that fills in data for stored marks.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for the planning reviews (the conductor's instruction names 5, which is also the default).
- A hidden row whose message changed is counted in `needs_review` of `ledger_status`, so the count equals the list.
- Proposal review: round 1 of 5 ended clean; its five low findings (what an older version writes, a row in review before it is hidden, the reason in a comparison, the overviews, the page token) are fixed.
- Design review: round 2 of 5 ended clean; its low finding (the wording of the rule for an accepted account) is fixed. Round 1 found that a move of a link would forget an accepted message, and two low points (when a deletion keeps it, where the facts of the entry come from); all are fixed.
- Specs review: round 2 of 5 ended clean; its three low findings (a correction before an acceptance, a marked row that is also linked, the card of a link) are fixed. Round 1 found that an accepted correction of a marked duplicate now leaves changed evidence, that the daily report offered no way out for a marked one, that the rule after an acceptance was not written down, and one text over the length limit; these and five low findings are fixed.
- Tasks review: round 1 of 5 ended clean; its two low findings (which task proves the scenarios that need an acceptance, and the hidden alert in a comparison) are fixed. An attempt before it reviewed nothing, because the file was not written yet, and is not counted.
- Plan review: round 2 of 5 ended clean; its two low findings (the assignment in the spec, two placeholders of the skill check) are fixed. Round 1 found two high ones, an existing test that the new rule changes and a wrong expected result in the smoke test, and five low ones; all are fixed. One of them made the design stricter: an assignment keeps an accepted message only while the message still says it.
- When you accept a correction of a marked or hidden alert, the row stays in review until you accept the evidence, restore it or take the mark off.
- A hidden row is no longer named as a possible duplicate of another row.
- A linked row that was in review for a changed message stays there when you hide it, until you accept the message.
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply ruling: the verify gate flagged an edit of `ledger/overrides.test.ts` after a timed-out run; a separate child that edits nothing accepted it: `storedOverride` leaves the accepted message out when there is none, as plan 1.1 asks.
- Apply ruling: an entry that only loosely fits a hidden alert is `prior_decision`, so it is not added over it.
- Apply review: round 1 ended with no critical or high finding; its five low findings are fixed and round 2 found all addressed.
- Head review: an acceptance keeps the card of the decision unless the row is tied to another one, as the spec "Change after an acceptance" says; design section 5 is corrected.
- Head review: a mark that an older version takes off and sets again keeps the facts of the first marking, so the row can be reported once more; `accept_evidence` ends it. Left as is.

## Open Questions

None.
