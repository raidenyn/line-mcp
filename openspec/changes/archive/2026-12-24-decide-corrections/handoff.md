# Handoff — decide-corrections

## Change

- Change id: `decide-corrections`
- Change folder: `openspec/changes/decide-corrections/`

## State

- Current task: `none — change complete` (the tasks; review, receipt, verify and finalize follow)
- Head commit: `8bdd3a8` on `feat/197-accept-or-reject-proposed-corrections`
- Tasks: `3` of `3` complete

## Verified

- `./verify task-end` — passed at `8bdd3a8` in 83 s
- `git diff --shortstat origin/main...HEAD -- . ':!openspec'` — 16 files, 455 insertions, 69
  deletions (the task estimated about 700 lines in 9 files)

## Changed existing assertions

- `classify-transactions.test.ts` — `corrections` left the list of unknown arguments, and the
  `tools/list` shape gained it.
- `refresh.test.ts` — the helper `decide` calls `store.classify`; its assertions are unchanged.
- `corrections.test.ts` — the causes moved to the constant `CAUSES` and the rates come from a
  variable; no assertion changed.

## Remaining

- Apply reviews, `apply.md`, `verify.md`, finalize and the pull request.
- Later tasks: `duplicates` (key 19) joins `classify` the same way.

## Risks

- none known
