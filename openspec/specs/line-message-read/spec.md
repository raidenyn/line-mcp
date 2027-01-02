# line-message-read Specification

## Purpose

Reading a LINE chat's message history through `@raidenyn/line-client`: fetch failures are returned as a typed `session_expired` or `unavailable` error instead of thrown, and an exact time range can be fetched from LINE into the message cache whatever the cache already holds.

## Requirements

### Requirement: Typed message-fetch failure
`@raidenyn/line-client` SHALL export a typed failure `LineReadError` with a `kind` of exactly `session_expired` or `unavailable`, a fixed human-readable `message`, and, when an underlying failure value exists, that value as a non-enumerable `cause` that is not serialized with the result. The range fetch SHALL report every LINE, authentication, network or abort failure as `{ ok: false, error }` and SHALL NOT reject for them.

#### Scenario: Failure is a value
- **WHEN** a range fetch fails for any LINE, authentication, network or abort reason
- **THEN** the call resolves to `{ ok: false, error }` whose `error.kind` is `session_expired` or `unavailable`

### Requirement: Failure messages carry no secrets
The `message` of a `LineReadError` SHALL be chosen from fixed texts, with only runtime-validated integer status or code numbers inserted, and SHALL NOT include text taken from the underlying failure. Classifying any value SHALL NOT throw, even when inspecting it throws.

#### Scenario: Token-bearing failure
- **WHEN** the underlying failure's message contains an access token
- **THEN** the `LineReadError.message` does not contain it

#### Scenario: Malformed business error
- **WHEN** LINE answers a range fetch with HTTP 200 and a non-numeric `code` such as a token string
- **THEN** the result is `unavailable`, and neither `message` nor `JSON.stringify` of the result contains that string

#### Scenario: Value that throws on inspection
- **WHEN** the failure value is a proxy whose property access throws
- **THEN** classification returns `unavailable` without throwing

### Requirement: Session failures are session_expired
An HTTP 401 from LINE (except after a momentary refresh failure, which "Transient failures are unavailable" covers), missing authentication, a login still in progress, and a failed login (whatever its cause: a failed login leaves no session, so only a new login helps) SHALL be classified as `session_expired`. The range fetch SHALL NOT wait for a login in progress and SHALL send no history request in that case.

#### Scenario: Authentication failure from LINE
- **WHEN** the LINE mock answers a message fetch with HTTP 401 for the access token in use
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `session_expired`

#### Scenario: Refresh rejected but history served
- **WHEN** the token refresh answers HTTP 401 and LINE then serves the history with the current access token
- **THEN** the range fetch resolves to `{ ok: true }` (refresh is best-effort)

#### Scenario: Not authenticated
- **WHEN** the client has no authentication data and a range fetch is made
- **THEN** it resolves to `{ ok: false }` with `error.kind` `session_expired`

#### Scenario: Login in progress
- **WHEN** a login is waiting for its PIN (after a certificate rejection) and a range fetch is made
- **THEN** it resolves to `{ ok: false }` with `error.kind` `session_expired` without waiting and without a history request

#### Scenario: Login failed on a server error
- **WHEN** the background login failed with HTTP 500 (so no session is left) and a range fetch is made
- **THEN** it resolves to `{ ok: false }` with `error.kind` `session_expired`

### Requirement: Transient failures are unavailable
Every failure that no other requirement classifies as `session_expired` SHALL be `unavailable`, such as a network failure, an abort, a passed time limit, broken signing, an answer with 5xx or 429, or a LINE business error. A 401 after a token refresh failing in the same read with HTTP 5xx, 429, code 10202 or an answer without a usable token SHALL also be `unavailable`. The refresh outcome SHALL be attributed per read, so an overlapping read cannot change another read's classification.

#### Scenario: Network failure
- **WHEN** the LINE endpoint cannot be reached (the connection is refused)
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

#### Scenario: Server failure
- **WHEN** LINE answers a message fetch with HTTP 500
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

#### Scenario: LINE business error
- **WHEN** LINE answers with HTTP 200 and a non-zero `code` envelope that is not the recorded answer to a displaced session
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

#### Scenario: Refresh outage then stale token
- **WHEN** the token refresh answers HTTP 500 and the message fetch then answers HTTP 401
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

#### Scenario: Overlapping reads with different refresh outcomes
- **WHEN** the refresh of one read answers HTTP 500 and that read gets HTTP 401, while another read on the same client waits for its turn and then refreshes successfully
- **THEN** the first read reports `unavailable` and the other one succeeds

