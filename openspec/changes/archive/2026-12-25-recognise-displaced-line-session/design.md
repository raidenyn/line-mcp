## Context

Every answer of LINE's API passes `LineClient.sendRequest` in `packages/line-client/src/client.ts`; image downloads do not, and they are not logged. A non-2xx answer becomes a `LineHttpError` that keeps LINE's code and nested code, but the log shows the HTTP status only. An HTTP 200 envelope with a non-zero code becomes a `LineApiError` and is not logged. `classifyLineReadError` maps both kinds: HTTP 401 is `session_expired`, everything else with a code is `unavailable`. The ledger's timer stores the result as the source's `last_error`.

LINE's own extension signs its user out on nested Talk codes 1, 7 and 8 (see `brainstorm.md`). What LINE really sends to a displaced session is not known.

## Goals / Non-Goals

**Goals:** see LINE's numbers in the server's error output; observe the timer fetches of the day and one displacement; map the observed answer; record both results.

**Non-Goals:** mapping codes that were not seen; a change of the interval; retries; a change to the errors that the messenger tools throw.

## Decisions

### D1. One log line for each failed answer of LINE's API

`sendRequest` writes, for a non-2xx answer and for an HTTP 200 envelope with a non-zero code:

```text
[LINE] HTTP <status> on <path>[: code <code>[, nested code <nested>]]
```

`code` and `nested` appear only when they are safe integers. A code that is not one leaves the line at `[LINE] HTTP <status> on <path>`. The path is one of the client's own constants. The message, the reason text and the headers of the answer are never written. The token refresh uses `sendRequest` too, so its numbers appear on the line with `/api/auth/tokenRefresh`, just before the existing `Token refresh failed: status <n>`, which stays as it is.

### D2. The live run is isolated from the repository

Folder `/home/dev/repos/line-mcp-live-check-236`, mode 0700, with:

- `app/`: `git archive` of the commit that holds D1, installed and built there, so a rebuild in the worktree cannot change the running server.
- `live/`: the new data root.
- `call.mjs`: calls one MCP tool with the live token, for the end-to-end test.
- `live.log` (called `server.log` below): the server's error output, each line with a UTC time.
- `observe.mjs`: the sign-in and the recorder. It signs in through the server's OAuth routes, keeps the MCP tokens in a file of mode 0600 and renews them. At an interval that is an argument (10 minutes in the live run) it calls `manage_accounts` `list_sources` and appends the time, `last_caught_up_at` and the code, message and time of `last_error` to `record.jsonl`. It writes no chat id, label or name.

The server and the recorder run as transient user services (`systemd-run --user`), without `LINE_API_BASE_URL` and `BANK_REFRESH_INTERVAL_MS`. T3 runs each agent in a systemd scope and may stop everything in it when the thread is idle, `setsid` or not; a user service is outside that scope. The services do not restart by themselves, so a stop is seen. Before the owner is involved, the same scripts run once against the LINE mock, with a refresh interval of one minute and a recorder interval of ten seconds, so that every fetch is seen. The rehearsal has a data root of its own, `rehearsal/`, deleted before the live start: a mock account left in `live/` would be fetched from the real LINE every hour.

### D3. What counts as a timer fetch

The setup (sign-in, `list_chats` to find the chat, `add_source`, and `ledger_status` until the first catch-up has succeeded) comes first and reads LINE. The record starts when it is done and ends just before the displacement of D4. The task asks for 24 hours. The owner first shortened that to 12 and then ended the wait on 2026-12-25, because the end-to-end test of the whole feature runs on the same server that day. So the record shows as many timer fetches as the day gives, at least two, and is never reported as 24 or 12 hours.

The tools of the end-to-end test fetch too. A fetch belongs to the timer when its time is a whole number of hours, at least one, after the last server start, give or take one minute. Its time is the stored one: each fetch moves either `last_caught_up_at` or `last_error.at`. A tick with a tool call within one minute of it is not counted, because the fetch could be the tool's. Every other fetch is listed as `other` and is no evidence for the hourly fetch, though a refused catch-up of it stops the run like one of the timer. A tool call within the recorder interval of a tick can hide the timer's fetch, which is then not counted; nothing is made up for it.

A later fetch can replace a failure before the recorder reads it. So the summary also lists every `catch-up failed` line of the log that no reading shows, and every `[LINE] HTTP` and `[LINE] Token` line of the period, also those of tools that do not go through the catch-up. An unrecorded failure with such a line beside it, or with `session_expired`, fails the summary, until it was looked at, found to be no refusal, and its time put into `live-state/judged.json`, a list of the printed times; `evidence.md` names it with the reason. Another one is an unrecorded local failure and is only named.

- **Accepted:** `last_caught_up_at` moved. A `[LINE] HTTP` line of the same minute (a refresh that LINE demanded, a refused early refresh) is named in the record and does not change the class.
- **Refused by LINE:** `last_error` moved and its message is `LINE session expired; log in again`, `LINE unavailable: token refresh failed`, `LINE unavailable: HTTP <n>`, `LINE unavailable: LINE error` with or without a number, or `LINE unavailable: unexpected error` (an answer that cannot be read). The recorder stops the server at once, and the owner is asked with the numbers. The interval is not changed.
- **Local failure, not counted:** `last_error` moved with any other message, such as `LINE unavailable: network error`, `aborted` or `history walk truncated`. It is named in the record. After two in a row, find the cause before going on.

