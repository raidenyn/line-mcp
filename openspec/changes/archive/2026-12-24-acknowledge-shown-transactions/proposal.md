## Why

On a good day every transaction of the daily report has an automatic category, and the owner only says "yes". Today the
agent has to send one answer per transaction for that, and nothing notices when a row changed after the owner saw it.
The owner needs one call that checks exactly what they were shown, or refuses. It completes the daily report of M2.

## What Changes

- **`list_transactions`** returns `ack_token` with each page that has rows of a list with `needs_review: true` or
  `state: "open"`, with any other filter fields, in ingest order. Other lists, date order and `transaction_ids` give none.
- **`classify_transactions`** takes `acknowledge`, a list of these tokens.
  - From: at least one of `answers` and `tags`; the argument `acknowledge` is refused.
  - To: at least one of `answers`, `acknowledge` and `tags`. Every `auto` row of the pages becomes `checked` with its
    category, in the same database transaction as the answers and tags. Rows without a category stay open.
- **A changed page refuses the call**: when an `auto` row is not as it was shown, or another row became `auto`, nothing is
  written, and the `conflict` names the tokens of these pages.
- **Result**: `checked` counts the acknowledged rows too, and `open_on_pages` says how many rows of the acknowledged pages
  are still open.
- **Guides** describe the four steps of the daily report, and that merchants are written before the acknowledgement.

Not in this change: tokens for lists in date order, stored tokens or review positions, acknowledging without a token. The
arguments `corrections` and `duplicates` stay refused until their tasks.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the token of a page, the acknowledgement, stale pages, refused tokens and the
  order within a call; the transaction list, the answers of the owner, the result of a classify call, the invalid
  answers, the result of tagging, the idempotent writes and the classification trace change accordingly.

## Impact

- **`packages/bank-mcp`**: new module `src/ledger/acknowledge.ts`; `LedgerStore.classify` and `LedgerStore.listTransactions`;
  the tools `list_transactions` and `classify_transactions`. No schema step.
- **Existing tests**: `acknowledge` leaves the list of refused arguments in `classify-transactions.test.ts`, the rule this
  task replaces. One list call of the smoke test gets a second filter field. No other assertion changes.
- **Documentation**: the guides of `classify_transactions`, `list_transactions` and `manage_merchants`, the overviews of
  `bank-mcp` and `server`, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the number of tools and guides, the refresh, the source port, the LINE cache, the change log, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/195
- **Decisions this task implements:** Acknowledge to check, Bulk confirm, No report state, Checked-is-final ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed; [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.

