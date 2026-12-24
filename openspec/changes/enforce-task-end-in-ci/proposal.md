## Why

The ship flow arms auto-merge only when `main` enforces every check the repository documents as required. `./verify task-end` is documented as the pre-PR gate but runs only locally, so a reviewed, green pull request still waits for a person to merge it (seen on #215). The CI jobs cover the same steps today, but nothing keeps them equal to the gate.

## What Changes

- A new CI job `verify-task-end` runs `./verify task-end` on pull requests to `main` and on pushes to `main`.
- `AGENTS.md` says that this check is the CI form of `./verify task-end`. `README.md` and `docs/ARCHITECTURE.md` describe the job.
- Contract tests keep the job's name, command, history and triggers.

After the merge, the owner adds `verify-task-end` to the required status checks of the `default` ruleset. That step is not part of the code change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-verify-hooks`: adds that CI runs the `task-end` level as its own check.

## Impact

- CI: `.github/workflows/ci.yml`; one more job, about 1.5 minutes, in parallel with the others.
- Tests: `tests/release/verify-entrypoint.test.ts`, `tests/release/package-manager.test.ts`.
- Documentation: `AGENTS.md`, `README.md`, `docs/ARCHITECTURE.md`.
- No product code, no dependency, no change to the gate or to an existing check.
