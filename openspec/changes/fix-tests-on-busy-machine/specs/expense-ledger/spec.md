## ADDED Requirements

### Requirement: Time limit of a template match
The time limit of a template match SHALL start when the worker that runs it can take the job; the start of a worker SHALL NOT count. A result that has arrived SHALL be used even when the server could only read it after the limit had passed. A match without a result at the limit SHALL be stopped and count as a template that failed to run.

#### Scenario: Slow start of a worker
- **WHEN** a worker needs longer than the limit to start and the template then matches within the limit
- **THEN** the match succeeds

#### Scenario: Server busy while the result waits
- **WHEN** the result of a match arrives within the limit while the server is busy with other work until after the limit
- **THEN** the match succeeds

#### Scenario: Pattern that does not end
- **WHEN** a template backtracks for longer than the limit
- **THEN** the match is stopped and reported as a timeout, and the next match runs
