## Why

A bill shows purchases that the bank never reported in the chat, mostly small ones and those of supplementary cards. The comparison finds them, but nothing can add them, so spending stays too low, and typing them in by hand risks a second copy with each retry. An alert can also arrive after its purchase was added from the bill, and would then count twice unseen. And a purchase that was refunded in full in a later month can only be marked as refunded, which takes it out of every report for good, while its refund stays as income. The owner wants each month to show what happened in it, and a report over both months to show neither.

## What Changes

- `add_transactions` takes entries of a saved, open statement in place of `transactions`: `statement_id`, `comparison_token` and 1 to 100 `entries`. It adds only entries that a comparison of now calls absent, among them equal ones, credits and fees, each with its link, all or none. Balances and totals are no entries and cannot be sent.
- A stale token, a draft, an overlap, a possible match, a gap in the messages, an entry of another owner and an entry decided before change nothing.
- `adjust_transactions` gets `pair_refund`, which ties a purchase to its full refund at the owner's word, and `unpair_refund`, which undoes it. Nothing is paired automatically, and a partial refund is refused.
- New filter field `report_period`: the days by which refund pairs are judged when they are other days than those listed.

**Value of an added posting**
- From: an addition is converted at a published rate.
- To: one from a bill has the original amount and currency of the entry, and the billed amount as `base_amount`, without a rate.
- Impact: only rows with the new origin `statement`.

**Retry**
- From: a key protects a write for 24 hours.
- To: for entries of a bill the link protects it for good: the same entries give the rows that are there.
- Impact: additive.

**Late alert**
- From: `possible_duplicates` names copies of one message.
- To: it also names an added purchase and a later alert that could be the same payment, also one in another currency of about the same value. The comparison gives both the reason `possible_double`, and an open alert needs review. The hint ends when one is marked or hidden or when both are linked. Nothing is hidden or marked by itself.
- Impact: additive; only ledgers with rows added from a bill.

**Refunds in reports**
- From: `refunded` takes a purchase out of every period, and the refund counts as income.
- To: a pair counts neither side in a period that has both, the purchase as outcome or the refund as income in a period that has one. The previous period is judged by its own days, and groups and time buckets by the days of the request. `left_out` has the reason `refund_pair`, and a row has `refund_pair`.
- Reason: owner decision of 2026-12-26, quoted below.
- Impact: only pairs that the owner makes. The marks `refunded`, reversal and duplicate and points income stay as they are.

**Upgrade of a ledger**
- From: seventeen schema steps.
- To: step 18 adds a table of refund pairs, after the usual copy of `bank.db`.
- Impact: non-breaking; no stored value changes.

Not in this change: replacing a version of a statement, reviewing an overlap, settlements, hiding LINE transactions, investigation, closure, partial refunds. Such actions are refused and not advertised.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `expense-ledger`: adding entries of a statement; the warning about a late alert; refund pairs and totals by the requested period; the row, filter, summary, comparison, write guard and schema step 18.
- `agent-skills`: `save-statement` adds what is certainly missing; `daily-report` pairs a refund and asks about a late alert; `period-report` words refund pairs.

## Impact

- Code: `packages/bank-mcp/src/ledger` (schema, filter SQL, store, statement links and comparison, two new modules) and `src/tools` (`add_transactions`, `adjust_transactions`, `analyze_transactions`, `list_transactions`, the shared row).
- Texts: the guides of these tools and of `reconcile_transactions` and `classify_transactions`, three skills, both overviews, `README.md`, `docs/ARCHITECTURE.md`.
- No new tool, dependency, error code or setting. An older version that opens the ledger counts both sides of a pair.

## Design constraints

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [Milestones](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones) M1
- **Task:** [statement-reconciliation/m1/6](https://github.com/raidenyn/line-mcp/issues/259)
- **Explicit owner decision:** Owner-approved exception to RFC What changes / Report calculation (2026-12-26): use the requested reporting period, independent of statement cycles. Persist a reversible owner-confirmed full refund link between separate original purchase and credit transaction IDs. If both fall in the requested period, neither contributes to income or outcome. If only one falls inside, count the purchase as outcome or the credit as income. Evaluate comparison periods independently, before grouping. Preserve both postings for reconciliation. Never use permanent exclusion marks for the linked pair. Keep unrelated legacy marks intact. Points income stays separate. Ask about ambiguous or partial refunds; no automatic pairing.
- **Decisions this task implements:** [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve).
- **Contracts:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope), [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) and [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (each provisional through M1), [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (provisional through M2). Produced: posted entry, that is the atomic statement-origin addition plus match, original facts and billed base amount, durable replay ID and late-alert warning; owner-confirmed refund pair and requested-period totals per owner decision.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card numbers or credentials in server data or logs. No merchant diagnostics. Preserve existing comments and user choices.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
