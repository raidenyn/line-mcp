## Why

The ship flow arms auto-merge only when `main` enforces every check the repository documents as required. `./verify task-end` is documented as the pre-PR gate, but no document says that required checks of `main` cover it. So a reviewed, green pull request still waits for a person to merge it (seen on #215). The CI jobs run the same steps today, but nothing keeps them equal to the gate.

## What Changes

- A hooked rule, `repo-auto-merge.md`, says that the required checks `check` and `smoke` are `./verify task-end`, and with `docker` and `pack-line-client` are `verify:all`.
- A release test fails when a command or suite of the gate or of `verify:all` has no counterpart in those CI jobs, or when a condition could skip one.
- `docs/ARCHITECTURE.md` describes this.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-verify-hooks`: adds that the required CI jobs cover the full level.

## Impact

- Tests: `tests/release/verify-entrypoint.test.ts`.
- Agent rules: `.agents/hooked-rules/repo-auto-merge.md` and its pointer in `AGENTS.md`.
- Documentation: `docs/ARCHITECTURE.md`.
- No product code, no dependency, no change to the gate, to a CI job or to the ruleset.
