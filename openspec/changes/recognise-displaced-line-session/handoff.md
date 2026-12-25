# Handoff — recognise-displaced-line-session

## Change

- Change id: `recognise-displaced-line-session`
- Change folder: `openspec/changes/recognise-displaced-line-session/`

## State

- Current task: `2.2`, step 4 — the live server and the recorder run (record since 2026-12-25 02:50:53 UTC, last server start 04:16:36 UTC, so the timer ticks at about :16). Pull request #244 is merged; `main` is merged into this branch, and the tested build differs from it only in a guide sentence and a comment. The owner's answers are stored: 14 of 77 rows checked, ten categories, two merchants; the other 63 stay open by the owner's choice. Next: `finish22.sh` of the live folder ends the record after the 06:16 UTC tick, then `evidence.md`, then the sign-in elsewhere of 2.3
- Head commit: see `git log -1` on `fix/236-settle-the-two-live-line-assumptions-on`
- Tasks: `2` of `7` complete
- Live folder: `/home/dev/repos/line-mcp-live-check-236` (scripts `start.sh`, `observe.mjs`, `rehearse.ts`; app at `app-commit`)

## Verified

- `node .../observe.mjs summary rehearsal` — accepted 4, local 1, refused 1
- `summary live` counts the timer's fetches apart from those of tool calls (design D3)

## Remaining

- 2.2 to 3.3. 2.3 needs the owner: a sign-in elsewhere.

## Risks

- The owner must not sign in to LINE elsewhere before step 6 of task 2.2 is done.

## Found by the end-to-end test (2026-12-25)

- The bank sends its payment notices as flex messages (`contentType` 22, no `text`, short text in `contentMetadata.ALT_TEXT`, the merchant only in `FLEX_JSON`). `line-source-port.ts` and `sample-messages.ts` take `contentType` 0 only, so the ledger misses them: 31 of 32 payments of the last two weeks. A LINE export has the short text in square brackets, the form that the presets read. Not part of #236: the owner approved issue #243, which a thread of its own fixes on `fix/243-read-flex-messages`. When its pull request is ready, build that branch together with this one into the live folder's `app/`, restart the live server on the same data root, and go on with the test. The owner decides on the merge of #243.
- The owner's export is imported: 554 messages parsed, 553 new, and all 31 live cards equal their line in the export. The templates are not confirmed yet, so the ledger has no transaction.
- 2026-12-25 04:16 UTC: the live folder's `app/` is this branch merged with pull request #244 (fix of #243, not merged yet); the old build is `app-before-243/`, the data before it `live-before-243/` (holds the sign-in: delete it with the folder). All 461 payments of the export and of LINE are read once each, and the bank's own balances agree, except for the ATM fees below. The owner confirmed the templates; they are saved, the account is added, 76 rows need review. Next: the owner's answers on merchants and categories, the first report by `daily-report`, a `period-report`, then task 2.3.
- Findings that are not fixed: the ATM template leaves out the withdrawal fee; the preview of `apply_preset` showed no example for two of the eight templates, though the skill asks to show one of each; an account has one identifier, so a second number of the same account had to be added as a card.
- 2026-12-25: a payment made that day arrived in the ledger through LINE without an import; the review, the monthly and the weekly report worked on the owner's data.
