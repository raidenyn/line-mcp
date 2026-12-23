# Handoff — reread-on-template-change

## Change

- Change id: `reread-on-template-change`
- Change folder: `openspec/changes/reread-on-template-change/`
- Task: https://github.com/raidenyn/line-mcp/issues/140, branch `feat/140-read-messages-again-when-a-template-chan`

## State

- Current task: `1.1 Template store` (planned, nothing implemented)
- Head commit: the commit that adds this file, on eba5c1c of `main`
- Tasks: `0` of `7` complete
- Planning reviews: per-artifact, each ended without a critical or high finding: proposal, design, tasks and plan in round 1, specs in round 2

## Verified

- `openspec validate reread-on-template-change --strict` — valid
- `./verify` — passed, with only planning files changed
- The approach ran as a prototype in a throwaway clone, outside this repository: the tests that `plan.md` lists pass there. Nothing of it is on this branch.

## Remaining

- Tasks 1.1 to 3.2 of `tasks.md`, in order, by `plan.md`

## Risks

- `regex-executor.test.ts` "does not spawn a replacement worker before termination settles" fails at times and is unrelated (reported in PR #178)
- A rescan of a long history delays the first tool call after a template change; see `design.md` § Risks
