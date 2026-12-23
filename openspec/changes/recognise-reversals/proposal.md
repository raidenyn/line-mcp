## Why

Some banks report a cancelled charge with a message of its own. The ledger stores that message as an ordinary
transaction, so it counts as income or spending although no money was earned or spent. The RFC keeps three things out of the
totals; internal transfers and refunds are done, and reversals are the last one. It has to land before any figure is built
on the ledger.

## What Changes

- **Reversal hint**: a template has an optional boolean `reversal`, saved, listed and removed through `manage_templates` like its other fields.
- **Reversal mark of a transaction**
  - From: always off.
  - To: set when the template that reads the message has the hint, whatever the merchant and category. `counts_in_totals` is then false.
- **Changed hint**: the effect of the template write lists the open transactions whose mark would change, also when nothing else does. The next refresh sets or clears the mark, and the change log gets a `revised` entry. A checked transaction keeps its mark.
- **Rows and log**: `list_transactions` returns `reversal` on every row, and the values of log entries and effects hold it.
- **Answers**: an open reversal can be answered with its `transaction_id` alone. For any other transaction such an entry stays `invalid_argument`.
- **Guides** say that the cancelled charge is another transaction, which the owner marks as refunded.

Not in this change: finding or marking the cancelled charge (the owner does, key 11), an argument that sets the mark, a filter field for it, patterns,
amounts or signs of templates, the presets.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the reversal hint of a template and the reversal mark of a transaction; new and revised transactions, the row, the change log, the template file after a rollback, the changed transactions in the effect, the answers of the owner and the classification trace change accordingly.

## Impact

- **`packages/bank-mcp`**: `src/template-store.ts` (the field), `src/ledger/facts.ts`, `src/ledger/ledger-store.ts`, `src/ledger/answers.ts`, the descriptions and answers of `manage_templates`, `list_transactions` and `classify_transactions`.
- **Existing tests**: exact rows and log values gain `reversal: false`, and hand-made reads in the store tests gain the member.
- **Documentation**: the guides of the three tools, the overviews of two packages, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the schema, the totals rule, the merchants, the fetch and compare, the number of tools, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/192
- **Decisions this task implements:** Internal transfer by merchant and Manual refund mark (what the reversal is not), Templates stay shared, Checked-is-final ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
