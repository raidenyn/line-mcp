## ADDED Requirements

### Requirement: Demanded refresh decides the failure class
When LINE rejects a message fetch by demanding a token refresh (nested code 119), the failure SHALL be classified by that refresh: `unavailable` when it fails with HTTP 5xx, 429, code 10202, a network failure or an answer without a usable token, and `session_expired` when LINE refuses it in any other way, because only a new login helps.

#### Scenario: Demanded refresh refused
- **WHEN** LINE rejects a message fetch with nested code 119 and refuses the refresh with HTTP 400
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `session_expired`

#### Scenario: Demanded refresh fails for a moment
- **WHEN** LINE rejects a message fetch with nested code 119 and answers the refresh with HTTP 500
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

## MODIFIED Requirements

### Requirement: Transient failures are unavailable
A network failure, an abort, an HTTP 5xx or 429, any other non-2xx answer except 401 or a demanded refresh, a LINE business error and any other unexpected failure SHALL be classified as `unavailable`. A 401 after a token refresh failing in the same read with HTTP 5xx, 429, code 10202 or an answer without a usable token SHALL also be `unavailable`. The refresh outcome SHALL be attributed per read, so an overlapping read cannot change another read's classification.

#### Scenario: Network failure
- **WHEN** the LINE endpoint cannot be reached (the connection is refused)
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

#### Scenario: Server failure
- **WHEN** LINE answers a message fetch with HTTP 500
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

#### Scenario: LINE business error
- **WHEN** LINE answers with HTTP 200 and a non-zero `code` envelope
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

#### Scenario: Refresh outage then stale token
- **WHEN** the token refresh answers HTTP 500 and the message fetch then answers HTTP 401
- **THEN** the range fetch resolves to `{ ok: false }` with `error.kind` `unavailable`

#### Scenario: Overlapping reads with different refresh outcomes
- **WHEN** one read joins a refresh that answers HTTP 500 and gets HTTP 401, while a later read on the same client refreshes successfully
- **THEN** the first read still reports `unavailable`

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

### Requirement: Existing reads unchanged
The existing `getMessages`, `getMessagesInRange`, `withMessageCache` and login behaviour SHALL remain unchanged, and the errors they throw SHALL keep their message text. Token refresh follows `line-session-refresh`; a call that fails because LINE refuses a demanded refresh SHALL throw `LINE session expired; log in again`.

#### Scenario: Existing suites
- **WHEN** the existing unit, smoke and packed-artifact suites run
- **THEN** they pass, with changes only where they described the token refresh

#### Scenario: Demanded refresh refused on an existing read
- **WHEN** LINE demands a refresh during `getMessages` and refuses it
- **THEN** the call rejects with the message `LINE session expired; log in again`
