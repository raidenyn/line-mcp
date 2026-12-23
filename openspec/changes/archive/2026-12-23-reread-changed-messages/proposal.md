## Why

The ledger reads each message once. When LINE later serves another text or time for it, the stored transaction stays wrong.
When a chat export was imported and LINE then serves the same message, the cache gives it a new id and the ledger stores
the payment twice, silently. This change completes the compare step. It comes now because the template tasks of M1 and the
corrections of M2 build on it, and because rows whose facts can change need a readable change log.

## What Changes

- **Changed message**
  - From: a recorded message is never read again, except after a failed read.
  - To: a message whose text or creation time changed is read again. An open transaction takes the new facts and the log
    gets `revised` with the old and new values. When no template reads the new text, the facts stay and the log gets `unreadable`.
  - Reason: facts come from the bank message.
  - Impact: stored facts of open transactions can change on a refresh; the id, the ingest order and the time first seen do not.
- **Message with a new id**
  - From: the fetched copy of an imported message becomes a second transaction.
  - To: when exactly one imported message was replaced by one fetched message with the same text in the same minute, the
    transaction keeps its id. In every other case of a new message next to a gone one with the same text and
    minute, all transactions stay and name each other as possible duplicates.
- **Gone message**: changes nothing, now stated as a requirement.
- **`list_transactions`** gains the row field `possible_duplicates`, the argument `include_changes`, and the filter
  `changed_since`, which was declared but refused.
- **Overlapping refreshes** of one owner compare one after the other.

Not in this change: reading messages again after a template change, proposed corrections for checked transactions, marking
a duplicate, and any handling of an export imported with the wrong timezone.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for changed, unreadable and gone messages, the id-change rule, possible duplicates,
  one compare per owner at a time, and the change log in the list; the schema steps, the ingest record, bounded retries,
  the transactions and their date, the row, the filter set and the cursor change accordingly.

## Impact

- **`packages/bank-mcp`**: a new module `src/ledger/compare.ts`; schema step 3 (two nullable columns and two indexes on
  `ledger_messages`); the refresh, the store, the filter and `list_transactions`.
- **Existing tests**: assertions that pin the old requirements change with them, and the pull request lists them: the
  schema step lists in `ledger-store.test.ts` (step 3; its failing test step gets another number), the refused
  `changed_since` in `filter.test.ts`, and the exact row in `list-transactions.test.ts` (a new field).
- **`packages/server`**: a new test that imports an export into the real cache and then fetches.
- **Documentation**: the guides of `list_transactions`, `ledger_status` and `manage_accounts`, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the LINE cache, the source port, the other tools, the dependencies.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/136
- **Decisions this task implements:** Duplicate-after-restore, Checked-is-final, Publish-whole, No report state, No wrong-timezone handling, Cache-untouched ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), consumed and extended additively. [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (provisional), the value "changed since" added.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
