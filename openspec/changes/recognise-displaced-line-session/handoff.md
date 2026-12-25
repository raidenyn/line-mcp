# Handoff — recognise-displaced-line-session

## Change

- Change id: `recognise-displaced-line-session`
- Change folder: `openspec/changes/recognise-displaced-line-session/`

## State

- Current task: `2.2 the 24-hour run`
- Head commit: see `git log -1` on `fix/236-settle-the-two-live-line-assumptions-on`
- Tasks: `2` of `7` complete
- Live folder: `/home/dev/repos/line-mcp-live-check-236` (scripts `start.sh`, `observe.mjs`, `rehearse.ts`; app at `app-commit`)

## Verified

- `node .../observe.mjs summary rehearsal` — accepted 4, local 1, refused 1
- `summary live` on a synthetic record — passes; fails on a restart, a gap and too few fetches

## Remaining

- All tasks. 2.2 and 2.3 need the owner: a sign-in now, and one elsewhere a day later.

## Risks

- The live run lasts more than a day; the thread is woken by a T3 scheduled task.
