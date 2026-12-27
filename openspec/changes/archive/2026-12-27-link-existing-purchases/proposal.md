## Why

A saved bill can be compared with the ledger, but nothing can be done with the result. The owner cannot record that an entry and a transaction are the same purchase, so every comparison starts from nothing, and an alert that came late keeps the wrong day. An alert whose card the ledger does not know belongs to no account. Before missing purchases are imported from a bill, the existing ones have to be reused, or they would count twice. And because a match can be wrong, taking one back must bring back exactly what the bank message said.

## What Changes

- New action `link` of `reconcile_transactions`: links entries of an open statement to transactions of the ledger, 1 to 500 pairs, all or none. A certain pair needs no more; an uncertain one needs the owner's confirmation with a reason. Some pairs cannot be linked at all: another amount in the same currency, another direction, a hidden transaction, a marked duplicate, one with an undecided correction, and one that the comparison does not name. One entry has at most one transaction and one transaction at most one entry, over all statements.
- New action `unlink`: takes one link back at the owner's word, restores what the link replaced, and remembers the pairing as rejected, so that it is not linked by itself again.
- Both need a write key and the current comparison token. A stale token, a stale link, another owner's id, a wrong source or account, a draft and an overlap change nothing.
- `adjust_transactions` gets `assign`, which puts a LINE transaction without an account under an account or card of its source, and `revert`, which takes a remaining purchase date and assignment away.
- Four filter fields: `has_statement_link`, `statements`, `evidence_changed` and `has_override`.

**Date and account of a linked transaction**
- From: a transaction has the date of its bank message, and belongs to an account only by its identifier.
- To: a link shows the purchase date and time that the bill prints, and gives a LINE transaction without an account the one of the bill. The message's own date and time are kept apart and shown in `overrides`. When the bill prints a day only, the known time stays with the same day, and another day gets no time. A posting date is never taken.
- Impact: lists, periods, figures and the review start use the shown date. Amounts, base amounts, rates, category, tags, comment and origin do not change.

**New reads of the message**
- From: a reread or an accepted correction replaces the date of the row.
- To: it replaces what the message says; the date and the account that a link set stay. When the amount, currency, direction, day or account no longer fit, the transaction needs review, also when a linked one loses the account that its message gave it, and when the date or account is what a deleted statement left behind; an account that the owner assigned is held against the account of the message only.
- Impact: only transactions with a link or an override.

**Transaction row**
- From: `statement_links` is always empty.
- To: it has the link, with its id, revision, statement and entry. `overrides` and `evidence_changed` are new.
- Impact: additive.

**Deleting a statement**
- From: no transaction changes.
- To: the first call also gives the number of links. Dates and accounts that links set stay, each such transaction gets a history entry and a new revision, and `revert` can take them back. Totals stay.
- Impact: only statements with links, which no ledger has yet.

**Upgrade of a ledger**
- From: sixteen schema steps.
- To: step 17 adds columns to transactions and links, and a table for the evidence they were decided on, after the usual copy of `bank.db`.
- Impact: non-breaking; no stored value changes.

Not in this change: adding a missing posting, refund pairs, replacing a version, reviewing an overlap, settlements, hiding LINE transactions, investigation, closure. Such actions are refused and not advertised.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `expense-ledger`: linking and unlinking statement entries; purchase dates and accounts beside the facts of a message; assigning and reverting; changed evidence; the row, filters, history, deletion, comparison, write guard and schema step 17.
- `agent-skills`: the skill `save-statement` links certain pairs, asks about the others and takes a wrong link back; `daily-report` asks about changed evidence.

## Impact

- `packages/bank-mcp`: `ledger/` (schema step, a new module for links, filters, adjustments, comparison, statement store), `tools/` (`reconcile-transactions`, `adjust-transactions`, `transaction-row`), guides, skill, tests.
- `packages/server`: overview, skill, isolation and rollback tests. `tests/`: smoke.
- Docs: `README.md` and `docs/ARCHITECTURE.md`.
- API: additive. No new dependency and no new tool, so the tool counts stay.
- Privacy: a link and its history hold ids, dates and the owner's reason, no description or reference of the bill.
- Operation: `BANK_RECONCILIATION_WRITES=off` refuses `link`, `unlink`, `assign` and `revert`; what is stored stays readable. An older version ignores the new columns: its lists show the message's own date and no link, its `compare` still names the link, and deleting a statement with it removes links without a history entry, so no linked statement should be deleted while rolled back.

## Design constraints

Copied from the task [statement-reconciliation/m1/5](https://github.com/raidenyn/line-mcp/issues/258).

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [Milestones](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones) M1
- **Task:** [statement-reconciliation/m1/5](https://github.com/raidenyn/line-mcp/issues/258)
- **Decisions this task implements:** [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve).
- **Contracts:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope) (provisional through M1), [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) (provisional through M1), [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (provisional through M1), [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (provisional through M2). Production and consumption as listed above.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card numbers or credentials in server data or logs. No merchant diagnostics. Preserve existing comments and user choices.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
