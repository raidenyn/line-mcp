# Handoff — reread-changed-messages

## Change

- Change id: `reread-changed-messages`
- Change folder: `openspec/changes/archive/2026-12-23-reread-changed-messages/`
- Input: https://github.com/raidenyn/line-mcp/issues/136 (`expense-ledger/m1-ledger/6`)

## State

- Current task: `none — all tasks done; change archived; next: the draft pull request, its checks, head review and merge`
- Branch: `feat/136-read-changed-messages-again-and-keep-ide`
- Tasks: `6` of `6` complete
- The code and tests were prototyped during planning; apply took each task's tests first, saw them fail, then applied the implementation (2.2 passes without new production code, and fails with the id-change rule disabled).

## Verified

- `openspec validate reread-changed-messages --strict` — `valid`
- `./verify task-end` at `abe72c6` — passed (81 s)
- Whole-branch review: round 1 had 2 low findings, round 2 none; one low is fixed (`6a839ed`, a queued refresh read an old timezone), one is deferred (a record keeps its `duplicate_group` after its text changes, so two groups can join through it)
- `git diff --shortstat origin/main...HEAD` at `abe72c6`: 25 files, 1825 insertions, 106 deletions; without `openspec/`: 17 files, 873 insertions, 106 deletions
- Changed existing assertions: the schema step lists in `ledger-store.test.ts`; `changed_since` is no longer a refused value in `filter.test.ts`; the exact row in `list-transactions.test.ts` has `possible_duplicates`

## Remaining

- The pull request: draft, checks, head review, ready, merge.

## Risks

- None known beyond those in `design.md`.
