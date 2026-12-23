Planning: detailed

# Request a Time Range Again Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The owner or agent asks `manage_accounts` for any time range of a source again; what turns up is stored and needs review whatever its date.

**Architecture:** `fetchRange` completes the source port. `LedgerRefresher.requestRange` runs it beside the live catch-up, which always goes first, and reuses the existing compare and publish. A table of found message ids widens the one SQL definition of "needs review".

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (contracts and rules), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Schema steps 1 to 5 are not edited; step 6 is appended.
- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`. Only `ledger/refresh.ts` calls the source port.
- A re-request never writes `last_caught_up_at`, `last_error`, `revision` or `updated_at` of a source.
- Every argument rule is checked in the handler, inside `runTool`; Zod fields stay `z.unknown()`.
- Logs hold no chat id, message text, template or credential.
- `line-client`, `line-mcp` and the LINE cache stay as they are.
- `pnpm run lint` passes. Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session.
- In a fresh worktree run `pnpm install` once before the first command.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test below:

1. The agent lists transactions while a long range runs: no `incomplete`, and the range still ends (task 1.3).
2. A range takes longer than the wait: the repeated call reports the result instead of starting over (task 1.3).
3. A timer or list call ingests the found messages first: they still need review (task 1.3).
4. An old transaction was imported from an export and LINE now serves the message, compared at once or later: it does not appear on the review list (tasks 1.2, 1.3).
5. The same range is requested twice: nothing fails, changes or is counted again (tasks 1.3, 2.1).

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 2.1 → 3.1 → 3.2. The approach ran in a throwaway prototype at `eba5c1c`. After 1.1 the port has a member nobody calls. After 1.2 the table is empty and "needs review" gives the same rows as before. After 1.3 the refresher can run a re-request that no tool offers. Each state builds, passes its tests and can be merged.

Test files are not type-checked by `tsc -b`, so a fake source port without `fetchRange` still runs; only the fakes named below need it.

---

## Task 1.1: `fetchRange` of the source port

**Files:**
- Modify: `packages/bank-mcp/src/ledger/source-port.ts`, `packages/bank-mcp/src/line-source-port.ts`
- Test: `packages/bank-mcp/src/line-source-port.test.ts`

**Interfaces**
- Produces: `RangeResult` and `SourcePort.fetchRange(source, sinceMs, untilMs, deadlineMs, signal?)` exactly as in design § Source port.

- [ ] **Step 1: Write the failing tests** in a new `describe('LINE source port, fetchRange')`, with the file's `setup()` and `message()`:
  - `it.each([['complete', true], ['history_end', false]])`: with a text message `m1` and an image `m2` served, `fetchRange(SOURCE, 5, 9, null)` equals `{ ok: true, reachedStart, messages: [m1 as SourceMessage] }`; `getMessagesBetween` was called with `('c-1', 5, 9, { signal: undefined })`; `upsertMessages` was called once.
  - coverage `truncated`, and a separate call with `AbortSignal.abort()` as signal: `{ ok: false, error: { code: 'unavailable' } }`, and `upsertMessages` was never called.
  - `openClient` resolves `null`: `error.code` is `session_expired`.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/bank-mcp/src/line-source-port.test.ts`. Expected: the new tests fail with "fetchRange is not a function".
- [ ] **Step 3: Implement.** Add the type and the member. In the adapter, move everything of `catchUp` after the computation of its bounds (signals, `openClient` with its two errors, `fetchMessageRange` with `rejectTruncated: true`, error mapping) into one inner function that both members call. `catchUp` keeps its bounds and `caughtUpAt`; `fetchRange` passes its bounds on and sets `reachedStart` to `result.value.coverage === 'complete'`. The comment on `openClient` ("Called only by `catchUp`") now names both.
- [ ] **Step 4: Run the Verify command of 1.1.** Expected: all pass, the existing `catchUp` tests unchanged.
- [ ] **Step 5: Commit** `feat(bank-mcp): fetch a time range through the source port`.

## Task 1.2: Found messages

**Files:**
- Modify: `packages/bank-mcp/src/ledger/schema.ts`, `ledger/ledger-store.ts`, `ledger/filter-sql.ts`, `ledger/filter.ts` (the description of `needs_review`)
- Test: `packages/bank-mcp/src/ledger/ledger-store.test.ts`

