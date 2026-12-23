# Retrospective

## Wins
- The plan's code was built and tested in a throwaway copy before the plan review: every task went red, then green, as
  written (`plan.md`, task evidence in `tasks.md`).
- The whole-branch review found a defect that planning had not: a captured year such as 2569 was stored as written
  (round 1 of the apply review; fixed in the next commit, round 2 clean).

## Misses
- No requirement bounded an explicit year, through two design and two spec review rounds.

## Plan deviations
- The 366-day limit on a captured date was added after the plan (`specs/expense-ledger/spec.md`, "Year of another calendar").

## Skill and workflow compliance
- Executor `executing-plans`, tests first in every task; one independent review of the branch and one re-review.

## Surprises
- About 1,700 changed lines of code and tests against the task's estimate of about 1,000.

## Promote candidates
- A date read from a bank message should be checked against the message's own time.
