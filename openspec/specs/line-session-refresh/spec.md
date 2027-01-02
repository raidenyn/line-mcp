# line-session-refresh Specification

## Purpose

Defines how the LINE client renews its access token, before expiry or when LINE demands it, so that a stored login keeps working without a new QR login for as long as LINE accepts its refresh token, and how a stored login is checked without renewing it.

## Requirements

### Requirement: Refresh request is authorized and signed
The LINE client SHALL send a token refresh with the current access token in `x-line-access` and with an `x-hmac` signature computed over that same token, the path and the body, also when that access token has expired. A token is close to expiry in the second half of its lifetime, at most 24 hours before it expires; when its issue time is unknown, 24 hours before it expires.

#### Scenario: Token close to expiry
- **WHEN** a request is made while the access token is close to expiry
- **THEN** the client first sends a refresh carrying `x-line-access` with the current access token and a valid `x-hmac`, and sends the request with the renewed token

#### Scenario: Token already expired
- **WHEN** a request is made after the access token has expired
- **THEN** the client sends the same authorized and signed refresh before the request

#### Scenario: Short-lived token
- **WHEN** a request is made with a new access token that lives 24 hours
- **THEN** no refresh is sent until 12 hours before it expires

### Requirement: Credentials change only after a valid refresh
The client SHALL read the new tokens from the `data` member of LINE's response envelope and SHALL change its credentials, and report them for storage, only when the new access token is a non-empty string and a returned refresh token is one too. When LINE returns no refresh token, the current one SHALL be kept.

#### Scenario: Enveloped success
- **WHEN** LINE answers a refresh with `{ "code": 0, "message": "OK", "data": { "accessToken", "refreshToken" } }`
- **THEN** both new tokens are used and reported for storage

#### Scenario: Success without a token
- **WHEN** LINE answers a refresh with HTTP 200 and no usable access token
- **THEN** the credentials stay unchanged and nothing is reported for storage

#### Scenario: Refresh refused
- **WHEN** LINE answers a refresh with a non-2xx status or a non-zero code
- **THEN** the credentials stay unchanged and the request is still sent with the current access token

### Requirement: Refresh demanded by LINE
When LINE rejects a Talk request of a completed login with nested code 119, the client SHALL renew the access token and repeat the request once. A second rejection SHALL be reported to the caller.

#### Scenario: Demand answered
- **WHEN** LINE rejects a request with nested code 119 although the access token is not close to expiry
- **THEN** the client refreshes, repeats the request with the renewed token and returns its result

#### Scenario: Demand repeated
- **WHEN** the repeated request is rejected with nested code 119 again
- **THEN** the call fails after exactly one refresh and two attempts

#### Scenario: Refresh refused after a demand
- **WHEN** LINE demands a refresh and then refuses it with a non-transient failure
- **THEN** the call fails as not authenticated

### Requirement: One refresh per token
Clients of the same LINE account SHALL share one refresh in progress, and a client that still holds the access token replaced by a finished refresh SHALL use the renewed tokens instead of sending the old refresh token again.

#### Scenario: Overlapping demands
- **WHEN** several requests of one client are rejected with nested code 119 at the same time
- **THEN** one refresh is sent and every request is repeated with the renewed token

#### Scenario: Late client
- **WHEN** a second client created with the old tokens needs a refresh after the first client finished one
- **THEN** it uses the renewed tokens and sends no refresh

### Requirement: Refresh outcome is logged
The client SHALL log each refresh that succeeds or that LINE refuses. For a refused refresh the log SHALL also name LINE's code and nested code when LINE's answer has them as integers. No log line SHALL contain a token, a certificate or an account id.

#### Scenario: Refused refresh
- **WHEN** LINE refuses a refresh
- **THEN** the log names the failure status and contains no token

#### Scenario: Refused refresh with a LINE code
- **WHEN** LINE refuses a refresh with HTTP 400 and code 10201
- **THEN** the log names HTTP 400, the refresh path and code 10201

### Requirement: Session check without a refresh
The LINE client package SHALL offer a check of stored credentials that sends one authorized and signed read of the account's own profile and never a token refresh, whatever the expiry of the token and the answer of LINE. It SHALL change and report no credentials, and SHALL NOT throw.

#### Scenario: Token close to expiry
- **WHEN** the check runs with a token that is close to expiry and LINE accepts it
- **THEN** the state is `alive`, one request was sent, and the credentials are unchanged

### Requirement: States of a session check
The check SHALL answer `alive` when LINE returns the profile of that account; `renewal_due` when LINE demands a refresh with nested code 119, or answers HTTP 401 to a token whose own expiry has passed; `session_expired` when LINE refuses the session in any way that a message read reports as expired; and `unavailable` in every other case.

#### Scenario: Refresh demanded
- **WHEN** LINE answers the check with nested code 119
- **THEN** the state is `renewal_due` and no refresh is sent

#### Scenario: Expired token
- **WHEN** LINE answers HTTP 401 and the token's own expiry has passed
- **THEN** the state is `renewal_due`

#### Scenario: Refused session
- **WHEN** LINE answers HTTP 401 to a token that has not expired, or code 10051 with nested code 8
- **THEN** the state is `session_expired`

#### Scenario: No usable answer
- **WHEN** the request fails, is aborted, or LINE answers HTTP 500
- **THEN** the state is `unavailable`
