# Retrospective

## Wins

- A complete prototype at planning time settled the split; implementation matched it (202 case names equal, highest score 14 outside `signer.ts`).
- Moving the source before the tests let the old test file, with only its private accesses changed, prove the new source (`6a812c9`).

## Misses

- Three comments on the login state and on signing did not follow the move; the whole-branch review found them (3 rounds).
- My first rewrite of one of them was itself inaccurate (`92f2b77`, corrected in `02ad171`).

## Plan deviations

- None.

## Skill and workflow compliance

- The tasks were implemented by generating the planned files and applying them task by task. Each task saw its red state first: the missing module for 1.1, the complexity limit for 1.2 and 1.3.

## Surprises

- `ensureAuthenticated` clears the error of a login that failed while it waited for it. The old client did the same.

## Promote candidates

- None.
