# Retrospective — save-bank-statements

## Wins

- One plan shared by `preview` and `save`: the whole-branch review (two rounds) found nothing critical or high.
- The exact inventory tests named every place that had to learn about the new tool and skill.

## Misses

- A documentation replace dropped an "and" in `README.md`; the task's Verify command greps for names, so only the review saw it.
- The credential signs first missed `api_key` and similar spellings.

## Plan deviations

- The plan's "Task N.M" headings do not fit `task-start`; the sections were read directly.

## Skill/workflow compliance

- Inline execution with test-first per task, then one fresh reviewer and one scoped re-review.

## Surprises

- The turn-end check times out while the Docker gate runs on the same machine.
- The verify gate asks for a reviewer's acceptance also after a test was written first and seen to fail.

## Promote candidates

- Do not run the turn-end check beside `verify:all` on this machine.
