# Retrospective — prove-m2-ledger-end-to-end

## Wins
- The diffs prototyped during planning applied unchanged after `main` had moved, and every planned break was caught.
- The first planning review found that the rollback test had no decision on a correction and that two measurement steps could not work without LINE.
- Reading the guides as a whole found that they put the templates before `add_source`, where a template write checks nothing.

## Misses
- The corrected order was missed in the preset workflow of one guide; the apply review found it.
- The review list's summary was at first only compared between its pages, not with the messages; the apply review found it.

## Plan deviations
- `origin/main` was merged before the first task.
- Three commits fix the low findings of the apply review.
- The data root was kept, outside the repository, because the owner asked for it.

## Skill/workflow compliance
- The tests cover existing behaviour, so each was seen failing by breaking one line of product code instead of before the code.

## Surprises
- An existing outage scenario of the smoke test failed once on a loaded machine and passed in every other run.
- Almost half of the measured transactions need the owner, most of them from merchants seen once or twice.

## Promote candidates
- When a guide's order of steps changes, search every numbered list of that guide, not only its first lines.
