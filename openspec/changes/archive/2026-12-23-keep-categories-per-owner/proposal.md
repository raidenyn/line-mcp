## Why

Every later answer of the expense ledger, the merchants and the summaries name a category, and the owner cannot have one
yet: a transaction shows `category: null`, and a category name in a filter is always `not_found`. The old
`manage_categories`, a list of regexes shared by all accounts, was removed in M1, so its name is free for the per-owner
contract that M2 starts with.

## What Changes

- **New tool `manage_categories`**: `add_category`, `list_categories`, `rename_category` and `delete_category` over the
  owner's own categories, in the tool envelope, with `idempotency_key` and `expected_revision` on the writes and pages on
  the list. The action names leave room for the same actions for tags.
- **Names instead of ids**: a category is named by its name in every argument, filter and row. Names are unique per owner
  without regard to case and shown as the owner wrote them. `uncategorised` is reserved.
- **Built-in category**: every owner has "internal transfer", also one whose ledger was set up in M1. It cannot be renamed
  or deleted.
- **Category in use**: one that a transaction is in cannot be deleted; the answer gives the number of uses.
- **Filter field `categories` of `list_transactions`**
  - From: only `uncategorised` is accepted; any name is `not_found`.
  - To: the owner's category names and `uncategorised`, together or alone; a name this owner does not have is `not_found`.
- **Row field `category`**
  - From: always `null`.
  - To: the name of the category stored on the transaction, `null` without one.
- **`manage_categories` under the old name**
  - From: a call fails as an unknown tool.
  - To: the new tool, which has other arguments and shows none of the legacy categories.

Not in this change: giving a transaction a category (tests write the column), leaving internal transfers out of the totals,
merchants, tags, and anything with the legacy `categories` table.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for categories, their names, the built-in category, categories in use, the category
  filter, their privacy and their paged list; the tool envelope, the setup, the idempotent writes, the revisions, the
  schema steps, the tools of the composed server, the transaction row, the names in a filter and the removed tools change accordingly.
- `docker-image-publishing`: one scenario gives the number of tools of the composed image, which changes; it refers to the
  tools of the composed server instead.

## Impact

- **`packages/bank-mcp`**: new modules `src/ledger/categories.ts`, `src/tools/manage-categories.ts` and
  `src/tools/actions.ts` (the checks of the `action` argument, moved out of `manage_accounts` and `manage_templates`);
  schema step 8 (table `ledger_categories`); the store, the filter, `list_transactions`; the guide of the new tool.
- **Existing tests**: those that list the tools of the composed server get the new one, and the pull request reports the
  assertions that state a replaced rule: `manage_categories` is no longer an unknown tool (`composition.test.ts`,
  `smoke-helpers.ts`), and the step lists of `ledger-store.test.ts`.
- **Documentation**: the guides of the bank tools and the overviews of three packages, `README.md`, `docs/ARCHITECTURE.md`,
  `AGENTS.md`, and the number of tools in `Dockerfile`, `docker-compose.yml` and `ci.yml` (comments only).
- **Unchanged**: the refresh, the source port, the LINE cache, the legacy `categories` table, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/189
- **Decisions this task implements:** Internal-transfer-shape (the category), No-migration, Tool removal, Tool envelope ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
