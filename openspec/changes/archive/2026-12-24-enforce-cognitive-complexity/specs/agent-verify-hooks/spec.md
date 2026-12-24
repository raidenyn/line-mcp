## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Two verify levels
`.agents/harness.json` SHALL define `verify-gate.gates` with `base` `origin/main` and task files matching
`openspec/changes/*/tasks.md`. The `turn-end` level MUST run `scripts/verify-changed.mjs` and, as its own command, the
complexity check over the whole repository. The `task-end` level MUST add the lint, the build, the strict OpenSpec
validation, the rule and instruction-file checks, and the unit, architecture, release, harness and smoke suites.

#### Scenario: Full level by hand
- **WHEN** `./verify task-end` runs on a clean checkout, every command passes and the pass is not flagged
- **THEN** it exits 0 and a pull request may be opened for that commit

#### Scenario: Flagged pass
- **WHEN** a level failed, a guarded test or gate file it was judged by then changed, and the level now passes
- **THEN** it exits 1 and the pass is not recorded until the change is accepted

#### Scenario: Turn end with a complex function
- **WHEN** a turn ends, or a task is ticked, while a function is above its limit
- **THEN** the complexity command fails and its output reaches the model
