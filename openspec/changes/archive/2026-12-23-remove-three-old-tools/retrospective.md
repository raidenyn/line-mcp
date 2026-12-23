# Retrospective — remove-three-old-tools

## Wins

- The test that records every statement on `bank/bank.db` was seen failing on the old code, so it proves the table is unread.
- The apply review found no code defect.

## Misses

- The first version of the setup texts put the ledger source before the templates, against the plan's own review focus; the
  apply review found it (round 1).
- Two new sentences about failed templates claimed more than the code does (rounds 1 and 2).

## Plan deviations

- The smoke run with the old route count was skipped in task 2.1; the planning probe had already measured it.

## Skill and workflow compliance

- Each task ran red before green where behaviour changed; `./verify` ran after each task.

## Surprises

- `main` gained `dc75d31` (#183, the ledger reads messages again when a template changes) during the implementation, which
  outdated the sentences that say a message is not read again. The branch merged `main` and took its wording (`b75b433`).

## Promote candidates

- Before the finalize step, compare the branch's texts with what `main` gained since the branch started.
