## Why

Nothing limits how complex a function may become: the highest cognitive complexity in the repository is 73, and 44 functions in 24 files are above 15. Agents write most of the code here and get no signal while they write it, so such functions are found, if at all, in review. A limit that agents know in advance and that every verification turn checks stops the growth now. Freezing today's scores lets the limit start without a refactoring, which a follow-up issue does.

## What Changes

- Biome 2.6.12 becomes a dev dependency that runs one rule, `noExcessiveCognitiveComplexity`, as an error above 15 for `packages/`, `scripts/` and `tests/`, test files included. ESLint does not change.
- `biome.json` freezes each of the 24 files above 15 at its highest score. These limits may only go down.
- `scripts/complexity.mjs --check` runs Biome over the whole repository and rejects suppression comments and nested Biome configs.

**Verification**
- From: `turn-end` runs `scripts/verify-changed.mjs`; `pnpm run lint` runs ESLint.
- To: `turn-end` also runs the complexity check as its own command; `pnpm run lint` runs it after ESLint, which covers `pnpm run verify`, `./verify task-end` and CI.
- Reason: the limit must be seen at every turn end and enforced on `main`.
- Impact: non-breaking; about 0.4 s per run.

**Guarded files**
- From: the verify gate guards the tool's built-in list of test files.
- To: the same list and `biome.json`.
- Reason: a limit raised after a failure must be accepted before a pass counts.
- Impact: non-breaking.

- `AGENTS.md` and a new hooked rule state the limit; `pnpm run complexity [path]` prints the current scores.
- `docs/ARCHITECTURE.md` describes the check.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-verify-hooks`: the `turn-end` level gains the complexity check; new requirements for the limit, the frozen files, the bypasses, the score listing, the guarded `biome.json` and the guidance.

## Impact

- New: `biome.json`, `scripts/complexity.mjs`, `tests/release/complexity.test.ts`, `.agents/hooked-rules/repo-complexity-limit.md`.
- Changed: `package.json`, `pnpm-lock.yaml`, `.agents/harness.json`, `.claude/settings.json`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `tests/release/verify-entrypoint.test.ts`, `tests/release/agent-policy.test.ts`.
- `.github/workflows/ci.yml` does not change: its `check` job runs `pnpm run lint`.
- No production code, runtime dependency or Docker image changes.
