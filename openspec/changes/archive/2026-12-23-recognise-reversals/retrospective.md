# Retrospective — recognise-reversals

## Wins
- A prototype during planning gave tested diffs: tasks 1.1 to 2.1 applied cleanly and every red and green step matched the plan.
- The whole-branch review found no critical or high finding in its first round.

## Misses
- The first red run failed to load test files because a fresh worktree had no `dist`; a build before it fixed that.
- Three low review findings are left (workflow rows and README, one untested description text, one argument description).

## Plan deviations
- None in code. The ticks of `tasks.md` were committed separately from each task.

## Skill and workflow compliance
- TDD per task, one whole-branch review by the reviewer the instruction named, verify before finalize.

## Surprises
- None.

## Promote candidates
- None.
