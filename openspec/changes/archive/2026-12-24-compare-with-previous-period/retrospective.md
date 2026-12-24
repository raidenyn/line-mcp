# Retrospective

## Wins

- TDD gave the expected failures first (missing module, `withPrevious`, 15 tool tests); the whole-branch review found no
  critical or high defect in one round.
- One grouping for both periods covered order, `other` and the left-out rows without a second query path.

## Misses

- A `sed` by line number ticked neither of tasks 3.1 and 3.2; the count of ticks showed it (fixed in `19616ff`).
- No test has a day-only transaction earlier than the first one with an instant (review, low, deferred).

## Plan deviations

- One line of `tests/smoke/mock-line-smoke.test.ts` changed, which the task file does not name.

## Skill and workflow compliance

- Planning review, whole-branch review and verify ran; `./verify task-end` passed on the checked tree.

## Surprises

- A turn failed between task 2.1 and its commit; the task list and the diff were enough to resume.

## Promote candidates

- None.
