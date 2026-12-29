# Retrospective — close-balanced-statements

## Wins

- One judgement serves `compare`, `close` and the reopening, so they cannot disagree (whole-branch review, round 1).
- The rehearsal with a real build of the merge base showed the compatibility claims of the design (`handoff.md`, Older build).

## Misses

- The digest sorted by `localeCompare`; the plan did not say that a stored digest needs a locale-free order. Found by the whole-branch review.
- The digest first took every linked row that was read, also those of other bills; found by a test in task 1.5.

## Plan deviations

- Tests of the facts of a deferral moved from `ledger/` to `tools/` because of the import boundary.

## Skill/workflow compliance

- Executor `executing-plans` with test-driven development; one independent whole-branch review and one re-review.
- Three flagged passes (tasks 1.2, 1.3, 1.5), each judged by a reviewer that edited nothing; one judgement was rejected twice until the test was real.

## Surprises

- The fast `./verify` level does not finish within its 60 s limit for a change of `bank-mcp` sources; `task-end` was needed.

## Promote candidates

- A review point: a digest or order that is stored and compared later must not depend on the locale.
