## Why

An agent can end its turn with a Superspec change implemented but never finalized, and can mark a pull request ready or
merge it although its last commits were never reviewed. The project conductor, which will run the board, also needs a run
to hand its phase over instead of stopping silently. The harness release has guards for all three.

## What Changes

- Install `conductor-guards` 0.1.0 from release v5.0.0 next to `superspec-guards` 0.1.0.
- Hold a turn end while an applied Superspec change has no `finalize.md`.
- Deny `gh pr ready` and `gh pr merge` for a pull request with an OpenSpec change until a head review covers its head.
- Hold a conductor run's turn end while its phase is open, once per phase.
- Check both new copies in CI.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-verify-hooks`: the list of copied harness tools gains the two guard tools.
- `agent-rule-delivery`: three new requirements for the finalize stop, the head review gate and the conductor stop.

## Impact

`.agents/harness/`, `.agents/harness.json`, the `check` job in `.github/workflows/ci.yml`, `AGENTS.md`,
`docs/ARCHITECTURE.md` and `tests/release/agent-policy.test.ts`. No package code and no new dependency.
