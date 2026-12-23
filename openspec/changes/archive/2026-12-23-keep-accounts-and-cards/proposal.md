## Why

The owner pays with several cards of one bank account, and the ledger shows only the raw text that a message carries,
such as `x1234`. It cannot say which card or account that is, nor list what belongs to one. Sub-accounts are part of the
M1 outcome, and the account and card filters complete the Filter set before M2 consumes it.

## What Changes

- **Accounts and cards**: `manage_accounts` gains `add_account`, `list_accounts`, `update_account`, `add_card`,
  `list_cards` and `update_card`. An account belongs to a source; a card sits under one account, one level deep. Each has
  a name and the identifier that bank messages carry for it, which an account may lack. An update can clear an identifier,
  and move a card to another account of its source. The lists are paged with the cursor.
- **Which account a transaction belongs to**
  - From: a row shows `account_identifier` only.
  - To: a row also shows `account` and `card`, the records of its source that hold exactly that identifier, whether the
    transaction was stored before or after them.
  - Impact: two new row fields; no stored fact changes.
- **Filters `accounts` and `cards`**
  - From: declared, but every name is `not_found`.
  - To: an account filter returns the transactions of the account and of its cards, a card filter those of the card.
- **Identifiers**: two records of one source cannot hold the same identifier; the second is refused with `conflict`.

Not in this change: tags, deleting an account or card, a card under a card or under two accounts, totals by account or card.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for accounts and cards, the identifier of a record, account matching, the account
  and card filters and the paged account and card lists; the transaction row, the names in a filter, the optimistic
  revisions, the paged source lists and the schema steps change accordingly.

## Impact

- **`packages/bank-mcp`**: a new module `src/ledger/accounts.ts`; schema step 4 (table `ledger_accounts`); the store, the
  filter, `manage_accounts` and `list_transactions`.
- **Existing tests**: assertions that pin the old requirements change with them, and the pull request lists them: the
  schema step lists in `ledger-store.test.ts` and the exact row in `list-transactions.test.ts` (two new fields).
- **Documentation**: the guides of `manage_accounts` and `list_transactions`, both overview guides (`packages/bank-mcp`, and `packages/server`, which
  serves its own copy and changes in documentation only), `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the refresh, the LINE cache, the source port, the other tools, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/138
- **Decisions this task implements:** Product rules, Ledger data model, Filter set, Tool envelope ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), produced in part. [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional), extended.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
  - If the code or the bank messages make the answer Account matching unworkable, stop and report: the table it shapes is frozen once M1 ships.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
