# Handoff — ledger-health-tool

## Change

- Change id: `ledger-health-tool`
- Change folder: `openspec/changes/ledger-health-tool/`

## State

- Current task: 3.2, gates; then the whole-branch review, verify and finalize
- Head commit: the newest commit of `feat/ledger-health-tool`
- Tasks: the ticks in `tasks.md` are the record

## Verified

- The results are in `tasks.md` (evidence of each tick) and, after the gates, in `verify.md`

## Remaining

- Whole-branch review, `apply.md`, `verify.md`, archive, pull request. The owner merges: no auto-merge.

## Risks

- `./verify` (60 s limit) is at its limit for this branch, because a change of `line-client` and `bank-mcp` affects nearly every suite; `./verify task-end` has the longer limit.
- The `hermes connectors call` commands were not run against a live server.
