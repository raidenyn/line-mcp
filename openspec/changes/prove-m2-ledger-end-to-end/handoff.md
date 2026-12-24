# Handoff — prove-m2-ledger-end-to-end

## Change

- Change id: `prove-m2-ledger-end-to-end`
- Change folder: `openspec/changes/prove-m2-ledger-end-to-end/`

## State

- Current task: `1.1 Contracts in their M2 shape` (planning is complete, nothing is implemented)
- Head commit: the head of `fix/199-prove-m2-end-to-end-and-measure-the-ques`
- Tasks: `0` of `6` complete

## Verified

- In a throwaway clone of `6a0ec91` with the four patches of `prototype/`: lint, `openspec validate --all --strict`, 2065 unit tests and 96 smoke tests — passed
- The real v0.2.0 on a data root with M2 decisions, and this build after it — passed

## Remaining

- Tasks 1.1 to 2.3 by `plan.md`. Task 2.2 needs the owner's exports and one round of answers.

## Risks

- The exports may arrive late: the other tasks do not wait for them.
