# Retrospective

## Wins
- Prototyping the three tests while planning made the implementation a copy of the plan, with no deviation in the test code.
- The planning review broke product code and found two contract gaps the tests did not catch (list order and cursor, source port ranges).

## Misses
- The planned guide wording dropped "bank transaction", which `composition.test.ts` asserts; no one ran that test while planning.

## Plan deviations
- One wording in `packages/server/docs/guide/overview.md`.

## Skill/workflow compliance
- Batch planning review (2 rounds), one whole-branch apply review, verify iteration 1.

## Surprises
- None.

## Promote candidates
- When a plan changes a guide, run the tests that read it.
