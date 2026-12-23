# Handoff — reread-on-template-change

## Change

- Change id: `reread-on-template-change`
- Change folder: `openspec/changes/reread-on-template-change/`
- Task: https://github.com/raidenyn/line-mcp/issues/140, branch `feat/140-read-messages-again-when-a-template-chan`

## State

- Current task: `none — change complete`; apply receipt and verification next
- Head commit: `18d9649` (last code and doc commit) on `feat/140-read-messages-again-when-a-template-chan`
- Tasks: `7` of `7` complete

## Verified

- `Verify` commands of tasks 1.1 to 3.1 — passed; see the evidence on each tick in `tasks.md`
- Change size, `git diff --shortstat origin/main...18d9649` — 36 files changed, 1919 insertions, 120 deletions (planning files included)
- `./verify task-end` at `4ae1aff` — passed; whole-branch review: 0 critical, 0 high, 2 low (deferred)
- Existing assertions changed only in `ledger-store.test.ts`: the lists of schema steps, the exact columns and three test names

## Remaining

- The apply receipt, verification and the pull request

## Risks

- `regex-executor.test.ts` "does not spawn a replacement worker before termination settles" fails at times and is unrelated (reported in PR #178)
- `list-transactions.test.ts` paging can lose rows under a loaded run, when a real regex worker passes its 100 ms timeout; it passed on the retry
- A rescan of a long history delays the first tool call after a template change; see `design.md` § Risks
