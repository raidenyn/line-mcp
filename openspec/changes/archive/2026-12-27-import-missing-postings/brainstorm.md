## Design Summary

Three things are added to the bank tools, and no tool is new.

1. **Import.** `add_transactions` takes, in place of `transactions`, entries of a saved statement: `statement_id`, `comparison_token` and `entries`. It stores exactly those that the comparison calls absent, with the facts of the bill, the billed amount as base amount and a link to the entry, all or none. A retry returns the rows that are there, however late it comes.
2. **Late alert.** When the bank message of an added purchase arrives after all, both rows name each other in `possible_duplicates`, the comparison says `possible_double`, and an open alert needs review.
3. **Refund pairs.** `adjust_transactions` gets `pair_refund` and `unpair_refund`. A purchase and its full refund stay two transactions. A period that has both counts neither; a period that has one counts that one.

Two capabilities change: `expense-ledger` and `agent-skills` (`save-statement` adds what is missing, `daily-report` pairs a refund and asks about a late alert, `period-report` words both).

## Outcome

Outcome: ready
Authority: the task file statement-reconciliation/m1/6 in https://github.com/raidenyn/line-mcp/issues/259, from the RFC accepted by the owner on 2026-12-26
(`openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`, Entry and scope, Statement identity, Comparison and writes, Adjustments), with the
owner's exception on refunds quoted in `proposal.md`. By the first row of `openspec/decision-policy.md` it is the owner's approval for the scope it settles.

Reconciled with the code at d046568: #258 merged as #275, and #254 to #257 as #271 to #274. There is no other start condition and no assumption in force. Nothing found asks for a change of the scope, a criterion or a contract.

Assumptions, read in the code at d046568 (paths under `packages/bank-mcp/src`):
- `compare` already says which entries may be added: `automatic_action` `add`, `allowed`, blocked by a draft, an overlap, a failed or partial fetch, unread, failed, deferred and plausible unparsed messages, an unidentified card and a day outside the period — `ledger/statement-comparison.ts`.
- `requireCurrent` nests in `write()`, which undoes everything when the work throws and answers a stored key for 24 hours only — `ledger/ledger-store.ts`, `ledger/statement-links.ts`.
- `ledger_transactions.origin` allows `statement`, and `hide` and `restore` refuse only `line` — `ledger/schema.ts` step 14, `hidingRefusal`.
- Without a rate or a stated amount in the base currency a row stays unvalued; an own amount in the base currency always wins in `valueOf`. So a bill that prints an original amount in the base currency, other than the billed one, needs its base amount set directly — `ledger/valuation.ts`.
- A statement in another currency than the base currency is never saved, so a billed amount is always in the base currency — spec Billing currency of a statement.
- `COUNTS_IN_TOTALS` and `LEFT_OUT_REASON` are the one definition for rows, filters, summaries, figures and the first day; every such query takes its parameters from `matching()` — `ledger/filter-sql.ts`, `ledger/ledger-store.ts`.
- The filter of a time bucket narrows `date_from` and `date_to`, so a rule about the requested period cannot be read from these two when the rows of a bucket are listed — `tools/analyze-transactions.ts`.
- A list cursor and a page token keep the resolved days, and both resolve the filter again — `tools/list-transactions.ts`, `ledger/acknowledge.ts`.
- SQLite accepts a correlated subquery inside the `FROM` of a scalar subquery, uses both indexes for "purchase or credit is this row", and better-sqlite3 ignores named parameters that a query does not use — tried on 2026-12-27 with an in-memory table.

