## Why

The bank tools already answer from the stored ledger when LINE cannot be read, but they do not say so, and they wait for
LINE without a limit. An owner can read a list as complete when it is not. The RFC replaced the coverage design with a
simpler promise: a stored transaction is confirmed, and a failed fetch is shown. This change delivers that promise. It
comes now because it settles how long a tool call waits for LINE before more tasks add work to a refresh.

## What Changes

- **A failed catch-up is remembered.** `last_error` of a source, always `null` until now, holds the code, message and time
  of the latest failure and is cleared by the next successful catch-up. `ledger_status` and `manage_accounts` show it.
- **`list_transactions` says when it may be incomplete.** Per affected source an `incomplete` entry with the LINE error,
  the last successful catch-up and a sentence for the owner. Without a failure the field is absent.
- **Waiting for LINE**
  - From: a tool call waits until LINE has answered for every source.
  - To: it waits at most 15 seconds in all, then answers from the stored ledger. The fetch goes on, later calls share it,
    and its result is stored when it ends.
  - Impact: additive. The first call for a long chat can now answer before the history is stored; the entry says so.
- **Hourly refresh.** The composed server refreshes every registered source each hour without a tool call. The setting
  `BANK_REFRESH_INTERVAL_MS` changes the interval.
- **Stop.** The server ends running fetches and closes the databases only after every refresh has settled.

Not in this change: the re-request of a time range, a proof that a period is complete, warnings on tools that return no
transactions, any change to the `line-mcp` sync loop.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the last fetch error, one fetch per source, the deadline of a tool call, the
  `incomplete` entry, the timed refresh and stopping during a refresh; the source attributes, the source port, the transaction
  list, the status answer and the private log change to match.

## Impact

- **`packages/bank-mcp`**: `ledger/refresh.ts` (the refresher), the store, the source port and its LINE adapter, the two
  tools that refresh, the tool dependencies.
- **`packages/server`**: wiring, the setting, the stop order.
- **Tests**: a refresher suite with a controllable clock, server timer and stop tests, a smoke scenario with an outage and an import.
- **Documentation**: three tool guides, both overviews, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the database schema, the LINE cache, `line-client`, `line-mcp`, the dependencies.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/135
- **Decisions this task implements:** Transaction-level consistency, Cache-untouched, Tool envelope, Source port ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Source port](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#source-port) (identity frozen), consumed. [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
  - [Open questions](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#open-questions): "Hourly fetch assumed safe for LINE" is an accepted assumption that M1 checks; see the closing task.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
