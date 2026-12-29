# Retrospective — investigate-differences

## Wins
- One reader of open investigations (`open-investigations.ts`) let every writer of a pair ask the same question; the whole-branch review found no way past it.
- Both whole-branch review rounds together found no critical or high defect in the code.

## Misses
- The skill's report query left out hidden payments and marked duplicates with an open investigation. The review found it, no test did.

## Plan deviations
- Some argument and late-alert cases were tested in `investigations.test.ts` and `confirmed-additions.test.ts` instead of `contracts.test.ts` and `late-alert.test.ts`.

## Skill/workflow compliance
- Tasks ran under `executing-plans` with TDD; the branch had one fresh reviewer and one re-review.

## Surprises
- One expected smoke failure in the middle of the plan (task 1.3 to 2.2) kept the verify gate's comparison open, so each later test change needed a separate reviewer's acceptance.

## Promote candidates
- A plan whose intermediate state breaks a smoke case should change that case in the task that breaks it.
