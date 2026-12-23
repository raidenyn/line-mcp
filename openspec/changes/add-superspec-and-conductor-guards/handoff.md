# Handoff — add-superspec-and-conductor-guards

## Change

- Change id: `add-superspec-and-conductor-guards`
- Change folder: `openspec/changes/add-superspec-and-conductor-guards/`

## State

- Current task: none; the review of the branch, the receipt, verify and finalize follow
- Head commit: `git log -1` on `chore/migrate-superspec-v6`
- Tasks: 3 of 3 complete

## Verified

- `check` of `superspec-guards` and `conductor-guards`: ok; on a copy with an edited `plugin.mjs` both exit 1 and name the file
- `head-review --pr 172`: passes, "not a Superspec PR"; `--pr 173`: fails, "no Head review line"
- `finalizePending` on a scratch repository: names `demo` with only `apply.md`, nothing once `finalize.md` exists
- `hook-runtime check`: ok; no turn end of this session was held by the conductor stop

## Remaining

- Live finalize hold on Claude Code and OpenCode; then the pull request

## Risks

- Open agent sessions keep the old rules until the hosts restart
