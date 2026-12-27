## Why

The ledger stores only payments that a bank reports in a LINE chat. The owner misses alerts, mostly for small purchases, and since the last change they can keep a cash wallet that nothing can be recorded in. Monthly spending is therefore understated. Later tasks of the accepted statement reconciliation RFC will add missing payments from bank statements in batches. Before they do, one payment has to be addable, and every addition has to be reversible.

## What Changes

- New tool `add_transactions`: stores a batch of payments under a standalone or a LINE account, optionally under a card, all or none. It needs a retry key. Merchants classify the new rows, and they are valued in the base currency at once, or later when there is no rate yet.
- New tool `adjust_transactions`: hides an added transaction, with reason and evidence, and restores it. It needs a retry key and the revision of each transaction.
- An added row belongs to its account or card directly, without an identifier, and has no bank message.
- `list_transactions` shows `origin`, `revision`, `statement_links` (empty until statements exist) and `hidden` on each row, and `adjustment_history` on request.
- New filter field `hidden` for lists, figures and tags by filter. Hidden rows are left out of default lists, review and totals.
- `changed_since` matches hidden and restored transactions too, `left_out` of figures has the new first reason `hidden`, and `classify_transactions` refuses to mark a transaction as a duplicate of a hidden one. A transaction that others are duplicates of cannot be hidden.
- New skill `record-payment` with the calls of both tools; `daily-report` leads to it.

**Upgrade of a ledger**
- From: stored transactions have no origin.
- To: schema step 14 makes them `line`, with revision 1. The server first writes a copy of `bank.db` beside it, never over an existing copy, and does not start when it cannot.
- Reason: the RFC asks for a backup before the migration.
- Impact: non-breaking. Ids, comments, classifications and totals stay. The copy needs as much disk space as the ledger, and stays until the operator deletes it.

**Rollback guard**
- From: `BANK_RECONCILIATION_WRITES=off` refuses writes to standalone accounts.
- To: it also refuses `add_transactions` and `adjust_transactions`, for LINE accounts too. All reads go on.
- Reason: the task extends the guard to every new write.
- Impact: non-breaking; the default stays `on`.

Not in this change: statements and links to them, settlements, reverting overrides, and hiding or correcting LINE transactions. Such arguments and operations are refused and not advertised.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `expense-ledger`: adding transactions by hand, their account, review and value; hiding and restoring them with a history; origin, revision and hidden flag of a row; the filter `hidden`, the left-out reason `hidden`, `changed_since` and duplicate marks with hidden rows; schema step 14 with a copy before it; the guard; eleven bank tools and sixteen tools in the composed server.
- `agent-skills`: the skill `record-payment`, the way to it from `daily-report`, five skills in the image, and a trial that allows eleven bank tools.

## Impact

- `packages/bank-mcp`: `ledger/` (schema, store, filter, figures, refresh, dates, new modules for additions, adjustments and the copy), `tools/` (two new tools, `list-transactions`), resources, guides, skills, tests.
- `packages/server`: composition, overview, skill and rollback tests.
- `tests/`: smoke, Docker smoke and trial helpers, with the two tools and the new skill.
- Docs: `README.md`, `docs/ARCHITECTURE.md`, `docs/RELEASING.md`, `AGENTS.md`: tool counts, the copy, the guard.
- API: additive. The two tools, one filter field, one list argument, new row fields, one more value of `left_out.reason`, and one more reason to refuse a duplicate mark. No new dependency.
- Operation: a version before this one does not know the hidden flag and counts hidden rows again. The guard is the way to stop the new writes; the copy is the way back to the old ledger.

## Design constraints

Copied from the task [statement-reconciliation/m1/2](https://github.com/raidenyn/line-mcp/issues/255).

- **RFC:** [Statement reconciliation](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md) · **Milestone:** [Milestones](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#milestones) M1
- **Task:** [statement-reconciliation/m1/2](https://github.com/raidenyn/line-mcp/issues/255)
- **Decisions this task implements:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope), [Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#decisions-to-approve).
- **Contracts:** [Entry and scope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#entry-and-scope) (provisional through M1), [Adjustments](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#adjustments) (provisional through M2). Produces "added transaction": origin, direct account/card ID, revision, effective facts, hidden flag and actor history; manual add and adjustment writes require retry keys; adjustments check revision. Consumes the existing expense-ledger and "standalone source" (m1/1): stable owner account/card IDs with standalone source, timezone and review_from; LINE keeps identifier fallback; shared rollback guard for new mutation paths, extended on registration.
- **Conditions:** [Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md#cross-cutting-concerns): isolate owners; no PDF, full card numbers or credentials in server data or logs. No merchant diagnostics. Preserve existing comments and user choices.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
