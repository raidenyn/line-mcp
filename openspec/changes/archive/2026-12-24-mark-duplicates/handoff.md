# Handoff — mark-duplicates

## Change

- Change id: `mark-duplicates`
- Change folder: `openspec/changes/mark-duplicates/`

## State

- Current task: `none — change complete`; the pull request is what is left
- Head commit: the head of the pull request, on `feat/198-mark-and-unmark-a-transaction-as-a-dupli`
- Tasks: `3` of `3` complete

## Verified

- `./verify task-end` at `1314e6b` — passed
- `./verify task-end` at `08a738e`, with the fix of the apply review — passed; `verify.md` reads PASS

## Changed existing assertions

- `tools/list-transactions.test.ts`: the `duplicate_of` case of "does not count a row with %s in the totals" asks for the
  marked row and checks that it is hidden otherwise; the summary test "leaves out what does not count in totals, …" reads
  the marked rows by `transaction_ids` or `marked_duplicate`; the row gains `duplicate_of`; there are 18 filter fields
- `tools/acknowledge.test.ts`: "counts the open rows of the acknowledged pages apart from all open ones" asks for the
  marked duplicate with `marked_duplicate`; the helper `pages` ends at an error instead of asking for ever
- `tools/corrections.test.ts`: "needs review on a marked duplicate too, …" marks through the tool and reads the hidden
  row by `marked_duplicate`
- `tools/classify-transactions.test.ts`: `duplicates` is no longer an unknown argument; the shape in `tools/list` gains it
- `ledger/filter.test.ts`: the list of filter fields gains `marked_duplicate`
- `ledger/acknowledge.test.ts`: what a fingerprint freezes gains `duplicate_of`

## For later tasks

- `filterConditions` hides marked duplicates, so a new query must pass `named`, and a new count must use `OPEN_UNMARKED`
- A guide recipe that uses a filter to reach every row must also cover `marked_duplicate: true`

## Remaining

- The pull request: head review, ready, merge

## Risks

- None known