Constraints:
- Owner isolation and the error envelope with its six codes stay — the task; `openspec/specs/expense-ledger/spec.md`, Bank tool envelope, Owner-scoped ledger.
- No PDF, full card number or credential in server data or logs; no merchant diagnostics; comments and user choices are kept — the task, Conditions.
- Add only when no plausible candidate exists; the posting time is never put in place of the purchase time — the RFC, Comparison and writes.
- The first purchase time and billed amount of an added row are its underlying facts; an unlink keeps them; a wrong addition is hidden — the RFC, Statement identity.
- Statement writes need a retry key and the current comparison token; a stale batch changes nothing — the RFC, Comparison and writes.
- A linked refund pair never uses the permanent marks, unrelated marks stay, nothing is paired automatically, and partial or ambiguous refunds are asked about — the task, Explicit owner decision.
- Only completed operations are offered: no replacement of a statement, settlement, investigation or closure — the task, Guard and Out of scope.
- `BANK_RECONCILIATION_WRITES=off` refuses every new write while reads go on; a copy is made before the additive migration — the task, Guard.
- After a deletion `bank.db` holds no reference of the statement beyond what became a purchase — the same spec, After a deletion.
- No new dependency, no live data, no change to messenger-only tools; existing tests are not changed or deleted to make them pass — the task.

## Approach and alternatives

**Chosen: the import is a second form of `add_transactions`.** The RFC gives additions to this tool. The entries go into an argument of their own, so an entry of `transactions` stays as strict as it is, and no caller can send facts that differ from the bill.
- An optional entry id beside the facts, as the RFC sketches: the server would have to compare every field with the bill and refuse differences, for no gain.
- An action `add` of `reconcile_transactions`: fits the token, but splits additions over two tools against the RFC.

**Chosen: the link is the durable retry.** An entry whose active link leads to a row of origin `statement` was added before; a call whose entries all are in this state answers these rows and writes nothing. No second store of keys is needed, and it also holds with another key.

**Chosen: a late alert is derived in SQL, not stored.** One condition over the two rows serves the list and the comparison alike, survives the deletion of the statement, and ends by itself when the alert is linked, marked or hidden.
A rule in the comparison alone would be seen only when somebody compares that bill again.

**Chosen: a pair is one row in a small table, and the period decides.** Whether a pair cancels is part of `COUNTS_IN_TOTALS`, with the days of the request as parameters. Two marks on the transactions would be the permanent exclusion that the owner ruled out.

**Chosen: a filter field `report_period` for the rows of a time bucket.** When a year is broken down by month, both sides of a November/December pair are in the requested year and in no bucket. The list behind the December bucket must know the year.
Grouping by the bucket's own days would contradict the owner's "before grouping".

## Key Decisions

Settled by the task or the RFC: clear absences are added without asking; one posting per entry, also for equal ones; the billed amount is the base amount; the requested period decides about a pair, and comparison periods are judged on their own.

Calls on what was left open, by the policy rows "An open design choice" and "A contract needs an additive extension":

**Import**
- **No override.** An entry that is ambiguous, blocked or decided before cannot be added from the bill, also not with the owner's yes. The owner links it, or records the payment by hand and links that.
- **Up to 100 entries a call**, as for other additions. After a call the token is old, so the next batch starts with a new comparison.
- **It fetches first**, as `link` does, so an alert that has arrived makes the token stale.
- **An entry without a printed purchase day** needs `date`, the day that the owner gives, within the days that the comparison searched for it. The posting day is never taken for it. An entry with a printed day refuses `date`.
- **The new row** has origin `statement`, the card or account of the section, the description as merchant code, the printed time or none, revision 1, and enters categorisation as any other. Nothing lies over it, so an unlink or a deletion changes none of its values.
- **After an unlink** the pairing is rejected as for any link, so the entry is not added a second time. The owner links it again, or hides the row.

