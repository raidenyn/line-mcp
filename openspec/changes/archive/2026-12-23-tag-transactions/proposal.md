## Why

The owner wants to ask about a trip, "Christmas 2026" or "AI", which cut across categories. The ledger has no such label:
the filter field `tags` is declared, but no tag can exist. Tags must be there before the analytics of M3 is built on them,
and tagging everything a filter matches must be one call, not a hundred.

## What Changes

- **`manage_categories`** gets the actions `add_tag`, `list_tags`, `rename_tag` and `delete_tag`. Tags follow the rules of
  category names, belong to one owner and have no id in any answer. A tag that a transaction carries cannot be deleted.
- **`classify_transactions`** gets `tags`: entries that add or remove tags on given `transaction_ids`, or on every
  transaction that one filter of the Filter set matches. The result has the number matched and changed per entry.
  - From: `answers` is required.
  - To: at least one of `answers` and `tags`. The call is still stored whole or not at all.
- **Rows of `list_transactions`** get `tags`, a list of names. A transaction carries up to 20.
- **Filter field `tags`**
  - From: every name is `not_found`.
  - To: matches the transactions with any of the named tags; an unknown name, or one of another owner, stays `not_found`.
- **Tags are no classification**: they fit a transaction in any state, checked included, and change no state, category,
  mark, trace entry or total. A `classify_transactions` call that put a tag on a transaction or took one off raises the
  classification revision; the tag actions of `manage_categories` do not.

Not in this change: automatic tagging, kinds of tags, totals per tag (M3), creating a tag from `classify_transactions`. The
arguments `acknowledge`, `corrections` and `duplicates` stay refused until their tasks.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for tags, their names in use, their privacy and list, the tags of a transaction,
  tagging by filter and its result, the refused entries and the tag filter; the idempotent writes, the revisions, the schema steps, the
  transaction row, the names in a filter, the answers of the owner, the invalid answers and the classification revision change accordingly.

## Impact

- **`packages/bank-mcp`**: new module `src/ledger/tags.ts`; schema step 11 (tables `ledger_tags` and
  `ledger_transaction_tags`); the store, the filter, and the tools `manage_categories`, `classify_transactions` and `list_transactions`.
- **Existing tests**: the step lists of `ledger-store.test.ts`, the lists of `contracts.test.ts` and the exact row of
  `list-transactions.test.ts` grow. `tags` leaves the list of refused arguments in `classify-transactions.test.ts`, the
  rule this task replaces. Calls of `LedgerStore.classify` in `refresh.test.ts` and `merchants.test.ts` take its new form.
- **Documentation**: the guides of the three tools, the overviews of `bank-mcp` and `server`, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the number of tools and guides, the refresh, the source port, the LINE cache, the change log, the trace, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/193
- **Decisions this task implements:** General tags, Analytics-limits (no automatic tagging, bulk tagging by filter), Filter set ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed; [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
