# Retrospective

## Wins
- The prototype built during planning settled the design: the plan's tests went in unchanged and failed, then passed, task by task.
- The mark per message keeps an interrupted rescan moving (`refresh.test.ts`, five failures in a row).

## Misses
- Task 2.3's temporary comment-out was restored with a pattern that did not match, so one verify failed and the file had to be restored from HEAD.

## Plan deviations
- None in code. The guide overview of the composed server was added to task 3.1 by the plan review.

## Skill/workflow compliance
- Per-artifact planning reviews, one whole-branch review, verify.

## Surprises
- The real regex workers' 10 ms and 100 ms limits fail tests when other work loads the machine.

## Promote candidates
- Raise the timeouts of the `regex-executor.test.ts` warm-up calls so the gate does not depend on machine load.
