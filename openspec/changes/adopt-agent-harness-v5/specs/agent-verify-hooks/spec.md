## MODIFIED Requirements

### Requirement: Copied harness tools
The repository SHALL hold the agent harness tools `hook-runtime`, `verify-gate`, `rule-engine`, `hooked-rules`,
`commits` and `instruction-files` under `.agents/harness/`, installed from the published skills release, with one entry
per tool in `.agents/harness/lock.json` and their settings in `.agents/harness.json`. The copied files MUST NOT be edited
in the repository; a newer version comes in only through the tool's `update`.

#### Scenario: Lock matches the copy
- **WHEN** each tool's `check` runs on the repository
- **THEN** every one exits 0

### Requirement: CI proves the copy unedited
The CI `check` job SHALL run every installed tool's `check`, `instruction-files lint` and `rule-engine pointers --check`,
and `eslint .` MUST NOT lint `.agents/harness/`.

#### Scenario: Edited copy
- **WHEN** `check` runs on a copy of the repository in which one copied file under `.agents/harness/` was modified
- **THEN** it exits non-zero and names that file

#### Scenario: Copied files are not linted
- **WHEN** `pnpm run lint` runs
- **THEN** no file under `.agents/harness/` is linted

### Requirement: Task and turn-end checks are the fast rung
`scripts/verify-changed.mjs` SHALL be the repository's fast rung, whatever `VERIFY_TRIGGER` says: compare against the
merge-base with `origin/main` (else `main`, else `HEAD` with a warning), exit 0 when nothing changed, lint the changed
and untracked JS/TS files, rebuild with `tsc -b` when package sources changed, then run the Vitest suites affected by
the diff.

#### Scenario: Turn end with a lint error in a changed file
- **WHEN** a turn ends with an ESLint error in a changed file
- **THEN** the command exits non-zero with ESLint's output

#### Scenario: Nothing changed against the base
- **WHEN** the command runs with no changed or untracked files
- **THEN** it prints `verify:changed: no changed files` and exits 0

## ADDED Requirements

### Requirement: Two verify levels
`.agents/harness.json` SHALL define `verify-gate.gates` with `base` `origin/main` and task files matching
`openspec/changes/*/tasks.md`. The `turn-end` level MUST run `scripts/verify-changed.mjs`. The `task-end` level MUST add
the lint, the build, the strict OpenSpec validation, the rule and instruction-file checks, and the unit, architecture,
release, harness and smoke suites.

#### Scenario: Full level by hand
- **WHEN** `./verify task-end` runs on a clean checkout and every command passes
- **THEN** it exits 0 and a pull request may be opened for that commit

### Requirement: Both hosts run the fast level
Claude Code (`.claude/settings.json`) and OpenCode (`opencode.json`) SHALL both be wired to the hook runtime as its
`install` writes it. `./verify` SHALL run a level by hand.

#### Scenario: Same command on both hosts
- **WHEN** a session on Claude Code and a session on OpenCode each tick a task and end a turn
- **THEN** each of the two triggers runs the `turn-end` level from the copied tools

### Requirement: Fast-level failures reach the model
When a fast verify command fails, the failure SHALL reach the model: appended to the tool result after a tick, and as a
turn-end block.

#### Scenario: Tick while a check fails
- **WHEN** an agent ticks a task in `openspec/changes/<name>/tasks.md` while `verify-changed.mjs` fails
- **THEN** the failure is appended to that tool result

#### Scenario: Blocked turn end
- **WHEN** a turn ends while `verify-changed.mjs` fails
- **THEN** the turn is blocked with the failure, and the agent continues

## REMOVED Requirements

### Requirement: Failures reach the model
**Reason**: Its edit scenario no longer applies (loss L1).
**Migration**: "Fast-level failures reach the model".

### Requirement: One verify command
**Reason**: Two levels replace it, so the check before a pull request is enforced and not only written down.
**Migration**: "Two verify levels".

### Requirement: Edit trigger lints only the edited file
**Reason**: With two levels an edit starts no check (loss L1, agreed by the owner on 2026-12-23).
**Migration**: Lint errors arrive at the next ticked task or turn end; `./verify` runs the same check by hand.

### Requirement: Edit lint output
**Reason**: There is no edit run any more.
**Migration**: None.

### Requirement: One lint report per edit
**Reason**: There is no edit run any more.
**Migration**: None.