A restart of the server does not start the record again, but the timer starts again with it, and the record names it. The messenger's daily sync runs 24 hours after the start of the server; it does not move `last_caught_up_at`, and its lines are named in the record as the sync's.

Before the displacement the recorder is stopped first, so that the displaced session's refusal does not enter the record and nothing stops the server any more. Then one `ledger_status` call shows that the session still works.

### D4. The displacement

The owner signs in to the same account elsewhere, first with LINE's Chrome extension, because the server presents itself as that client. One `ledger_status` call follows, at least five minutes away from a tick of the timer and of the daily sync, so that no other read runs beside it. The lines that `server.log` gets between the start and the end of that call are its sequence of answers: the HTTP status, code and nested code of the read, of the refresh when there is a line with `/api/auth/tokenRefresh` or `Token refresh`, and of a repeated read. Without such a line the record says that no refresh was sent. When the call returns before LINE answered (`LINE did not answer in time; ask again later`), wait until a single `list_sources` call shows another `last_error` or a moved `last_caught_up_at`, and take the lines up to then. The error of `ledger_status` is recorded as code and message. When a tick came between the sign-in and the call, its answers are recorded separately, as the first read after the displacement.

If the read still succeeds, the session was not displaced: record that and ask the owner to sign in with LINE for desktop, then through a second server on a data root of its own. If no sign-in displaces it, ask the owner.

### D5. The mapping follows from the answer

The rule looks at the error that the read ends with, after any refresh and repeat. The first row that fits decides:

| What was seen | Mapping |
|---|---|
| `ledger_status` reported `line_session_expired` | none needed |
| It reported `unavailable`, and the last answer to a Talk call has nested code 1, 7 or 8 and not HTTP 401 | the exact pair of LINE code and nested code becomes `session_expired` |
| It reported `unavailable`, and the last answer to a Talk call has LINE code 10004 (`REQUEST_NEED_LOGIN`) or 10201 (`AUTH_INVALID_REQUEST`) without a nested code, and not HTTP 401 | that code without a nested code becomes `session_expired` |
| anything else, an answer with HTTP 401 that was reported as `unavailable` included | ask the owner with the numbers; map nothing before the answer |

A pair that the owner approves in the last row is handled like rows 2 and 3 when its status is not 401 and no scenario or fixed test row says that it stays `unavailable`. In every other case, also when the owner approves none, stop before task 3.1 and revise this rule, the delta spec, the test rows and the report on the acceptance criterion first.

Codes 1, 7 and 8 are those on which LINE's own extension signs its user out; 10004 and 10201 name a missing or refused login. Every other code (for example 20 `INTERNAL_ERROR`, 101 `SERVER_BUSY`, 115 `SHOULD_RETRY`) can also come during an outage, when "sign in again" would be wrong.

The mapping is a constant list of `{ code, nestedCode }` pairs in `client.ts`, checked in `classifyLineReadError` for `LineHttpError` and `LineApiError` alike. HTTP 401 is decided first, by today's rule, a refresh that failed for a moment included; the list is for every other status. Only the pair that was seen is in the list. When no mapping is needed the list is not added.

The message is the existing `LINE session expired; log in again`. `ledger_status` turns `session_expired` into `line_session_expired` already; `sample_messages` uses the same classifier. The errors that the messenger tools throw do not change.

### D6. The mock plays the answer back

A new rejection kind `displaced_session` holds the observed answer of a Talk call and, when a refused refresh was seen, a separate observed answer of the token refresh, each with HTTP status, code and nested code. A control call `POST /__mock/displace` makes the mock give these answers to every signed Talk call and to the refresh until the next `configure`. The Talk answer is the last one that was seen. When no refresh was seen, or it succeeded, the refresh is answered as before. `tests/smoke/displaced-session.test.ts` starts the composed server, sees a healthy source, displaces the session and expects `line_session_expired` from `ledger_status`.

### D7. The documents

- RFC, Amendments: one clarification with the date, the period of the record and that the owner ended it before the 24 hours of the task, the number of timer fetches, their result, the numbers of the displaced session and what `ledger_status` reported. No decision or contract changes. The owner approves it in the review of the pull request, so the pull request is not merged before that approval.
- `specs/LINE_Chrome_API_Specification.md` section 4.1: the answer to a displaced session, with the date.
- `docs/ARCHITECTURE.md`, "Typed range read": the sentence that displaced-session codes are not verified is replaced.
- The delta spec of `line-message-read` gets the numbers. The delta spec of `line-session-refresh` covers the log only and needs none.

## Risks / Trade-offs

- [The sign-in ends another session of the owner's account] → the owner is told before they scan the code and picks the time.
- [The machine or the container restarts during the record] → the data root is on a disk volume; start the services again and name it.
- [A few fetches do not prove a day] → every record gives the number and the period, and says that a limit which shows only over a longer time would not be seen.
- [A wrong pair would send the owner to sign in during an outage] → only an exact pair that names a lost session; for any other the owner is asked.
- [Real tokens in the data root] → mode 0700, outside every repository, deleted at the end; the owner can also end the session in the LINE app.
- [The displaced answer differs by the kind of sign-in] → the record names the kind that was used; other kinds stay unverified.

## Migration Plan

None: no stored format changes, and a merge releases nothing.

## Open Questions

None beyond the two live results, which D3 to D5 handle.
