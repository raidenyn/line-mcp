# Handoff — recognise-displaced-line-session

## Change

- Change id: `recognise-displaced-line-session`
- Change folder: `openspec/changes/recognise-displaced-line-session/`

## State

- Current task: none — all tasks are done; next is the whole-branch review, `apply.md`, verify, finalize and the pull request
- Head commit: see `git log -1` on `fix/236-settle-the-two-live-line-assumptions-on`
- Tasks: `7` of `7` complete
- Live folder: deleted. The owner keeps a copy of the ledger, without the sign-in, in their own private folder

## Verified

- `node .../observe.mjs summary rehearsal` — accepted 4, local 1, refused 1
- The live check: see `evidence.md`
- Full smoke suite: 99 passed

## Remaining

- The review and the pull request.

## Risks

- The owner's review of the pull request approves the entry in the RFC's Amendments; no merge before it.

## Found by the end-to-end test (2026-12-25)

- The bank sends its payment notices as flex messages, which the ledger did not read. Fixed by pull request #244 (issue #243), merged the same day and part of this branch's base.
- The owner's export was imported (554 messages, 553 new), and all 31 messages that LINE still served equal their line in the export. Every payment is read once, and the bank's own balances agree, but for the ATM fees below. A payment of that day arrived through LINE without an import. The on-boarding, the review, a monthly and a weekly report worked on the owner's data.
- Not fixed: the ATM template leaves out the withdrawal fee; the preview of `apply_preset` showed no example for two of the eight templates, though the skill asks to show one of each; an account has one identifier, so a second number of the same account had to be added as a card.
