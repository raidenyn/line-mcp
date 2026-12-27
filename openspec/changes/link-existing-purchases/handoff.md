# Handoff — link-existing-purchases

## Change

- Change id: `link-existing-purchases`
- Change folder: `openspec/changes/link-existing-purchases/`

## State

- Current task: `none started`; planning is complete, and implementation waits for the apply instruction
- Head commit: the commit that adds this text, on `feat/258-link-existing-purchases-and-undo-incorre`
- Tasks: `0` of `8` complete

## Verified

- `openspec validate --all --strict` — passed with the change
- Planning reviews, per artifact, each ended without a critical or high finding: proposal in round 4, design in round 2, specs in round 4, tasks in round 2, plan in round 3
- No code was changed; no test of the change exists yet

## Remaining

- Task 1.1, then the others in the order of `plan.md`

## Risks

- The estimate of the task (~950 lines, 16 files) may be low, mostly because of the tests, as it was for m1/4.
- In `ledger-isolation.test.ts` a second bill needs another statement date or account than the present ones, else the two overlap.
- A row with changed evidence whose tie the owner calls right stays on the review list; no action accepts the new message in place.
