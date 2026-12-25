# Handoff — recognise-displaced-line-session

## Change

- Change id: `recognise-displaced-line-session`
- Change folder: `openspec/changes/archive/2026-12-25-recognise-displaced-line-session/` (archived)

## State

- Current task: none — all tasks, the whole-branch review, verify and the archive are done; pull request https://github.com/raidenyn/line-mcp/pull/245 is open
- Head commit: see `git log -1` on `fix/236-settle-the-two-live-line-assumptions-on`
- Tasks: `7` of `7` complete
- Live folder: deleted. The owner keeps a copy of the ledger, without the sign-in, in their own private folder

## Verified

- `node .../observe.mjs summary rehearsal` — accepted 4, local 1, refused 1
- The live check: see `evidence.md`
- Full smoke suite: 99 passed

## Remaining

- The owner's approving review of pull request #245, then its merge.

## Risks

- The owner's review of the pull request approves the entry in the RFC's Amendments; no merge before it.

## Found by the end-to-end test (2026-12-25)

- The ledger did not read flex messages. Fixed by pull request #244 (issue #243), part of this branch's base.
- Import, live catch-up, on-boarding, review and reports worked together on the running server.
- Product defects that are not fixed: the ATM template of the `scb` preset omits a withdrawal fee; the preview of `apply_preset` shows no example for some templates, though the skill asks to show one of each; an account holds one identifier only.
