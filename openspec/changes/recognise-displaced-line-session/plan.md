Planning: detailed

# Displaced LINE Session Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans to implement this plan task by task.

**Goal:** Know what LINE answers to a displaced session and to the hourly fetch, and report the first as `session_expired`.

**Architecture:** `LineClient.sendRequest` logs LINE's numbers. An isolated copy of the server with that log runs on the owner's account, where the owner's end-to-end test uses it and the timer's fetches are recorded. The answer seen after the displacement is mapped in `classifyLineReadError` by the rule of design D5 and played back by the LINE mock.

**Tech Stack:** TypeScript, vitest, the in-repo LINE mock server, plain Node for the recorder

**Spec:** `design.md` (D1-D7), `specs/line-message-read/spec.md`, `specs/line-session-refresh/spec.md`

## Global Constraints

- Integers only from LINE's answers in the log; no text, header, body, token, name, chat id or account id in the repository, the pull request or `evidence.md`.
- No new dependency; no change of the refresh interval; no live call in a test.
- Complexity: at most 15 for a new function. `client.ts` keeps its limit of 24 (`walkHistory` has 24), `contracts.ts` 19, `server.ts` 32 (`dispatchLine` has 32: do not add to it), `state.ts` 43.
- Existing tests are not changed or weakened. Conventional Commits.
- Never two servers on one data root.

## Review Focus

- LINE sends a string, `1e300` or nothing in a code field: nothing of it in the log (Task 1.1).
- An outage code (nested 20, 101, 115) stays `unavailable` (Task 3.1).
- HTTP 401 after a refresh that failed for a moment stays `unavailable`, also with the mapping in place (Task 3.1).
- A read that LINE fails with the mapped pair on HTTP 200 instead of 4xx, or the reverse: `session_expired` too (Task 3.1).
- The daily sync writes `[LINE] HTTP` lines into the same log 24 hours after the server start (Tasks 2.2 and 2.3).

## Order and intermediate states

Tasks run in this order. 2.1 archives the commit of 1.1. 2.2 and 2.3 need the owner; the worktree stays green and pushed meanwhile. 3.1 needs the numbers of 2.3. 3.3 needs the build of 3.1 and must not delete anything before `evidence.md` is committed. No pull request is opened before 3.3 is done.

---

## Task 1.1: Log LINE's numbers

**Files:** modify `packages/line-client/src/client.ts` (`sendRequest`, line 371), test `packages/line-client/src/client.test.ts`

**Interfaces, produced** (module-private in `client.ts`):
- `logFailedAnswer(status: number, path: string, code: unknown, nestedCode: unknown): void` writes the line of D1; the nested code only together with a usable code.
- `lineHttpError(status: number, path: string, body: string): LineHttpError` holds today's parsing of a non-2xx body, moved out of `sendRequest`.

- [ ] **Step 1: Failing tests** in a new `describe('LineClient — log of a failed answer')`, with `getMessages('g1')` on a client whose `getRecentMessagesV2` gives the answer, `PATH` being that route:

| Answer | Line that the log has |
|---|---|
| HTTP 400 `{code:10051,message:'secret-text',data:{code:8,reason:'secret-reason'}}` | `[LINE] HTTP 400 on PATH: code 10051, nested code 8\n` |
| HTTP 200 with the same envelope | `[LINE] HTTP 200 on PATH: code 10051, nested code 8\n` |
| HTTP 401 `{code:10004,message:'REQUEST_NEED_LOGIN'}` | `[LINE] HTTP 401 on PATH: code 10004\n` |
| HTTP 500 `secret-text` | `[LINE] HTTP 500 on PATH\n` |
| HTTP 400 and HTTP 200 `{code:'secret-text',data:{code:8}}` | `[LINE] HTTP 400 on PATH\n`, `[LINE] HTTP 200 on PATH\n` |
| HTTP 400 `{code:1e300}` | `[LINE] HTTP 400 on PATH\n` |

  Each: exactly one line starts with `[LINE] HTTP`, and the log contains neither `secret` nor the access token. One more test: a refresh refused with HTTP 400 `{code:10201}` logs `[LINE] HTTP 400 on /api/auth/tokenRefresh: code 10201\n` and then `[LINE] Token refresh failed: status 400\n`.
