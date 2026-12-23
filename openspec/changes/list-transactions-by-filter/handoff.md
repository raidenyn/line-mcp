# Handoff — list-transactions-by-filter

## Change

- Change id: `list-transactions-by-filter`
- Change folder: `openspec/changes/list-transactions-by-filter/`
- Task: https://github.com/raidenyn/line-mcp/issues/134 (key `expense-ledger/m1-ledger/4`)

## State

- Current step: planning is written; implementation has not started. Next is apply, task 1.1, after the conductor's instruction.
- Branch: `feat/134-list-transactions-by-filter`
- Tasks: 0 of 7 complete

## Verified

- `openspec validate list-transactions-by-filter --strict` — valid
- The tests of `plan.md` were run in a throwaway copy at `32a4157`, task by task from 1.1 to 2.3: they failed before the task's code and passed after it. The LINE route counts were measured against the mock.
- Batched planning review by claude-opus-5-6 at medium: 1 round, clean; its three low findings are fixed.
- Not run yet: `./verify task-end`, `pnpm run verify:all` (Docker smoke and pack check). They are task 3.2.

## Remaining

- Tasks 1.1 to 3.2, then apply review, verify, archive, pull request, head review, merge.

## Risks

- Name in the pull request: the additions and calls listed under "Decided without you" in `brainstorm.md`.
- A 10 ms regex timeout test of the older code failed once on a busy machine and passed when run again.
