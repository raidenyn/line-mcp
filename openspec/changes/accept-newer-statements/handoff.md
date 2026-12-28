# Handoff — accept-newer-statements

## Change

- Change id: `accept-newer-statements`
- Change folder: `openspec/changes/accept-newer-statements/`
- Issue: https://github.com/raidenyn/line-mcp/issues/283 (`statement-reconciliation/m2/7`)

## State

- Current task: `1.1` — not started; the planning is complete and nothing is implemented
- Head commit: the commit that adds this file, on `feat/283-accept-newer-bills-that-differ-only-in-f`
- Tasks: `0` of `11` complete

## Verified

- `pnpm exec openspec validate --all --strict` — all items pass
- Planning reviews of the proposal, design, specs, tasks and plan — each ended clean; `brainstorm.md`, "Decided without you", has the rounds

## Remaining

- Tasks 1.1 to 3.2 of `tasks.md`, in their order, by `plan.md`

## Risks

- The refactoring of `entryBlockers` (1.3) could change a comparison or its token; its existing tests stay unedited.
- An older build that runs in between does not mark the versions it takes away, so the owner may be asked once more than needed; 3.1 rehearses it.
