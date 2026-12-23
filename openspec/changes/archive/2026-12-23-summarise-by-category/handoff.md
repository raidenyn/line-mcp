# Handoff — summarise-by-category

## Change

- Change id: `summarise-by-category`
- Change folder: `openspec/changes/summarise-by-category/`

## State

- Current task: `none — tasks complete`
- Head commit: see the branch (base `285ef44`)
- Tasks: `3` of `3` complete

## Verified

- `./verify task-end` — passed at `6cbadc5`
- `pnpm exec openspec validate summarise-by-category --strict` — passed
- `pnpm run verify:all` — not run: no Docker or line-client packaging file changed

## Change size

- Outside `openspec/changes/`: 15 files, 358 insertions, 13 deletions

## Changed existing assertions

- None. The last list call of the smoke test also asks for the summary.

## Remaining

- Receipt, verify, archive, pull request

## Risks

- Three tests named in the issue can fail on a busy machine: run their file alone, do not weaken them
