# Retrospective — keep-categories-per-owner

## Wins
- The prototype made during planning gave tested test diffs; each task went red, then green, on the first implementation (commits a845e18..the 3.2 commit).
- The planning reviews found two defects before any product code: a cursor that broke on a name in another case, and no test for names outside ASCII.

## Misses
- The plan did not embed the documentation edits, so task 3.2 was written again by hand, and its check caught "all ten tools" left in `docs/ARCHITECTURE.md`.
- The review left two documentation wording findings open (see `brainstorm.md`).

## Plan deviations
- None in behaviour. The Docker and pack checks ran as their own commands, in parallel, instead of one `pnpm run verify:all`.

## Skill/workflow compliance
- executing-plans with test-driven development; one whole-branch review; verify with all six checks.

## Surprises
- None.

## Promote candidates
- None.
