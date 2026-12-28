## Why

A purchase abroad counts at an estimated rate until its bill comes. The owner can now link it to the entry of the bill, which says what the bank really took, but the ledger keeps the estimate: the difference is only reported, and every total stays wrong by it. The owner wants each linked foreign purchase to count at the billed amount, also one that was checked long ago, to see the earlier value beside it, and to be able to take the new amount back.

## What Changes

- `adjust_transactions` gets two operations. `set_settlement` settles a linked purchase at the amount of its entry; the server reads the amount from the bill, a caller never sends one. `unset_settlement` takes only the settlement away.
- A call with a `set_settlement` fetches the new messages of the sources of its rows first, as `link` does. All other calls ask LINE for nothing, as before.

**Value of a linked foreign purchase**
- From: a linked purchase keeps its estimated value, and the difference is reported as left for later.
- To: the agent settles it without a question when the entry prints the same foreign amount and nothing blocks it, and only after the owner's yes when the original is printed in the base currency, when none is printed for a purchase in another currency, when the owner took this settlement back before, or when the evidence has a gap (a failed or incomplete refresh, messages not read, a purchase near the end of the period, changed evidence). Another direction, other original amounts, another foreign currency, and drafts, unconfirmed overlaps, pending corrections, hidden rows and marked duplicates are refused whoever asks.
- Impact: the row shows `base_amount` as billed, `rate: null`, `converted: false` and the earlier value under the new field `settlement`. State, category, tags, comment and day stay. Every list, report, comparison and hint uses the amount that the row shows. The filter `has_override` finds a settled row too, and `revert` fits it once it is not linked.

**What happens to a settlement later**
- New reads of the message, accepted corrections and late rates change only the value under it.
- Taking the link back restores what was there before the link. Deleting the bill keeps the settlement, the evidence it rests on and all totals, and `revert` takes it away then. A link that the owner moves to an entry with the same original amount takes its billed amount in the same write; else the settlement goes.
- The owner's `unset_settlement` is remembered for the pairing, also over a replaced bill: nothing settles it again without them.

**Comparison**
- From: a linked entry has no action.
- To: one whose purchase does not show the billed amount has the action `settle` with `allowed` and `blocked_by`, or none when no settlement can fit.
- Impact: additive; four new block codes.

**Upgrade of a ledger**
- From: nineteen schema steps.
- To: step 20 adds the settlement of a transaction and the remembered reversal of a pairing, after the usual copy of `bank.db`.
- Impact: non-breaking; no stored value changes. An older version that opens the ledger shows the value under the settlement and keeps the settlement stored. It knows nothing of settlements when it takes a link back, so such a row still has its settlement after the next upgrade, and `unset_settlement` or `revert` takes it away. The guard stays `off` during a rollback, as before, which avoids this.

Not in this change: purchases whose message shows only baht while the bill prints a foreign amount, accepting a newer bill without the owner, differing original amounts, investigation, closure, `correct`. No fee is worked out.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: settling and its undoing in `adjust_transactions`; the shown value of a settled transaction in rows, figures, the unvalued remainder, comparisons, late alerts and page tokens; the filter `has_override`; the action `settle`; what link, unlink, revert, replacement and deletion do with a settlement; history, write guard and schema step 20.
- `agent-skills`: `save-statement` settles after linking, settles all that is allowed in one call, asks only about the owner's cases, names the total before and after and how to undo it, and no longer lists this as left for later.

## Impact

- Code: `packages/bank-mcp/src/ledger` (schema, override, adjustments, links, replacement, comparison, matching facts, store, SQL of the shown value, page token, two new modules) and `src/tools` (`adjust-transactions.ts`, `transaction-row.ts`).
- Texts: the guides of `adjust_transactions`, `reconcile_transactions`, `list_transactions`, `add_transactions` and `classify_transactions`, both overviews, the skill `save-statement`, `README.md`, `docs/ARCHITECTURE.md`.
- No new tool, dependency, error code or setting. `BANK_RECONCILIATION_WRITES=off` refuses both operations; settled rows are still read.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [M2 FX settlement](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones)
- **Task:** [statement-reconciliation/m2/5](https://github.com/raidenyn/line-mcp/issues/281)
- **Decisions this task implements:** [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (agreed: settlement updates), [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (unlink, deletion), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve) (Adjustments, Direction)
- **Contracts:** settlement, produced, part of [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments): its consumers `statement-reconciliation/m2/6`, `statement-reconciliation/m2/7` and M3 rely on a value apart from the message facts, on its reversal, and on history with actor and values before and after. Consumed: [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (one active link per entry and payment, taken back as a whole) and [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (retry key, atomic recheck, nothing written on a conflict).
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card number, credential or merchant text in logs; back up before a migration; disable new writes on rollback while reads stay compatible.
- **Rule:** Keep the RFC's direction: its agreed decisions, this milestone's outcome and what each contract's consumers rely on. Everything else the RFC or this task shows is yours to extend or adjust where the code calls for it: do it, and say what and why in the change's design and in the pull request. If the direction itself turns out wrong, stop and propose a follow-up RFC.