#### Scenario: No answer in time
- **WHEN** LINE does not answer a message fetch within its time limit
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable` and message `LINE unavailable: no answer in time`

#### Scenario: Signing no longer works
- **WHEN** the signing sandbox is broken and a range fetch is made
- **THEN** it resolves to `{ ok: false }` with `error.kind` `unavailable` and a message that asks for a restart of the server

### Requirement: Exact range fetch
`LineReadClient.getMessagesBetween(chatMid, sinceMs, untilMs, options?)` (on the client returned by `createLineClient`) SHALL return every message received from LINE during the walk whose creation time is within `[sinceMs, untilMs]` inclusive, with sender names resolved, and no message outside it. A failure on any page or during sender-name resolution SHALL fail the whole call.

#### Scenario: Range inside a long history
- **WHEN** a range is requested whose start lies further back than one page of history
- **THEN** exactly the messages inside the range are returned

#### Scenario: Later page fails
- **WHEN** the first page succeeds and a previous-page request fails
- **THEN** the call resolves to `{ ok: false }` and no messages are returned

### Requirement: Range coverage is reported
The range fetch SHALL report `coverage` as `complete` if and only if the walk received a message created before `sinceMs`. Otherwise it SHALL report `truncated` when the walk hit a safety stop, and `history_end` when LINE served nothing older. `oldestReachedMs` SHALL be the creation time of the oldest message received, or `null` when none was received.

#### Scenario: Walk passes the start of the range
- **WHEN** the walk receives a message older than `sinceMs`
- **THEN** `coverage` is `complete`

#### Scenario: Range reaching before the start of history
- **WHEN** the requested `sinceMs` is older than the chat's oldest message and the walk reaches that message without a safety stop (its last page is empty, holds only the boundary message, or is short with new, older messages)
- **THEN** the messages from the oldest message up to `untilMs` are returned, `coverage` is `history_end` and `oldestReachedMs` is the oldest message's creation time

#### Scenario: Progress-guard stop keeps received messages
- **WHEN** a previous page returns fresh messages none of which is strictly older than the current oldest (for example all with the same creation time)
- **THEN** those of them inside `[sinceMs, untilMs]` are included, no further page is requested, and `coverage` is `truncated`

#### Scenario: Safety stops are truncated
- **WHEN**, before receiving a message older than `sinceMs`, the walk stops on its progress guard, on a previous page that only replays already-received messages (full or short, other than a page holding only the boundary message), or on its iteration cap while the last page was full and advancing
- **THEN** `coverage` is `truncated`

#### Scenario: End of served history
- **WHEN**, before receiving a message older than `sinceMs`, the last page is empty, holds only the boundary message, or is shorter than the page size with new, older messages
- **THEN** `coverage` is `history_end`

#### Scenario: Replayed full page
- **WHEN** a previous page is full but contains only messages already received
- **THEN** `coverage` is `truncated`, not `history_end`

#### Scenario: Iteration cap
- **WHEN** the walk hits its iteration cap while the last page was full and advancing, so another request was needed, before receiving a message older than `sinceMs`
- **THEN** the received in-range messages are returned with `coverage` `truncated`

### Requirement: Invalid ranges are rejected
The range fetch SHALL reject with a `RangeError`, before any request to LINE, when either bound is not finite, `sinceMs` is negative, or `sinceMs` is greater than `untilMs`.

#### Scenario: Start after end
- **WHEN** `sinceMs` is greater than `untilMs`
- **THEN** the call rejects with a `RangeError` and no request is sent to LINE

### Requirement: Range fetch into the cache
`fetchMessageRange(client, cache, ownerMid, chatMid, { sinceMs, untilMs, signal? })` SHALL fetch the range with `getMessagesBetween` regardless of the newest message already in the cache, SHALL store the fetched messages with `MessageCache.upsertMessages` for `(ownerMid, chatMid)`, and SHALL return the same result. On a failure it SHALL return the failure and SHALL NOT write to the cache.

#### Scenario: Older range below newer cached messages
- **WHEN** the cache for a chat already holds messages newer than the requested range and that range is fetched
- **THEN** the messages of the range are returned and are in the cache afterwards

#### Scenario: Failure leaves the cache untouched
- **WHEN** the fetch fails with `session_expired` or `unavailable`
- **THEN** the failure is returned and `upsertMessages` is not called

### Requirement: Cancelled fetches write nothing
When the caller's `signal` is aborted before the range fetch returns, the call SHALL settle promptly with `unavailable` and message `LINE unavailable: aborted`, whatever the abort reason and whatever other failure occurred. It SHALL issue no further LINE request except a token refresh already begun, and `fetchMessageRange` SHALL NOT write to the cache, even if LINE already answered. This SHALL hold during signing, body reads, page and contact requests, and token-refresh waits.

#### Scenario: Abort after LINE answered
- **WHEN** the signal is aborted after `getMessagesBetween` resolved successfully but before the write
- **THEN** the result is `unavailable` and `upsertMessages` is not called

#### Scenario: Abort while signing is blocked
- **WHEN** the signal is aborted while the request signer has not resolved, and the signer resolves afterwards
- **THEN** `getMessagesBetween` resolves to `unavailable` with message `LINE unavailable: aborted` without waiting for the signer, and no request is sent

#### Scenario: Abort wins over a concurrent failure
- **WHEN** the signal is aborted with a custom reason while a 401 response body is being read
- **THEN** the result is `LINE unavailable: aborted`, not `session_expired`

#### Scenario: Abort during a shared refresh
- **WHEN** the signal is aborted after the token refresh began, its signing included
- **THEN** the call settles at once, the refresh finishes for other calls that wait for it, and no history request is sent

### Requirement: Truncated walks can be refused before writing
When `fetchMessageRange` is called with `rejectTruncated: true` and the walk's coverage is `truncated`, it SHALL return `unavailable` with message `LINE unavailable: history walk truncated` and SHALL NOT write to the cache. Without the flag, a truncated result SHALL be written and returned unchanged.

#### Scenario: Live catch-up refuses a truncated walk
- **WHEN** `rejectTruncated` is true and `getMessagesBetween` returns `coverage` `truncated`
- **THEN** the result is `unavailable` and `upsertMessages` is not called

### Requirement: Existing reads unchanged
The existing `getMessages`, `getMessagesInRange` and `withMessageCache` SHALL remain unchanged, and the errors they throw SHALL keep their message text. The order of requests, their time limits, the token refresh and the installation of a login follow `line-session-refresh`, and the steps that a user sees of a login SHALL remain unchanged; a call that fails because LINE refuses a demanded refresh SHALL throw `LINE session expired; log in again`.

#### Scenario: Existing suites
- **WHEN** the existing unit, smoke and packed-artifact suites run
- **THEN** they pass, with changes only where they described the token refresh or what the queue of an account replaces

#### Scenario: Demanded refresh refused on an existing read
- **WHEN** LINE demands a refresh during `getMessages` and refuses it
- **THEN** the call rejects with the message `LINE session expired; log in again`

### Requirement: Demanded refresh decides the failure class
When LINE rejects a message fetch by demanding a token refresh (nested code 119), the failure SHALL be classified by that refresh: `unavailable` when it fails with HTTP 5xx, 429, code 10202, a network failure or an answer without a usable token, and `session_expired` when LINE refuses it in any other way, because only a new login helps.

#### Scenario: Demanded refresh refused
- **WHEN** LINE rejects a message fetch with nested code 119 and refuses the refresh with HTTP 400
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `session_expired`

#### Scenario: Demanded refresh fails for a moment
- **WHEN** LINE rejects a message fetch with nested code 119 and answers the refresh with HTTP 500
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

### Requirement: Failed LINE answers are logged with their codes
For every non-2xx answer of LINE's API, and for every 2xx answer of it whose envelope has a non-zero code, the client SHALL write one line to its error output with the HTTP status and the path of the request. The line SHALL also have LINE's code when it is a safe integer, and with it the nested code when that is one too. The line SHALL NOT contain any text, header, token or account id of the answer or the request. A failed image download is not covered.

#### Scenario: Business error with a non-2xx status
- **WHEN** LINE answers a read with HTTP 400 and `{ "code": 10051, "message": "RESPONSE_ERROR", "data": { "code": 8 } }`
- **THEN** the error output has the line `[LINE] HTTP 400 on <path>: code 10051, nested code 8` without the message

#### Scenario: Business error with HTTP 200
- **WHEN** LINE answers a read with HTTP 200 and `{ "code": 10051, "data": { "code": 8 } }`
- **THEN** the error output has the line `[LINE] HTTP 200 on <path>: code 10051, nested code 8`

#### Scenario: No nested code
- **WHEN** LINE answers with HTTP 401 and `{ "code": 10004, "message": "REQUEST_NEED_LOGIN" }`
- **THEN** the line ends with `: code 10004`

#### Scenario: No usable code
- **WHEN** LINE answers with HTTP 500 and a body that is not JSON, or with a `code` that is a string, whatever its nested code
- **THEN** the line is `[LINE] HTTP <status> on <path>` and contains nothing of the body

### Requirement: Displaced session is session_expired
A read SHALL be classified as `session_expired` when it ends with the answer that LINE gives to a session displaced by a sign-in to the same account elsewhere: code 10051 with nested code 8, with any HTTP status but 401. An HTTP 401 after a momentary refresh failure stays `unavailable`. Any other LINE code or nested code SHALL be classified as before.

#### Scenario: Owner signed in elsewhere
- **WHEN** the LINE mock answers a source's read with HTTP 400, code 10051 and nested code 8, the recorded answer to a displaced session
- **THEN** `ledger_status` reports `line_session_expired` as the `last_error` of that source

#### Scenario: Other business errors
- **WHEN** LINE answers a read with code 10051 and nested code 20, or with code 10051 and no nested code
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`