**Late alert**
- **Which rows fit:** one of origin `statement` and one of origin `line`, in one source, with the same direction, no contradiction of card or account, and days at most one apart. Their amounts are the same in one currency, or else the base amount of the alert is missing or within a tenth of the billed one and their merchants do not contradict each other. So a baht alert of a dollar purchase is seen too. The added row always has a day of purchase, printed or given, so one day on each side is the rule of a pair for every row, and nothing has to be stored for it.
- **It forces a review:** an open alert of this kind is on the review list whatever its day, and it makes every earlier comparison token stale. An answer about the alert ends the review, as for every open row.
- **What ends the hint:** one of the two is marked as a duplicate, the added row is hidden, or both are linked, so that two entries prove two payments. That stays so when their statement is deleted. A category, or a link of the alert alone, does not end it: a row that was unlinked to make room for its alert still counts, and the owner has to hide it. When the owner says that they are two payments, nothing is marked and the hint stays, as for copies of a message.
- It blocks nothing and hides nothing. An alert outside the period of the bill is shown too when it fits a row added from that bill.

**Refund pairs**
- **What fits:** two transactions of the owner, one out and one in, with the same currency and the same own amount, whatever their account or source. Neither is in a pair, hidden, a marked duplicate, a reversal, refunded or an internal transfer: such a mark would leave one out for good, so the owner takes it off first.
- **Both revisions** are sent and checked; undoing names either side. Both rows get a history entry and a new revision.
- **When a pair cancels:** both days are in the period, the two still have equal amounts and opposite directions, and the other one is neither hidden nor a marked duplicate. A later `refunded`, reversal or category mark on one side does not bring the other side back.
- **The period alone counts**, not the other filters: a report on one category for November and December has neither side, also when only the purchase has that category. Without a period both are inside.
- **`left_out`** gets the reason `refund_pair`, after the marks and before `internal_transfer`.
- **Rows** have `refund_pair`: the other id, its day, and whether the two still fit.
- **`report_period`** is in the filter of a time bucket only when the owner has a refund pair; without one it could change nothing.

## Work decisions

Design: detailed — the refusal order, the rule of the period and the filter field are contracts that m1/7 and M2 build on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — schema, SQL conditions, store and tools build on each other and share `ledger-store.ts` and `filter-sql.ts`, so no write scopes are disjoint.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step on stored data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (the conductor's instruction names 5, which is also the default).
- An entry that is unclear or blocked cannot be added from the bill, also not with your confirmation.
- An entry for which the bill prints no purchase day needs the day from you; the posting day is not used in its place.
- The import takes the facts from the saved entry only; the entry id is not a field beside other facts, as the RFC sketches it.
- A late alert is recognised within one day of the purchase; with another amount or currency only when the base amounts are within a tenth of each other. The hint stays on the rows after you check the alert, until one of them is marked or hidden or both are linked.
- A refund is paired only when both amounts are equal in one currency. A refund that the bank booked in another currency cannot be paired; the mark `refunded` stays for it.
- A transaction with a mark that leaves it out of totals cannot be paired before the mark is taken off.
- A new filter field `report_period` names the days by which refund pairs are judged when the rows of a time bucket are listed.
- Apply ruling: the statement write takes a list of rows in one call, so that the base currency and merchant rules are read once.
- Apply ruling: schema step 18 also has a partial index on added rows, without which comparing with 5,000 rows took 2.3 s against a 2 s limit.
- Apply, whole-branch review (round 1 of 5: 0 critical, 0 high, 3 low). Open low: the speed test of an addition dates its 5,000 rows outside the bills, so the comparison reads none; the speed test of the late alert puts no added row near its alerts; `docs/ARCHITECTURE.md` says "unreviewed possible duplicate", which reads as if a review made it addable.
- The same reviewer accepted, for the verify gate, the changes to `ledger-isolation.test.ts`, `skills.test.ts` and `mock-line-smoke.test.ts` after a red run: they only add cases.

## Open Questions

None.

## Questions to the owner

### 2026-12-27: secret-scan finding on PR #276

Question: gitleaks reads a made-up example `comparison_token` in the `add_transactions` guide (commit 0e8bc25) as an API key, so `check` fails. May a secret-scan exception be added for this one finding?

Answer: yes, one fingerprint in `.gitleaksignore`, and the example value changed so the squashed commit scans clean.
