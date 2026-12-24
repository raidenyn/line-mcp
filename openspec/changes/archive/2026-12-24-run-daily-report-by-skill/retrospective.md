# Retrospective

## Wins
- The text, tests and helper were prototyped at planning, so apply had no design change (`prototype/`, `tasks.md`).
- The Skill trial of nine turns passed with the figures of the tool (`trial.md`).
- The Skill check caught a backticked example that it could not read as a name, before review.

## Misses
- The text said nothing about an unknown category or a day in UTC for `sample_messages`; the branch review found both (`0785c01`).
- The first fix of the second point was ambiguous and needed one more round (`9f675f3`).

## Plan deviations
- None in scope. Two sentences and the form of `since` and `until` came after the trial run.

## Skill and workflow compliance
- Executed by `executing-plans` with tests first; three review rounds of a cap of 5; `./verify task-end` passed.

## Surprises
- A call with an unknown category stores nothing, the whole write included.

## Promote candidates
- None.
