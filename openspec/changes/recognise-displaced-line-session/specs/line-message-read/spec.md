## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Transient failures are unavailable
Every failure that no other requirement classifies as `session_expired` SHALL be `unavailable`: a network failure, an abort, a non-2xx answer such as 5xx or 429, a LINE business error and any unexpected failure. A 401 after a token refresh failing in the same read with HTTP 5xx, 429, code 10202 or an answer without a usable token SHALL also be `unavailable`. The refresh outcome SHALL be attributed per read, so an overlapping read cannot change another read's classification.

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
- **WHEN** one read joins a refresh that answers HTTP 500 and gets HTTP 401, while a later read on the same client refreshes successfully
- **THEN** the first read still reports `unavailable`
