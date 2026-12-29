## Why

A bank message or a bill sometimes says the wrong amount or day, and an added payment can be entered wrong. The ledger has no way to take the right value: the owner can only hide a payment and add it again, which loses its message, category and link, and a bank alert cannot be replaced at all. So an alert of 120.00 whose bill says 125.00 can never be matched, and the difference stays for ever. The owner wants to correct the amount, currency, day or time of a payment, to see the earlier values beside the corrected ones, and to take the correction back. The investigation of an amount and the closing of a statement, which come next, need a corrected amount as one of their outcomes.

## What Changes

**Correcting a payment**
- From: `adjust_transactions` has no operation that changes an amount or a day; the guide says to hide a wrong payment and add it again.
- To: the owner's operation `correct` with `correction`, an object with at least one of `amount`, `currency` (only with `amount`), `date` and `time` (only with `date`), for a row of any origin without an active link. The row, its lists, filters, figures and comparisons show the corrected values, with `corrected: { original: { amount, currency, date, occurred_at, base_amount, rate } }`. State, category, tags, comment, direction, merchant text and origin do not change.
- A second `correct` replaces the fields that it names, and a field with its own value again has no correction any more. A `date` without a `time` shows no time; the own day again without a `time` ends the correction of the day, and the own time shows again. `revert` takes the correction away with everything else that lies over the row.
- Impact: additive. Rows get the field `corrected`, `null` without a correction.

**Value of a corrected amount**
- It counts at itself in the base currency, else at the stored rate of the day shown, else it is unvalued until late valuation gets that rate. A correction of the day or time alone changes no value.

**What the message says**
- Rereads, proposed corrections, changed evidence, the balance cross-check and the check of a template go on reading the message's own facts, and write only the values under a correction. When the message says something else than at the correction, the row needs review with `evidence_changed: true`, until `accept_evidence`, a revert, the old text again, or a decision that takes the present message anew: another `correct`, or a link, a moved link or a settlement that the owner confirms.

**Links and settlements**
- A corrected row is matched, linked and settled by its shown values. A link lays its day over the corrected one, and an unlink gives the corrected values back.
- `adopt_original` is refused on a corrected amount as `not_adoptable` because `corrected_amount`.

**Refusals of `correct`**
- `stale`, `linked`, `hidden`, `marked_duplicate`, `correction_pending`, `settled` (new; a settlement that a deleted statement left), `paired` and `no_change`. The whole call stores nothing.

**Skills and guides**
- `save-statement` shows both records of an amount conflict, corrects the payment only after the owner's yes, then compares again and links. `record-payment` corrects a wrong amount, day or time instead of hiding the payment and adding it again. `daily-report` tells the owner of a corrected payment whose message changed what was corrected and what the message says now, and asks whether the correction still holds.

**Upgrade of a ledger**
- Step 24 adds seven columns and three indexes to `ledger_transactions`, after the usual copy of `bank.db`. No stored value changes. An older version shows the facts of the message, since it does not know the columns, and leaves them as they are.

Not in this change: correcting merchant text, category, direction, account or origin; correcting a linked row in place; investigations; closing and reopening; any change of the proposed corrections of a reread.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: the operation `correct` with its arguments, refusals, value, evidence and history; `corrected` in a row; corrected values in lists, filters, figures, refund pairs, late alerts, comparisons, links and settlements; late valuation of a corrected amount; `revert` and `accept_evidence` for a correction; page tokens; refused adoptions; write guard and schema step 24.
- `agent-skills`: `save-statement` corrects an amount after the owner's yes and links it; `record-payment` corrects a wrong added payment; the report of what is left names only the investigation as left for later; `daily-report` asks about a corrected payment whose message changed.

## Impact

- Code: `packages/bank-mcp/src/ledger` (schema, overrides, SQL of the filters, store, adjustments, a new module for the correction, settlement fit, comparison, page token) and `src/tools` (row, descriptions).
- Texts: the guides of `adjust_transactions`, `list_transactions`, `add_transactions`, `analyze_transactions`, `classify_transactions` and `reconcile_transactions`, the skills `save-statement`, `record-payment` and `daily-report`, both overviews, `README.md`, `docs/ARCHITECTURE.md`.
- The scenario "Operation of a later release" and the tests that refuse `correct` today (`tests/smoke/statement-reconciliation.test.ts`, `added-transactions.test.ts`, `contracts.test.ts`) are replaced; what they say about investigation and closure stays.
- No new tool, dependency, error code or setting. `BANK_RECONCILIATION_WRITES=off` refuses the operation; what was stored is still read.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [M3 Investigation and exact closure](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones)
- **Task:** [statement-reconciliation/m3/6](https://github.com/raidenyn/line-mcp/issues/288)
- **Decisions this task implements:** [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (M3 adds `correct`; overrides apart from LINE facts; revert restores together), [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (show both records before a correction)
- **Contracts:** corrected facts, produced, part of [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments): its consumers `statement-reconciliation/m3/7` and `statement-reconciliation/m3/8` rely on a value apart from the message facts, on its undoing, and on history with the values before and after. Consumed: alert visibility and accepted evidence of `statement-reconciliation/m3/5`, and [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (one active link, taken back as a whole).
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible.
- **Rule:** Keep the RFC's direction: its agreed decisions, this milestone's outcome and what each contract's consumers rely on. Everything else the RFC or this task shows is yours to extend or adjust where the code calls for it: do it, and say what and why in the change's design and in the pull request. If the direction itself turns out wrong, stop and propose a follow-up RFC.

