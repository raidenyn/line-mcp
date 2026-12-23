Planning: detailed

# Answer sample_messages in the Tool Envelope Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step (`Execution: direct`). Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** `sample_messages` returns a structured, bounded result with shortened text and typed errors, like every bank tool.

**Architecture:** `sample-messages.ts` checks dates, sorts and cuts a page. `line-read-failure.ts` turns a failed read into a `LedgerError`. The tool checks its arguments, reads through the cached reader and answers through `runTool`.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (contracts), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`; `bank-mcp` never imports `line-mcp`.
- Zod fields stay `z.unknown().optional()`; every rule runs in the handler and answers `invalid_argument` with `details.field`. No read before all checks pass.
- `count` 1 to 50, default 20. Raw text at most 500 characters, by `truncateRawText`.
- Never put text of a message or of a failed read in an error or on stderr. Failures that reach `runTool` are logged as in every bank tool.
- `pnpm run lint` passes. Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session.

## Review Focus

1. Several messages in the same millisecond, returned by the cache in another order on the next page: each comes once — task 2.1, "pages through messages of one millisecond in any stored order".
2. The agent sends a cursor and forgets `since`: a clear `invalid_argument`, not the newest messages — task 2.1, "refuses a cursor of another call".
3. A bank message longer than 500 characters whose preset anchor is at its end: the preset is still suggested — task 2.1, "shortens a long text and matches presets on the full one".
4. `since: "2026-02-31"`: refused, not read as 3 March — tasks 1.2 and 2.1.
5. The owner's credentials are gone, not only refused: `line_session_expired`, without the account id — tasks 1.1 and 2.1.

## Order and intermediate states

1.1 → 1.2 → 2.1 → 3.1 → 2.2 (added after the apply review; `./verify task-end` runs again after it). 2.1 needs the exports of 1.1 and the functions of 1.2. After 1.1 and 1.2 the tool answers as before,
except that equal times now have a fixed order. After 2.1 only README, the overview and ARCHITECTURE describe the old answer.
Every task leaves the build, the lint and all suites passing.

---

## Task 1.1: Typed errors of the cached read

**Files:** modify `packages/line-client/src/index.ts`, `packages/line-mcp/src/request-client.ts`; test `packages/line-mcp/src/request-client.test.ts`.

**Interfaces, produced** (exported by `@raidenyn/line-client`, as they are in `client.ts`):

```ts
export class LineHttpError extends Error { constructor(status: number, path: string, /* … */) }
export class LineNotAuthenticatedError extends Error { constructor(message: string, options?: { cause?: unknown }) }
export function classifyLineReadError(err: unknown, context?: { refreshFailedTransiently?: boolean }): LineReadError;
```

- [ ] **Step 1: Failing test** in `request-client.test.ts`: "a missing credential is a missing session". A factory whose `resolveCredentials` resolves `null` rejects; the caught error is `instanceof LineNotAuthenticatedError`, its message is `No LINE credentials available for u-smoke`, and `classifyLineReadError(error).kind` is `session_expired`.
- [ ] **Step 2: Run it.** `pnpm exec vitest run packages/line-mcp/src/request-client.test.ts` — fails: the name is not exported.
- [ ] **Step 3: Implement.** Add the three names to the value export of `./client` in `index.ts`; throw `LineNotAuthenticatedError` in place of `Error` in `createRequestClientFactory`, same text.
- [ ] **Step 4: Verify** with the command of task 1.1 in `tasks.md` — passes.
- [ ] **Step 5: Commit** `feat(line-client): export the classification of a failed read`.

## Task 1.2: Dates, order and pages

**Files:** modify `packages/bank-mcp/src/sample-messages.ts`, `packages/bank-mcp/src/ledger/validation.ts`; tests beside them.

**Interfaces, produced:**

```ts
// sample-messages.ts; parseSampleUntilBound also ends a bare year with it (task 2.2)
export type SamplePosition = [number, string]; // time in epoch ms, message id
export function parseSampleDate(value: unknown, field: 'since' | 'until'): number | undefined;
export function filterSampleMessages(messages: Message[], untilMs?: number): Message[]; // now sorted by time, then id
export function pageSampleMessages(sorted: Message[], count: number, after?: SamplePosition): { page: Message[]; last: SamplePosition | null };
// validation.ts
export function parseLimit(value: unknown, field = 'limit', fallback = PAGE_DEFAULT, max = PAGE_MAX): number;
```

- [ ] **Step 1: Failing tests** in `sample-messages.test.ts` and `validation.test.ts`:
  - `parseSampleDate(undefined, 'since')` is `undefined`; `'2026-05-01'` and `'2026-05-01T00:00:00Z'` give `Date.UTC(2026, 4, 1)`; for `until`, `'2026-05-31'` and `'2026-05'` give `Date.UTC(2026, 4, 31, 23, 59, 59, 999)`.
  - It throws a `LedgerError` with `invalid_argument` and `details.field` for `'yesterday'`, `''`, `5`, `null`, `'2026-02-31'`, `'2026-2-31'`, `'2026/02/28'`, `'Feb 28 2026'`, and for `until` `'2026-04-31T00:00:00Z'`.
  - `filterSampleMessages` puts ids `d, b, a` of one time in the order `a, b, d`.
  - `pageSampleMessages` of five messages of one time by two gives 2, 2, 1; `last` is `[time, id]` of the last message of the page and `null` on the last page, also when that page is full; an empty list gives `{ page: [], last: null }`.
  - `parseLimit(undefined, 'count', 20, 50)` is 20; `51` throws with `details.field: 'count'` and the text `count must be an integer from 1 to 50`; `parseLimit(200)` stays 200.
- [ ] **Step 2: Run them** — fail: the functions do not exist.
- [ ] **Step 3: Implement.** Ids compare with `<`, in code unit order, not `localeCompare`. A date must follow the grammar in `design.md` § Arguments, and its first ten characters, when it names a day, must pass `isDay`, because the runtime reads 31 February as 3 March.
- [ ] **Step 4: Verify** with the command of task 1.2 — passes.
- [ ] **Step 5: Commit** `feat(bank-mcp): check the dates of a message sample and cut it into pages`.

## Task 2.1: The tool

**Files:** create `packages/bank-mcp/src/line-read-failure.ts`, `packages/bank-mcp/src/tools/sample-messages.test.ts`; rewrite `packages/bank-mcp/src/tools/sample-messages.ts`, `packages/bank-mcp/docs/guide/tools/sample_messages.md`; modify `packages/bank-mcp/src/register-tools.test.ts`, `packages/bank-mcp/src/ledger/errors.ts` (comment), `tests/support/smoke-helpers.ts`, `tests/smoke/mock-line-smoke.test.ts`.

**Interfaces:** consumes 1.1 and 1.2, `runTool`, `truncateRawText`, `parseLineSourceId`, and `queryHash`, `encodeCursor`, `decodeCursor<SamplePosition>`, `isPosition` of `ledger/cursor.ts`. Produces `readFromLine<T>(read: () => Promise<T>): Promise<T>`.

- [ ] **Step 1: Failing tool tests** in `sample-messages.test.ts`, through an MCP `Client` on `InMemoryTransport` as in `list-transactions.test.ts`, with a fake `MessageReader` over a list `stored` that can fail and that records its calls. Each answer is also checked for `content` being the JSON of `structuredContent`.
  - "gives each text message its time and text, oldest first": exactly `{ messages: [{ time: '2026-05-01T00:00:00.000Z', raw_text: 'text a' }, …], next_cursor: null, preset_suggestions: [] }`; an image is left out.
  - "answers an empty chat with empty lists".
  - "shortens a long text and matches presets on the full one": `raw_text` is 499 characters and `…`; a preset with the pattern `END (?<original_amount>\d+)$` is suggested with `matched_count: 1`.
  - "without since returns the newest messages and no cursor": 60 stored, the last 20 returned, one `getMessages` call.
  - "with since returns at most count messages and the rest by the cursor, each once": 120 stored, `count: 50` gives pages of 50, 50, 20, equal to `stored` in order; without `count` 20.
  - "ends with null when the last page is full": 40 stored, pages 20, 20.
  - "pages through messages of one millisecond in any stored order": five ids of one time, `stored` reversed between the pages, each once.
  - "neither repeats nor skips when a message arrives between the pages".
  - "keeps until on every page".
  - "suggests presets for the messages of the page": 8 and then 2 of 10 matching messages with `count: 8`.
  - "accepts a cursor for the same dates written differently and with another count".
  - "refuses a cursor of another call": other `since`, `until` or `chatMid`, no `since`, the text `x`; `invalid_argument`, field `cursor`, no read.
  - "refuses a wrong argument before any read": `since` `yesterday`, `2026-02-31`, `''`, `5`; `until` `nope`, `2026-04-31T00:00:00Z`, `null`; `count` 0, 51, `'20'`; `chatMid` missing, `../x`; `limit: 5`.
  - "answers line_session_expired": for `new LineHttpError(401, '/p')` and `new LineNotAuthenticatedError('No LINE credentials available for u-secret')`, with and without `since`; the error is exactly `{ code, message: 'LINE session expired; log in again', action: 'Sign in to LINE again, then repeat the call.' }`.
  - "answers a typed error without the text of the failure": `new LineHttpError(503, '/p')` and `new SyntaxError('secret')`; `internal_error`, `details: { reason: 'line_unavailable' }`, message `The messages could not be read. ` plus the message of `classifyLineReadError`, `action: 'Try again later.'`; stderr gets only `sample_messages could not read: LineHttpError` or `SyntaxError`.
  - "advertises the arguments and their types" in `tools/list`.
- [ ] **Step 2: Run it** — fails: the answers are text.
- [ ] **Step 3: Implement** `readFromLine` and the tool by `design.md`. Opening the reader is inside `readFromLine`, because missing credentials fail there. Pass the page to `detectPresets` before shortening. A `RegexExecutionError` becomes `internal_error` with the message `The preset suggestions could not be worked out. ` plus its own, and `details: { reason: 'template_check_failed' }`. The description says: UTC times, text only, oldest first, shortened to 500 characters, follow `next_cursor` with `since`, apply a suggested preset with `manage_templates`.
- [ ] **Step 4: Adapt older tests.**
  - `register-tools.test.ts`, both `sample_messages` timeout tests: replace the two assertions on the text by `code: 'internal_error'`, a message with `timeout`, `details: { reason: 'template_check_failed' }`, and no `messages`.
  - `smoke-helpers.ts`, the `since` call: follow the cursor with `count: 50` to `null`; no page has more than 50, and `Deterministic history message 0`, `Deterministic history message 201` and the `Mock Cafe` message each come exactly once.
  - `mock-line-smoke.test.ts`: the composed count `recent` is 13 in place of 9, because the 204 texts are five pages with one LINE read each; say so in the comment above it. The standalone counts do not change.
  - `ledger/errors.ts`: the comment says that only `sample_messages` answers `line_session_expired` as a tool error.
- [ ] **Step 5: Rewrite the guide**: arguments, answer fields, that templates read the full text, one suggestion list per page, and the error table of `design.md`.
- [ ] **Step 6: Verify** with the command of task 2.1 — passes. The timing tests of the smoke suites can fail when other suites run at the same time; run them alone.
- [ ] **Step 7: Commit** `feat(bank-mcp)!: answer sample_messages in the tool envelope`.

## Task 2.2: Strict dates

**Files:** modify `packages/bank-mcp/src/sample-messages.ts` and its test, `packages/bank-mcp/src/tools/sample-messages.test.ts`, the guide `packages/bank-mcp/docs/guide/tools/sample_messages.md`.

**Interfaces:** `parseSampleDate` and `parseSampleUntilBound` keep their signatures. Grammar: `design.md` § Arguments (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`, after a day `[T ]hh:mm[:ss[.fff]]` with optional `Z` or `±hh:mm`; hour 00-23, minute and second 00-59, offset at most `±23:59`).

