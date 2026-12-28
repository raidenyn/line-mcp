## Why

Some bank messages of a purchase abroad say only baht: a terminal offered its own conversion, or the bank converts before it writes. The bill prints the foreign amount of the same purchase and what was really billed. Today such a purchase cannot be settled, since the message and the bill name different currencies: its total stays wrong by the difference, it is no part of the spending in that currency, and a refund in that currency or a newer bill cannot be matched to it. The owner wants to look at both records once, say yes, and have the purchase take the original amount, its currency and the billed amount together, with one undo that brings back what the message says.

## What Changes

- `set_settlement` of `adjust_transactions` takes `adopt_original: true`, only together with `owner_confirmed: true`. The original amount, its currency and the billed amount all come from the linked entry; a caller sends none of them.

**A baht-only payment linked to an entry with a foreign original**
- From: no settlement fits, and the skill reports it as left for later.
- To: after the owner's yes the row shows the original amount and currency of the bill and the billed amount as its value. `settlement.original` holds the amount and currency of the message, or of the payment that the owner entered. Never without the owner. It fits also when the message says exactly the billed baht: the value stays then, and the original is new.
- Impact: lists, the filters by currency and amount, the breakdown by currency, comparisons and refund pairs use the shown amount and currency. State, category, tags, comment and day stay.

**What the message says**
- From: the amount and currency of a row are those of its message.
- To: they still are, under an adoption. New reads, corrections, rates, the balance cross-check and changed evidence go on with them.
- Impact: no false correction is proposed for an adopted row, and a message that changes is reported for review.

**What happens to an adoption later**
- `unset_settlement`, `unlink`, a dropped link, and `revert` after the statement was deleted take amount, currency and value back together. Nothing takes back one of them alone.
- A replacement keeps it with a kept link. A link that the owner moves to an entry with the same original amount ends at the new billed amount; a move to any other entry is refused as `amount_differs`.
- Linked again after a deletion, the row is matched by its original amount like any foreign purchase.

**Comparison**
- From: such a linked entry has no action.
- To: it has the action `settle`, never allowed, with the new block code `original_unconfirmed`.
- Impact: additive.

**Refusals**
- `set_settlement` with `adopt_original` gets the list `not_adoptable` (a payment added from a statement, one whose own currency is not the base currency, an entry without a foreign original, another direction), and uses `paired` for a row in a refund pair. `no_change` then means that the row shows both this original and the billed amount already. Without `adopt_original` nothing changes.
- A draft, an unconfirmed overlap and a pending correction refuse it whoever confirms; the owner's yes passes the gaps of the evidence, and the new messages are fetched first, as for every `set_settlement`. `adopt_original` without `owner_confirmed: true`, or with another operation, is `invalid_argument` before anything is fetched.

**Upgrade of a ledger**
- From: twenty schema steps.
- To: step 21 adds the adopted amount and currency of a transaction, after the usual copy of `bank.db`.
- Impact: non-breaking; no stored value changes. An older version shows the amount of the message with the billed value. It cannot take the settlement of an adopted row away: the database refuses it and nothing changes. The guard stays `off` during a rollback, as before.

Not in this change: adopting without the owner's yes, choosing which entry belongs to a payment, a payment in another foreign currency than its entry, different original amounts, accepting a newer bill without the owner, investigation, closure, `correct`, an editor of amounts.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: `adopt_original` of `set_settlement` with its refusals; the shown and the own amount and currency of a transaction in rows, filters, breakdowns, comparisons, late alerts, refund pairs, links and page tokens; the block code `original_unconfirmed`; what link, unlink, revert, replacement and deletion do with an adoption; history, answers, write guard and schema step 21.
- `agent-skills`: `save-statement` shows the message, the entry and the change of the totals, asks before it adopts, says how to undo it, and no longer lists this as left for later.

## Impact

- Code: `packages/bank-mcp/src/ledger` (schema, override, SQL of the shown values, store, comparison, matching, links, replacement, refund pairs, settlements, page token, adjustments) and `src/tools` (`adjust-transactions.ts`, `transaction-row.ts`).
- Texts: the guides of `adjust_transactions`, `reconcile_transactions`, `list_transactions`, `add_transactions` and `classify_transactions`, both overviews, the guide descriptions, the skill `save-statement`, `README.md`, `docs/ARCHITECTURE.md`.
- No new tool, operation, dependency, error code or setting. `BANK_RECONCILIATION_WRITES=off` refuses the write; adopted rows are still read.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [M2 FX settlement](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones)
- **Task:** [statement-reconciliation/m2/6](https://github.com/raidenyn/line-mcp/issues/282)
- **Decisions this task implements:** [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (owner confirmation when LINE shows only baht), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve) (Adjustments)
- **Contracts:** adopted original, produced, part of [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments): its consumers `statement-reconciliation/m2/7` and M3 rely on original amount, currency and settlement being taken and given back together, and on the message facts staying as they are. Consumed: settlement.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible.
- **Rule:** Keep the RFC's direction: its agreed decisions, this milestone's outcome and what each contract's consumers rely on. Everything else the RFC or this task shows is yours to extend or adjust where the code calls for it: do it, and say what and why in the change's design and in the pull request. If the direction itself turns out wrong, stop and propose a follow-up RFC.
