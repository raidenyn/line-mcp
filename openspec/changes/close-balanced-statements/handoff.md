# Handoff — close-balanced-statements

## Change

- Change id: `close-balanced-statements` (issue #290, task `statement-reconciliation/m3/8`)
- Change folder: `openspec/changes/close-balanced-statements/`

## State

- Current task: `1.1 Store closures and deferrals and show them` (planning is complete, nothing is implemented)
- Head commit: the commit that adds this file, on `feat/290-close-a-balanced-statement-and-reopen-it`
- Tasks: `0` of `11` complete

## Verified

- `pnpm exec openspec validate --all --strict` — 14 passed, 0 failed
- Reviews of proposal, design, specs, tasks and plan — each ended without a critical or high finding; the rounds are in `brainstorm.md`, "Decided without you"

## Remaining

- Tasks 1.1 to 3.2 in their order, by `plan.md`

## Risks

- Every write that changes something judges each closed bill again, about 14 ms for 100 entries: accepted in `design.md`, measured in task 3.1
- After task 1.4 and before 1.5 a closed bill does not open again when something changes: do not release or push for review in between
