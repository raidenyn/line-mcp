# Retrospective — record-manual-transactions

## Wins

- One visibility rule in `filter-sql.ts` kept hidden rows out of every query; the whole-branch review found no leak.
- The review ran once with no critical or high finding.

## Misses

- A sentence added to `ledger_status.md` changed what "them" in the next one referred to; the review found it.

## Plan deviations

- `legacy-categories.test.ts` had to call the two new tools too; the plan did not name it.

## Skill and workflow compliance

- After a lint failure in a new test file the gate asked for a non-editing review of the fix, which ran.

## Surprises

- None beyond the above.

## Promote candidates

- A plan that adds a tool should name `legacy-categories.test.ts` among the tool inventories.
