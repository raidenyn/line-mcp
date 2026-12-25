## Design Summary

Task [#236](https://github.com/raidenyn/line-mcp/issues/236) settles two assumptions of the expense-ledger RFC on the owner's real LINE account: how LINE answers a session displaced by a sign-in elsewhere, and whether LINE accepts the hourly fetch.

1. **Make the numbers visible.** `LineClient` writes the LINE code and nested code of every failed answer beside the HTTP status in its error output. Only integers are added.
2. **Observe.** An isolated copy of the composed server with that log runs on a data root of its own, with the default interval and one bank chat. The owner's end-to-end test uses it, while a recorder outside the repository reads `list_sources` and so sees the timer's fetches. Then the owner signs in elsewhere and one `ledger_status` call shows LINE's answer.
3. **Map.** The observed answer becomes `session_expired`, by the rule table in `design.md`. The LINE mock plays it back.
4. **Record.** The RFC's Amendments, `specs/LINE_Chrome_API_Specification.md`, `docs/ARCHITECTURE.md` and the delta specs state what was seen.

## Outcome

Outcome: ready
Authority: the task file of the accepted RFC (issue #236), which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.
Assumptions:
- The prerequisites are done: #131 (PR #163) and #135 (PR #179) are closed by merged pull requests, and the branch equals `origin/main` at `ef79588`.
- Today's client loses the numbers: `sendRequest` in `packages/line-client/src/client.ts` logs only `HTTP <status> on <path>`, logs nothing for an HTTP 200 envelope with a non-zero code, and `classifyLineReadError` gives a 401 a fixed text. Read in the code.
- A displaced session probably does not answer 401: LINE's Chrome extension 3.7.2 (`git show 'be9d868^:specs/raw/main.js'`, lines 86467-86489 and 86527-86541) signs its user out on nested Talk codes 8 (`NOT_AUTHORIZED_DEVICE`, with the reasons `AUTHENTICATION_DIVESTED_BY_OTHER_DEVICE` and `V3_TOKEN_CLIENT_LOGGED_OUT`), 7 (`NOT_AVAILABLE_USER`) and 1 (`AUTHENTICATION_FAILED`). Today all three are `unavailable`. This is what the bundle handles, not an observation of LINE. It changes no step, because the rule table in `design.md` D5 ends with "anything else: ask the owner".
- The timer needs no tool call: `LedgerRefresher.start` refreshes every source of every owner each interval, the first time after one interval, and `list_sources` in `manage-accounts.ts` reads the store only. Read in the code.
- A successful timer fetch leaves no line in the log, but it moves `last_caught_up_at`; a failed one sets `last_error` with its time. Read in `ledger-store.ts` and `refresh.ts`.
- An isolated copy can run: on 2026-12-24 a `git archive` of `HEAD` in a new folder under `/home/dev/repos` installed, built and started on a data root of its own within a minute; it was removed afterwards. `/home/dev/repos` is a disk volume, while `/tmp` is a tmpfs.
- The thread can continue after the run: T3 `schedule_task` posts once into this thread at a given time. A background command of the host ends after two hours at most.
- A user service outlives the turn: on 2026-12-24 a `systemd-run --user` probe ran in `app.slice`, outside the agent's scope `t3code-claude-*.scope`, and lingering is on for the user. A process started with `setsid` stays in that scope.
- The MCP access token lives 24 hours and renews from the stored credentials without a call to LINE (`line-auth-provider.ts`, `oauth-router.ts`).
Constraints:
- Complexity at most 15 per function; `client.ts` and the mock's files keep their limits in `biome.json`, which only go down (`AGENTS.md`).
- No text, header, body, token, name or chat id in the repository, the pull request or the log (task; `line-message-read`, "Failure messages carry no secrets").
- No new dependency, no change of the refresh interval, no release before the end of M4 (task).
- The owner ended the 24-hour wait of the first acceptance criterion on 2026-12-25. The RFC entry and the pull request state the real period and number, that the criterion is not met as written, and that a limit which shows only over a longer time would not be seen.
- Never two servers on one data root; never edit `packages/line-client/assets/ltsm/` (`AGENTS.md`, Hard rules).
- A structural change updates `docs/ARCHITECTURE.md` in the same pull request.
- Change only the error answers of the LINE mock, and put the new test in a file of its own under `tests/smoke/` (task).

## Approach and alternatives

- **Chosen: a log line that stays.** It is a few lines in the one place every LINE answer passes, helps with the next unknown code, and needs no second process between the server and LINE during the run.
- **Rejected: a recording proxy behind `LINE_API_BASE_URL`.** It changes no product code, but it terminates the owner's real tokens in a throwaway program, adds a part that can fail during the run, and leaves the next unknown code invisible again.
- **Rejected: map nested codes 1, 7 and 8 at once from the bundle.** The task maps the code that is seen. The other codes are reported in the pull request as a possible follow-up.

## Key Decisions

- The log names integers only (`Number.isSafeInteger`), so a string in a code field never reaches it.
- The mapping matches the exact pair of LINE code and nested code that was seen, and only a pair that names a lost session (nested 1, 7, 8; or 10004, 10201 alone). For any other answer the owner is asked. HTTP 401 keeps today's rule.
- The live copy, its data root and the recorder live in `/home/dev/repos/line-mcp-live-check-236` (mode 0700), outside every repository, and are deleted when the task is done.
- The branch is `fix/236-...` as the conductor gave it, instead of the `feat/<topic>` of the task's Start section.

## Work decisions

Design: detailed — the live result selects one of several mappings, and the rule for each must be fixed before the result is known.
Planning: detailed — the decision policy has no tasks-only opt-in row.
Execution: direct — the steps depend on each other in order and one live run; no disjoint deliverables.

## Review mode

Mode: per-artifact
Source: criteria
Catch-up review: 1 rounds, clean
- Downstream cost: holds — the rule table fixes the mapping, or the question to the owner, for every answer before the run.
- Reversible: holds — no removed requirement, migration or stored-format change.
- No staged review required: fails — the live run needs the owner's account, which the policy marks as Ask in a conductor run.

## Decided without you

- Review mode: per-artifact (criteria).
- Reviewer: claude-opus-5-6 at effort medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for planning reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at effort medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for apply reviews, head review (owner instruction: "Review rounds: 5")
- The numbers are made visible by a log line that stays, not by a proxy.
- Proposal review: 2 rounds, clean. Design review: 2 rounds, clean. Specs review: 1 round, clean. Tasks review: 3 rounds, clean. Plan review: 3 rounds, clean. Every low finding was fixed; the last three, all in `plan.md`, after the last round.
- Revision: proposal.md, design.md, tasks.md, plan.md after the per-artifact reviews (the owner shortened the live run from 24 hours to 12)
- Revision: proposal.md, design.md, tasks.md, plan.md after the catch-up review (the owner ended the 12-hour wait and asked for a real end-to-end test on the running server)
- Revision: specs/line-message-read/spec.md after the catch-up review (the whole-branch review: an image download writes no log line)
- Catch-up review: 1 rounds, clean
- Apply, whole-branch review: 2 rounds, clean; the four low findings of round 1 are fixed
- Head review: 1 rounds, clean; its low finding (an outdated `handoff.md`) is fixed

## Open Questions

- The two live results. `design.md` says what follows from each.

## Questions to the owner

### 2026-12-25: Start of the 24-hour run

When to start the run (a QR scan at the start, a sign-in elsewhere about a day later), which bank chat to read, and whether the rehearsal's QR image was visible. The sign-in may end the session of another server, browser or desktop app of the same LINE account.

Answer (2026-12-25): start "Later, I'll say when"; read "Another chat" (the name is asked at the start and is not recorded here). The QR image linked by file path did not load; a code embedded with `html_render` was "Visible and scans", so the real code is shown that way.

### 2026-12-25: Length of the run and the scan

The owner wrote: "I'm not ready for the scan yet. I need another device to show the image to scan it on my phone." and "Can we reduce the time from 24 to 12 hours?"

Decided: the run is 12 accepted timer fetches in 12 hours. The sign-in waits until the owner says that they are ready; a fresh code is made then.

The owner said "ready" on 2026-12-25 and named the chat (not recorded here). The sign-in with the QR code and the PIN succeeded at 02:50 UTC.

### 2026-12-25: No 12-hour wait, a real end-to-end test today

The owner wrote: "I don't want to wait 12 hours just to check one piece. All together it will take weeks." and "Let's combine all changes we made in the project and make real E2e test today."

Decided: `main` is fully contained in the running live server, so the test uses it: on-boarding, report and questions on the owner's chat by the served skills. The hourly fetches that the timer makes meanwhile are recorded, and the displacement follows on the same day. The first acceptance criterion is then reported as not met as written, with the number of timer fetches that were seen, never as 24 or 12 hours. Tools that fetch are called during the record, so only fetches at a whole number of hours after the server start count as its own.

### 2026-12-25: The test ledger, the displacement and the clean-up

- Merchants and categories of the ledger: the owner answered for a part of the rows and chose to leave the rest open. The answers are in the ledger only.
- The owner signed in with LINE's Chrome extension and said so before the call of task 2.3.
- "What should happen to the test ledger?" Answer: "Keep a copy (Recommended)". A copy without the LINE sign-in and the tokens is in the owner's private folder; everything else of the live folder is deleted.
