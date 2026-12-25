## MODIFIED Requirements

### Requirement: Refresh outcome is logged
The client SHALL log each refresh that succeeds or that LINE refuses. For a refused refresh the log SHALL also name LINE's code and nested code when LINE's answer has them as integers. No log line SHALL contain a token, a certificate or an account id.

#### Scenario: Refused refresh
- **WHEN** LINE refuses a refresh
- **THEN** the log names the failure status and contains no token

#### Scenario: Refused refresh with a LINE code
- **WHEN** LINE refuses a refresh with HTTP 400 and code 10201
- **THEN** the log names HTTP 400, the refresh path and code 10201
