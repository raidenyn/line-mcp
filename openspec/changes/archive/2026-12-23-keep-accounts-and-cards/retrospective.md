# Retrospective — keep-accounts-and-cards

## Wins

- The tie between a transaction and its account is one join (`ACCOUNT_JOIN`), so stored, new, re-read and moved records
  follow one rule; the whole-branch review (`apply.md`) found no critical or high issue.
- Prototyping code and tests during planning made each task a red run followed by a green run (`2fdaa89`, `3c74695`, `ef99ca5`).

## Misses

- "Stale settings revision on an add" is tested for `add_card` only (`verify.md`).
- The `manage_accounts` guide does not mention stored transactions after a later template change (`verify.md`).

## Plan deviations

- Code and tests were applied from the planning prototype instead of being retyped (executor ledger, one ruling).

## Skill/workflow compliance

- Executor `executing-plans`, `Execution: direct`; one whole-branch review on claude-opus-5-6 at medium, as the owner named.

## Surprises

- `regex-executor.test.ts` has 10 ms timing tests that failed twice in four full runs during planning; untouched here, and
  the gate runs of the implementation passed.

## Promote candidates

- Widen the time budget of those `regex-executor.test.ts` cases.