- [ ] **Step 2:** `pnpm exec vitest run packages/line-client/src/client.test.ts`: the new tests fail, the others pass.
- [ ] **Step 3:** Implement. The errors thrown keep their fields and text.
- [ ] **Step 4:** The same command passes; `pnpm run complexity packages/line-client/src/client.ts` shows `sendRequest` at 23 or less.
- [ ] **Step 5:** `./verify`, tick 1.1, commit `feat(line-client): log the codes of a failed LINE answer`, push.

## Task 2.1: Isolated copy, recorder, rehearsal

**Files:** only `/home/dev/repos/line-mcp-live-check-236/` (`L` below); nothing in the repository

- [ ] **Step 1:** `mkdir -m 700 L`, then `git archive HEAD | tar -x -C L/app`, `pnpm install --frozen-lockfile` and `pnpm run build` in `L/app`.
- [ ] **Step 2:** Write `L/start.sh <name> <port>` for the runs `rehearsal`, `live` and `second` (D4's second server), with the data root `L/<name>` and the log `L/<name>.log`: starts `node L/app/packages/server/dist/cli.js` with `DATA_DIR` and `PORT` as the user service `line-mcp-236-server-<name>` (`systemd-run --user --collect --unit=…`, no restart), both output streams through a filter that puts a UTC ISO time before each line of the log. It passes `LINE_API_BASE_URL` and `BANK_REFRESH_INTERVAL_MS` only for the rehearsal. The recorder runs the same way as `line-mcp-236-recorder`. `systemctl --user stop` ends them. Check with `systemctl --user show -p ControlGroup` that both are outside `t3code-claude-*.scope`.
- [ ] **Step 3:** Write `L/observe.mjs` with Node built-ins only and these commands, each with the run's name (`rehearsal`, `live` or `second`), whose files are in `L/<name>-state/`, mode 0600. Every command that calls the server renews an MCP token that is expired or close to it from the stored refresh token first; never sign in again for that, since it would replace the observed session:
  - `sign-in`: registers a client, opens `/authorize`, saves the QR code as `qr.png`, polls `/authorize/poll`, prints the PIN when there is one, exchanges the code and keeps the tokens.
  - `chats <text>`: prints the chats whose name contains the text, for the setup only.
  - `add <chat id>`: `manage_accounts` `add_source`, base currency THB, time zone Asia/Bangkok.
  - `status`: one `ledger_status`; prints the start and end time and only `last_caught_up_at` and `last_error`.
  - `sources`: one `list_sources`; prints what `status` prints, without a fetch.
  - `record <seconds>`: until it is stopped, one `list_sources` per interval; appends `{at, last_caught_up_at, last_error}` to `record.jsonl`; a failed call is written as `{at, unreachable: true}`. On a fetch that LINE refused (D3) it stops the server's service of that run, writes that and ends.
  - `summary`: classifies the fetches by D3, prints one line per fetch (time, `timer` or `other`, class, LINE's numbers from the log), the totals and the server starts inside the record. Exit code 0 for `live` with at least two accepted fetches of the timer by the rule of D3, none refused, and no failure by LINE in the log that the record does not show (D3); it lists such failures and every failed answer of LINE; for `rehearsal` with at least 3 accepted, 1 local and 1 refused.
- [ ] **Step 4:** Rehearse. Start the mock (`tests/support/mock-line-server/cli.ts`, seeded) behind `startLineGate`, prepare `L/rehearsal` with `prepareSeededDataRoot` and use its bearer in place of `sign-in`. Refresh interval 60000 ms, `record 10`. After three accepted fetches cut the gate for one fetch, then reconfigure the mock so that the next fetch is rejected (an unknown token). `sign-in` is rehearsed separately against the mock's full login, and its `qr.png` is shown once with `send_to_user` as a Markdown image with the absolute path; when the thread does not show it, use `html_render` in the live run.
- [ ] **Step 5:** `node L/observe.mjs summary rehearsal` exits 0. Stop the server, the mock and the recorder; delete `L/rehearsal` and `L/rehearsal-state`. Copy the printed totals into the commit message or hand-off, tick 2.1, commit, push.

## Task 2.2: The timer fetches and the end-to-end test

**Files:** create `openspec/changes/recognise-displaced-line-session/evidence.md`

Steps 1 to 3 are done (2026-12-25, 02:50 UTC). They stay here for a run that must start again.

- [x] **Step 1: Ask the owner** by `task-run`'s "Ask the owner" when they are ready, with a second device that shows the code to the phone, and which chat to read. The question says that the sign-in may end the session of another server, browser or desktop app on the same account. The answer goes into `brainstorm.md` without the chat's name.
- [x] **Step 2:** `start.sh live 38236`; `sign-in live`. Show `qr.png`, embedded as a data URL, with `html_render`. Right after the scan LINE gives a PIN: send it with `send_to_user`; the owner types it into the LINE app on the phone. A code that expired is made again.
- [x] **Step 3:** `chats`, `add`, then `status` until `last_caught_up_at` is set and `last_error` is null. Start `record 600` as its service. Note the start time.
- [ ] **Step 4:** The owner's end-to-end test on this server, by the served skills `on-board-owner`, `daily-report` and `period-report`, with `call.mjs`, whose calls keep more than one minute away from a tick of the timer. It is the owner's request and no acceptance criterion: its findings go into `handoff.md` and issues, as counts only, and an answer of the owner that is still missing does not hold up step 5.
- [ ] **Step 5:** When the owner is ready for Task 2.3: `summary live`. Exit 0: go on. Too few timer fetches: wait for the next tick without a call that fetches. Two local failures in a row: find the cause first. A failure by LINE that no reading shows: look at its lines in `live.log`; ask the owner when LINE refused a fetch, else add its time to `live-state/judged.json` and name it and the reason in `evidence.md`. The recorder stopped: start it again with the same record; the server stopped by itself: `start.sh live 38236`, no new `sign-in` or `add`; name both in `evidence.md`. Refused by LINE: stop, ask the owner with the numbers.
- [ ] **Step 6:** Stop `line-mcp-236-recorder` and see that it is inactive while the server runs on. Then one `status live`: `last_error` null and `last_caught_up_at` moved. Write `evidence.md`: start and end, one line per fetch (UTC time, `timer` or `other`, class), totals, server starts, named local failures, every listed unrecorded failure and failed answer of LINE, that the 24 hours of the task were not run and that tools fetched meanwhile, and why, for the daily sync, if it ran, only the time and LINE's numbers (its log lines hold parts of ids), and `After the run: <last_error and whether last_caught_up_at moved>`. Tick 2.2, commit, push.

## Task 2.3: The displacement

- [ ] **Step 1: Ask the owner** to sign in to the same account in LINE's Chrome extension and to say when it is done.
- [ ] **Step 2:** At least five minutes from the next tick of the timer and of the daily sync: `status live`. Take the answers from `L/live.log` as D4 says; when the call came back too early, repeat `sources live` until the result is stored. A read by the timer before that call is recorded separately.
- [ ] **Step 3:** Not displaced: D4's other kinds of sign-in (the last one with `start.sh second 38237` and `sign-in second`, after which that server is stopped), then ask.
- [ ] **Step 4:** Write to `evidence.md`: the kind of sign-in, the sequence (HTTP status, code, nested code of each answer; the refresh or "no refresh was sent"), the error of `ledger_status`, and `D5 row <n>: <result>`. For the last row, ask the owner first and write the answer down. Leave the server running and displaced. Tick 2.3, commit, push.

## Task 3.1: Mapping and playback

**Files:** modify `packages/line-client/src/client.ts`, `client.test.ts`, `tests/support/mock-line-server/{contracts,server,state}.ts`, `tests/support/process-harness.ts`; create `tests/smoke/displaced-session.test.ts`

D5's last row: an approved pair counts as row 2 below only as D5 allows it; in every other case do not start this task before the revision that D5 names.

**Interfaces, produced:**
- Mock: `ExpectedRejectionKind` gets `'displaced_session'`; `MockLineState.displace(): void` and `isDisplaced(): boolean`, reset by `configure`; `POST /__mock/displace`; `RunningMock.displace(): Promise<void>`. In `handleLine`, after the HMAC check, a displaced mock answers every path under `/api/talk/thrift/Talk/`, and `LINE_ROUTES.refresh` when a refused refresh was seen, with the numbers of `evidence.md` and the message `DISPLACED_SESSION`.
- `client.ts`, only for D5 rows 2 and 3: `const SESSION_ENDED_ANSWERS: readonly { code: number; nestedCode?: number }[]` with the one pair seen and a comment with the date, and `endsSession(err: LineHttpError | LineApiError): boolean`.

- [ ] **Step 1:** Add the playback to the mock.
- [ ] **Step 2: Failing test** `tests/smoke/displaced-session.test.ts`, "reports a session displaced by another sign-in as expired": composed server on a seeded root, `add_source` for `MOCK_LEDGER_MID`, `ledger_status` with `last_error: null`, `mock.displace()`, `ledger_status` with `last_error` `{ code: 'line_session_expired', message: 'LINE session expired; log in again', at: <number> }`, and a clean mock report with the expected count of `displaced_session`. Setup and cleanup as in the outage test of `mock-line-smoke.test.ts`.
- [ ] **Step 3: Failing rows** in the `classifyLineReadError` table (rows 2 and 3 only): the pair as `LineHttpError(400)` and as `LineApiError` give `session_expired`. Rows that must hold for every result: 10051 with nested 20, 101 and 115, and 10051 alone, give `unavailable`, also with HTTP 400; `LineHttpError(401)` with the pair and `refreshFailedTransiently` gives `unavailable`.
- [ ] **Step 4:** Run the Verify command of 3.1. For D5 row 1 the tests pass at once; say so in the commit and skip step 5.
- [ ] **Step 5:** Implement the list, checked after HTTP 401; run again: all pass.
- [ ] **Step 6:** `pnpm run test:smoke`, `./verify`, tick 3.1, commit `fix(line-client): report a displaced LINE session as expired` (row 1: `test(line-client): play back the answer to a displaced LINE session`), push.

## Task 3.2: The documents

**Files:** modify `openspec/archived/design/expense-ledger/rfc-expense-ledger.md`, `specs/LINE_Chrome_API_Specification.md`, `docs/ARCHITECTURE.md`, `specs/line-message-read/spec.md` of this change

- [ ] **Step 1:** RFC, end of Amendments: `**<date>, clarification: the two live LINE assumptions.** No decision and no contract changes. Task: [#236](…)` with **Session error** (date, kind of sign-in, numbers, what `ledger_status` reported before and reports now) and **Hourly fetch** (period, number of timer fetches, results, local failures, and that the owner ended the 24 hours of the task early, so a limit that shows only over a longer time would not be seen). The entry of 2026-12-23 stays.
- [ ] **Step 2:** Protocol notes, section 4.1, after "Refresh demanded by LINE": **Session displaced by another sign-in**, with the numbers, the date and the kind of sign-in.
- [ ] **Step 3:** `docs/ARCHITECTURE.md`, "Typed range read": replace "LINE codes that signal a displaced session are not verified, so they map to `unavailable`" with what is known now, and name the codes in the log line.
- [ ] **Step 4:** Delta spec: put the numbers into "Displaced session is session_expired" and its first scenario. When D5 row 1 applied, say which existing rule covers the answer.
- [ ] **Step 5:** `pnpm exec openspec validate --all --strict`, tick 3.2, commit `docs: record how LINE answers a displaced session and the hourly fetch`, push.

## Task 3.3: Live confirmation and clean-up

- [ ] **Step 1:** Ask the owner whether the ledger of the test, which holds their answers, may be deleted or is to be kept in the owner's own private folder. Stop both services, and see that they are inactive. Replace `L/app` with an archive of the new `HEAD`, build, start it with `start.sh live 38236`, and run `status live`: `last_error.code` is `line_session_expired`. Skip it when the session is no longer displaced; say so.
- [ ] **Step 2:** Add `Mapped build: <result>`, or `Mapped build: skipped, <reason>`, to `evidence.md`, commit and push.
- [ ] **Step 3:** Stop every `line-mcp-236-*` service. List `L` and see that it holds only what this plan and the end-to-end test put there (the older build and the older copy of the data included). Delete it only after the owner's answer of step 1. When the ledger is to be kept, first copy the ledger, without the LINE sign-in and the MCP tokens, to the private folder that the owner names, and check that the copy opens and has as many transactions. Delete the scheduled tasks that still exist. Tell the owner that they can remove the server's session in the LINE app.
- [ ] **Step 4:** Run the Verify command of 3.3, tick 3.3, commit, push.

The pull request states each acceptance criterion with its evidence, that the first one is not met as written because the owner ended the 24-hour wait and the end-to-end test called tools that fetch, with the number of timer fetches seen, that the owner's review approves the Amendments entry (no merge before it), and nested codes 1, 7 and 8 as a possible follow-up when they were not all seen.