**Interfaces**
- Produces, in `ledger-store.ts`:

```ts
/** The messages a re-request of a time range returned. */
export interface FoundMessages {
  source: SourceRef;
  ids: readonly string[];
  /** The owner's last transaction when the re-request started; later ones count as added by it. */
  afterSeq: number;
}
lastSeq(owner: string): number                      // 0 before the first transaction
publishRefresh(owner, caughtUp, outcomes, errors?, rates?, sources?, found?: FoundMessages): number   // transactions added by found messages
```

- [ ] **Step 1: Write the failing tests.**
  - Change the schema step assertions: every full list of steps gets step 6, the upgrade tests from steps 1, 2, 3 and 4 return `[2, 3, 4, 5, 6]`, `[3, 4, 5, 6]`, `[4, 5, 6]` and `[5, 6]`, and their names follow. Add one upgrade test from step 5: returns `[6]`, and a source and a transaction are unchanged.
  - New `describe('LedgerStore found messages')`: a source with `review_from: '2026-03-01'`, outcomes published through `publishRefresh` with facts dated `2026-01-05`:
    - published with `found` naming the message and `afterSeq: 0`: returns 1, and `transactionCounts` is `{ open: 1, needs_review: 1 }`;
    - stored first without `found`, then named with `afterSeq: lastSeq(owner)` and no outcomes: returns 0, `needs_review: 0`;
    - the same `found` published twice: returns 1 both times, no error;
    - `found` published before the message is recorded, its outcome later without `found`: `needs_review: 1`.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts`. Expected: the new and changed tests fail.
- [ ] **Step 3: Implement.** Step 6 as in design § Found messages. `publishRefresh` returns the transaction's result; after the outcomes, with `found`:

```sql
INSERT OR IGNORE INTO ledger_found_messages (owner, source, message_id, after_seq)
SELECT @owner, @source, value, @afterSeq FROM json_each(@ids);

SELECT COUNT(*) FROM ledger_messages m
JOIN ledger_transactions t ON t.id = m.transaction_id
WHERE m.source = @source AND m.message_id IN (SELECT value FROM json_each(@ids)) AND t.seq > @afterSeq;
```

  In `filter-sql.ts`:

```ts
const FOUND = `EXISTS (
  SELECT 1 FROM ledger_messages m
  JOIN ledger_found_messages f ON f.source = m.source AND f.message_id = m.message_id
  WHERE m.transaction_id = t.id AND t.seq > f.after_seq)`;
export const NEEDS_REVIEW = `(${OPEN} AND (t.date >= s.review_from OR ${FOUND}) AND t.duplicate_of IS NULL)`;
```

  The description of `needs_review` in `filter.ts` becomes: `true: open, dated on or after the review_from of its source or found by request_range, and not a marked duplicate. false: the others.`
- [ ] **Step 4: Run the Verify command of 1.2.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): remember messages found by a re-request`.

## Task 1.3: The re-request

**Files:**
- Modify: `packages/bank-mcp/src/ledger/refresh.ts`
- Test: `packages/bank-mcp/src/ledger/refresher.test.ts`, `packages/bank-mcp/src/ledger/refresh.test.ts`

**Interfaces**
- Consumes: `fetchRange` (1.1); `lastSeq`, `FoundMessages`, `publishRefresh` (1.2).
- Produces: `TimeRange`, `RangeRequestResult`, `ANSWER_KEEP_MS`, `LedgerRefresher.requestRange` as in design § The re-request.

- [ ] **Step 1: Write the failing tests.** In `refresher.test.ts` the fake port gets `fetchRange`, which records `{ source, since, until, deadlineMs, signal, end, fail }` in `ranges` as `catchUp` does in `calls`; `end()` without an argument answers `{ ok: true, messages: stored, reachedStart: true }`, and an abort answers `unavailable`. `RANGE = { sinceMs: 1000, untilMs: 2000 }`, `DONE = { ok: true, messagesFound: 1, transactionsAdded: 0, reachedStart: true }`. In `describe('requestRange')`:

