# Retrospective

## Wins
- Nesting the adoption inside the settlement let `unlink`, `revert`, deletion and moves carry it with no rule of their own; the branch review found no missed reader of amount or currency.
- The rehearsal with a build of the merge base showed the four behaviours that the design predicted (`handoff.md` § Older build).

## Misses
- Task 1.2 was ticked while two of its scenarios (accepted correction, balance of the account) had no test; the branch review found it, and `83fbc6a` adds them.

## Plan deviations
- `tools/settlement-test-support.ts` holds more shared helpers than the plan named.

## Skill and workflow compliance
- Two edits of test files after a failed `./verify` were accepted by a reviewer that edited nothing.

## Surprises
- A build before this change answers `unset_settlement` of an adopted row with `internal_error`: the database check refuses the write.

## Promote candidates
- None.
