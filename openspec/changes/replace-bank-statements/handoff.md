# Handoff — replace-bank-statements

## Change

- Change id: `replace-bank-statements`
- Change folder: `openspec/changes/replace-bank-statements/`
- Issue: https://github.com/raidenyn/line-mcp/issues/260 (task `statement-reconciliation/m1/7`)

## State

- Current task: `3.1 Gate`; then the ship flow of the schema
- Head commit: the commit that holds this file, on `feat/260-replace-a-statement-without-double-count`
- Tasks: `9` of `10` complete; `3.1` is ticked after its gate passed

## Verified

- The `Verify:` command of each task of `tasks.md` — passed, at the commits its evidence names
- `pnpm exec openspec validate --all --strict` — passed
- `./verify task-end` — passed at `189d0f3`; it runs again on the commit that holds this file, with its result in the pull request

## Remaining

- Apply reviews, receipt, verify and finalize of the schema, then the pull request (`Closes raidenyn/line-mcp#260`).

## Risks

- The change is much larger than the estimate of the task (about 600 lines, 9 files).
- The fast `./verify` exceeds its 60 s budget for this diff, and tests with time limits can fail on a loaded host; `./verify task-end` covers both.
