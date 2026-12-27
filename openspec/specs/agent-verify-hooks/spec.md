# agent-verify-hooks Specification

## Purpose

The agent hooks that run the repo's one verify command on a ticked task and at every turn end, on Claude Code and OpenCode, through the copied agent harness tools, and the session-context hook that stays next to them.

## Requirements

### Requirement: Copied harness tools
The repository SHALL hold the agent harness tools `hook-runtime`, `verify-gate`, `rule-engine`, `hooked-rules`,
`commits`, `instruction-files`, `superspec-guards` and `conductor-guards` under `.agents/harness/`, installed from the
published skills release, with one entry per tool in `.agents/harness/lock.json` and their settings in
`.agents/harness.json`. The copied files MUST NOT be edited in the repository; a newer version comes in only through the
tool's `update`.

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

### Requirement: No rerun on an unchanged tree
A turn end MUST NOT run the verify command when the working tree and the gate config are unchanged since the last full
pass.

#### Scenario: No-change turn end
- **WHEN** a turn ends after a passing full run and nothing in the tree or the config changed
- **THEN** the command is not run

### Requirement: Task and turn-end checks are the fast rung
`scripts/verify-changed.mjs` SHALL be the repository's fast rung, whatever `VERIFY_TRIGGER` says. It MUST check the files
that `VERIFY_PENDING_FILES` lists, else those that differ from the merge-base with `origin/main` (else `main`, else
`HEAD` with a warning): lint the JS/TS files, rebuild with `tsc -b` when package sources changed, then run the affected
unit tests.

#### Scenario: One file changed since the last pass
- **WHEN** the command passed, one file then changed, and the gate runs it again
- **THEN** it lints that file only and runs only the tests that this file affects

#### Scenario: A file that a test reads from disk
- **WHEN** a skill text in `packages/bank-mcp/docs` changed
- **THEN** the tests that read these texts run, although they do not import them

#### Scenario: Source of a package that others load
- **WHEN** a source file of `packages/line-client` changed
- **THEN** the tests of `packages/server` that load it through `dist` run too

#### Scenario: Turn end with a lint error in a changed file
- **WHEN** a turn ends with an ESLint error in a changed file
- **THEN** the command exits non-zero with ESLint's output

#### Scenario: Nothing changed against the base
- **WHEN** the command runs with no changed or untracked files
- **THEN** it prints `verify:changed: no changed files` and exits 0

### Requirement: Session context stays next to the runtime
At session start both hosts SHALL still add the output of `.claude/hooks/session-context.mjs` to the agent's context.
On Claude Code, `SessionStart` MUST hold the session-context entry and after it the hook runtime's entry. On OpenCode,
`.opencode/plugin/line-mcp-harness.ts` MUST keep only the context hook, computed once per top-level session.

#### Scenario: Claude Code session start
- **WHEN** a Claude Code session starts in the repository
- **THEN** the session-context block is in the agent's context and the hook runtime's `SessionStart` entry runs too

#### Scenario: OpenCode edit
- **WHEN** an OpenCode agent edits a file
- **THEN** the repository's plugin appends nothing to the tool result; only the hook runtime does

### Requirement: Two verify levels
`.agents/harness.json` SHALL define `verify-gate.gates` with `base` `origin/main` and task files matching
`openspec/changes/*/tasks.md`. The `turn-end` level MUST run `scripts/verify-changed.mjs` and the complexity check over
the whole repository, within 60 seconds. The `task-end` level MUST add the lint, the strict OpenSpec validation, the rule and
instruction-file checks and the affected smoke tests, and MUST NOT run a unit test again.

#### Scenario: Full level after the fast one
- **WHEN** `./verify` passed and `./verify task-end` then runs on the same content
- **THEN** no unit test runs again

#### Scenario: First run of a branch
- **WHEN** `./verify` runs on a branch without an earlier pass
- **THEN** it tests every file that differs from the base and ends within the limit

#### Scenario: Full level by hand
- **WHEN** `./verify task-end` runs on a clean checkout, every command passes and the pass is not flagged
- **THEN** it exits 0 and a pull request may be opened for that commit

