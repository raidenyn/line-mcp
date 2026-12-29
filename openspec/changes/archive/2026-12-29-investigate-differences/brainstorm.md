## Design Summary

When a bill and a bank message disagree about the original amount, the payment is put under investigation with the new action `investigate` of `reconcile_transactions`. The row then shows the investigation with its reason, its evidence and the ids of the message and the entry. Until it is resolved, no link, settlement, addition or replacement of the bill touches the row or the entry, not even at the owner's word. What the owner decides about the row itself stays possible.

`resolve` stores the owner's outcome only when the ledger already shows it: a corrected amount, a hidden row, a duplicate mark, two different payments, or a payment that stands as shown. When the step that an outcome rests on is taken back, the same write opens the investigation again.

The owner can also investigate a payment that no bill has, and can say that no payment in the ledger is the posting of an entry. That entry is then added, and the similar payments are remembered as other payments.

## Outcome

Outcome: ready
Authority: the task file `statement-reconciliation/m3/7` (issue #289) of the accepted RFC `openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`; `openspec/decision-policy.md`, first row, trusts it as the owner's approval for the scope it settles.
Assumptions:
- The contracts of `m3/5` and `m3/6` are merged (issues #287 and #288 closed, PRs #291 and #292), and the last schema step is 24 — `packages/bank-mcp/src/ledger/schema.ts` at acdd187.
- The two tables, the column and the partial unique index of the new step can be added to a ledger at step 24; a second open investigation of one transaction is refused by SQLite, resolved ones are not, and the search for open ones uses the index — tried in a scratch script with better-sqlite3 (SQLite 3.53.2) against the schema of this branch.
- Deleting the entries of a statement works while an investigation points to one, also in an older build — foreign keys are on, and the reference is `ON DELETE SET NULL`; no code deletes a row of `ledger_transactions`.
- `amount_difference` always names exactly one candidate, whose only reason is `amount_differs` — `doubt()` in `statement-match.ts`. So the pair of the offer is unambiguous.
- Every write that can pair a row with an entry goes through `link` (`statement-links.ts`), an addition (`statement-additions.ts`), a settlement (`statement-settlements.ts`) or a switch of versions (`statement-replacement.ts`) — `writeMatch` and `writeOverride` have no other caller that names an entry.
- `set_settlement` takes its blocks from the `automatic_action` of the entry — `refusalOf` in `statement-settlements.ts`. An offer of `investigate` in place of `settle` would hide them, so they are read apart (design, section 6).
- An older build ignores tables and columns that it does not know — `applySchemaSteps` and the round trips in `packages/server/src/ledger-rollback.test.ts`; a run of a real older build is a rehearsal of the apply phase.
Constraints:
- Isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible — issue #289, Design constraints.
- No closing, reopening or deferring of statements; a differing billed amount is no investigation; `resolve` changes no amount and hides nothing; no investigation of an entry alone; no new dependency — issue #289, Out of scope.
- `adjust_transactions` gets no operation `investigate`; its ten operations stay — `openspec/specs/expense-ledger/spec.md`, "Invalid adjustments".
- Steps are ordered and additive, in one module — `openspec/specs/expense-ledger/spec.md`, "Ledger schema steps".
- Cognitive complexity of at most 15 for each function; `docs/ARCHITECTURE.md` in the same pull request; synthetic test data only — `AGENTS.md`, issue #289.

## Approach and alternatives

**Chosen: a table of investigations that points to the transaction and, when there is one, to the entry.** One row of the table is one investigation, open while it has no outcome. A partial unique index allows one open investigation of a transaction. It lives apart from the category, the link and what lies over the row, as the consumer `m3/8` needs. The history of the transaction gets an entry for each opening and outcome, through the table of adjustments that exists.

**Columns on the transaction.** They hold one investigation only, so an earlier outcome would be lost or live only in the history, and reopening would have to parse history. Rejected.

**A state of the match between entry and transaction.** A LINE-only alert has no match, and a deleted statement removes its matches, while the investigation has to stay open. Rejected.

**Computing the investigation from the history of the transaction.** Every list, filter and comparison would have to replay it. Rejected.

## Key Decisions

Contracts of the task are not repeated here. What the task leaves open is decided so:

**Opening**
- `expected_revision` is that of the transaction. Opening, resolving and reopening each raise the revision of the transaction, since each is an entry of its history.
- The checks come in this order: `stale_comparison`; `blocked`; `stale`; `under_investigation`; `hidden`; `marked_duplicate`; for an entry `not_posted`, `entry_linked`, `transaction_linked`, `wrong_source`, `wrong_account`, `direction_differs`, `currency_differs`, `no_difference`; last `needs_owner`.
- Of these, `blocked`, `not_posted`, `entry_linked`, `transaction_linked`, `wrong_source`, `wrong_account` and `direction_differs` are not in the task. They are the refusals of `link` for a pair that can never be one, and an investigation of such a pair could end only as `different_payments`.
- An entry can be in one open investigation at a time, also when the transactions differ: a second one is `under_investigation` too.
- "The message now says another amount" means: the row is linked to this entry, its message says another amount than at the link, in the currency of the entry, and not the amount of the entry. A proposed correction of a checked row is no such case; the owner answers it first.
- A currency is compared as the comparison does it, with the original amount of the entry, else the billed one.

**While it is open**
- `under_investigation` comes before every other refusal of a pair, of an addition and of a move, so the caller learns the one thing to do first. In `set_settlement` it comes after `stale`, as every refusal of an adjustment does.
- `unlink`, `unset_settlement`, `revert`, refund pairs and `delete` stay possible: each only takes something back or does not concern the pair.
- An automatic activation is blocked by the code `under_investigation` when a changed entry has a link whose row or entry is under investigation. An unchanged entry keeps its link and its investigation.
- The result of an entry does not change. It gets the reason `under_investigation` last, and no action.
- Such a row is found by `needs_review: true` also when it is hidden or marked, like changed evidence. `under_investigation: true` alone leaves hidden and marked rows out, like `evidence_changed: true` does.

**Outcomes**
- `resolve` takes no token and fetches nothing: it is checked against the row and the stored entry.
- The amount and currency that the row shows at the outcome are remembered. A `correct` or `revert` after which the row shows another amount or currency opens a `corrected` or `confirmed` investigation again. One that was `corrected` without an entry opens also when the correction ends.
- `restore` opens a `hidden` one, and taking the mark off a `duplicate` one. The latter happens in `classify_transactions`, which the rollback guard does not stop, so the reopening works with the guard off too.
- Of the outcomes that a step can break, only the latest resolved investigation is judged, and opened again with its first reason, evidence and time when it no longer holds. The history entry of the reopening names the step.
- An investigation whose entry has got another payment, or another open investigation, in the meantime opens again without the entry.
- `confirmed` also needs a payment that is neither hidden nor marked: such a payment does not stand as it is shown.
- After a `confirmed` or `corrected` outcome a new message with another amount opens nothing by itself: the comparison offers a new investigation then.

**Replacement and deletion**
- Every investigation of an entry, resolved ones too, goes with the entry to the one in its place, else it stays on the transaction without an entry. Its revision rises. That is no entry in the history of the transaction, since nobody decided anything about it.

**Confirmed addition**
- An element of `entries` takes `owner_confirmed` and `reason` only together.
- A payment counts as added from this entry when an addition stored it, which the pair remembers in a column of its own. The origin alone cannot tell: a rejected candidate can be a payment added from another entry. The upgrade sets it for every pair of an added row, since older pairs do not know. At worst an addition is refused as `added_before` and names a payment that the owner can link or hide.
- A payment that is hidden or a marked duplicate does not count, and one linked to another entry has an active link: neither refuses the addition.
- That the added payment and the candidates are different payments is remembered for good in a table of its own, so an unlink, a replacement or a deletion does not bring the hint of a double back.
- The owner's reason goes into the history of the added row. Its revision is then 2.

## Work decisions

Design: detailed — the order of refusals, what blocks which write, and when an investigation opens again are contracts that `m3/8` builds on.
Planning: detailed — the decision policy has no row that allows tasks-only planning.
Execution: direct — the tasks build on each other's module and touch the same files, so no part can be handed out on its own.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for the planning reviews (the conductor's instruction names 5, which is also the default).
- `investigate` also refuses pairs that `link` never accepts: another account, another direction, an informational entry, or a partner that is linked elsewhere.
- After the upgrade every older pair of an added payment counts as "added from this entry".
- An investigation that opens again after its entry was linked to another payment has no entry any more.
- `confirmed` is refused for a hidden or marked payment, since it does not stand as shown.
- An added row that the owner confirmed starts with revision 2, because the reason is an entry of its history.
- Proposal review: round 1 of 5 ended clean; its two low findings (the exception to the refusal of equal amounts, the refusal on a draft or overlap) are fixed.
- Design review: round 1 of 5 found two high points (a settlement whose blocks vanish beside a reopened investigation, a confirmed addition of an entry without a day that passes unread messages) and four low ones; all are fixed. Round 2 ended clean; its three low findings (messages the owner has not been shown, a chat not caught up for an entry without a day, a step that leaves the amount) are fixed.
- Specs review: round 1 of 5 found one high point (a confirmed addition of an entry without any day, which is always in a draft) and nine low ones; all are fixed, the high one also in the design. Round 2 ended clean; its four low findings (three scenarios that could not run as written, the investigation of an entry billed anew) are fixed.
- Tasks review: round 1 of 5 ended clean; its four low findings (tests that the change breaks, two exact checks, the guide of a comparison, a yes that comes only with a later task) are fixed.
- Plan review: round 1 of 5 found two high points (a test that walks the calls of the skill, the proof that no source is asked with the guard off) and six low ones; all are fixed, two of them also in the design (a module of its own for the reads, an entry of a version that is not in force). Round 2 ended clean; its three low findings (where the skill shows `resolve`, two sentences of the design that differed from the plan) are fixed.
- Reviewer: claude-opus-5-6 (medium) for apply reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for apply reviews.
- `investigate` has seven refusals beyond those the task names: `blocked`, `not_posted`, `entry_linked`, `transaction_linked`, `wrong_source`, `wrong_account` and `direction_differs`. One entry has at most one open investigation, and an investigation may open again without its entry.
- Some cases are tested in `investigations.test.ts` and `confirmed-additions.test.ts`, where the plan named `contracts.test.ts` and `late-alert.test.ts`.
- Whole-branch review: round 1 of 5 ended with two low findings. The one where the report of a bill could miss an open investigation of a hidden or marked payment was raised to high by its effect, and both are fixed. Round 2 ended clean.
- Reviewer: claude-opus-5-6 (medium) for head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Head review round 1 ended clean with two low findings, both fixed: `investigate` and `resolve` answer `setup_required` before the first source, and the guide says when the history names `agent`.

## Open Questions

None.
