# Retrospective

## Wins

- The tests send the skill's own calls to the real tools, and two reviewers found no path that double counts.

## Misses

- The plan misread two answer shapes (`arithmetic.unvalued`, the row field `category`); the tests caught both.
- Two report and unlink gaps that could mislead the owner were found by the apply review, not by the plan.

## Plan deviations

- `callsUnder` moved from task 1.1 to 1.2, its first user; scenario 1 became two tests for the 500 ms limit.

## Skill/workflow compliance

- Inline execution with test-first steps; a whole-branch review and one re-review.

## Surprises

- Removing an unused helper from a test file after a failed lint made the verify gate hold every later pass until a
  reviewer accepted the file.

## Promote candidates

- None.