#### Scenario: Flagged pass
- **WHEN** a level failed, a guarded test or gate file it was judged by then changed, and the level now passes
- **THEN** it exits 1 and the pass is not recorded until the change is accepted

#### Scenario: Turn end with a complex function
- **WHEN** a turn ends, or a task is ticked, while a function is above its limit
- **THEN** the complexity command fails and its output reaches the model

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

### Requirement: CI covers the full level
On every pull request to `main` and every push to `main`, the CI jobs `check` and `smoke` SHALL run a counterpart of each
command of the gate levels, and `docker` and `pack-line-client` SHALL run what `verify:all` adds. A release test MUST fail
when a command or a test suite has no counterpart there, or when a condition could skip one.

#### Scenario: A command is added to the gate
- **WHEN** a command is added to or changed in a gate level or `verify:all`, and CI is not updated
- **THEN** the release test fails, in the local gate and in the check `check`

#### Scenario: A suite is added to the gate
- **WHEN** the gate picks tests from a folder that neither `test:unit` nor `test:smoke` runs whole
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

### Requirement: Cognitive complexity limit
Biome's `noExcessiveCognitiveComplexity` SHALL be an error above 15 for every JavaScript and TypeScript file in
`packages/`, `scripts/` and `tests/`, test files included. `packages/line-client/assets/`, `dist` folders and
`.agents/harness/` MUST NOT be checked. Biome MUST be pinned to an exact version and run no other rule, no formatter and
no import sorting. `pnpm run lint` MUST include the check.

#### Scenario: Function above the limit
- **WHEN** a function that scores 16 is added to a file without an own limit
- **THEN** `./verify`, `pnpm run lint` and the CI job `check` fail and name the function's file and line

#### Scenario: Function at the limit
- **WHEN** a function that scores 15 is added to such a file
- **THEN** the complexity check passes

### Requirement: Existing code is frozen at its score
Each file that holds a function above 15 SHALL have one entry in `overrides` of `biome.json`, whose limit equals the
highest score in that file. A release test MUST fail when a limit differs from that score or an entry is not needed.

#### Scenario: Listed function grows
- **WHEN** the function with the highest score of a listed file becomes more complex
- **THEN** the complexity check fails

#### Scenario: Listed function is simplified
- **WHEN** the highest score of a listed file goes down and its limit does not
- **THEN** the release test fails and names the file and its highest score

### Requirement: The limit cannot be suppressed
The complexity check SHALL fail when a file in `packages/`, `scripts/` or `tests/` contains a Biome suppression comment,
or when the repository holds a Biome config other than the root `biome.json`.

#### Scenario: Suppression comment
- **WHEN** a function that scores 16 has a Biome suppression comment above it
- **THEN** the complexity check fails and names the file and line of the comment

#### Scenario: Nested config
- **WHEN** a folder under `packages/` holds a `biome.json` that turns the linter off
- **THEN** the complexity check fails and names that file

### Requirement: Scores can be printed
`pnpm run complexity [path]` SHALL print the score, the limit, the place and the name of every function in the path that
scores 2 or more, highest first, and without a path for all checked files. It MUST exit 0 also when a function is above
its limit.

#### Scenario: Scores of one file
- **WHEN** an agent runs `pnpm run complexity packages/line-client/src/signer.ts`
- **THEN** it prints the functions of that file, those below the limit included, and nothing of other files

#### Scenario: Unknown path
- **WHEN** the path does not exist
- **THEN** the command exits non-zero and names the path

### Requirement: A changed limit is guarded
`verify-gate.testFiles` in `.agents/harness.json` SHALL hold the tool's default list and `biome.json`.

#### Scenario: Limit raised after a failure
- **WHEN** the complexity check failed, a limit in `biome.json` is then raised, and the level now passes
- **THEN** the pass is flagged and not recorded until the change is accepted

### Requirement: Agents know the limit in advance
`AGENTS.md` SHALL state the limit, say to split a function instead of raising a limit, and point to the limits per file
in `biome.json`. A hooked rule SHALL deliver the same when an agent starts an OpenSpec planning or apply skill.

#### Scenario: Agent starts to apply a change
- **WHEN** an agent invokes `openspec-apply-change`
- **THEN** the text of the rule with the limit is in the agent's context
