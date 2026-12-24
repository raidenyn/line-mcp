# Handoff — break-figures-down

## Change

- Change id: `break-figures-down`
- Change folder: `openspec/changes/break-figures-down/`
- Issue: https://github.com/raidenyn/line-mcp/issues/223

## State

- Current task: `1.1 Generalise the figures from categories to any breakdown`
- Head commit: see the branch `feat/223-break-the-figures-of-a-period-down-with` (base `9353e3a`)
- Tasks: `0` of `5` complete; the planning files are complete, no code is changed

## Verified

- `pnpm exec openspec validate --all --strict` — passed
- The diffs of `plan.md`, applied in order to `9353e3a`, give the prototype whose tests are named there

## Remaining

- Tasks 1.1 to 3.2, then receipt, verify, archive and the pull request

## Risks

- Six tests named in the issue can fail on a busy machine: run their file alone, do not weaken them
- The Docker smoke did not run on the prototype: task 3.2 runs it with `pnpm run verify:all`
