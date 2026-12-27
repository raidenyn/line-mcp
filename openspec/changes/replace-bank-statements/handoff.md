# Handoff — replace-bank-statements

## Change

- Change id: `replace-bank-statements`
- Change folder: `openspec/changes/replace-bank-statements/`
- Issue: https://github.com/raidenyn/line-mcp/issues/260 (task `statement-reconciliation/m1/7`)

## State

- Current task: `1.1 Add schema step 19 and staging`; planning is complete, nothing is implemented
- Head commit: the planning commit on `feat/260-replace-a-statement-without-double-count`, on top of `c190a9a`
- Tasks: `0` of `10` complete

## Verified

- `pnpm exec openspec validate --all --strict` — passed
- Planning reviews, each by a fresh reviewer: proposal round 3, design round 2, specs, tasks and plan round 1, all without a critical or high finding

## Remaining

- Tasks 1.1 to 3.1 of `tasks.md` by `plan.md`, then the ship flow of the schema and the pull request (`Closes raidenyn/line-mcp#260`).

## Risks

- The change is likely larger than the estimate of the task (about 600 lines, 9 files): the switch, informational entries and overlaps touch the store, the matcher, the comparison and the links.
- The fast `./verify` can exceed its budget on a loaded host; `./verify task-end` covers it.
