# Handoff — recognise-reversals

## Change

- Change id: `recognise-reversals`
- Change folder: `openspec/changes/recognise-reversals/`
- Issue: https://github.com/raidenyn/line-mcp/issues/192

## State

- Current task: 1.1, not started. The plan is complete and reviewed; implementation waits for the apply instruction of the conductor
- Head commit: the planning commit on `feat/192-recognise-reversals-by-a-template-hint` (base `292fa7a`)
- Tasks: `0` of `4` complete

## Verified

- `pnpm exec openspec validate recognise-reversals --strict` — passed
- The code and tests of the plan ran in a throwaway clone of `292fa7a`; see "Dependencies and intermediate states" in `plan.md`

## Remaining

- Tasks 1.1, 1.2, 2.1, 2.2, then verify, the pull request and its merge

## Risks

- Three tests named in the issue can fail on a busy machine: run their file alone, do not weaken them
