## Context

The evidence, the rejected alternatives and the constraints are in `brainstorm.md` (Design: inline).

## Goals / Non-Goals

**Goals:**
- One check on GitHub that passes only when `./verify task-end` passes, and that `main` can require.
- An agent can match that check to the documented gate by reading `AGENTS.md`.

**Non-Goals:**
- Changing the ruleset. The owner does that after the merge.
- Removing the steps that `check` and `smoke` now repeat.
- Changing what the gate runs, or dropping the local run.

## Decisions

The decisions are in `brainstorm.md`, Key Decisions. Applied to the files:

1. The job `verify-task-end` has the same setup steps as `check`, without gitleaks: checkout with `fetch-depth: 0`, pnpm, Node, frozen install. Then `pnpm run build`, because `changed` loads packages from `dist` before the gate builds them. The last step runs `./verify task-end`.
2. The job has no `name`, `if`, `needs` or `continue-on-error`, and neither has its last step an `if` or `continue-on-error`. A skipped job would count as passed for a required check.
3. The documentation says what the check is. It does not say that `main` requires it, because that is true only after the owner's step.

## Risks / Trade-offs

- [The gate takes longer on a runner than its limit of 300 s] → the pull request reports the measured time; above 200 s the limit is raised to 600 s in the same pull request.
- [The same tests run twice in CI] → accepted; the jobs run in parallel, and a follow-up task is proposed.
- [A flaky test now blocks in two jobs] → accepted; both run the same suites, and a rerun works as today.

## Migration Plan

Merge, then the owner adds the check to the ruleset. In the other order every open pull request without the job would be blocked. To roll back, take the check out of the ruleset first, then remove the job.
