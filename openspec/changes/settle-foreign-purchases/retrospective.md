# Retrospective — settle-foreign-purchases

## Wins

- The value under a settlement stays in its own columns, so ingest, late rates and rollback needed no special case: the round trip through an
  older version and the rehearsal with a real older build matched `design.md` § Risks.
- One judgement for offering and accepting: `set_settlement` checks through the same comparison that offers `settle`.

## Misses

- The texts of `revert` and `has_override` were left without settlements until the whole-branch review, one guide sentence being false.
  No task named the places that describe what lies over a transaction.

## Plan deviations

- `settled-value.test.ts` is under `tools/`, not `ledger/`: the import boundary forbids a ledger test that uses the tool test support.

## Skill and workflow compliance

- Tasks ran in order with `superpowers:executing-plans`; verify and the whole-branch review ran as the schema says.

## Surprises

- A test of 100 settlements first needed the chat marked as read past the bill, else every pair asked for the owner (`not_caught_up`).

## Promote candidates

- A plan that adds something that lies over a transaction should list every text that describes `revert` and `has_override`.
