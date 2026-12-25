# Handoff — recognise-displaced-line-session

## Change

- Change id: `recognise-displaced-line-session`
- Change folder: `openspec/changes/recognise-displaced-line-session/`

## State

- Current task: `2.2 the 12-hour run` — running since 2026-12-25 02:50:53 UTC (recorder start; server start 02:49:29, so the timer ticks at about :49 of every hour); signed in, chat added, first catch-up succeeded. Services `line-mcp-236-server-live` and `line-mcp-236-recorder`. Scheduled tasks wake this thread at 04:21, 08:51 and 15:21 UTC; at 15:21 do step 5 of task 2.2. Until then only `summary live`
- Head commit: see `git log -1` on `fix/236-settle-the-two-live-line-assumptions-on`
- Tasks: `2` of `7` complete
- Live folder: `/home/dev/repos/line-mcp-live-check-236` (scripts `start.sh`, `observe.mjs`, `rehearse.ts`; app at `app-commit`)

## Verified

- `node .../observe.mjs summary rehearsal` — accepted 4, local 1, refused 1
- `summary live` on a synthetic record — passes; fails on a restart, a gap and too few fetches

## Remaining

- 2.2 to 3.3. 2.3 needs the owner: a sign-in elsewhere after 15:21 UTC.

## Risks

- The live run lasts 12 hours; the thread is woken by a T3 scheduled task.
