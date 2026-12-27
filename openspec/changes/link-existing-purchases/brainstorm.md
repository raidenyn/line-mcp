## Design Summary

`reconcile_transactions` gets two actions. `link` ties entries of a saved statement to transactions the ledger already has: the pairs a comparison
calls certain, or pairs the owner confirmed. `unlink` takes one wrong link back and remembers that the two do not belong together. A link can do two things to its
transaction: give it the purchase date and time that the bill prints, and give a LINE transaction without an account the account or card of the bill.
Both lie beside the facts of the bank message and never replace them, so a new read of the message, an accepted correction and an unlink all still
work on what the bank said. `adjust_transactions` gets `assign`, for an account without a link, and `revert`, for what a deleted statement left behind.

A list row shows its link and what lies over its facts, four filter fields find such rows, and a transaction whose bank message no longer fits its link, or what a link or the owner laid over it, needs review.

Two capabilities change: `expense-ledger` and `agent-skills` (the skill `save-statement` can link and unlink, and `daily-report` asks about evidence that no longer fits).

## Outcome

Outcome: ready
Authority: the task file statement-reconciliation/m1/5 in https://github.com/raidenyn/line-mcp/issues/258, from the RFC accepted by
the owner on 2026-12-26 (`openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`, Statement identity, Entry and scope,
Comparison and writes, Adjustments, Cross-cutting concerns). By the first row of `openspec/decision-policy.md` it is the owner's approval for the scope it settles.

Reconciled with the code at 8dd78ea: the dependency #257 merged as #274, and #254, #255 and #256 as #271, #272 and #273. There is no other start condition and no
assumption in force. The four consumed contracts are where the task expects them: `requireCurrent` nests in a write transaction, and `ledger_statement_matches` exists and nothing writes it.
Nothing found asks for a change of the scope, a criterion or a contract.

Assumptions, read in the code at 8dd78ea (paths under `packages/bank-mcp/src/ledger`):
- Every write of the facts of a message goes through `loggedValues` and `replaceFacts`, and every rate through `storedRate(…, date, …)`, all on `ledger_transactions.date` and `occurred_at`. A value kept in other columns is out of their reach — `ledger-store.ts`, `applyReread`, `applyDecision`, `valueLate`, `ratesToAsk`.
- The places that show, sort or filter by the day are few: `filter-sql.ts` (review start, period, time buckets), `listTransactions`, `firstDay`, and the query `ROWS` of `statement-comparison.ts`. One reader of the list needs the message's own day: `pendingCorrections` takes `old_values` from the listed rows, so the list has to read both.
- `ACCOUNT_JOIN` already lets `direct_account` win over the identifier, whatever the origin of the row — `filter-sql.ts`.
- `ledger_adjustments.operation` and `actor` have no CHECK, and `ledger_statement_matches.state` has none — `schema.ts`, steps 14 and 16.
- The list filter `changed_since` already reads `ledger_adjustments` — `filter-sql.ts`.
- `write()` answers a repeated key before any check and undoes everything when the work throws — `ledger-store.ts`.
- A comparison digests every transaction that an item names, with its revision, so a token covers any transaction that the answer shows — `statement-comparison.ts`, `tokenOf`.
- An additive schema step gets its copy of `bank.db` by being a step — `backup.ts`.
- No tool deletes an account or a card, so a reference to one stays valid — search of `ledger-store.ts` for `DELETE FROM`.

Constraints:
- Owner isolation and the error envelope with its six codes stay — the task; `openspec/specs/expense-ledger/spec.md`, Bank tool envelope, Owner-scoped ledger.
- No PDF, full card number or credential in server data or logs; no merchant diagnostics; comments and user choices are kept — the task, Conditions.
- A link never changes the origin; the posting date is never used as purchase date; a time is never made up — the RFC, Entry and scope, Comparison and writes.
- A different original amount in the same currency stops changes to that pair — the RFC, Comparison and writes.
- Statement writes need a retry key and the current comparison token; a stale batch changes nothing — the same section.
- Only completed operations are offered: no addition from a statement, refund pair, replacement, overlap review, settlement, investigation or closure — the task, Guard and Out of scope.
- `BANK_RECONCILIATION_WRITES=off` refuses every new write while reads go on — the task, Guard.
- A copy of the ledger is made before the additive migration — the task, Guard.
- After a deletion `bank.db` holds no description or reference of the statement — the same spec, After a deletion.
- No new dependency, no live data, no change to messenger-only tools — the task.
- Existing tests are not changed or deleted to make them pass. Counts, step numbers and lists of names that the task extends are updated — the task.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- Schema steps are ordered and additive, and none is edited — the same spec, Ledger schema steps. Every `ledger_` table has an `owner` column — `contracts.test.ts`.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- Cognitive complexity is at most 15 and a limit in `biome.json` only goes down — `AGENTS.md`, Code style.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- Every call and name in a skill exists on the server — `packages/server/src/skills.test.ts`.

