# Handoff — break-figures-down

## Change

- Change id: `break-figures-down`
- Change folder: `openspec/changes/break-figures-down/`
- Issue: https://github.com/raidenyn/line-mcp/issues/223

## State

- Current task: `none — tasks complete`
- Head commit: see the branch `feat/223-break-the-figures-of-a-period-down-with` (base `9353e3a`)
- Tasks: `5` of `5` complete

## Verified

- `./verify task-end` — passed at `c89c6e2`
- `pnpm run verify:all` — passed at `c89c6e2`: 2,291 tests, 8 Docker smoke tests, 7 pack check tests
- `pnpm exec openspec validate --all --strict` — passed

## Change size

- Outside `openspec/changes/`: 36 files, 1,043 insertions, 149 deletions (estimate about 1,200 lines in 28 files)

## Changed existing assertions

- Counts and lists of tools, guides and filter fields, and the LINE requests of the daily report, include the new ones
- `figures.test.ts` follows the new signature of `summarise`

## Remaining

- Receipt, verify, archive, pull request

## Risks

- Tests named in the issue can fail on a busy machine: run their file alone, do not weaken them
