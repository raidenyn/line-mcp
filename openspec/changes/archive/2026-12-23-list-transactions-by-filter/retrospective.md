# Retrospective — list-transactions-by-filter

## Wins
- A throwaway prototype before the proposal settled the contracts; the batched plan review and the branch review each ended in one round with no critical or high finding.
- One SQL definition serves the filter, the row flags and the `ledger_status` counts.

## Misses
- The plan's first Verify command for the old tool counts did not match two of the old counts; the plan review found it.
- The branch review deferred two low findings (the `needs_review` schema description, and the cursor message after a changed `order`); the head review raised them again with one in `docs/ARCHITECTURE.md`, and all three are fixed.

## Plan deviations
- Task code came from the copy the plan was generated from, with the tests copied in first and seen to fail.

## Skill/workflow compliance
- Executor `executing-plans`; reviews by claude-opus-5-6 at medium.

## Surprises
- An older 10 ms regex timeout test can fail on a busy machine.

## Promote candidates
- None.
