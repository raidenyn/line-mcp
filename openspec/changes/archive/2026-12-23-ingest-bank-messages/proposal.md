## Why

The bank server rebuilds every transaction from raw messages on each call, so a transaction has no identity and no
decision can attach to it. The ledger from #132 knows the owner's sources but stores no messages yet. This change
stores each bank message once and turns it into one transaction with its own id. It comes now because the source port
and the core of the data model are the hardest parts of the expense ledger to change later, and every remaining M1 task
builds on them.

## What Changes

- **Source port (new).** An interface inside the ledger with two members: `catchUp` fetches new messages from the
  source, `read` returns the stored ones. Its LINE adapter lives outside `ledger/`.
- **Refresh (new).** One function that, for an owner and a set of sources, fetches, compares the cached messages with
  the ledger's record, writes everything in one database transaction, and returns per source the last successful
  catch-up and any error. Messages seen before are left alone, except those whose template failed
  to run: they are recorded with a marker, and a few are tried again on each refresh. A source whose fetch fails is still compared with what
  the cache holds and does not stop the others.
- **Tables `messages`, `transactions` and `changes` (new)**, as schema step 2. A transaction holds its facts, its
  position in the owner's ingest order and the time it was first seen. Its state, category and mark columns exist now;
  this change writes only the state `unidentified`.
- **`ledger_status`**
  - From: reports settings and sources from stored data; `last_caught_up_at` is always `null`.
  - To: refreshes the owner's sources first, then reports per source the last successful catch-up and two counts, the
    open transactions and those that need review.
  - Reason: this is the first tool that proves the port and the stored transactions.
  - Impact: additive in the answer. The call now reaches LINE and takes as long as the fetch. When LINE cannot be read
    it still answers, from the stored ledger.

Not in this change: changed or vanished messages, the deadline and the stored error of a failed catch-up, the hourly
timer, a re-request of a time range, base amounts, and any tool that lists transactions. Each has its own task.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the source port, the refresh, stored messages and transactions, their facts,
  and the counts of `ledger_status`; changes the source attributes (a last catch-up can now be set) and the schema
  steps (step 2). A refresh does not raise a source's `revision`.

## Impact

- **`packages/bank-mcp`**: `src/ledger/` (schema step 2, store, port, refresh, facts), a LINE adapter in `src/`,
  `ledger_status`, the tool dependencies, and a template-match function split out of `transaction-parser.ts` with no
  change to its results.
- **`packages/line-mcp`**: the return type of the request-client factory names the typed range read its client already has.
- **`packages/server`**: builds the source port per signed-in owner; its wrapper of that factory names the same type.
- **Tests**: the shared fixtures that build the bank tool dependencies (`packages/server/src/test-support.ts` among them) supply a source port; a new chat in the LINE mock, a new smoke scenario, and new pinned route counts in the composed one.
- **Documentation**: the `ledger_status` guide, the date forms in the `manage_templates` guide, the setup flow in the `manage_accounts` guide, both overviews, `README.md` and `docs/ARCHITECTURE.md`.
- **Unchanged**: the LINE cache schema, the legacy `categories` table, the five older bank tools, the messenger tools, and the dependencies.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/133
- **Decisions this task implements:** Source port, Ledger data model, Checked-is-final, Publish-whole, Transaction-level consistency, Cache-untouched, Import boundary, Templates stay shared ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Source port](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#source-port) (identity frozen, further members provisional), produced. [Ledger data model](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#ledger-data-model) (frozen once M1 ships), produced in part. [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
