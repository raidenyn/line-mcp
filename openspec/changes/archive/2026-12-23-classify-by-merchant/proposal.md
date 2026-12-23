## Why

Every new transaction is stored `unidentified`, so the owner has to answer for each one, also for the shop they answered
for yesterday. The RFC chose merchants as the first and only automatic way to a category: the bank message names the
merchant, and the owner says once what it stands for. This is the riskiest rule of M2, because one write touches many
transactions at once and must never touch a checked one.

## What Changes

- **New tool `manage_merchants`** with the actions `add_merchant`, `list_merchants` (in pages), `update_merchant` and
  `delete_merchant`. A merchant has a name, 1 to 100 patterns for merchant codes, where `*` stands for any text, and 1 to
  100 possible categories, "internal transfer" among them. Writes take `idempotency_key` and `expected_revision`.
- **State of a transaction**
  - From: `unidentified` until the owner answers.
  - To: `auto` with the category when exactly one merchant matches its code and has one category, `suggested` when that
    merchant has several, `unidentified` when none or more than one matches. It is set when a transaction is stored and
    follows the merchant code when the message or template of an open one changes.
- **Merchant writes apply at once** to all open transactions of the owner, in the same database transaction, and answer
  how many changed and to which state. No checked transaction changes.
- **Rows of `list_transactions`** get `merchant` and `suggested_categories`; the filter field `merchants` accepts names.
- **Labels in use**: a category that a merchant has cannot be deleted, nor a merchant that a checked transaction has.
- **Classification trace**: one `auto` entry when a transaction is stored and each time its classification changes automatically.
  Every entry, also that of an answer, now holds the name of the merchant.
- **Effect of a template write**: shows the states the merchants give, and a merchant write outdates it.

Not in this change: patterns on other parts of a message, rules by amount or day, a preview of a merchant write,
acknowledging an automatic category (key 16), the reversal hint (key 13), tags.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for merchants, their names and patterns, the automatic classification, the merchant
  writes applied to open transactions, suggested categories, the merchant filter, merchants in use, their owner and their
  list; the tool envelope, the setup, the idempotent writes, the revisions, the schema steps, the tools and guides of the
  composed server, new and revised transactions, the row, the names in a filter, the deletion of categories, the template effect
  and its confirmation, the answers, checked transactions and the trace change accordingly.

## Impact

- **`packages/bank-mcp`**: new modules `src/ledger/merchants.ts` and `src/tools/manage-merchants.ts`; schema step 10
  (tables `ledger_merchants`, `ledger_merchant_patterns`, `ledger_merchant_categories`, and the column
  `ledger_transactions.merchant_id`, an additive field as the RFC's Contracts section allows); the store, the filter, the
  template check, `list_transactions`; the guide of the new tool.
- **Existing tests**: those that list or count tools, guides, schema steps or row fields grow by the new ones; those that
  read the trace get the entry of the stored transaction. The rule "a merchant name in a filter cannot exist yet", which
  this task replaces, now holds for tags only.
- **Documentation**: the overviews of three packages, the guides of `list_transactions`, `classify_transactions`,
  `manage_categories` and `manage_templates`, `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md`, and the number of tools in `Dockerfile`,
  `docker-compose.yml` and `ci.yml` (comments only).
- **Unchanged**: the fetch and compare, the source port, the LINE cache, the change log, the way into `checked`, the
  legacy `categories` table, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/191
- **Decisions this task implements:** Merchant-first, Merchant record, Internal transfer by merchant, Checked-is-final, Acknowledge to check (an automatic category counts at once) ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
