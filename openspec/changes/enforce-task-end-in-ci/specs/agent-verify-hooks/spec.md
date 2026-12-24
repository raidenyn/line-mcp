## ADDED Requirements

### Requirement: CI runs the full level
The CI workflow SHALL have a job `verify-task-end` that runs `./verify task-end` on every pull request to `main` and on
every push to `main`, with the history of `origin/main` in the checkout and the packages built before the gate starts. The job MUST fail when the gate fails, and MUST
NOT be skipped by a condition. `AGENTS.md` SHALL name this check as the CI form of `./verify task-end`.

#### Scenario: Passing pull request
- **WHEN** a pull request to `main` is opened or updated and every step of the gate passes
- **THEN** the check `verify-task-end` passes

#### Scenario: Only a package test changed
- **WHEN** a pull request changes only a test file of a package, and the change is right
- **THEN** the check `verify-task-end` passes in the fresh checkout

#### Scenario: Broken step
- **WHEN** a change breaks a step of the `task-end` level, such as the lint, a spec or a smoke test
- **THEN** the check `verify-task-end` fails and its log names the failed step

#### Scenario: Push to main
- **WHEN** a commit is pushed to `main`, so that nothing differs from `origin/main`
- **THEN** the job still runs the lint, the build, the OpenSpec validation, the rule checks and all suites
