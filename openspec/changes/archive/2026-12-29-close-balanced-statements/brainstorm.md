## Design Summary

A bill gets the state `reconciled` by the new action `close` of `reconcile_transactions`, when every entry is linked, every payment of its cycle is resolved, and both sums equal the bank's balances exactly. One pure function judges the conditions. A comparison shows its answer as `closure`, `close` refuses by it, and the ledger opens a closed bill again by it.

A payment that is on no entry of the bill gets a way out: the owner defers it with `defer`, to the next bill of the account or elsewhere. The next bill then lists it whatever its day and cannot be closed before it is resolved there.

After each write, and after each refresh that changed a row, the closed bills of the owner are judged again in the same transaction. A bill whose conditions no longer hold, or whose linked rows, coverage or version are not those of the closing, is `open` again and says why.

## Outcome

Outcome: ready
Authority: the task file `statement-reconciliation/m3/8` (issue #290) of the accepted RFC `openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`; `openspec/decision-policy.md`, first row, trusts it as the owner's approval for the scope it settles.
Assumptions:
- The contracts of `m3/5`, `m3/6` and `m3/7` are merged (issues #287, #288 and #289 closed, PRs #291, #292 and #293), and the last schema step is 25 — `packages/bank-mcp/src/ledger/schema.ts` at bdf0969.
- The new columns with their checks and the new table can be added to a ledger at step 25, and deleting a statement deletes its deferrals, also in an older build — tried in a scratch script with better-sqlite3 (SQLite 3.53.2, foreign keys on).
- Judging one bill of 100 linked entries again takes about 14 ms, twelve take about 166 ms, and a refresh with nothing new takes 0.7 ms — measured with a scratch script on the built ledger, 12 bills of 100 linked entries. So a refresh with nothing new must not judge.
- `total_changes()` of a SQLite connection rises only when a statement writes a row — tried in the same script. Every refresh writes the time and the error of its sources, so the counter is read after that bookkeeping and tells whether a late value or a message changed something. A message that keeps failing is written at each refresh too and does not count (`failedMessages` in `refresh.ts`).
- Every new decision goes through `LedgerStore.write()`, and every change by messages through `publishRefresh` — `ledger-store.ts`. `addSource`, `updateSettings` and `updateSource` have transactions of their own and change nothing that a condition reads apart from the evidence codes.
- All code tests a statement with `state === 'draft'` and treats every other state as open, so `reconciled` behaves as `open` in preview, save, stage, activate, discard and delete — `statement-store.ts`, `statement-replacement.ts`.
- No code deletes a row of `ledger_transactions`, so a deferral cannot lose its transaction — `packages/bank-mcp/src`.
- An older build ignores tables and columns that it does not know — `applySchemaSteps` and the round trips in `packages/server/src/ledger-rollback.test.ts`; a run of a real older build is a rehearsal of the apply phase.
Constraints:
- Isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible — issue #290, Design constraints.
- No tolerance, explained difference or confirmation that passes a condition; no closing without a call; no action that opens a bill; no deferral of an entry or to another account; no total changes; no new dependency — issue #290, Out of scope.
- A refresh with nothing new stays about as fast as before — issue #290, Open choices and Acceptance criteria.
- Steps are ordered and additive, in one module — `openspec/specs/expense-ledger/spec.md`, "Ledger schema steps".
- Cognitive complexity of at most 15 for each function; `docs/ARCHITECTURE.md` in the same pull request; synthetic test data only — `AGENTS.md`, issue #290.

## Approach and alternatives

**Chosen: judge the closed bills again after each write.** The rule behind the list of causes is one function over the state of the ledger, so no writer has to know that closed bills exist, and a writer that is added later cannot be forgotten. The cost is one comparison for each closed bill of the owner on each write that changes something, and nothing on a refresh with nothing new.

**Finding the cause in each writer.** Fast, but there are about twenty causes in ten modules, and a missed one leaves a wrong `reconciled`, which is the one thing the owner relies on. Rejected.

**Triggers that collect the changed rows.** They would narrow the judging to the bills that a row touches. Rows come into scope by accounts, merchants, days and deferrals too, so the triggers would have to cover seven tables, and an older build would run them. Rejected.

**A digest of the rows without judging.** It cannot tell a change that keeps the conditions, such as a category or a hidden row that is hidden again, from one that breaks them. Rejected.

## Key Decisions

Contracts of the task are not repeated here. What the task leaves open is decided so:

**Judging**
- Codes come in a fixed order: `draft`, `overlap`, `staged_version`, `refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read`, `deferred_read`, `entry_open`, `hidden_link`, `duplicate_link`, `not_at_billed_amount`, `possible_double`, `transaction_open`, `evidence_changed`, `correction_pending`, `under_investigation`, `extracted_difference`, `linked_difference`.
- `unresolved` has `{ code, count }`. `count` is the number of entries or transactions, and `null` for a code of the statement, the evidence or the arithmetic, which is not about one of them. The refusal adds `items` with the ids, at most the first 100.
- A payment without a value is `not_at_billed_amount`.
- A hidden linked row counts in the linked sum as it does today, so `linked_difference` does not follow from hiding it: `hidden_link` tells it.
- `possible_double` of a linked row stands while a late alert of it is unchecked. The owner answers it by hiding, marking or checking one of the two, as today.

**Closing**
- The order of refusals is that of the other actions: `writes_disabled`, `not_found`, another revision of the statement (`current_revision`, as in `activate`), `stale_comparison`, `already_closed`, `not_closable`.
- What the bill was closed with is kept as a digest without any merchant text: the version, the coverage, the linked rows with their shown facts, and the deferred rows.

**Opening again**
- A statement that is judged after a write is opened when a condition fails, those about fetching and reading messages (`refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read`, `deferred_read`) and `staged_version` left aside, or when the version, the coverage or a linked row is another one. An accepted correction of a linked row that changes only its merchant opens nothing.
- `reopened.reasons` are codes: `version_changed`, `coverage_changed`, `linked_row_changed`, `deferral_ended`, then the closure codes that hold.
- It works with the rollback guard off, since it is no new decision.
- When the ledger is opened, deferrals that no longer hold are ended and the closed bills are judged once, so a change that an older version made is found before the first read.
- `reopened` stays until the bill is closed again.

**Deferral**
- `defer` and `undefer` check the token and fetch nothing, as `unlink` does. `defer` is refused as `blocked` for a draft or an unconfirmed overlap. `undefer` is never blocked.
- The refusals of single payments are collected, as in `set_settlement`: `stale`, `under_investigation`, `not_ledger_only`, `already_deferred`, `unassigned`, `belongs_here`, and `not_deferred` for `undefer`. One refusal refuses the whole call.
- Both raise the revision of the transaction and are entries of its history. A deferral that ends by another cause is no entry: nobody decided it, and the bill says why it was opened.
- The facts of a deferral leave the link, what a deleted statement left and settlements aside. So linking the payment on the next bill, whose day is laid over the row, does not end it.
- An ended deferral opens a closed bill always, also when the row has left its scope since. That is what the acceptance criterion says.
- The next covered bill is looked up among the saved statements of the account, drafts included: its payments are in the ledger's hands even while a page is missing.

**Comparison**
- Listed from now on, besides the rows of the period: every unassigned row in the whole window; rows deferred to this bill; and payments added from an entry of any version of this bill that still count without a link. The latter two whatever their day.
- The reasons `deferred_here`, `deferred` and `under_investigation` come last, in this order.

## Work decisions

Design: detailed — the conditions, the causes of reopening and the end of a deferral are contracts, and the owner relies on `reconciled`.
Planning: detailed — the decision policy has no row that allows tasks-only planning.
Execution: direct — the tasks build on each other's modules and touch the same files, so no part can be handed out on its own.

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
- A closed bill is judged again after each write of its owner instead of by each cause; the cost grows with the number of closed bills.
- `defer` is refused as `blocked` for a draft and an unconfirmed overlap, which the task does not name; `already_closed`, `already_deferred`, `not_ledger_only` and `not_deferred` are refusals beyond those of the task.
- The codes of the statement, the evidence and the arithmetic have `count: null`.
- A deferral that ends by itself is no entry in the history of the payment.
- Proposal review: round 1 of 5 ended clean; its four low findings (which conditions reopening leaves aside, an ended deferral as a cause, the facts that end it, what a refresh writes always) are fixed.
- Design review: round 1 of 5 found one high point (a deferral that an older version made invalid stayed when the owner had no closed bill) and one low one (a message that keeps failing made every refresh judge); both are fixed. Round 2 ended clean; its one low finding (the next bill of a payment whose account a deleted statement left) is fixed.
- Specs review: round 1 of 5 found one high point (an unlinked payment is named by its open entry, so it is not listed by itself) and six low ones; round 2 found one high point (a text over the length limit of the validator) and one low one; all are fixed. Round 3 ended clean.
- Tasks review: round 1 of 5 ended clean; its three low findings (where the deferred parts of the judgement are built, a failing judgement inside a write, what the rehearsal must show) are fixed.
- Plan review: round 1 of 5 found one high point (a staged version raises the revision of a closed statement by its accepted contract, which the delta denied; the delta and the plan now say so) and one low one; round 2 ended clean. All findings are fixed.
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, implementation: the closed-as digest hashes only the rows linked to entries of the version in force, else a link on another bill would open this one.
- Apply, whole-branch review: round 1 of 5 ended with no critical or high finding and three low ones. The locale-dependent sort of the digest was re-graded high, since the stored order cannot change after release, and fixed; round 2 ended clean.
- Apply, whole-branch review: two low findings are deferred: the `reconcile_transactions` guide does not say that unassigned payments of all searched days are listed, and two tests are narrower than the plan's review focus.
- Verify: the delta scenarios were not traced one by one; the evidence is the tests and the whole-branch review (`verify.md`).
- Head review: round 1 of 5 found no critical or high point and three low ones, in the guide and the skill texts; all are fixed.

## Open Questions

None.
