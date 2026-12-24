# Retrospective — mark-duplicates

## Wins
- The diffs prototyped during planning applied unchanged: red was 29 failures as predicted, then 1181 tests passed.
- The apply review found a broken guide recipe (deleting a tag that a marked duplicate carries) before the pull request.

## Misses
- Planning did not check which other guides rely on a tag filter reaching every transaction; the apply review found it
  (commit `08a738e`).

## Plan deviations
- One commit beyond the plan: the fix of the review findings, with an `action` on the `conflict` of `delete_tag`.

## Skill/workflow compliance
- Tests were applied and seen failing before the code; the review's finding got its failing test first.

## Surprises
- `/tmp` was full at the start of apply; the owner asked for a cleanup.

## Promote candidates
- When a change hides rows from filters, search the guides for recipes that use a filter to reach every row.