## Approach and alternatives

**Chosen: the purchase date of a bill lies in two new columns of the transaction, and readers take them first.** `date` and `occurred_at` stay what the message says.
What compares with, writes or values the message needs no change, so it cannot damage an override; only the old values of a proposed correction, which come from the list, have to name the message's own columns. The readers that show or filter by a day use one shared SQL expression.

- The other way round (the shown date in `date`, the message's in new columns): no reader changes, but a reread, a correction, its acceptance, the late valuation, the
  rates to ask for and the template check would each have to know about it, and one forgotten place loses either the evidence or the override.
- A table of overrides: it could hold any number of kinds, but every list and figure needs one more join for at most one row. M2 can still add columns for the settlement.

**Chosen: a link remembers what it replaced.** The match row holds the purchase date, the direct account and the evidence that the transaction had before. Unlink puts exactly that back.
Working it out from the history would make a log the source of a write.

**Chosen: evidence that no longer fits is worked out, not stored.** A small table keeps, for each transaction that is linked or has an override, what the
message said when the owner or the agent decided about it. One SQL condition compares it with the present facts, for the list, the filter, the review list and the comparison alike.
The row belongs to the transaction and not to the link, because an override outlives a deleted statement and new evidence against it must still be seen.
A stored flag would have to be kept right by every write that touches a fact or an identifier.

## Key Decisions

No owner answer was needed. Settled by the task or the RFC: one link per entry and per transaction over all statements; the statement's date over that of the message, a printed day without a time gives no time;
unlink returns the underlying facts and only its own assignment; a rejected pairing is not linked by itself again; a deletion keeps the overrides; hiding is only for additions in M1.

Calls on what was left open, by the policy rows "An open design choice" and "A contract needs an additive extension":

**Linking**
- **Two kinds of pairs in one batch:** a pair without more is linked only when the comparison says `automatic_action` `link`, allowed, for exactly this transaction. With `owner_confirmed: true` and a `reason` the owner decides instead. 1 to 500 pairs, the most entries a statement can have, all or none.
- **What the owner cannot confirm either:** a statement that is a draft or overlaps another; an entry or a transaction that already has a link; a transaction of another source, account or card; a hidden one; one marked as a duplicate; one with an undecided correction; another direction; another amount in the same currency; and one that the comparison does not name, since its token says nothing about it.
- **What the owner can confirm:** ambiguous pairs, other merchants, other days, another currency, an authorization hold, a pair near the cutoff, gaps in the evidence, and a rejected pairing.
- **Drafts:** a draft gets a new version with new entries when it is corrected, which would leave a link behind. So nothing is linked to one.
- **Fetching:** `link` fetches new messages first, as `compare` does, so that an alert that has arrived since makes the token stale. `unlink` does not: it depends on the link only.
- **Always recorded:** a link to an entry with a complete printed purchase day always lays that day over the transaction, also when both say the same. Otherwise a later read of the message could move the day away from the bill unseen. An entry without a complete purchase day lays no date over it.
- **Time:** the printed one. When the bill prints none, the time that is known for that day, from what the transaction shows or else from its message, is recorded with it, and no time if it is another day. When the bill prints hours and minutes and the transaction shows a time in that minute, its more exact time is recorded.
- **Amounts:** a link changes no amount, base amount or rate. The conversion stays at the rate of the day that the message states. M2 brings the settlement.
- **Which rows get an account:** only a LINE transaction without one. A transaction of the account whose card is not clear keeps what its message says.

**Unlinking**
- **Arguments:** `statement_id`, `comparison_token`, `link_id`, `expected_revision`, `reason` and a key. The RFC asks for a token for statement actions; the id and revision of the link refuse a retry against a link that was made again since.
- **Link id:** each pairing keeps one id for good, and its revision rises with each link and unlink.
- **Not blocked** by a draft, an overlap or a gap: undoing must stay possible.

**Beside links**
- **`assign`** is an operation of `adjust_transactions`, for one LINE transaction without an account, to an account or card of its source. The RFC names an explicit assignment without a tool. It belongs beside the other owner corrections, with revision, reason and evidence. It is refused while a link is active, as `revert` is, so that nothing but the link and its unlink touches what lies over a linked transaction.
- **`revert`** takes the purchase date and a direct account of a LINE transaction away together, as the RFC says that revert restores the underlying values together. On an added transaction it takes only the date away: its account is its own. It is refused while a link is active; `unlink` is the way then.
- **An override that is there already** (a deleted bill is saved and linked again): the link lays its own over it, and its unlink brings the earlier date, account and evidence back.
- **Deletion:** the first call also says how many links there are and what stays, and its token covers them. Each linked transaction gets a history entry `statement_deleted` and a new revision; its date, account, category and amount stay.
- **History:** `link`, `unlink`, `assign`, `revert` and `statement_deleted` are kept as `hide` is, with the link state, date, time, account and card before and after. The actor of a pair that nobody confirmed is `agent`, else `owner`. The evidence of a link is the entry id, never text of the bill.
- **Changed evidence:** a linked transaction, or one that still has a date or an account from a link of a deleted statement, needs review when the message now states another amount, currency or direction than at the link, another day that is also outside the days of a pair, or an identifier that belongs to another account or card. The same holds when it no longer has the account or card it had at the link, as when a new read gives no identifier or an unknown one. One that was only assigned needs review only when the identifier belongs to another account or card, since nothing else speaks against an assignment. The transaction is then on the review list, with `evidence_changed` in the row and in the comparison, also after the statement was deleted. It ends when the message fits again, by `unlink`, by `revert`, or by a new link that the owner confirms. A transaction in this state is never linked without the owner.
- **Row:** `statement_links` has one entry or none. `evidence_changed` is new, and `overrides`: `purchase`, the date and time of the message or addition while a purchase date lies over them, also when both are the same, and `assigned`.
- **Filters:** `has_statement_link`, `statements` (ids), `evidence_changed` and `has_override`.
- **Hiding and marking** of a linked transaction stay as they are. Reopening after that is M3.

## Work decisions

Design: detailed — the shapes, refusals and the order of what an unlink restores are contracts that m1/6, m1/7 and M2 build on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — schema, readers, links, adjustments and tool build on each other and share `ledger-store.ts`, so no write scopes are disjoint.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step on stored data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (conductor instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (the conductor's instruction names 5, which is also the default).
- `adjust_transactions` gets `assign` beside the `revert` that the RFC names, since the RFC asks for an explicit assignment and names no tool for it.
- Nothing is linked to a draft or to a statement that overlaps another, also not with your confirmation.
- A transaction with another amount in the same currency, another direction, a hidden one, a marked duplicate and one with an undecided correction cannot be linked, also not with your confirmation.
- A link changes no amount in the base currency and no rate, also when it moves the date.
- `revert` takes the date and the account away together.
- A transaction whose bank message no longer fits its link, or what is left of one, or an assignment, is on the review list.
- `unlink` needs the current comparison token too, as the RFC asks of statement actions.
- A deletion writes one history entry for each linked transaction and raises its revision.
- `link` fetches new messages before it writes.
- `ledger/statement-links.test.ts` was written after the code, against the plan's order; its tests were checked by breaking the source and seeing them fail.
- After a confirmed link a row whose identifier belongs to another card or account keeps `evidence_changed`, as "Changed evidence" says; the guide names how it ends.
- The verify gate twice refused to count a pass after a new test file changed following a failed run; a reviewer that edited nothing accepted each change (unused code and an equivalent assertion; an unused import).
- Tests were added after verify for eight scenarios that were only partly pinned. Five small gaps in their assertions stay.

## Open Questions

None.

## Questions to the owner

None were needed.
