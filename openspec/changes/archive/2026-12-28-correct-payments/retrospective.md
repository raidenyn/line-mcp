# Retrospective — correct-payments

## Wins

- A correction stays in columns of its own, so `revert`, a late rate and a rollback needed no special case: the rehearsal with a build
  from the merge base showed the own values, and the new build showed the corrected ones again (`handoff.md`, Older build).
- The tasks passed one `./verify` each; the whole-branch review ended clean in its round 2 of 5.

## Misses

- The first balance and preview test passed whatever the code did; the whole-branch review found it.
- A corrected amount without a value kept the wrong rate day when a later call named a day. No task test covered the case.
- The texts of `accept_evidence` named no correction until the review, as happened with settlements in `settle-foreign-purchases`.

## Plan deviations

- The list and `ratesToAsk` tests of tasks 1.1 and 1.3 are in `overrides.test.ts`, not in `ledger-store.test.ts`: its helpers are there.

## Skill and workflow compliance

- Tasks ran in order with `superpowers:executing-plans`; verify and the whole-branch review ran as the schema says.

## Surprises

- The row that schema step 24 adds to `ledger-store.test.ts` counted as a changed test after a failed run and needed an independent reader.

## Promote candidates

- A plan that adds something over a transaction should list every text that describes `revert`, `has_override` and `accept_evidence`.