| Test | Assertions |
|---|---|
| fetches exactly the range and leaves the times and errors of the source alone | one range call with 1000, 2000 and `FETCH_LIMIT_MS`, no `catchUp`; result `DONE`; the message is recorded. After a failed one: the result is the error, an export stored meanwhile is recorded, `sources()` equals the state before, `logged` is `['ledger source 1: re-request failed (session_expired)']` |
| goes on after the wait and gives its result to the next same call, once | two calls get `null` after `FETCH_WAIT_MS`, with one range call; after `end()` the message is recorded without a call; the next call gets `DONE`; the one after starts a second fetch |
| gives a late failure to the next same call only | after `null`, `end(error)`: the next call gets the error, `last_error` stays `null`, the one after fetches again |
| drops a result that nobody takes | `ANSWER_KEEP_MS` after the end, the same call starts a second fetch |
| lets a catch-up of the source go first, then starts again | `refresh()` one second into the range: its signal is aborted, one `catchUp` runs, no second range yet; the refresh ends with `error: null`; then a second range call with the same bounds and `deadlineMs: FETCH_LIMIT_MS - 1000`; result `DONE` |
| waits for a running catch-up of the source | no range call for `FETCH_STAGGER_MS`; after the catch-up ends, one with `deadlineMs: FETCH_LIMIT_MS` |
| gives way also before its fetch has started | c-2 is being caught up, a range of c-1 is queued behind it, a refresh of c-1 follows: after `FETCH_STAGGER_MS` `calls` are c-2, c-1 and `ranges` is empty; when c-1 ends the range runs |
| fetches one range of an owner at a time | ranges of c-1 and c-2: after `FETCH_WAIT_MS` only c-1 was fetched; c-2 after c-1 ends |
| counts and marks what another refresh stored during the re-request | the `exec` mock reads a payment; a message dated 200 days back is ingested by a `refresh()` that interrupts the range: `needs_review: 0`; when the restarted range ends: `transactionsAdded: 1`, `needs_review: 1` |
| rejects when the port throws, and logs it when nobody waits | a waiting call rejects and nothing is logged; without a waiting call one line `ledger refresh in the background failed (TypeError)`, and the next same call rejects |
| ends with the refresher | `close()` during a range: the call gets `unavailable`; a later call too, without a fetch |

  In `refresh.test.ts` the fake port gets `fetchRange`, answering the stored messages. In `describe('requestRange: marks')`, with a message 200 days before `START`:
  - the template file is broken (`{`) during the re-request: `messagesFound: 1, transactionsAdded: 0`, nothing recorded; after restoring the file and one `refresh()`: `{ open: 1, needs_review: 1 }`;
  - with a rate of 33.835 for the message's day, `PAY 10 USD` is requested: `transactionsAdded: 1`, `base_amount: 33835`, `fx_rate: 33.835`;
  - `it.each([false, true])`: `export-1` has a transaction, then the port holds `m1` with the same text and time in its place; request the range, with the template file broken when `true`, restore it, request again: both `transactionsAdded: 0`, one record `m1` with the old transaction id, transactions unchanged, `{ open: 1, needs_review: 0 }`.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/bank-mcp/src/ledger/refresher.test.ts packages/bank-mcp/src/ledger/refresh.test.ts`. Expected: the new tests fail with "requestRange is not a function".
- [ ] **Step 3: Refactor without a change in behaviour**, existing tests green after it:
  - `fetchKey(owner, source)` for the key of a source; one constant for 'The server is stopping'.
  - `inTurn(owner, work)`: the owner's queue and the stagger timer, taken out of `fetch()`. `work` deletes its own entry of `fetches` before `inTurn` lets the next one start.
  - `ingest(owner, port, asked, states, found?)` returns `{ refreshed, added }`: `refreshed` maps over `states`, which is empty for a re-request, and `added` is what `publishRefresh` returns. It looks up and passes `rates` and `sources` (the asked ones) for a re-request too.
- [ ] **Step 4: Implement the re-request.** `requestRange` is tracked like `refresh`; it finds or starts the entry in `requests` (key: owner, provider, source id, both bounds), races its `done` against the wait, and removes the entry when it got the result or the exception. `done` is tracked as well: `lastSeq`, `fetchRange` below, one log line on failure, `ingest`. On settling, an unref'd timer drops the entry after `ANSWER_KEEP_MS`; removing always checks that the entry is still the same one. The order of fetches is the part that is easy to get wrong:

```ts
interface RangeAttempt { pause: AbortController; ended: Promise<void> }   // in `attempts`, by fetchKey

