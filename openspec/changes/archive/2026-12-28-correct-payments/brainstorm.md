## Design Summary

The owner can correct the amount, currency, day or time of a payment with the new operation `correct` of `adjust_transactions`. The corrected values lie over the facts of the message or the addition, in columns of their own. Every reader of the amount, currency, day, time or base amount of a payment shows the corrected values, and the row names the earlier ones under `corrected.original`. Everything that compares with the message goes on reading the message's own facts, so a reread proposes nothing because of a correction and never writes over one.

`revert` takes a correction away together with everything else that lies over the row. A correction remembers what the message said. When the message says something else later, the row needs review until the owner accepts the message or takes the correction away.

After a correction the row is compared, linked and settled by its shown values, so an alert of 120.00 that was 125.00 matches the entry of 125.00.

## Outcome

Outcome: ready
Authority: the task file `statement-reconciliation/m3/6` (issue #288) of the accepted RFC `openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`; `openspec/decision-policy.md`, first row, trusts it as the owner's approval for the scope it settles.
Assumptions:
- The contracts of `m3/5` are merged (issue #287 closed, PR #291) and the last schema step is 23 — `packages/bank-mcp/src/ledger/schema.ts` at b97c8e5.
- The shown amount, currency, day and base amount have one definition each — `filter-sql.ts` for SQL and `readDecided` in `overrides.ts` for a single row. Every other module reads them from there, except the places that `design.md`, section 3 lists.
- No read of a message writes a column other than the own ones — `replaceFacts`, `applyCorrection` and `valueLate` in `ledger-store.ts` name their columns.
- Late valuation looks for unvalued rows by the own amount and currency — `ratesToAsk` and `valueLate` in `ledger-store.ts`; both serve sources without LINE too (`refresh.ts`, `lookUpRates`).
- The columns, checks and three indexes of the new step can be added to a ledger at step 23 and be dropped again, and the searches for late alerts and for unvalued corrections use the indexes — tried in a scratch script with better-sqlite3 (SQLite 3.53.2) against the schema of this branch.
- An older build ignores a step it does not know, additive columns and an unknown `decision` of `ledger_message_evidence` — `applySchemaSteps`, `MESSAGE_CHANGED` and the round trips in `packages/server/src/ledger-rollback.test.ts`; a run of a real older build is a rehearsal of the apply phase.
Constraints:
- Isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible — issue #288, Design constraints.
- Merchant text, category, direction, account and origin cannot be corrected; a linked row is unlinked first; no investigation, no closing, no new dependency — issue #288, Out of scope.
- Steps are ordered and additive, in one module — `openspec/specs/expense-ledger/spec.md`, "Ledger schema steps".
- Cognitive complexity of at most 15 for each function; `docs/ARCHITECTURE.md` in the same pull request; synthetic test data only — `AGENTS.md`, issue #288.

## Approach and alternatives

**Chosen: columns on the transaction, beside those of the purchase date and the settlement, and not a part of what a link replaces.** Seven nullable columns hold the corrected amount and currency with their value, and the corrected day with its instant. `correct` is refused while a link is active, so a link, a move, an unlink and a deletion never change a correction: it needs no place in `ledger_statement_matches.replaced`. An unlink gives the corrected values back because nothing took them away.

**A part of `Override`, stored in `replaced`.** That is how a settlement travels. An unlink by an older build would then forget the correction, and every writer of an override would have to carry it. Rejected.

**A table of corrections.** Every list, filter and figure would join it for each shown value. Rejected.

**Writing the corrected values over the own ones and keeping the old ones aside.** A reread would then propose the old amount again, an older build would show corrected values as facts of the message, and the round trip would lose them. Rejected.

## Key Decisions

Contracts of the task are not repeated here. What the task leaves open is decided so:

**What a call gives**
- `amount` without `currency` is in the currency that the row shows. The number of digits is checked for that currency.
- The corrected amount and currency are one pair. The pair ends when both are again those of the message or the addition.
- The corrected day and time are one pair. A `date` with a `time` gives the instant in the timezone of the source; hours and minutes that lie in the minute of the own or the shown instant keep that exact instant.
- A `date` without a `time` shows no time, unless it is the day of the message or the addition. That one ends the correction of the day, and the own time shows again: the task says that a field with its own value again has no correction any more. To correct only the time, the owner sends the day with the right time.
- Days are those of `add_transactions`: from 2000-01-01 to tomorrow in the timezone of the source.
- A purchase date that a deleted statement left goes away when the day is corrected, since the corrected day is to show. A correction of the amount alone leaves it.
- `no_change` compares with the row as it is, after these rules.

**The value of a corrected amount**
- In the base currency it is its own value. Else it is converted at the stored rate of the day that the row shows at that call. An amount in the base currency that the message states beside a foreign one belongs to the message and is not used.
- A later correction of the day, a link, a move and an unlink leave a value that is there as it is: only another amount or currency is valued again. While there is no value yet, a correction of the day also moves the day that the rate is asked for.
- The call asks no source and no rate. The next refresh asks for a missing one, as for every unvalued row, by the usual waiting time.
- The value under the correction goes on being valued late too, so that `revert` shows it.
- A late value of a corrected amount raises the revision and logs `valued` with the corrected facts.

**Refusals**
- The order is `stale`, `linked`, `hidden`, `marked_duplicate`, `correction_pending`, `settled`, `paired`, `no_change`. An argument that only the ledger can judge (the digits of an amount without `currency`, the last day) is `invalid_argument` when no entry of the call is refused.
- `adopt_original` on a corrected amount is `not_adoptable` because `corrected_amount`, and a comparison offers no such settlement. A row whose day alone was corrected can adopt.

**Evidence**
- The message at the last `correct` of the row is remembered, as at a hiding, with the decision `corrected`. It counts while a correction stands, and only for a row of a bank message.
- A link, a move of a link and a settlement that the owner confirms take the present message for the correction too, as they do for the link: the owner saw it. An automatic one is blocked while the evidence is changed, so it never does.
- When a new amount equals the shown one after a changed message, the call is `no_change`; `accept_evidence` is the way to keep it.

**Other readers**
- The day of an alert in the search for late alerts is the corrected one, else the own one; a purchase date of a link is still left out there, as today. A corrected amount replaces the own one in the hints.
- `near_cutoff` of a settlement is judged by the corrected day, else the own one: the day under the link.
- `settlement.valuation` is the value that the row would show without the settlement, so the corrected one. `overrides.purchase` stays the day and time of the message or the addition, and `corrected.original` has them too.
- A pending correction of a corrected row does not move it to another entry of a comparison by the fields that the owner corrected.
- The token of a page gets a part for a corrected row only, so tokens of other pages stay valid over the upgrade.
- `has_override: true` finds corrected rows, since `revert` fits them.

**Texts**
- A wrong amount, day or time of an added payment is corrected. Only a wrong account, direction or description is still hidden and added again.
- The payment of a dropped link with a wrong amount is corrected and linked to the corrected entry, in place of hidden and added.
- `daily-report` speaks of a tie to a bill for every changed message today; a row that was only corrected gets words of its own.

## Work decisions

Design: detailed — which reader uses the shown and which the own value, and what a link does with a correction, are contracts that `m3/7` and `m3/8` build on.
Planning: detailed — the decision policy has no row that allows tasks-only planning.
Execution: direct — the tasks share `overrides.ts`, `filter-sql.ts` and `ledger-store.ts` and build on each other's interfaces, so no split has write scopes of its own.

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
- A `date` that is the day of the message again, without a `time`, shows the time of the message again.
- A correction of the day leaves the value of a corrected amount as it is; only another amount or currency is valued again.

- Proposal review: round 1 of 5 found one high point, that `daily-report` would speak of a tie where only a correction lies, and three low ones (what renews the evidence, the day without a time, the tests to replace); all are fixed. Round 2 ended clean; its two low findings (a corrected row that is also assigned, hidden or marked in the daily report, the guide of `classify_transactions`) are fixed.
- Design review: round 1 of 5 ended clean; its four low findings (a confirmed link renews the evidence of a correction, the constant of the decisions, the order of `no_change` in a mixed call, the guide of a dropped link) are fixed.
- Specs review: round 1 of 5 found four high points (a wrong expected value in a scenario, the rate day of a corrected amount, the own values and day of late alerts, an overlap in the daily report) and six low ones; all are fixed. Round 2 found one high point left of the last (a corrected row that is also tied to a bill) and four low ones; all are fixed. Round 3 found two high points (two texts over the length limit, no acceptance after a wrong tie was undone) and two low ones; all are fixed. Round 4 ended clean; its three low findings (an acceptance after a wrong correction was replaced, a linked row before a revert, a hidden and corrected row) are fixed.
- Tasks review: round 1 of 5 ended clean; its four low findings (Verify commands that could not fail, a requirement without a task, a scenario under the wrong name) are fixed.
- Plan review: round 1 of 5 ended clean; its five low findings (a test that SQLite refuses, money values only for `correct` and its `revert`, an amount without a value that is named again with a new day, the rows of the upgrade test, a passage of `daily-report`) are fixed.
- A link or settlement that you confirm also accepts what the message says now for the correction under it.

- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply review: round 1 of 5 found one high point (a test of the balance flag and template preview that proved nothing). Two low ones were raised to high and fixed with it: an unvalued corrected amount could keep the wrong rate day, and `accept_evidence` texts left out corrections. Round 2 ended clean.
- Apply review, not fixed (low): the case where both rates arrive after a revert is only half tested; `daily_average` of a corrected month is only checked to exist; the `list_transactions` tool description of `evidence_changed` and three code comments do not name a correction.
- A test file that had failed was changed (`ledger-store.test.ts`, task 1.1); an independent reader accepted the change, since it adds the row of schema step 24 and loosens nothing.

- Head review: round 1 of 5 ended clean; its one low finding (a very large amount without `currency` was refused as malformed) is fixed.

## Open Questions

None.

## Questions to the owner

### 2026-12-29: secret scan flags an example value in a guide (PR #292)

The required `check` job failed: gitleaks flagged the made-up example `idempotency_key` of the `correct` passage in the guide of
`adjust_transactions` (commit `eda417a`). May an ignore entry for that fingerprint be added?

Answer: yes, ignore the fingerprint and change the example value to `correct-lunch`, so that the squash commit on `main` is not flagged.
