# Evidence of the live check, 2026-12-25

Only times (UTC), counts and LINE's status and error codes. One LINE account of the owner, one bank chat, default refresh interval of one hour, the composed server on a data root of its own.

## The hourly fetch (task 2.2)

- Record: 02:50:53 to 06:20:56, one reading every 10 minutes.
- Server starts: 02:49:29, and 04:16:36 inside the record, for the build that also has pull request #244.

| Fetch | By | Result |
|---|---|---|
| 03:12:00 | tool call | accepted |
| 03:49:29 | timer | accepted |
| 04:16:40 | tool call | accepted |
| 04:23:52 | tool call | accepted |
| 05:16:37 | timer | accepted |
| 06:06:30 | tool call | accepted |
| 06:16:37 | timer | accepted |

- Totals: 7 accepted, of these 3 by the timer; 0 refused; 0 local failures; no failed answer of LINE in the period; no unrecorded failure. The daily sync did not run on its timer.
- Several tool calls between two readings show as one fetch, the last one.
- The first acceptance criterion is not met as written: it asks for 24 hours without a call of a tool that fetches. The owner ended the wait for an end-to-end test on the same server that day, and its tools fetched. A limit of LINE that shows only over a longer time would not be seen.

After the run: `last_error` null, `last_caught_up_at` moved to 06:22:03 (one `ledger_status`, 06:22:03 to 06:22:05, after the recorder was stopped).

## The displaced session (task 2.3)

- Kind of sign-in: LINE's Chrome extension, same account, some time before 07:48. The timer fetch of 07:16:37 was still accepted. No tick came between the owner's word and the call.
- One `ledger_status`, 07:48:29 to 07:48:30. Sequence of answers:
  1. `getRecentMessagesV2`: HTTP 400, code 10051, nested code 8.
  2. No refresh was sent, and the read was not repeated.
- `ledger_status` reported `last_error` with code `unavailable`, message `LINE unavailable: HTTP 400`.
- Other kinds of sign-in were not tried.

D5 row 2: the pair 10051 with nested code 8 becomes `session_expired`

## The mapped build (task 3.3)

The build with the mapping ran on the same data root, still displaced. LINE gave the same answer (HTTP 400, code 10051, nested code 8), and `ledger_status` (07:51:37 to 07:51:38) reported `line_session_expired`, message `LINE session expired; log in again`.

Mapped build: `ledger_status` reports `line_session_expired` for the displaced live session
