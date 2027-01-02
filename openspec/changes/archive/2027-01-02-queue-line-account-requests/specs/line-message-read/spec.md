## MODIFIED Requirements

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

### Requirement: Existing reads unchanged
The existing `getMessages`, `getMessagesInRange` and `withMessageCache` SHALL remain unchanged, and the errors they throw SHALL keep their message text. The order of requests, their time limits, the token refresh and the installation of a login follow `line-session-refresh`, and the steps that a user sees of a login SHALL remain unchanged; a call that fails because LINE refuses a demanded refresh SHALL throw `LINE session expired; log in again`.

#### Scenario: Existing suites
- **WHEN** the existing unit, smoke and packed-artifact suites run
- **THEN** they pass, with changes only where they described the token refresh or what the queue of an account replaces

#### Scenario: Demanded refresh refused on an existing read
- **WHEN** LINE demands a refresh during `getMessages` and refuses it
- **THEN** the call rejects with the message `LINE session expired; log in again`
