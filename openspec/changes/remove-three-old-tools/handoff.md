# Handoff — remove-three-old-tools

## Change

- Change id: `remove-three-old-tools`
- Change folder: `openspec/changes/remove-three-old-tools/`
- Task: https://github.com/raidenyn/line-mcp/issues/142

## State

- Current task: planning is complete and reviewed; next is 1.1
- Head commit: see `git log -1` on `feat/142-remove-the-three-old-tools`
- Tasks: 0 of 6 complete

## Verified

- `pnpm exec openspec validate remove-three-old-tools --strict` — valid

## Remaining

- All tasks of `tasks.md`

## Risks

- Between tasks 1.1 and 2.1 the smoke, Docker and e2e suites still expect the old tools; `./verify` does not run them
