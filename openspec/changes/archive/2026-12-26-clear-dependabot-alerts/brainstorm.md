## Design Summary

Clear the 24 open Dependabot alerts of issue #248 in `pnpm-lock.yaml` with three dependency edits:

1. **Overrides for OpenSpec.** `@fission-ai/openspec` 2.1.1 pins `cross-spawn` to exactly `7.0.6` and `skills` to exactly `1.8.1`, which asks for `tar` `^7.5.22`. Two pnpm overrides, limited to that dependent and version, replace them with `cross-spawn` `^7.1.1` and `skills` `^1.12.2` (which brings `tar` 8).
2. **In-range lockfile refresh** of `cross-spawn` and `hono` for every other dependent.
3. **Lint upgrade**: `eslint` `^10.17.0` and `typescript-eslint` `^8.77.0`, which bring `minimatch` 11.

A test in `tests/release/package-manager.test.ts` keeps the override list reviewed and fails when an override's dependent version is no longer locked.

## Outcome

Outcome: ready

Authority: issue #248, named by the conductor's start instruction as the design approval. It settles the four packages, the refresh of `cross-spawn` and `hono`, "Add a pnpm override for `skills` or `tar`", the `eslint` and `typescript-eslint` upgrades, and the done criteria. Precedent for a reviewed list in `pnpm-workspace.yaml`: `allowBuilds` and its test in `tests/release/package-manager.test.ts`.

Assumptions (each tested on 2026-12-26 at `e981035`, in throwaway clones outside the repository):

- The alert list is the one in the issue: `gh api repos/raidenyn/line-mcp/dependabot/alerts?state=open` returned 24 alerts, on `tar` (18), `cross-spawn` (3), `minimatch` (2) and `hono` (1).
- **Disproved:** "`cross-spawn` only needs a lockfile refresh". After `pnpm up --depth Infinity cross-spawn`, 7.0.6 stayed locked beside 7.1.2, because OpenSpec 2.1.1 pins it exactly. It needs an override too.
- A plain upgrade of OpenSpec does not clear `tar`: with 2.4.2 the lockfile still held `skills` 1.10.1 and `tar` 7.5.24.
- pnpm 12.18.0 honours the `parent@version>child` selector: with the overrides the lockfile held `skills` 1.12.2 and `tar` 8.2.1 only. With OpenSpec moved to 2.4.2 they no longer applied.
- OpenSpec 2.1.1 works with `skills` 1.12.2: `init --tools claude,opencode`, `update`, `new change` and `status --json` gave the same output and the same file tree as with the pinned packages, and `validate --all --strict` passed (13 of 13).
- The commands of `plan.md`, in that order, end with `cross-spawn` 7.1.2, `hono` 4.13.28, `tar` 8.2.1 and `minimatch` 11.0.23 as the only locked versions. No new build script was met, and `node scripts/check-peers.mjs` passed.
- With the same dependency edits (overrides without the version in the selector), `pnpm run lint`, `pnpm run build` and all vitest suites of `verify` passed: 2548 tests, no source change needed.
- Not tested: the Docker images and the packed artifact. Task 3.1 runs them. A failure there is a defect to fix, since the runtime packages change only within their current major version.

Constraints:

- Run `./verify` after each step and `./verify task-end` before the pull request; `pnpm run verify:all` is a done criterion of the issue (`AGENTS.md`, issue #248).
- Every locked install script is listed in `allowBuilds`; installs in automation are frozen; peers are satisfied (`openspec/specs/workspace-package-management/spec.md`).
- Each function has a cognitive complexity of at most 15, tests included (`AGENTS.md`).
- `AGENTS.md` has at most 200 lines (`.agents/harness.json`, `instruction-files.root.cap`); it has 197.
- Conventional Commits; no npm publish; no edit of `packages/line-client/assets/ltsm/*` or `.agents/harness/` (`AGENTS.md`).

## Approach and alternatives

Chosen: keep OpenSpec at 2.1.1 and override its two exact pins.

- **Upgrade OpenSpec to 2.4.2 and override `skills` only.** It removes one override, but it changes the workflow tool: from 2.3.0 on it runs the lifecycle action that `openspec/config.yaml` registers, which needs regenerated skills (`docs/ARCHITECTURE.md`). That is a separate change, and it still needs an override.
- **Override `tar` below `skills`.** It would pair `skills` 1.8.1 with a major version of `tar` it was not released with. `skills` 1.12.2 asks for `tar` `^8.1.5` itself.
- **Unscoped overrides.** They would also force every other dependent, silently and for good.

## Key Decisions

- The selectors carry the dependent's exact version (`@fission-ai/openspec@2.1.1>skills`). An OpenSpec upgrade then drops the overrides instead of forcing old choices on it, and the test tells the upgrader to review them.
- `hono` stays inside `^4` and `cross-spawn` inside `^7`; the newest major versions are not taken.
- No alert needs a dismissal.

## Work decisions

Design: inline — the selectors, ranges and commands are fixed here, so two implementers cannot diverge materially.
Planning: detailed — `openspec/decision-policy.md` has no tasks-only opt-in row.
Execution: direct — every task edits `pnpm-lock.yaml`, so the write scopes are not disjoint.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach was rehearsed to the end, so no later work rests on an open decision.
- Reversible: holds — manifest, lockfile and test edits that one revert undoes; no removed or renamed requirement and no migration.
- No staged review required: holds — no Ask or Stop row covers the planned work, and the reviewer instruction asks for no staging.

Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Reviewer: claude-opus-5-6 at medium effort for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for planning reviews (owner instruction: "Review rounds: 5")
- Review mode: `batch`, by the criteria.
- Re-check: holds
- Batched review: 1 rounds, clean
- The issue says a lockfile refresh is enough for `cross-spawn`. It is not, because OpenSpec 2.1.1 pins 7.0.6 exactly; a second override covers it.
- OpenSpec stays at 2.1.1. The issue mentions 2.4.2 only as the newest version; the upgrade is a separate change.
- The change adds one requirement and one test for overrides, so they cannot outlive the version they were reviewed for.
- `ws` 8.21.0 (through `happy-dom`) has a high advisory, GHSA-37g9-w4hg-h9qr, fixed in 8.23.0. Dependabot alert 132 for it is auto-dismissed, not open, so it is outside this issue and not changed here.
- Re-check: holds (apply)
- Reviewer: claude-opus-5-6 at medium effort for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for apply reviews, head review (owner instruction: "Review rounds: 5")
- Apply, whole-branch review: low, deferred: the guard test checks override selectors, not their ranges.
- Head review, round 1: 0 critical, 0 high, 1 low; the low (stale `handoff.md`) is fixed.

## Open Questions

None.