- [ ] **Step 1: Failing tests**, which set `process.env.TZ = 'Asia/Bangkok'` themselves and restore it, so the server's zone is not UTC:
  - `parseSampleDate('2026-05-01T07:00', 'since')` and `'2026-05-01 07:00'` give `Date.UTC(2026, 4, 1, 7)`; `'2026-05-01T07:00+07:00'` gives `Date.UTC(2026, 4, 1)`; `'2026-05-01T07:00:00.500Z'` is kept.
  - `parseSampleDate('2026', 'until')` is `Date.UTC(2026, 11, 31, 23, 59, 59, 999)`; `'2026'` as `since` is `Date.UTC(2026, 0, 1)`.
  - `invalid_argument` for `'2026-13'`, `'2026-05-01T25:00Z'`, `'2026-05-01T24:00'`, `'2026-05-01T07:00+99:99'`, `'2026-05-01Tfoo'`, `'2026-05-01 07:00 PM'`, `'2026-05-01 (x)'`.
  - Tool test: `createMessageReader` itself rejects with `LineNotAuthenticatedError`; the answer is `line_session_expired` without the account id.
- [ ] **Step 2: Implement.** Append `Z` to a time without an offset before the runtime reads it; expand a bare year in `parseSampleUntilBound`; a date-only `since` and `until` keep their instants.
- [ ] **Step 3: Guide.** A failing saved template is corrected or deleted, not deactivated, because every saved template is run. Say that a time without an offset is UTC and that a bare year in `until` includes all of it.
- [ ] **Step 4: Verify** with the command of task 2.2 — passes.
- [ ] **Step 5: Commit** `fix(bank-mcp): accept only ISO 8601 dates in sample_messages`.

## Task 3.1: Docs and gate

**Files:** modify `README.md`, `docs/ARCHITECTURE.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/line-mcp/docs/guide/tools/get_messages.md`.

- [ ] **Step 1: Edit.** README: the tool's row (shortened text, pages of at most 50) and the tip about `since` (follow `next_cursor`). Overview: the line "`since` matters" gets the cursor. `get_messages.md`: history older than 200 messages comes page by page. ARCHITECTURE: the `sample_messages` entry (envelope, pages, cursor of time and id, `line-read-failure.ts`), and the `raw-text.ts` entry, which says that the tool still returns the full text.
- [ ] **Step 2: Commit** `docs: describe the structured sample_messages`.
- [ ] **Step 3: Verify** with the command of task 3.1, shell timeout at least 320 s — passes. No Dockerfile, packaging or asset changes, so `verify:all` is not required; the pack test covers the new exports.
