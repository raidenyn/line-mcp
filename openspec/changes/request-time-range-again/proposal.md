## Why

A stretch of bank history can be missing from the ledger: LINE served only a part, or the chat was read before the ledger
existed. Today nobody can ask for it again, because every fetch starts at the last catch-up. The RFC's answer to a silent
gap is to ask again for any time range. The owner must then see what turned up, also when it is older than the review start.

## What Changes

- **Re-request**: `manage_accounts` gains the action `request_range`. It fetches one source again from LINE, for whole days
  from `date_from` to `date_to` in the owner's timezone, and then runs the usual compare. The answer says how many messages
  LINE served and how many transactions they added, and whether LINE's history reaches back to the start.
- **Failure of a re-request**: only its own answer reports it, with the typed error. The source's last catch-up and last
  error do not change, and no later list carries `incomplete` because of it.
- **Long range**: the call waits at most 15 seconds and then answers `running`. The fetch goes on and stores its result;
  repeating the call takes the result, once, within ten minutes after it ended. No valid range is refused, but a fetch that
  takes more than ten minutes, or that LINE cuts short, is answered as `unavailable` and stores nothing. A live catch-up of the same source goes first.
- **Needs review**
  - From: open, dated on or after the source's `review_from`, not a marked duplicate.
  - To: the same, or made from a message that a re-request found, whatever its date. A transaction stored before the
    re-request is not affected.
  - Impact: the filter `needs_review`, the row field and the count of `ledger_status` follow the new rule together. No
    stored transaction changes, because none was found by a re-request before.
- **Source port**: gains its third member, `fetchRange`.

Not in this change: the live catch-up's warning, remembering a failed re-request, history that LINE no longer serves (the
owner imports an export), a resumable fetch.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: adds requirements for the re-request, its answer, a long one, its order with the catch-up, and
  messages found by it; the source port, the schema steps, the status counts, the review filter, the one fetch per source, the failure
  log and the stop change accordingly. The rules for the last catch-up time, the last fetch error, the latest result and the
  fetch deadline say "fetch" and are limited to the catch-up.

## Impact

- **`packages/bank-mcp`**: `ledger/source-port.ts`, `line-source-port.ts`, `ledger/refresh.ts`, `ledger/ledger-store.ts`,
  `ledger/filter-sql.ts`, `ledger/filter.ts` (a description), `tools/manage-accounts.ts`; schema step 6 (table `ledger_found_messages`).
- **Existing tests**: the lists of schema steps in `ledger-store.test.ts` pin the old number of steps and change with it.
- **Documentation**: the guides of `manage_accounts`, `ledger_status` and `list_transactions`, the overview guides of
  `packages/bank-mcp` and `packages/server`, `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: `line-client`, `line-mcp`, the LINE cache, the other tools, the dependencies.

Facts from the reconcile (paths and names) are in the Outcome section of `brainstorm.md`.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/139
- **Decisions this task implements:** Source port, Transaction-level consistency, Review start, Tool envelope ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Source port](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#source-port) (identity frozen, further members provisional), produced in part. [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
