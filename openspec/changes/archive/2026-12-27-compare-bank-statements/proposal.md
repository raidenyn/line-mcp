## Why

The owner misses bank alerts, mostly for small purchases and supplementary cards, so monthly spending is understated. A bill can be saved by now, but nothing says which of its entries the ledger already has. Before anything links or adds a payment, the owner has to see what fits, what is missing and what is not clear. Otherwise a missing alert and a second alert look alike, and an addition could count a purchase twice.

## What Changes

- New action `compare` of `reconcile_transactions` for a saved statement. It fetches new alerts of the account's chat first and changes no financial fact.
- Each entry gets one result: `matched`, `settlement_difference`, `description_difference`, `amount_difference`, `ambiguous`, `statement_only` or `prior_decision`. Transactions in scope that no entry explains are `ledger_only` or `prior_decision`. Each has ids, reasons and the evidence.
- Candidates are searched around the printed purchase date, also outside the period, among manual, hidden, marked and linked transactions and those of the same chat that belong to no account.
- A pair is certain only when it is the only possible one, or when the day or the time alone settles the whole group. Order never decides.
- Each entry says which action would fit, `link` or `add`, and what blocks it: a draft, an overlap, a failed fetch, unread or unreadable messages, an unknown card, an uncertain boundary. No tool carries out such an action yet.
- The answer has the arithmetic of the linked transactions beside that of the bill, and a comparison token that a new alert in scope, a changed fact of a transaction or changed coverage makes stale; a category, a tag or a comment does not. Pages of a comparison that became stale are refused.

**Refresh**
- From: messages that a refresh did not reach leave no trace.
- To: the ledger keeps from when on messages were not read.
- Impact: internal; no answer of an existing tool changes.

**Upgrade of a ledger**
- From: fifteen schema steps.
- To: step 16 adds a table for links and rejected pairings of statement entries and one column on sources, after the usual copy of `bank.db`. `compare` reads the table; the next task is the first to write it.
- Impact: non-breaking; no stored row changes.

Not in this change: linking, unlinking, assigning, adding from a statement, replacing a version, reviewing an overlap, settlements, investigation, closure. Such actions are refused and not advertised.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `expense-ledger`: comparing a saved statement: its scope, candidates, results, reasons, blocked actions, arithmetic, token and pages; the six actions for statements; messages that a refresh did not read; schema step 16.
- `agent-skills`: the skill `save-statement` shows a comparison.

## Impact

- `packages/bank-mcp`: `ledger/` (schema step, new modules for the pairing and the comparison, refresh), `tools/reconcile-transactions.ts`, guides, skill, tests.
- `packages/server`: overview, skill, isolation and rollback tests. `tests/`: smoke.
- Docs: `README.md` and `docs/ARCHITECTURE.md`.
- API: additive. No new dependency and no new tool, so the tool counts stay.
- Privacy: a comparison is not stored. Its answer has transactions, entries and shortened bank messages of the caller only; nothing of it is logged.
- Operation: an older version ignores the new table and column. `compare` works with `BANK_RECONCILIATION_WRITES=off`.

## Design constraints

Copied from the task [statement-reconciliation/m1/4](https://github.com/raidenyn/line-mcp/issues/257).

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [Milestones](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones) M1
- **Task:** [statement-reconciliation/m1/4](https://github.com/raidenyn/line-mcp/issues/257)
- **Decisions this task implements:** [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve).
- **Contracts:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope), [Statement identity](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#statement-identity) and [Comparison and writes](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#comparison-and-writes) (each provisional through M1). Produces "comparison": the token covers version, scope, candidate set, input evidence and revisions; results give ids, reasons, eligibility and gaps; a stale statement action conflicts atomically. Consumes "standalone source" (m1/1), "added transaction" (m1/2) and "saved version" (m1/3).
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card numbers or credentials in server data or logs. No merchant diagnostics. Preserve existing comments and user choices.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
