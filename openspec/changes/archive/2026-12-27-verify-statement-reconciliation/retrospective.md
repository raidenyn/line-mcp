# Retrospective — verify-statement-reconciliation

## Wins
- Building the scenario as a prototype during planning found the review's internal units before any task existed, and
  the apply phase applied tested patches: 4 tasks, one verify iteration, one review round with no critical or high.
- The rehearsal with the real v1.1.0 showed what an upgraded file gives an older version.

## Misses
- The first crash tests killed the server before the call reached it, and the scenario depended on the real clock;
  both were found by the planning review, not by the author.
- The size is about twice the estimate of the task.

## Plan deviations
- The two deliberate breaks of task 2.1 ran on copies of the worktree instead of its `dist`.

## Skill/workflow compliance
- Task 1.1 was red then green. Tasks 2.1 and 3.1 added tested files and text, so the proof that they can fail is the
  two breaks.
- `task-start` of Superpowers does not read task numbers such as `1.1`.

## Surprises
- `dates.ts` ignores a written date more than 366 days from its message, which ages every fixture with fixed days.

## Promote candidates
- Smoke scenarios with fixed days should run on a fixed clock.
