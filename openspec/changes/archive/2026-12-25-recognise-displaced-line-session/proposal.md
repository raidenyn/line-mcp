## Why

Two assumptions about LINE were never checked: which answer a session gets after the owner signs in elsewhere, and that LINE accepts the ledger's fetch every hour. Only HTTP 401 is known to mean a lost session, so a displaced owner may be told "try later" when they have to sign in again. Both checks were deferred from M1 and are due before the M4 release.

## What Changes

**Log of a failed LINE answer**
- From: `[LINE] HTTP <status> on <path>`, and nothing when LINE answers HTTP 200 with an error code
- To: the same line with LINE's code and nested code, also for HTTP 200 with an error code
- Reason: the answer to a displaced session cannot be seen today
- Impact: non-breaking; integers only, no text of LINE, no token

**Displaced session**
- From: `unavailable`, unless LINE answers HTTP 401 or refuses a refresh it demanded
- To: `session_expired`, for the answer observed on the owner's account, when that answer names a lost session; `ledger_status` reports `line_session_expired`. An answer that can also come during an outage is not mapped: the owner is asked first
- Reason: only a new sign-in helps
- Impact: non-breaking; every other error is reported as before

**Knowledge**
- The fetches that the timer makes on the owner's account until the displacement show whether LINE accepts the hourly fetch. The task asks for 24 hours; the owner ended the wait on 2026-12-25 for an end-to-end test on the same server that day. The record gives the number that was seen, says that the 24-hour criterion is not met as written, and claims nothing about a full day.
- Both results go to the RFC's Amendments as a clarification, for the owner to approve in the pull request. LINE's answers go to `specs/LINE_Chrome_API_Specification.md`.

Not included: a change of the refresh interval, other LINE limits, a longer observation, live calls in CI, and the messenger's sync, sign-in and token refresh other than the mapping and the log.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `line-message-read`: a displaced session is `session_expired`; a failed LINE answer is logged with its codes.
- `line-session-refresh`: the log of a refused refresh names LINE's codes.

## Impact

- Code: `packages/line-client/src/client.ts` and its tests; error answers of `tests/support/mock-line-server/`; a new test under `tests/smoke/`.
- Documents: the RFC's Amendments, `specs/LINE_Chrome_API_Specification.md`, `docs/ARCHITECTURE.md`.
- No dependency, public API, storage or configuration change.
- The live run uses the owner's LINE account and may end another session of that account.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M4 Agent skills
- **Task:** https://github.com/raidenyn/line-mcp/issues/236
- **Decisions this task implements:** Transaction-level consistency, Source port, Single release ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Source port](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#source-port) (identity frozen, further members provisional), consumed; [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `line-message-read`, and `line-session-refresh` when the log of a token refresh changes. No new capability.
  - Server-agent scope: the server searches nothing, asks nothing and schedules nothing ([Server and agent](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#server-and-agent)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
