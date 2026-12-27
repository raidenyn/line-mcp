# Handoff — record-manual-transactions

## Change

- Change id: `record-manual-transactions`
- Change folder: `openspec/changes/record-manual-transactions/`

## State

- Current task: `1.1 Schema step 14 and the copy` (not started; planning is complete)
- Head commit: the commit that adds this file, on `feat/255-record-and-undo-manual-ledger-entries`
- Tasks: `0` of `7` complete

## Verified

- `pnpm exec openspec validate --all --strict` — 14 passed, 0 failed
- Planning reviews of the proposal, the design, the specs, the tasks and the plan — each ended without a critical or high finding

## Remaining

- Tasks 1.1 to 3.1 of `tasks.md` by `plan.md`, then the ship flow of the schema

## Risks

- Between 1.3 and 2.1 the inventories and the skill check of `packages/server` fail; `./verify` does not run them, so run `pnpm run verify` at the end of 2.1 and push nothing before.
- 2.2 edits comments of `Dockerfile` and `docker-compose.yml`, so the gate needs `pnpm run verify:all` and a Docker daemon.