private async fetchRange(owner, source, range, port): Promise<RangeResult> {
  // First wait for the owner's range before this one (`rangeQueues`), and let the next one start in a `finally`.
  let endAt: number | undefined;
  for (;;) {
    for (let running = this.fetches.get(key); running; running = this.fetches.get(key)) await running.done.then(noop, noop);
    // No await from here until the attempt is registered, so a catch-up either was seen above or will find it.
    endAt ??= Date.now() + FETCH_LIMIT_MS;
    const limit = endAt;
    const pause = new AbortController();
    const signal = AbortSignal.any([this.stopping.signal, pause.signal]);
    const fetched = this.inTurn(owner, async (): Promise<RangeResult> => signal.aborted
      ? { ok: false, error: { code: 'unavailable', message: this.stopping.signal.aborted ? STOPPING_MESSAGE : 'The range could not be fetched in time' } }
      : port.fetchRange(source, range.sinceMs, range.untilMs, Math.max(0, limit - Date.now()), signal));
    this.attempts.set(key, { pause, ended: fetched.then(noop, noop) });
    // await `fetched`; delete the attempt in a `finally`
    const paused = pause.signal.aborted && !this.stopping.signal.aborted && Date.now() < limit;
    if (result.ok || !paused) return result;
  }
}
```

  In `fetch()`, when it starts a new catch-up: take `attempts.get(key)`, abort its `pause` at once, not only when the catch-up's turn comes, and await its `ended` inside the turn before `callPort`.
- [ ] **Step 5: Run the Verify command of 1.3.** Expected: all pass.
- [ ] **Step 6: Commit** `feat(bank-mcp): request a time range of a source again`.

## Task 2.1: The action

**Files:**
- Modify: `packages/bank-mcp/src/tools/manage-accounts.ts`
- Test: `packages/bank-mcp/src/tools/ledger-tools.test.ts`

**Interfaces**
- Consumes: `deps.refresher.requestRange`, `RangeRequestResult` (1.3); `startOfDay`, `dayMs` (`ledger/dates.ts`); `fetchError` (`ledger/errors.ts`); `parseDay`.
- Produces: the answer in design § The action.

- [ ] **Step 1: Write the failing tests.**
  - Add to the `invalid_argument` cases: `request_range` without `date_to`; with `date_from: '2026-02-30'`; with `date_to` before `date_from`; with an `idempotency_key`; and `list_sources` with `date_from`. Add a valid `request_range` to the `setup_required` cases.
  - New `describe('request_range')`. Setup: `setupLedger('u-alice')`, `review_from` set to `2026-03-01`, a template `PAY <amount> <currency>` with `amount_sign: 'debit'`, and one payment of 10 March ingested by `list_transactions`. `JANUARY` is the request for `2026-01-01` to `2026-01-31`:
    - **criterion 1**: LINE serves two payments and one other text of January, and the cache already holds an unrecorded payment of 1 February. The answer equals `{ range: { …, timezone: 'Asia/Bangkok', status: 'done', messages_found: 3, transactions_added: 2, reached_start: true } }`; the bounds given to LINE are `2026-01-01T00:00:00+07:00` and one millisecond before `2026-02-01T00:00:00+07:00`; the March row keeps its id; `needs_review: true` in date order returns 5 January, 6 January and 10 March, not February; `ledger_status` counts `{ open: 4, needs_review: 3 }`.
    - **criterion 2**: LINE fails with `session_expired`: no `isError`, `status: 'failed'`, `error: { code: 'line_session_expired', message }`; `get_source` answers as before; with LINE back, `list_transactions` has no `incomplete`.
    - **criterion 3**: a stored January payment is served unchanged: `messages_found: 1, transactions_added: 0`, and the rows with their changes are equal to those before. Served with another amount: the same ids, the new amount, changes `new`, `revised`, and `needs_review: false`. The test's fake cache keeps the first copy of an id, so remove the old one from `cached` first; the real cache replaces it.
    - with LINE's coverage `history_end`: `status: 'done'`, `reached_start: false`; with `vi.spyOn(LedgerRefresher.prototype, 'requestRange')` resolving `null`, restored afterwards: no `isError`, `status: 'running'`, a `message`, and none of the fields of the other two;
    - a found message that no template reads and that later has a readable text needs review;
    - an unknown source and another owner's source are `not_found` without a fetch; `0001-01-01` to `1969-12-31` is `done` with the bounds 0 and 0 in `Asia/Bangkok`, and `done` too with the owner timezone `America/New_York`, with the end not before the start.
  - In `tools/list`: `date_from` and `date_to` have the type `string`.
- [ ] **Step 2: Run** `pnpm exec vitest run packages/bank-mcp/src/tools/ledger-tools.test.ts`. Expected: the new tests fail, `request_range` being an unknown action.
- [ ] **Step 3: Implement.** The action, its allowed fields `provider`, `source_id`, `date_from`, `date_to`, the two declared fields, and `Perform` may return a promise. The bounds:

```ts
const sinceMs = Math.max(0, startOfDay(timezone, dayMs(from)));
const untilMs = Math.max(sinceMs, startOfDay(timezone, dayMs(to) + DAY_MS) - 1);
```

  Texts:
  - `date_from`: "The first day to fetch again, YYYY-MM-DD in the owner timezone."; `date_to`: "The last day to fetch again, included. YYYY-MM-DD in the owner timezone."
  - `message` of `running`: "LINE is still being read and what it returns will be stored. Repeat this call to get the result."
  - The tool description says: what `request_range` does and needs; that added transactions need review whatever their date and stored ones keep their id; the three values of `status`; that a failure is not repeated in later answers; that with `reached_start` false an export has to be imported. "Every write accepts idempotency_key and expected_revision; read actions and request_range do not."
- [ ] **Step 4: Run the Verify command of 2.1.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): add request_range to manage_accounts`.

