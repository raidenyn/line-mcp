# Handoff — break-figures-down-over-time

## Change

- Change id: `break-figures-down-over-time`
- Change folder: `openspec/changes/archive/2026-12-24-break-figures-down-over-time/`
- Pull request: https://github.com/raidenyn/line-mcp/pull/228
- Issue: https://github.com/raidenyn/line-mcp/issues/224

## State

- Current task: `none — tasks complete`
- Head commit: see the branch `feat/224-break-figures-down-over-time-and-by-two` (base `3fbcdb3`)
- Tasks: `5` of `5` complete

## Verified

- `./verify task-end` — passed at `9e9a98a`

## Change size

- Outside `openspec/changes/`: 17 files, 727 insertions, 92 deletions (estimate about 900 lines in 10 files)

## Changed existing assertions

- Two rows of "refuses %s: %j, also before setup" stated the replaced rule (`["category", "tag"]` and `["month"]` are refused): replaced by rows of refused pairs and lists

## Remaining

- Head review, ready and merge of the pull request

## Risks

- Tests named in the issue can fail on a busy machine: run their file alone, do not weaken them
