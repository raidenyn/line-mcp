# Retrospective — replace-bank-statements

## Wins

- The switch is one transaction with an interruption test at nine write points; round 1 of the whole-branch review found no critical or high problem.
- Tests for each acceptance criterion go through the MCP client (`tools/active-versions.test.ts`).

## Misses

- The confirm token did not see a duplicate mark, which changes no revision; found by review (fixed in `a656043`).
- A scenario promised `not_found` where the requirement beside it promised `nothing_staged`; found by the isolation test.

## Plan deviations

- Size: the task estimated about 600 lines in 9 files; the code is about 1400 added lines in 11 source files, plus about 3000 lines of tests.
- The scenario "Records of another owner" was made precise during apply.

## Skill and workflow compliance

- Direct execution in one session with test-first steps; two whole-branch review rounds. In task 2.1 the skill text and its walk test were written together, without a separate failing run.

## Surprises

- On a loaded host the fast `./verify` never fits its 60 s budget for this diff, and the 2 s test `stays quick on a large ledger` fails although its timing is the same on `main`.

## Promote candidates

- A time limit of 2 s in a test that runs beside all other files makes the gate depend on the load of the host.