## Task 3.1: Docs

**Files:** `packages/bank-mcp/docs/guide/tools/{manage_accounts,ledger_status,list_transactions}.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: `manage_accounts.md`.** A row in the action table; `request_range` among the actions that refuse write keys; `line_session_expired` in the error table also appears in the answer of `request_range`. A section "Ask for a time range again": when to use it (a gap, or history from before the ledger), the days and their timezone, the answer with each field and `status`, what to do for `running` (repeat the call; the result waits ten minutes), for `failed` (tell the owner, no later answer repeats it), and for `reached_start: false` (import an export with the messenger tools). It says that a long or old range is slow because LINE is read back from today, and that a fetch ends after ten minutes.
- [ ] **Step 2: `ledger_status.md`, `list_transactions.md`.** The definition of `needs_review` adds "or found by `request_range`".
- [ ] **Step 3: Both overviews.** A workflow row "Close a gap in history": `manage_accounts` (`request_range`) → `list_transactions` with `needs_review`.
- [ ] **Step 4: `README.md`.** The `manage_accounts` row of the tool table and one step in "Expense ledger".
- [ ] **Step 5: `docs/ARCHITECTURE.md`.** `manage_accounts`: the action. Ingest: `fetchRange`, `requestRange`, one range per owner, the catch-up goes first, the result kept in memory for ten minutes. Filter set: found messages in "needs review". `line-source-port.ts`: both fetches. The owner-scoped table list: `ledger_found_messages`.
- [ ] **Step 6: Run the Verify command of 3.1 and commit** `docs(bank-mcp): describe the re-request of a time range`.

## Task 3.2: Gate

- [ ] **Step 1:** Write `handoff.md` from `openspec/templates/handoff.md`, commit, and run `./verify task-end` on the clean checkout with a shell timeout of at least 320 s. Expected: it passes.
- [ ] **Step 2:** Record the result and `git diff --stat origin/main...HEAD -- . ':!openspec'` in `handoff.md` and commit `docs(openspec): record the gate of request-time-range-again`. The proof belongs to one tree, so run the gate again before the push, as `AGENTS.md` says.
