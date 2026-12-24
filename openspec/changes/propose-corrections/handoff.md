# Handoff — propose-corrections

## Change

- Change id: `propose-corrections`
- Change folder: `openspec/changes/propose-corrections/`

## State

- Current task: none started; planning is complete and task 1.1 is next
- Head commit: the commit that holds this file, on `feat/196-propose-a-correction-when-a-checked-tran`; no source file is changed
- Tasks: 0 of 3 complete

## Verified

- `pnpm exec openspec validate --all --strict` — 12 passed
- Planning reviews of proposal, design, specs, tasks and plan — one round each, no critical or high finding, 5 low ones on tasks and plan and 3 on design and specs, all fixed
- The diffs of `plan.md`, applied to `6d720e8`, give the tested prototype exactly

## Remaining

- Tasks 1.1, 2.1 and 2.2, then the whole-branch review, apply receipt, verify and pull request

## Risks

- Existing tests that can fail on a busy machine: see "Dependencies and intermediate states" in `plan.md`
