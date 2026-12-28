# Handoff — settle-foreign-purchases

## Change

- Change id: `settle-foreign-purchases`
- Change folder: `openspec/changes/settle-foreign-purchases/`
- Task: https://github.com/raidenyn/line-mcp/issues/281 (`statement-reconciliation/m2/5`)

## State

- Current task: `1.1 Store a settlement and carry it` (not started; the planning files are complete and reviewed)
- Head commit: the commit that adds this folder, on `feat/281-settle-matched-foreign-purchases-at-the`
- Tasks: `0` of `11` complete

## Verified

- `pnpm exec openspec validate --all --strict` — 14 passed, 0 failed
- No code was changed, so nothing was tested beyond the fast level of `./verify`.

## Remaining

- All tasks of `tasks.md`, in their order, by `plan.md`.

## Risks

- Those of `design.md` § Risks / Trade-offs. The run of a real older build (task 3.1) is still to be done.
