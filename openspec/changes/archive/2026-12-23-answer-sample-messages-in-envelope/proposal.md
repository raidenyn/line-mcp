## Why

`sample_messages` is the last bank tool that answers in free text. An agent has to parse lines and error sentences, and with
`since` one call can return the whole history of a chat in full text. This change gives it the envelope, the truncation rule
and the cursor of the other bank tools, so that M1 can close with every bank tool in one shape.

## What Changes

- **BREAKING: answer of `sample_messages`**
  - From: lines of `[time] text`, a sentence per suggestion, and a second text block with `preset_suggestions`.
  - To: a structured result `{ messages: [{ time, raw_text }], next_cursor, preset_suggestions }`.
  - Reason: Tool envelope of the RFC.
  - Impact: whoever parses the text. Nothing is released before the end of M4.
- **Bound**
  - From: with `since` every message from that date, whatever `count` is.
  - To: at most `count` messages (default 20, at most 50) in every answer; with `since` a new argument `cursor` returns the rest.
  - Impact: a call with `since` returns 20 messages unless it follows the cursor.
- **Text** is shortened to 500 characters by the shared rule. Preset suggestions still match the full text.
- **Errors** are typed: `invalid_argument` for a wrong argument (a day that does not exist and an unknown argument
  included), `line_session_expired` for a displaced session or missing credentials, `internal_error` with a reason for another
  failed read or a template that cannot be run.

- **Dates** follow ISO 8601 strictly: a time without an offset is read as UTC and not in the server's zone, and a bare year in `until` includes all of it (before, only 1 January). This corrects which messages such a call selects.

Unchanged: the purpose, the arguments, the read through the LINE cache, and the selection for a day or a time with an offset. The tool does not read
the ledger.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: the envelope requirement covers `sample_messages`; new requirements for its answer, its pages, its preset
  suggestions, its arguments and its failed reads.

## Impact

- **`packages/bank-mcp`**: `src/tools/sample-messages.ts`, `src/sample-messages.ts`, a new `src/line-read-failure.ts`, optional
  parameters of `parseLimit`, the guide of the tool and one line of the overview.
- **`packages/line-client`**: three more exports (`classifyLineReadError`, `LineHttpError`, `LineNotAuthenticatedError`).
- **`packages/line-mcp`**: a missing credential is thrown as `LineNotAuthenticatedError` with the same text; one guide line.
- **`tests/`**: the smoke scenario follows the cursor, with a new pinned LINE route count.
- **Documentation**: `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: the database, the cache, the other tools, the dependencies.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/143
- **Decisions this task implements:** Tool envelope ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
