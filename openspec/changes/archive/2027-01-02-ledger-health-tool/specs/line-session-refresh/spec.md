## ADDED Requirements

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
