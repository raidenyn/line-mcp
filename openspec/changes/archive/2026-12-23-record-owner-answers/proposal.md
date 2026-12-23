## Why

The ledger stores transactions and the owner has categories, but nothing connects the two: every transaction stays
`unidentified`, the "needs review" list only grows, and a card-bill payment counts as spending. The owner's answer is the
only way into the state `checked`, which every later task of M2 must respect, and the call that stores it is the one they extend.

## What Changes

- **New tool `classify_transactions`** with `answers`: any number of transactions in one call, each with a category, the
  refunded mark or both. All answers are stored or none. It takes `idempotency_key` and `expected_revision`, fetches
  nothing, and gives the numbers checked, changed and still open and the new classification revision.
- **State `checked`**: an answered transaction is checked and leaves the "needs review" list. No later message, template or
  restart changes its classification, and nothing makes it open again. Another answer changes it, for one checked transaction per call.
- **Classification revision**: one integer per owner, raised by each call that changed something, returned by
  `list_transactions` and `classify_transactions`.
- **Field `counts_in_totals`**
  - From: false for a reversal, a refunded transaction and a marked duplicate.
  - To: also false for a transaction in the built-in category "internal transfer".
- **Rows of `list_transactions`** get `refunded`; `category` can now be other than `null`.
- **Classification trace**: a new table with one entry each time an answer is set or changed. No tool shows it.

Not in this change, and refused as unknown arguments until their tasks: `tags`, `acknowledge`, `corrections`,
`duplicates`. Also not: categories applied automatically, partial or detected refunds, splits, an undo history, changed facts.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the owner's answers, the refused calls, changed answers, the state `checked`,
  the classification revision and the trace; the tool envelope, the setup, the idempotent writes, the revisions, the schema
  steps, the tools of the composed server, the transaction list and row, the totals filter and the number of guides change accordingly.

## Impact

- **`packages/bank-mcp`**: new modules `src/ledger/answers.ts` and `src/tools/classify-transactions.ts`; schema step 9
  (column `ledger_owners.classification_revision`, an additive field as the RFC's Contracts section allows, and table
  `ledger_classification_trace`); the store, the totals condition,
  `list_transactions`; the guide of the new tool.
- **Existing tests**: those that list or count the tools and guides of the composed server get the new one; the exact
  answer and row of `list_transactions` and the step lists of `ledger-store.test.ts` grow. No rule they state is replaced.
- **Documentation**: the overviews of three packages, the guides of `list_transactions` and `manage_categories`,
  `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md`, and the number of tools in `Dockerfile`, `docker-compose.yml` and `ci.yml` (comments only).
- **Unchanged**: the refresh, the source port, the LINE cache, the change log, the legacy `categories` table, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M2 Classification, tags and review
- **Task:** https://github.com/raidenyn/line-mcp/issues/190
- **Decisions this task implements:** Checked-is-final (classification), Manual refund mark, Internal-transfer-shape, Bulk confirm (answers), Splits postponed, Undo postponed ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended by tables or used columns only; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional until M3 is tested on real data), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `expense-ledger`. No task picks another name.
  - Every row and lookup is owner-scoped; another owner's id or name is `not_found` ([Cross-cutting concerns](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#cross-cutting-concerns)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.

