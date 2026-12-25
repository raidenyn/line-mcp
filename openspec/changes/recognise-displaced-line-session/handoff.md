# Handoff — recognise-displaced-line-session

## Change

- Change id: `recognise-displaced-line-session`
- Change folder: `openspec/changes/recognise-displaced-line-session/`

## State

- Current task: `2.2 the 12-hour run` — waiting for the owner to say when to start; then `start.sh live 38236`, `sign-in live`, show `qr.png` with `html_render`
- Head commit: see `git log -1` on `fix/236-settle-the-two-live-line-assumptions-on`
- Tasks: `2` of `7` complete
- Live folder: `/home/dev/repos/line-mcp-live-check-236` (scripts `start.sh`, `observe.mjs`, `rehearse.ts`; app at `app-commit`)

## Verified

- `node .../observe.mjs summary rehearsal` — accepted 4, local 1, refused 1
- `summary live` on a synthetic record — passes; fails on a restart, a gap and too few fetches

## Remaining

- 2.2 to 3.3. 2.2 and 2.3 need the owner: a sign-in when they say they are ready (with a second device that shows the code), and one elsewhere about 12 hours later.

## Risks

- The live run lasts 12 hours; the thread is woken by a T3 scheduled task.
