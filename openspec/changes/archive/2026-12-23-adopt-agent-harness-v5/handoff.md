# Handoff — adopt-agent-harness-v5

## State

- Current task: none, the change is complete and archived in pull request #173
- Tasks: 9 of 9 complete

## Verified

- `./verify task-end`: passed on `836abbe`
- independent review: 7 findings, all fixed in `836abbe`

## Remaining

- After the merge: show the live checks in fresh Claude Code and OpenCode sessions, and the telemetry report
- Next pull request, from `main`: migrate Superspec to v6, add superspec-guards and conductor-guards

## Risks

- `core.hooksPath` is shared by all worktrees: after `pnpm install` on the new `main`, branches without `.githooks/` run
  no local hooks until they take `main`. CI still checks their commits.
