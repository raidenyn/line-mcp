## Why

The ledger flags possible duplicates, and nothing can settle them: every copy counts and waits for review. An export that was
imported with a wrong timezone leaves the same payments twice, without a flag and without a remedy. This change lets the
owner mark any transaction as a duplicate of another one, and take the mark off again.

## What Changes

- **`classify_transactions`** takes `duplicates`, a list of `{ transaction_id, duplicate_of: id | null }`, alone or beside
  the other lists. A mark changes neither state nor category. The transaction that stays must be another one of the owner
  that is not marked, and one that others point to cannot be marked; the entries of a call are judged by their joint result.
- **Lists, summary, tagging by filter**
  - From: a marked duplicate would be listed like any other row.
  - To: it is hidden unless the new filter field `marked_duplicate` asks for it, `transaction_ids` names it, or
    `needs_review: true` finds one with a proposed correction.
  - Impact: additive; until now nothing could set the mark.
- **Rows** show `duplicate_of`.
- **`ledger_status`**: `transactions.open` leaves marked duplicates out, as the list for `state: "open"` does.
- **Tokens**: a row that is marked after its page was read makes the token stale; one marked in the call of the token stays open.
- **Guides** say how to settle `possible_duplicates` and copies from an export with a wrong timezone.

Not in this change: automatic marks or merges, deleting a transaction, declaring a possible duplicate to be none.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for duplicate marks, their joint result, their place in lists, their result and their
  refusals; the filter set, the row, the review and totals filters, the status counts, the summary, the tokens and the
  lists of a classify call change accordingly.

## Impact

- **`packages/bank-mcp`**: new `ledger/duplicates.ts`; `ledger/ledger-store.ts`, `filter-sql.ts`, `filter.ts`, `answers.ts`,
  `acknowledge.ts`; `tools/classify-transactions.ts`, `list-transactions.ts`, `ledger-status.ts`.
- **Existing tests**: those that state the replaced rules change; `plan.md` lists them.
- **Documentation**: the guides of `classify_transactions`, `list_transactions` and `ledger_status`, the overviews of
  `bank-mcp` and `server`, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the schema, the refresh, how possible duplicates are found, the number of tools and guides, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/198
- **Decisions this task implements:** Duplicate-mark, Duplicate-after-restore, No wrong-timezone handling (the remedy) ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed, extended by one additive field; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
