## ADDED Requirements

### Requirement: CI covers the full level
On every pull request to `main` and every push to `main`, the CI jobs `check` and `smoke` SHALL run a counterpart of each
command of the gate levels, and `docker` and `pack-line-client` SHALL run what `verify:all` adds. A release test MUST fail
when a command or a test suite has no counterpart there, or when a condition could skip one.

#### Scenario: A command is added to the gate
- **WHEN** a command is added to or changed in a gate level or `verify:all`, and CI is not updated
- **THEN** the release test fails, in the local gate and in the check `check`

#### Scenario: A suite is added to the gate
- **WHEN** `verify:tests` runs a test folder that neither `test:unit` nor `test:smoke` runs
- **THEN** the release test fails

#### Scenario: A counterpart is removed from CI
- **WHEN** such a step is removed from its CI job, or given a condition
- **THEN** the release test fails

### Requirement: Agents learn the enforced form of the gates
A hooked rule SHALL tell an agent that creates, readies or merges a pull request which required checks of `main` are the
enforced form of `./verify task-end` and `verify:all`, so that the ship flow can arm auto-merge. `AGENTS.md` SHALL point
to that rule.

#### Scenario: Ship flow settles auto-merge
- **WHEN** a pull request passes the ready gate and `main` requires `check`, `smoke`, `docker` and `pack-line-client`
- **THEN** neither `./verify task-end` nor `verify:all` counts as a documented check that `main` does not enforce
