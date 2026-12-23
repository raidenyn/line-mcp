Planning: detailed

# List Transactions by Filter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step (`Execution: direct`). Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** `list_transactions` returns the owner's stored transactions by a combined filter, in pages that never repeat a row, and every source list is paged.

**Architecture:** Pure modules in `ledger/` check the filter, resolve periods and make cursors. `LedgerStore` turns a resolved filter into one SQL query per page. The tool checks arguments, resolves names, refreshes the queried sources, reads one page.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (contracts and rules), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`; `bank-mcp` never imports `line-mcp`.
- No schema step, no index, no new dependency. `ledger/schema.ts` and `ledger/refresh.ts` stay as they are.
- Argument rules are checked in the handler, inside `runTool`, and answered with `invalid_argument`; `details.field` names the argument, a filter field as `filter.<field>`. Zod fields stay `z.unknown()`; their `.meta()` is what `tools/list` shows.
- Order of checks: arguments, `setup_required`, `not_found`, then the refresh. Nothing before the refresh fetches.
- Default page 50, greatest 200; list arguments 1 to 100 entries; raw text at most 500 characters.
- Never log or return message text, except `raw_text` on request.
- `pnpm run lint` passes. Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test in task 2.2, in `list-transactions.test.ts`:

1. LINE is down: the list still answers from the stored rows, and `last_caught_up_at` does not move — "answers from the stored ledger when LINE cannot be read".
2. The agent repeats the same query in another form (`{}` for no filter, another order of `sources`, `thb`): the cursor is accepted — "accepts the same query written differently with a cursor".
3. A row leaves the filter between pages, because someone checked it: no other row is skipped or repeated — "neither repeats nor skips a row when an earlier one leaves the filter between pages".
4. A cursor of one owner reaches another: it shows only the caller's own rows — "never shows or accepts what another owner has".
5. `ledger_status` says "3 need review" and the filter shows another number: both use one SQL definition — "agrees with the counts of ledger_status".

## Order and intermediate states

1.1 → 1.2 → 2.1 → 2.2 → 2.3 → 3.1 → 3.2. 1.2 needs `PERIOD_PRESETS` of 1.1. 2.1 and 2.2 need the checks and the cursor of 1.2; 2.2 needs `PAGING_FIELDS` of 2.1; 2.3 and 3.1 need the tool.

- After 1.1 and 1.2 no behaviour changes, except the message of a wrong `review_from`. The new modules are not reachable from a tool.
- After 2.1 the two source lists are paged; their guides still describe the old answer until 3.1.
- After 2.2 the tool works. The overviews and the README do not name it until 3.1.
- Every task leaves the build, the lint and all suites passing.

The tests below were run in a throwaway copy at `32a4157`, task by task: each failed before the task's code and passed after it. A diff is against that commit. When `main` has moved and a hunk does not apply, keep its intent.
One older test, "Regex timeout … exceeded 10 ms", can fail when the machine is busy; run it again on its own.

---

## Task 1.1: Days, periods and amounts

**Files:** create `packages/bank-mcp/src/ledger/period.ts`; modify `ledger/dates.ts`, `ledger/money.ts`; tests beside them.

**Interfaces, produced:**

```ts
// dates.ts — dayOf(utcMs) is renamed to dayText and exported
export function dayText(utcMs: number): string;                             // calendar day of a UTC time
export function dayMs(day: string): number;                                 // UTC midnight of YYYY-MM-DD
export function dayAt(timezone: string, instantMs: number): string;         // day of an instant in a zone
export function startOfDay(timezone: string, utcMidnightMs: number): number; // first instant of that day in a zone
// money.ts
export function formatAmount(amount: number, digits: number): string;       // 123450, 2 -> "1234.50"
export function amountBound(decimal: string, digits: number, bound: 'min' | 'max'): bigint;
// period.ts
export const PERIOD_PRESETS; // today, yesterday, this_week, previous_week, this_month, previous_month, this_year, previous_year
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
export interface Period { from: string | null; to: string | null }          // both included, null is open
export function presetPeriod(preset: PeriodPreset, timezone: string, nowMs: number): Period;
```

- [ ] **Step 1: Write the failing tests**

Create `packages/bank-mcp/src/ledger/period.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { presetPeriod, type PeriodPreset } from './period';

describe('presetPeriod', () => {
  // Friday 2026-01-02, 23:30 in Bangkok.
  const FRIDAY = Date.parse('2026-01-02T16:30:00Z');

  it.each<[PeriodPreset, string, string]>([
    ['today', '2026-01-02', '2026-01-02'],
    ['yesterday', '2026-01-01', '2026-01-01'],
    ['this_week', '2025-12-27', '2026-01-02'],
    ['previous_week', '2025-12-20', '2025-12-26'],
    ['this_month', '2026-01-01', '2026-01-31'],
    ['previous_month', '2025-12-01', '2025-12-31'],
    ['this_year', '2026-01-01', '2026-12-31'],
    ['previous_year', '2025-01-01', '2025-12-31'],
  ])('%s', (preset, from, to) => {
    expect(presetPeriod(preset, 'Asia/Bangkok', FRIDAY)).toEqual({ from, to });
  });

  it('starts a new week on Saturday, in the given timezone', () => {
    const later = FRIDAY + 3_600_000;
    expect(presetPeriod('this_week', 'Asia/Bangkok', later)).toEqual({ from: '2026-01-03', to: '2026-01-09' });
    expect(presetPeriod('this_week', 'UTC', later)).toEqual({ from: '2025-12-27', to: '2026-01-02' });
  });

  it('ends February in a leap year', () => {
    expect(presetPeriod('previous_month', 'UTC', Date.parse('2028-03-31T00:00:00Z'))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});
```
Change `dates.test.ts` and `money.test.ts`:

```diff
diff --git a/packages/bank-mcp/src/ledger/dates.test.ts b/packages/bank-mcp/src/ledger/dates.test.ts
index 75d4607..3c311ce 100644
--- a/packages/bank-mcp/src/ledger/dates.test.ts
+++ b/packages/bank-mcp/src/ledger/dates.test.ts
@@ -1,5 +1,5 @@
 import { afterEach, describe, expect, it } from 'vitest';
-import { readDate } from './dates';
+import { dayMs, readDate, startOfDay } from './dates';
 
 const BANGKOK = 'Asia/Bangkok';
 const MESSAGE = Date.parse('2026-06-01T03:00:00Z');
@@ -99,3 +99,24 @@ describe('readDate', () => {
     expect(twice).toEqual({ date: '2026-11-01', occurred_at: at('2026-11-01T05:30:00Z') });
   });
 });
+
+describe('startOfDay', () => {
+  it.each([
+    ['Asia/Bangkok', '2026-05-31', '2026-05-30T17:00:00Z'],
+    ['UTC', '2026-05-31', '2026-05-31T00:00:00Z'],
+    // clock changes at 02:00, on the day itself and on the day before
+    ['America/New_York', '2026-03-08', '2026-03-08T05:00:00Z'],
+    ['America/New_York', '2026-03-09', '2026-03-09T04:00:00Z'],
+    ['America/New_York', '2026-11-01', '2026-11-01T04:00:00Z'],
+    ['America/New_York', '2026-11-02', '2026-11-02T05:00:00Z'],
+    // midnight is skipped, comes twice, or the whole day is skipped
+    ['America/Sao_Paulo', '2018-11-04', '2018-11-04T03:00:00Z'],
+    ['America/Havana', '2026-11-01', '2026-11-01T04:00:00Z'],
+    ['Pacific/Apia', '2011-12-30', '2011-12-30T10:00:00Z'],
+    ['Pacific/Apia', '2011-12-31', '2011-12-30T10:00:00Z'],
+    // nothing stored is older
+    ['UTC', '0001-01-01', '1970-01-01T00:00:00Z'],
+  ])('%s %s', (timezone, day, instant) => {
+    expect(new Date(startOfDay(timezone, dayMs(day))).toISOString()).toBe(instant.replace('Z', '.000Z'));
+  });
+});
diff --git a/packages/bank-mcp/src/ledger/money.test.ts b/packages/bank-mcp/src/ledger/money.test.ts
index 1dbeda4..edb8f4c 100644
--- a/packages/bank-mcp/src/ledger/money.test.ts
+++ b/packages/bank-mcp/src/ledger/money.test.ts
@@ -1,5 +1,5 @@
 import { describe, expect, it } from 'vitest';
-import { minorDigits, parseAmount } from './money';
+import { amountBound, formatAmount, minorDigits, parseAmount } from './money';
 
 describe('parseAmount', () => {
   it.each([
@@ -32,3 +32,28 @@ describe('parseAmount', () => {
     expect(parseAmount(captured, 2)).toBeNull();
   });
 });
+
+describe('formatAmount', () => {
+  it.each([
+    [1234, 'JPY', '1234'],
+    [123450, 'THB', '1234.50'],
+    [5, 'THB', '0.05'],
+    [0, 'THB', '0.00'],
+    [1234, 'KWD', '1.234'],
+    [12345, 'CLF', '1.2345'],
+  ])('writes %i %s as %s', (amount, currency, text) => {
+    expect(formatAmount(amount, minorDigits(currency))).toBe(text);
+  });
+});
+
+describe('amountBound', () => {
+  it.each([
+    ['100', 2, 10000n, 10000n],
+    ['99.505', 2, 9951n, 9950n],
+    ['99.500', 2, 9950n, 9950n],
+    ['0.5', 0, 1n, 0n],
+    ['99999999999999.9999', 4, 999999999999999999n, 999999999999999999n],
+  ])('reads %s with %i digits', (decimal, digits, min, max) => {
+    expect([amountBound(decimal, digits, 'min'), amountBound(decimal, digits, 'max')]).toEqual([min, max]);
+  });
+});
```
- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/period.test.ts packages/bank-mcp/src/ledger/dates.test.ts packages/bank-mcp/src/ledger/money.test.ts`
Expected: FAIL — `Cannot find module './period'`, `dayMs is not a function`, `formatAmount is not a function`.

- [ ] **Step 3: Implement**

`presetPeriod` does its arithmetic on UTC midnights: `dayMs(dayAt(timezone, nowMs))` is today, the Saturday before is `((getUTCDay() + 1) % 7)` days back, `Date.UTC` with month or day overflow gives month ends.

The two functions the signatures do not settle:

```ts
/** The first instant of a day in `timezone`, also when a clock change skips or repeats midnight. */
export function startOfDay(timezone: string, utcMidnightMs: number): number {
  // Nothing stored is older than 1970, and the runtime cannot tell the first years AD from BC.
  const wall = Math.max(utcMidnightMs, 0);
  const offsets = [wall - DAY_MS, wall + DAY_MS].map((near) => wallClockAt(timezone, near) - near);
  return Math.min(...offsets.map((offset) => wall - offset).filter((instant) => wallClockAt(timezone, instant) >= wall));
}
```
```ts
/** A plain decimal as minor units; digits beyond them round towards the inside of the range it bounds. */
export function amountBound(decimal: string, digits: number, bound: 'min' | 'max'): bigint {
  const [whole, fraction = ''] = decimal.split('.');
  const minor = BigInt(whole + fraction.slice(0, digits).padEnd(digits, '0'));
  return bound === 'min' && /[1-9]/.test(fraction.slice(digits)) ? minor + 1n : minor;
}
```
- [ ] **Step 4: See everything pass** — the command of step 2, then `pnpm run build`.
- [ ] **Step 5: Commit** — `feat(bank-mcp): add period and amount helpers to the ledger`

---

## Task 1.2: Argument checks, filter, cursor, raw text

**Files:** create `ledger/cursor.ts`, `ledger/filter.ts`, `tools/raw-text.ts`; modify `ledger/validation.ts`, `ledger/facts.ts`, `ledger/request-hash.ts`, `tools/manage-accounts.ts` (the renamed import only); tests beside them. All under `packages/bank-mcp/src/`.

**Interfaces, consumed:** `PERIOD_PRESETS`, `PeriodPreset` of 1.1.

**Interfaces, produced:**

```ts
// validation.ts
export const LIST_MAX = 100, PAGE_DEFAULT = 50, PAGE_MAX = 200;
export function isDay(value: unknown): value is string;                      // the date rule of the old parseReviewFrom
export function parseDay(value: unknown, field: string): string;             // parseReviewFrom renamed, uses isDay
export function parseLineSourceId(value: unknown, field = 'source_id'): string;
export function optionalBoolean(value: unknown, field: string): boolean | undefined;
export function optionalChoice<T extends string>(value: unknown, field: string, choices: readonly T[]): T | undefined;
export function optionalTexts(value: unknown, field: string, parse?: (entry: unknown, field: string) => string): string[] | undefined;
export function parseLimit(value: unknown): number;                          // field 'limit', default PAGE_DEFAULT
// facts.ts, split out of readFacts; request-hash.ts, split out of requestHash — results of both stay the same
export function currencyCode(text: string): string;
export function canonicalJson(value: unknown): string;
// cursor.ts
export function queryHash(query: unknown): string;                           // 16 hex digits
export function encodeCursor(list: string, query: string, position: readonly (string | number | null)[]): string;
export function decodeCursor<T extends (string | number | null)[]>(value: unknown, list: string, query: string,
  checks: { [K in keyof T]: (entry: unknown) => entry is T[K] }): T | undefined;
export const isPosition: (entry: unknown) => entry is number;                // safe integer, 0 or more
// filter.ts
export const UNCATEGORISED = 'uncategorised';
export interface TransactionFilter;                                          // fields of design § Request, without changed_since
export const FILTER_SCHEMA: { type: 'object'; additionalProperties: false; properties: Record<field, JSON Schema> };
export function parseFilter(value: unknown): TransactionFilter;
// raw-text.ts
export const RAW_TEXT_MAX = 500;
export function truncateRawText(text: string): string;
```

- [ ] **Step 1: Write the failing tests**

Create `packages/bank-mcp/src/ledger/cursor.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, isPosition, queryHash } from './cursor';

describe('cursor', () => {
  const query = queryHash({ order: 'ingest', filter: { currency: 'THB' } });
  const read = (value: unknown, hash = query): unknown => decodeCursor<[number]>(value, 'rows', hash, [isPosition]);

  it('gives back the position it was made with', () => {
    expect(read(encodeCursor('rows', query, [25]))).toEqual([25]);
    expect(read(undefined)).toBeUndefined();
  });

  it('does not depend on the order of the query fields', () => {
    expect(queryHash({ filter: { currency: 'THB' }, order: 'ingest' })).toBe(query);
    expect(queryHash({ filter: { currency: 'USD' }, order: 'ingest' })).not.toBe(query);
  });

  it.each([
    ['another query', encodeCursor('rows', queryHash({}), [25])],
    ['another list', encodeCursor('sources', query, [25])],
    ['a missing position', encodeCursor('rows', query, [])],
    ['a longer position', encodeCursor('rows', query, [25, 26])],
    ['a wrong type', encodeCursor('rows', query, ['25'])],
    ['a negative position', encodeCursor('rows', query, [-1])],
    ['JSON that is no list', Buffer.from('{}').toString('base64url')],
    ['no JSON', 'nonsense'],
    ['an empty text', ''],
    ['a number', 5],
    ['null', null],
  ])('refuses %s', (_name, value) => {
    expect(() => read(value)).toThrowError(expect.objectContaining({ code: 'invalid_argument', details: { field: 'cursor' } }));
  });
});
```
Create `packages/bank-mcp/src/ledger/filter.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { FILTER_SCHEMA, parseFilter } from './filter';

describe('parseFilter', () => {
  it('declares every field of the filter set', () => {
    expect(Object.keys(FILTER_SCHEMA.properties).sort()).toEqual([
      'accounts', 'amount_max', 'amount_min', 'cards', 'categories', 'changed_since', 'counts_in_totals', 'currency',
      'date_from', 'date_to', 'direction', 'merchants', 'needs_review', 'period', 'sources', 'state', 'tags',
    ]);
  });

  it('brings equal filters into one form', () => {
    const parsed = parseFilter({ sources: ['c-b', 'c-a', 'c-b'], currency: ' thb ', amount_min: 100 });
    expect(parsed).toEqual({ sources: ['c-a', 'c-b'], currency: 'THB', amount_min: '100' });
    expect(parseFilter({ amount_min: '100', currency: 'THB', sources: ['c-a', 'c-b'] })).toEqual(parsed);
    expect(parseFilter({ amount_min: '0100.00', amount_max: '100.50' })).toEqual({ amount_min: '100', amount_max: '100.5' });
    expect(parseFilter(undefined)).toEqual({});
    expect(parseFilter({ currency: 'บาท' })).toEqual({ currency: 'บาท' });
  });

  it.each([
    ['filter', null],
    ['filter', []],
    ['filter', 'today'],
    ['filter.currencies', { currencies: ['THB'] }],
    ['filter.changed_since', { changed_since: '2026-01-01' }],
    ['filter.period', { period: 'last_week' }],
    ['filter.period', { period: 'today', date_from: '2026-01-01' }],
    ['filter.period', { period: 'today', date_to: '2026-01-01' }],
    ['filter.date_from', { date_from: '2026-02-30' }],
    ['filter.date_from', { date_from: '2026-02-02', date_to: '2026-02-01' }],
    ['filter.date_to', { date_to: 20260101 }],
    ['filter.sources', { sources: 'c-a' }],
    ['filter.sources', { sources: [] }],
    ['filter.sources', { sources: ['a/b'] }],
    ['filter.sources', { sources: Array.from({ length: 101 }, (_, index) => `c-${index}`) }],
    ['filter.merchants', { merchants: [' '] }],
    ['filter.tags', { tags: [5] }],
    ['filter.state', { state: 'closed' }],
    ['filter.needs_review', { needs_review: 'true' }],
    ['filter.counts_in_totals', { counts_in_totals: null }],
    ['filter.currency', { currency: ' ' }],
    ['filter.direction', { direction: 'debit' }],
    ['filter.amount_min', { amount_min: -1 }],
    ['filter.amount_min', { amount_min: '1,000' }],
    ['filter.amount_min', { amount_min: 1e21 }],
    ['filter.amount_min', { amount_min: '2', amount_max: '1.99' }],
    ['filter.amount_max', { amount_max: '1.00001' }],
  ])('refuses %s: %j', (field, value) => {
    expect(() => parseFilter(value)).toThrowError(expect.objectContaining({ code: 'invalid_argument', details: { field } }));
  });
});
```
Create `packages/bank-mcp/src/tools/raw-text.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { RAW_TEXT_MAX, truncateRawText } from './raw-text';

describe('truncateRawText', () => {
  it('keeps a text of the greatest length and shortens a longer one', () => {
    const longest = 'ก'.repeat(RAW_TEXT_MAX);
    expect(truncateRawText(longest)).toBe(longest);
    expect(truncateRawText(`${longest}ก`)).toBe(`${'ก'.repeat(RAW_TEXT_MAX - 1)}…`);
  });

  it('does not cut an emoji in half', () => {
    expect(truncateRawText('🥇'.repeat(RAW_TEXT_MAX + 1))).toBe(`${'🥇'.repeat(RAW_TEXT_MAX - 1)}…`);
  });
});
```
In `validation.test.ts` rename `parseReviewFrom` to `parseDay`, in the import and all eight calls; nothing else changes.

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/validation.test.ts packages/bank-mcp/src/ledger/cursor.test.ts packages/bank-mcp/src/ledger/filter.test.ts packages/bank-mcp/src/tools/raw-text.test.ts`
Expected: FAIL — `Cannot find module` for the three new files, `parseDay is not a function`.

- [ ] **Step 3: Implement**

- `optionalTexts` trims entries, refuses an empty one or one above `LABEL_MAX`, drops repeats and sorts, so equal lists give equal cursors.
- A cursor is `base64url(JSON.stringify([list, query, ...position]))`. `queryHash` is the start of the SHA-256 of `canonicalJson(query)`; fields with `undefined` disappear in it, so `{}` and no filter are equal. A cursor of the right list and shape but another query gets its own message: repeat the arguments or start again.
- `parseFilter` checks unknown fields first, with `Object.hasOwn(FILTER_SCHEMA.properties, name)`, then `changed_since`, then each field, then the pairs. A pair error names `filter.period`, `filter.date_from` or `filter.amount_min`.
- Amounts match `/^\d{1,14}(\.\d{1,4})?$/` after `String(value)` of a number. Fourteen whole digits keep every bound inside SQLite's integers. The result drops leading zeros and trailing fraction zeros (`0100.00` → `100`), so equal amounts give equal cursors.
- `FILTER_SCHEMA` has a description for every field but `direction`. It says that any name in `accounts`, `cards`, `merchants`, `tags` is `not_found` for now, and that `changed_since` is not available yet.
- `truncateRawText` counts code points with `Array.from`.

- [ ] **Step 4: See everything pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/tools`
Expected: PASS, 12 files.

- [ ] **Step 5: Commit** — `feat(bank-mcp): add the filter set, list cursor and raw text rule`

---

## Task 2.1: Paged source lists

**Files:** create `tools/paging.ts`; modify `ledger/ledger-store.ts`, `tools/ledger-status.ts`, `tools/manage-accounts.ts`; test `tools/ledger-tools.test.ts`.

**Interfaces, consumed:** `decodeCursor`, `encodeCursor`, `isPosition`, `parseLimit`, `PAGE_DEFAULT`, `PAGE_MAX` of 1.2.

**Interfaces, produced:**

```ts
// ledger-store.ts, in LedgerStore
sourcePage(owner: string, limit: number, after = 0): { settings: LedgerSettings; sources: LedgerSource[]; last: number | null };
// paging.ts
export const PAGING_FIELDS: { limit: ZodType; cursor: ZodType };             // z.unknown().optional().meta({ type, description })
export interface SourcePage extends Record<string, unknown> { settings: LedgerSettings; sources: LedgerSource[]; next_cursor: string | null }
export function planSourcePage(input: Record<string, unknown>): (store: LedgerStore, owner: string) => SourcePage;
```

- [ ] **Step 1: Write the failing tests** in `ledger-tools.test.ts`

```diff
diff --git a/packages/bank-mcp/src/tools/ledger-tools.test.ts b/packages/bank-mcp/src/tools/ledger-tools.test.ts
index cf67d36..573f8a1 100644
--- a/packages/bank-mcp/src/tools/ledger-tools.test.ts
+++ b/packages/bank-mcp/src/tools/ledger-tools.test.ts
@@ -24,6 +24,7 @@ interface ToolBody {
     revision: number;
   };
   sources?: Array<Record<string, unknown>>;
+  next_cursor?: string | null;
   source?: Record<string, unknown>;
   error?: { code: string; message: string; action?: string; details?: Record<string, unknown> };
 }
@@ -377,6 +378,48 @@ describe('idempotency and revisions (acceptance criterion 4)', () => {
   });
 });
 
+describe('source lists', () => {
+  const page = async (tool: string, args: Record<string, unknown>): Promise<{ ids: unknown[]; next: string | null | undefined }> => {
+    const { sources = [], next_cursor: next } = body(await call(args, tool));
+    return { ids: sources.map((source) => source.source_id), next };
+  };
+
+  it.each([
+    ['ledger_status', {}],
+    ['manage_accounts', { action: 'list_sources' }],
+  ])('%s pages its sources, also with one added in between', async (tool, args) => {
+    await setupLedger('u-alice');
+    const added = ['c-primary'];
+    const add = (id: string): void => {
+      store.addSource('u-alice', { provider: 'line', source_id: id }, {});
+      added.push(id);
+    };
+    for (let index = 1; index < 51; index += 1) add(`c-${index}`);
+    const first = await page(tool, args);
+    expect(first.ids).toHaveLength(50);
+    add('c-new');
+    const second = await page(tool, { ...args, cursor: first.next });
+    expect([...first.ids, ...second.ids]).toEqual(added);
+    expect(second.next).toBeNull();
+
+    const small = await page(tool, { ...args, limit: 2 });
+    expect(small.ids).toEqual(['c-primary', 'c-1']);
+    expect((await page(tool, { ...args, limit: 2, cursor: small.next })).ids).toEqual(['c-2', 'c-3']);
+  });
+
+  it.each([
+    ['limit', { action: 'get_settings', limit: 5 }, 'manage_accounts'],
+    ['limit', { action: 'list_sources', limit: 201 }, 'manage_accounts'],
+    ['cursor', { action: 'list_sources', cursor: 'x' }, 'manage_accounts'],
+    ['limit', { limit: 0 }, 'ledger_status'],
+    ['cursor', { cursor: 5 }, 'ledger_status'],
+  ])('refuses %s in %j of %s without a fetch', async (field, args, tool) => {
+    await setupLedger('u-alice');
+    expect(body(await call(args, tool)).error).toMatchObject({ code: 'invalid_argument', details: { field } });
+    expect(fetches).toBe(0);
+  });
+});
+
 describe('timezone handling', () => {
   it('inherits the owner timezone, follows later changes, keeps an own one and refuses a second owner value', async () => {
     await setupLedger('u-alice');
```
- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/ledger-tools.test.ts`
Expected: FAIL — the seven tests of "source lists"; the others pass.

- [ ] **Step 3: Implement**

- `sourcePage` keeps the query of `listSources`, adds `s.id > ?`, `ORDER BY s.id`, `LIMIT limit + 1`; `last` is the `s.id` of the last row returned when one more was found, else `null`. It throws `setup_required` like `listSources`. `listSources` stays: the refresh needs all sources.
- `planSourcePage` checks the arguments at once and returns the read. Cursor list `sources`, query `''`, position `[id]`. Both tools share it, so a cursor of one works in the other.
- `ledger_status` gets `inputSchema: PAGING_FIELDS`. Inside `runTool`: plan the page, `listSources` (setup check), refresh all sources, read the page, add the counts per source of the page. Its description no longer says that it takes no arguments and says to follow `next_cursor` until it is `null`.
- `manage_accounts`: `limit` and `cursor` join `DECLARED_FIELDS`, the input schema, and `ALLOWED_FIELDS.list_sources` only, so every other action refuses them.

- [ ] **Step 4: See everything pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools packages/bank-mcp/src/register-tools.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat(bank-mcp): page the source lists`

---

## Task 2.2: The tool

**Files:**
- Create: `ledger/filter-sql.ts`, `tools/list-transactions.ts`, `tools/list-transactions.test.ts` (under `packages/bank-mcp/src/`), `packages/bank-mcp/docs/guide/tools/list_transactions.md`
- Modify: `ledger/ledger-store.ts`, `tools/index.ts`, `tools/deps.ts` (comment), `resources.ts`
- Lists of tools and resources: `register-tools.test.ts`, `packages/server/src/composition.test.ts`, `tests/support/smoke-helpers.ts`, `tests/docker/docker-smoke.test.ts`, `tests/e2e.test.ts`

**Interfaces, consumed:** everything produced by 1.1, 1.2 and 2.1; `refreshSources`, `runTool`.

**Interfaces, produced** (M2 and M3 reuse them):

```ts
// filter-sql.ts
export const OPEN, NEEDS_REVIEW, COUNTS_IN_TOTALS: string;                   // SQL over ledger_transactions t, ledger_sources s
export const MINOR_DIGITS_FUNCTION = 'ledger_minor_digits';
export function filterConditions(filter: TransactionFilter, period: Period, timezone: string):
  { where: string; params: Record<string, string | number | bigint> };      // where is 'true' for an empty filter
// ledger-store.ts
export interface ResolvedFilter { filter: TransactionFilter; sources: LedgerSource[]; period: Period; timezone: string }
export type ListOrder = 'ingest' | 'date';
export type ListPosition = [number] | [string, number, number];              // [seq], or [date, instant or 0, seq]
export interface TransactionQuery { resolved: ResolvedFilter; ids?: readonly string[]; order: ListOrder; limit: number; after?: ListPosition; text: boolean }
export interface LedgerTransaction extends TransactionFacts {
  id: string; provider: 'line'; source_id: string; first_seen_at: number;
  state: 'auto' | 'suggested' | 'unidentified' | 'checked'; needs_review: boolean; counts_in_totals: boolean; text: string | null;
}
// in LedgerStore
resolveFilter(owner: string, filter: TransactionFilter, period?: Period): ResolvedFilter;
requireTransactions(owner: string, ids: readonly string[]): void;
listTransactions(owner: string, query: TransactionQuery): { rows: LedgerTransaction[]; last: ListPosition | null };
// list-transactions.ts
export function registerListTransactions<P extends Principal>(server: McpServer, context: RequestContext<P>, deps: BankToolDeps<P>): void;
```

- [ ] **Step 1: Write the failing tool test**

Create `packages/bank-mcp/src/tools/list-transactions.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Database } from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { registerBankTools } from './index';
import { RAW_TEXT_MAX } from './raw-text';
import { CategoryStore } from '../category-store';
import { LedgerStore } from '../ledger/ledger-store';
import type { SourceMessage } from '../ledger/source-port';
import { PresetStore } from '../preset-store';
import { RegexExecutor } from '../regex-executor';
import { TemplateStore } from '../template-store';

interface Row extends Record<string, unknown> {
  id: string;
  merchant_code: string;
}
interface Body {
  period: { from: string | null; to: string | null; timezone: string } | null;
  transactions: Row[];
  next_cursor: string | null;
  sources: Array<{ source_id: string; last_caught_up_at: number | null }>;
  error?: { code: string; message: string; details?: Record<string, unknown> };
}

// Friday 2026-06-05, 23:00 in Bangkok.
const NOW = Date.parse('2026-06-05T16:00:00Z');
const CARD = 'c-card';
const BANK = 'c-bank';

let root: string;
let now: number;
let owner: string;
let fetches: number;
let offline: boolean;
let store: LedgerStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
/** What the message source holds, per chat. */
let messages: Record<string, SourceMessage[]>;

async function call(tool: string, args?: Record<string, unknown>): Promise<CallToolResult> {
  return client.callTool({ name: tool, arguments: args }) as Promise<CallToolResult>;
}

async function list(args?: Record<string, unknown>): Promise<Body> {
  const result = await call('list_transactions', args);
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent as unknown as Body;
}

const names = (body: Body): string[] => body.transactions.map((row) => row.merchant_code);
const shops = async (filter: Record<string, unknown>): Promise<string[]> => names(await list({ filter }));

/** A bank message: sign, amount, currency, date and shop, as the template below reads them. */
function pay(chat: string, text: string): void {
  const held = (messages[chat] ??= []);
  held.push({ id: `${chat}-${held.length}`, createdAtMs: NOW - 1_000_000 + held.length, text: `PAY ${text}`, imported: false });
}

/** No tool sets states and marks yet, so the test writes them. */
function mark(shop: string, column: string, value: unknown): void {
  (store as unknown as { db: Database }).db
    .prepare(`UPDATE ledger_transactions SET ${column} = ? WHERE merchant_code = ?`).run(value, shop);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'list-transactions-'));
  now = NOW;
  owner = 'u-alice';
  fetches = 0;
  offline = false;
  messages = {};
  store = new LedgerStore(':memory:', { now: () => now });
  regex = new RegexExecutor();
  const templates = new TemplateStore(join(root, 'templates'));
  const context = {
    get principal(): Principal { return { subject: owner, scopes: [] }; },
    request: {},
  } as unknown as RequestContext<Principal>;
  server = new McpServer({ name: 'test', version: '0.0.0' });
  registerBankTools(server, context, {
    createMessageReader: async () => ({ getMessages: async () => [], getMessagesInRange: async () => [] }),
    createSourcePort: () => ({
      catchUp: async () => {
        fetches += 1;
        if (offline) return { ok: false, error: { code: 'unavailable', message: 'offline' } };
        return { ok: true, messages: [], caughtUpAt: now };
      },
      read: (source) => messages[source.source_id] ?? [],
    }),
    templates,
    categories: new CategoryStore(':memory:'),
    presets: new PresetStore(join(root, 'presets')),
    regex,
    ledger: store,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);

  for (const source of [CARD, BANK]) {
    store.addSource(owner, {
      provider: 'line', source_id: source, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
    }, {});
    templates.upsert(source, {
      name: 'pay',
      pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)',
    });
  }
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

describe('list_transactions paging', () => {
  it.each(['ingest', 'date'])('returns 25 transactions once each in %s order', async (order) => {
    // Three days, some with a time and some without, so that dates repeat across pages.
    for (let index = 0; index < 25; index += 1) {
      pay(CARD, `-1.00 THB 2026-06-0${3 - (index % 3)}${index % 2 ? `T10:0${index % 5}` : ''} shop${index}`);
    }
    const all = await list({ order });
    expect(all.next_cursor).toBeNull();
    expect(all.transactions).toHaveLength(25);
    if (order === 'date') {
      const dates = all.transactions.map((row) => row.date as string);
      expect(dates).toEqual([...dates].sort());
    } else {
      expect(names(all)).toEqual(Array.from({ length: 25 }, (_, index) => `shop${index}`));
    }

    const paged: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page: Body = await list({ order, limit: 10, cursor: cursor ?? undefined });
      expect(page.transactions.length).toBeLessThanOrEqual(10);
      paged.push(...names(page));
      cursor = page.next_cursor;
    } while (cursor !== null);
    expect(paged).toEqual(names(all));
  });

  it('returns a message ingested between pages last, whatever its date', async () => {
    for (let index = 0; index < 25; index += 1) pay(CARD, `-1.00 THB 2026-06-01 shop${index}`);
    const first = await list({ limit: 10 });
    pay(BANK, '-1.00 THB 2026-05-01 late');
    const second = await list({ limit: 10, cursor: first.next_cursor });
    const third = await list({ limit: 10, cursor: second.next_cursor });
    expect([first, second, third].flatMap(names)).toEqual([...Array.from({ length: 25 }, (_, index) => `shop${index}`), 'late']);
    expect(third.next_cursor).toBeNull();
  });

  it('has no next page after exactly one page of rows', async () => {
    pay(CARD, '-1.00 THB 2026-06-01 one');
    pay(CARD, '-1.00 THB 2026-06-01 two');
    expect((await list({ limit: 2 })).next_cursor).toBeNull();
  });

  it('keeps the days of a preset while paging over midnight', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 one');
    pay(CARD, '-1.00 THB 2026-06-05 two');
    const args = { filter: { period: 'today' }, limit: 1 };
    const first = await list(args);
    now += 2 * 3_600_000;
    const second = await list({ ...args, cursor: first.next_cursor });
    expect([names(first), names(second)]).toEqual([['one'], ['two']]);
    expect(second.period).toEqual({ from: '2026-06-05', to: '2026-06-05', timezone: 'Asia/Bangkok' });
    expect(names(await list(args))).toEqual([]);
  });

  it('refuses a cursor of another list, filter or order', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 one');
    pay(CARD, '-1.00 THB 2026-06-05 two');
    const { next_cursor: cursor } = await list({ limit: 1 });
    const { next_cursor: sources } = (await call('ledger_status', { limit: 1 })).structuredContent as unknown as Body;
    expect(typeof sources).toBe('string');
    for (const args of [{ cursor, filter: { state: 'open' } }, { cursor, order: 'date' }, { cursor: sources }, { cursor: 'x' }]) {
      expect((await list(args)).error, JSON.stringify(args)).toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
    }
    // The page size and the raw text may change between pages.
    expect(names(await list({ cursor, limit: 5, include_raw_text: true }))).toEqual(['two']);
  });

  it('accepts the same query written differently with a cursor', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 one');
    pay(CARD, '-1.00 THB 2026-06-05 two');
    const { next_cursor: plain } = await list({ limit: 1 });
    expect(names(await list({ cursor: plain, filter: {}, order: 'ingest' }))).toEqual(['two']);
    const { next_cursor: named } = await list({ limit: 1, filter: { sources: [CARD, BANK], currency: 'THB' } });
    expect(names(await list({ cursor: named, filter: { currency: 'thb', sources: [BANK, CARD, BANK] } }))).toEqual(['two']);
  });

  it('neither repeats nor skips a row when an earlier one leaves the filter between pages', async () => {
    for (const shop of ['one', 'two', 'three']) pay(CARD, `-1.00 THB 2026-06-05 ${shop}`);
    const args = { filter: { state: 'open' }, limit: 1 };
    const first = await list(args);
    mark('one', 'state', 'checked');
    const second = await list({ ...args, cursor: first.next_cursor });
    const third = await list({ ...args, cursor: second.next_cursor });
    expect([first, second, third].map(names)).toEqual([['one'], ['two'], ['three']]);
  });
});

describe('list_transactions filters', () => {
  beforeEach(async () => {
    pay(CARD, '-100.00 THB 2026-06-05 lunch');
    pay(CARD, '-20.50 USD 2026-05-29 book');
    pay(CARD, '-100 JPY 2026-04-30 snack');
    pay(BANK, '+100.00 THB 2026-06-01 salary');
    pay(BANK, '-250.00 THB 2026-05-30 rent');
    await list();
    mark('book', 'state', 'auto');
    mark('salary', 'state', 'suggested');
    mark('rent', 'state', 'checked');
    mark('rent', 'refunded', 1);
  });

  it.each([
    [{}, ['lunch', 'book', 'snack', 'salary', 'rent']],
    [{ period: 'today' }, ['lunch']],
    // Saturday 30 May to Friday 5 June
    [{ period: 'this_week' }, ['lunch', 'salary', 'rent']],
    [{ period: 'previous_week' }, ['book']],
    [{ period: 'previous_month' }, ['book', 'rent']],
    [{ date_from: '2026-05-30' }, ['lunch', 'salary', 'rent']],
    [{ date_to: '2026-05-30' }, ['book', 'snack', 'rent']],
    [{ date_from: '2026-05-29', date_to: '2026-05-30' }, ['book', 'rent']],
    [{ sources: [BANK] }, ['salary', 'rent']],
    [{ sources: [BANK, CARD] }, ['lunch', 'book', 'snack', 'salary', 'rent']],
    [{ state: 'open' }, ['lunch', 'book', 'snack', 'salary']],
    [{ state: 'auto' }, ['book']],
    [{ state: 'suggested' }, ['salary']],
    [{ state: 'unidentified' }, ['lunch', 'snack']],
    [{ state: 'checked' }, ['rent']],
    // snack is dated before review_from
    [{ needs_review: true }, ['lunch', 'book', 'salary']],
    [{ needs_review: false }, ['snack', 'rent']],
    [{ categories: ['uncategorised'] }, ['lunch', 'book', 'snack', 'salary', 'rent']],
    [{ currency: 'thb' }, ['lunch', 'salary', 'rent']],
    [{ currency: 'EUR' }, []],
    [{ direction: 'in' }, ['salary']],
    [{ direction: 'out' }, ['lunch', 'book', 'snack', 'rent']],
    // each amount in its own currency
    [{ amount_min: 100 }, ['lunch', 'snack', 'salary', 'rent']],
    [{ amount_min: '100.01' }, ['rent']],
    [{ amount_max: '20.5' }, ['book']],
    [{ amount_min: '20.50', amount_max: '100' }, ['lunch', 'book', 'snack', 'salary']],
    [{ counts_in_totals: true }, ['lunch', 'book', 'snack', 'salary']],
    [{ counts_in_totals: false }, ['rent']],
    [{
      period: 'this_week', sources: [BANK, CARD], state: 'open', needs_review: true, categories: ['uncategorised'],
      currency: 'THB', direction: 'out', amount_min: 50, amount_max: 150, counts_in_totals: true,
    }, ['lunch']],
    [{ currency: 'THB', direction: 'out', sources: [BANK] }, ['rent']],
  ])('%j', async (filter, expected) => {
    expect((await shops(filter)).sort()).toEqual([...expected].sort());
  });

  it('leaves out a categorised row under "uncategorised"', async () => {
    mark('lunch', 'category_id', 1);
    expect(await shops({ categories: ['uncategorised'] })).not.toContain('lunch');
  });

  it.each(['reversal', 'refunded', 'duplicate_of'])('does not count a row with %s in the totals', async (column) => {
    const [salary] = (await list({ filter: { direction: 'in' } })).transactions;
    mark('lunch', column, column === 'duplicate_of' ? salary.id : 1);
    expect(await shops({ counts_in_totals: false, currency: 'THB', sources: [CARD] })).toEqual(['lunch']);
  });

  it.each(['accounts', 'cards', 'categories', 'merchants', 'tags'])('answers a name in %s with not_found, without a fetch', async (field) => {
    fetches = 0;
    const { error } = await list({ filter: { [field]: field === 'categories' ? ['uncategorised', 'Food'] : ['Food'] } });
    expect(error).toMatchObject({ code: 'not_found', details: { field: `filter.${field}`, value: 'Food' } });
    expect(fetches).toBe(0);
  });

  it('agrees with the counts of ledger_status', async () => {
    const { sources } = (await call('ledger_status')).structuredContent as unknown as {
      sources: Array<{ source_id: string; transactions: { open: number; needs_review: number } }>;
    };
    for (const { source_id: id, transactions } of sources) {
      expect(await shops({ sources: [id], state: 'open' })).toHaveLength(transactions.open);
      expect(await shops({ sources: [id], needs_review: true })).toHaveLength(transactions.needs_review);
    }
  });

  it('selects transactions by id', async () => {
    const { transactions } = await list();
    const ids = transactions.slice(0, 2).map((row) => row.id);
    expect((await list({ transaction_ids: ids })).transactions.map((row) => row.id)).toEqual(ids);
    expect((await list({ transaction_ids: [ids[0], 'nope'] })).error)
      .toMatchObject({ code: 'not_found', details: { transaction_id: 'nope' } });
  });
});

describe('list_transactions period', () => {
  it('puts a known time on its day in the owner timezone, and a day alone on that day', async () => {
    store.addSource(owner, { provider: 'line', source_id: 'c-tokyo', timezone: 'Asia/Tokyo' }, {});
    new TemplateStore(join(root, 'templates')).upsert('c-tokyo', {
      name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)',
    });
    // 01:30 on Saturday in Tokyo is 23:30 on Friday in Bangkok.
    pay('c-tokyo', '-1.00 JPY 2026-05-30T01:30 night');
    pay('c-tokyo', '-1.00 JPY 2026-05-30 day');
    expect(await shops({ period: 'previous_week' })).toEqual(['night']);
    expect(await shops({ period: 'this_week' })).toEqual(['day']);
    expect((await list({ filter: { period: 'previous_week' } })).transactions[0].date).toBe('2026-05-30');
  });
});

describe('list_transactions answer', () => {
  it('shows both times, the exact amount and the last catch-up of each source in the query', async () => {
    pay(CARD, '-1234.50 THB 2026-06-05T14:05 lunch');
    const body = await list({ filter: { sources: [CARD] } });
    expect(body).toEqual({
      period: null,
      transactions: [{
        id: expect.any(String), provider: 'line', source_id: CARD, date: '2026-06-05',
        occurred_at: Date.parse('2026-06-05T07:05:00Z'), first_seen_at: NOW, amount: '1234.50', currency: 'THB',
        direction: 'out', merchant_code: 'lunch', account_identifier: null, state: 'unidentified', category: null,
        needs_review: true, counts_in_totals: true,
      }],
      next_cursor: null,
      sources: [{ provider: 'line', source_id: CARD, last_caught_up_at: NOW }],
    });
    expect((await list()).sources.map((source) => source.source_id)).toEqual([CARD, BANK]);
  });

  it('returns message text only on request, shortened', async () => {
    const tail = 'x'.repeat(RAW_TEXT_MAX);
    pay(CARD, `-1.00 THB 2026-06-05 lunch ${tail}`);
    const without = await call('list_transactions', {});
    expect(JSON.stringify(without)).not.toContain('PAY');
    expect(JSON.stringify(without)).not.toContain('raw_text');
    const [row] = (await list({ include_raw_text: true })).transactions;
    expect(row.raw_text).toMatch(/^PAY -1\.00 THB 2026-06-05 lunch x+…$/);
    expect(row.raw_text).toHaveLength(RAW_TEXT_MAX);
  });

  it('works without arguments and answers setup_required before setup, without a fetch', async () => {
    expect((await list()).transactions).toEqual([]);
    fetches = 0;
    owner = 'u-fresh';
    expect((await list()).error?.code).toBe('setup_required');
    expect(fetches).toBe(0);
  });

  it('answers from the stored ledger when LINE cannot be read', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    await list();
    now += 60_000;
    offline = true;
    const body = await list();
    expect(names(body)).toEqual(['lunch']);
    expect(body.sources.map((source) => source.last_caught_up_at)).toEqual([NOW, NOW]);
  });

  it('never shows or accepts what another owner has', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    pay(CARD, '-1.00 THB 2026-06-05 dinner');
    const { transactions: [mine], next_cursor: cursor } = await list({ limit: 1 });
    owner = 'u-bob';
    store.addSource(owner, { provider: 'line', source_id: 'c-bob', base_currency: 'USD', owner_timezone: 'UTC' }, {});
    expect((await list()).transactions).toEqual([]);
    expect((await list({ cursor })).transactions).toEqual([]);
    expect((await list({ filter: { sources: [CARD] } })).error?.code).toBe('not_found');
    expect((await list({ transaction_ids: [mine.id] })).error?.code).toBe('not_found');
  });
});

describe('list_transactions arguments', () => {
  it.each([
    ['limit', { limit: 0 }],
    ['limit', { limit: 201 }],
    ['limit', { limit: '10' }],
    ['order', { order: 'newest' }],
    ['include_raw_text', { include_raw_text: 1 }],
    ['transaction_ids', { transaction_ids: [] }],
    ['cursor', { cursor: null }],
    ['filter', { filter: 'today' }],
    ['period', { period: 'today' }],
    ['page', { page: 2 }],
  ])('refuses %s: %j, also before setup', async (field, args) => {
    owner = 'u-fresh';
    expect((await list(args)).error).toMatchObject({ code: 'invalid_argument', details: { field } });
  });

  it('advertises every filter field', async () => {
    const tool = (await client.listTools()).tools.find((entry) => entry.name === 'list_transactions');
    const { filter } = tool?.inputSchema.properties as Record<string, { type: string; properties: Record<string, unknown> }>;
    expect(filter.type).toBe('object');
    expect(filter.properties.sources).toMatchObject({ type: 'array', items: { type: 'string' } });
    expect(Object.keys(filter.properties)).toHaveLength(17);
  });
});
```
- [ ] **Step 2: Update the lists of tools and resources**

Add `list_transactions` at the end of the bank tools, and `line://guide/tools/list_transactions` to the resources:

- `register-tools.test.ts`: the tool list; 9 resources with the overview and 8 without; the guide test ("reads the ledger guides without a missing-file placeholder") reads the new guide too.
- `composition.test.ts`: the tool list (thirteen) and the resource list (fourteen).
- `smoke-helpers.ts` `BANK_TOOLS` and `docker-smoke.test.ts` `COMPOSED_TOOLS`: the name. `e2e.test.ts`: the URI and the count 14 in the title.
- Numbers in the titles and comments of these files follow.

- [ ] **Step 3: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp packages/server/src/composition.test.ts`
Expected: FAIL in `list-transactions.test.ts`, `register-tools.test.ts` and `composition.test.ts`, because the tool and its guide do not exist.

- [ ] **Step 4: Implement the SQL conditions** in `filter-sql.ts`

```ts
/** Appendix A of the RFC, over a transaction `t` and its source `s`. */
export const OPEN = `t.state <> 'checked'`;
export const NEEDS_REVIEW = `(${OPEN} AND t.date >= s.review_from AND t.duplicate_of IS NULL)`;
export const COUNTS_IN_TOTALS = '(t.reversal = 0 AND t.refunded = 0 AND t.duplicate_of IS NULL)';
```
`filterConditions` joins one condition per given field with AND, all values as named parameters. The ones that need care:

```ts
// period.from; params from = period.from, from_ms = startOfDay(timezone, dayMs(period.from))
'CASE WHEN t.occurred_at IS NULL THEN t.date >= @from ELSE t.occurred_at >= @from_ms END'
// period.to; params to = period.to, until_ms = startOfDay(timezone, dayMs(period.to) + DAY_MS)
'CASE WHEN t.occurred_at IS NULL THEN t.date <= @to ELSE t.occurred_at < @until_ms END'
// filter.sources; the parameter is a JSON array
's.source_id IN (SELECT value FROM json_each(@sources))'
// filter.categories: named ones were refused, so only "uncategorised" is left
't.category_id IS NULL'
// needs_review and counts_in_totals: the constant for true, `NOT ${constant}` for false
// amount_min (>=, min0..min4) and amount_max (<=, max0..max4); each parameter is amountBound(decimal, digits, bound)
't.amount >= CASE ledger_minor_digits(t.currency) WHEN 0 THEN @min0 WHEN 1 THEN @min1 WHEN 2 THEN @min2 WHEN 3 THEN @min3 WHEN 4 THEN @min4 END'
```

- [ ] **Step 5: Implement the store reads** in `ledger-store.ts`

- The constructor registers the function before `applySchemaSteps`: `db.function(MINOR_DIGITS_FUNCTION, { deterministic: true }, (currency) => minorDigits(String(currency)))`.
- `transactionCounts` counts with `FILTER (WHERE ${OPEN})` and `FILTER (WHERE ${NEEDS_REVIEW})` over all rows of the source, so both tools share one definition.
- `resolveFilter`: `requireSettings` first; the named sources through `requireSource`, else `listSources`; any entry in `accounts`, `cards`, `categories` (except `uncategorised`), `merchants` or `tags` is `not_found` with `details { field: 'filter.<field>', value }`. The period is the argument, else the preset at `this.now()` in the owner's timezone, else the two dates.
- `requireTransactions`: `not_found` with `details { transaction_id }` for the first id that is not a row of this owner.
- `listTransactions`: rows of `ledger_transactions t JOIN ledger_sources s ON s.id = t.source` where `t.owner = @owner`, the filter, the ids (`json_each`) and the position hold. The position is `t.seq`, or `t.date, COALESCE(t.occurred_at, 0), t.seq`; it is used both as `ORDER BY` and as the row value in `(position) > (@after0, …)`. `LIMIT limit + 1` tells whether a next page exists. The text is `(SELECT m.text FROM ledger_messages m WHERE m.transaction_id = t.id)`, and is not read unless asked for. SQLite's 0 and 1 become booleans.

- [ ] **Step 6: Implement the tool** in `list-transactions.ts`; register it in `tools/index.ts`

- `inputSchema: z.looseObject({ filter, transaction_ids, order, limit, cursor, include_raw_text })`, all `z.unknown().optional().meta(…)`; `filter` uses `FILTER_SCHEMA`, `limit` and `cursor` are `PAGING_FIELDS`.
- Inside `runTool`, in this order: refuse an unknown argument (field is its name; the message says "belongs inside filter" for a filter field); check all arguments; `query = queryHash({ filter, ids, order })`; decode the cursor; `resolveFilter`, with the period of the cursor when there is one; `requireTransactions`; `refreshSources` over the resolved sources; `listTransactions`.
- Cursor list `transactions`, position `[from, to, seq]` or `[from, to, date, instant or 0, seq]`. `from` and `to` are checked as a day or `null`, the date as a day, the numbers with `isPosition`.
- The answer is `{ period, transactions, next_cursor, sources }`, rows as in design § Row and in the test "shows both times…". `period` is `null` when both ends are open. `sources` comes from the result of `refreshSources`.
- The description tells the agent: rows and no totals, do not add them up; filter fields go inside `filter`; follow `next_cursor` with the same arguments until it is `null`; what the two orders mean; an old `last_caught_up_at` means newer transactions may be missing; message text only with `include_raw_text`, shortened.

- [ ] **Step 7: Write the guide** `list_transactions.md` and add it to `TOOL_GUIDES` in `resources.ts`

Sections as in `ledger_status.md`: when to use, prerequisites, next steps; then a table of the arguments, a table of the filter fields with their values, one example answer, paging, errors. It must say:
- a week runs Saturday to Friday; periods are whole days in the owner's timezone; a source in another timezone can show a `date` one day off the period;
- `state: "open"` also returns transactions older than `review_from`, `needs_review: true` does not;
- amounts are compared in each transaction's own currency, so add `currency` when that matters;
- which fields answer `not_found` or `invalid_argument` for now;
- in `date` order a transaction that arrives while paging can be missed, in `ingest` order it comes last;
- when LINE cannot be read the stored rows are returned and `last_caught_up_at` stays.

- [ ] **Step 8: See everything pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server/src/composition.test.ts tests/architecture`
Expected: PASS. Then `pnpm run lint`.

- [ ] **Step 9: Commit** — `feat(bank-mcp): add list_transactions`

---

## Task 2.3: Two owners, and the compiled server

**Files:** `packages/server/src/ledger-isolation.test.ts`, `tests/support/smoke-helpers.ts`, `tests/smoke/mock-line-smoke.test.ts`. No product code: these tests prove 2.2 at its outer surfaces.

- [ ] **Step 1: Add the two-owner test over HTTP**

```diff
diff --git a/packages/server/src/ledger-isolation.test.ts b/packages/server/src/ledger-isolation.test.ts
index 9c0e498..9b91514 100644
--- a/packages/server/src/ledger-isolation.test.ts
+++ b/packages/server/src/ledger-isolation.test.ts
@@ -181,6 +181,23 @@ describe('composed server — ledger owner isolation', () => {
     }
   });
 
+  it('lists only the caller\u2019s transactions and answers another owner\u2019s source or transaction with not_found', async () => {
+    interface ListBody { transactions: Array<{ id: string; source_id: string }>; error?: { code: string } }
+    const list = async (client: Client, args: Record<string, unknown>): Promise<ListBody> =>
+      (await client.callTool({ name: 'list_transactions', arguments: args })).structuredContent as unknown as ListBody;
+
+    const alice = (await list(aliceClient, {})).transactions.map(({ id }) => id);
+    const bob = (await list(bobClient, {})).transactions.map(({ id }) => id);
+    expect([alice.length, bob.length]).toEqual([2, 1]);
+    expect(alice).not.toContain(bob[0]);
+    // A chat both follow gives each owner only their own rows.
+    expect((await list(bobClient, { filter: { sources: [SHARED_CHAT] } })).transactions.map(({ id }) => id)).toEqual(bob);
+
+    expect((await list(bobClient, { filter: { sources: [ALICE_CHAT] } })).error?.code).toBe('not_found');
+    expect((await list(bobClient, { filter: { sources: [SHARED_CHAT, ALICE_CHAT] } })).error?.code).toBe('not_found');
+    expect((await list(bobClient, { transaction_ids: [alice[0]] })).error?.code).toBe('not_found');
+  });
+
   it('treats the same idempotency key as a new write for the other owner', async () => {
     const aliceUpdate = await callManage(aliceClient, {
       action: 'update_source', provider: 'line', source_id: ALICE_CHAT, label: 'alice-renamed', idempotency_key: 'same-key',
```
- [ ] **Step 2: Call the tool in the smoke scenarios.** In `runComposedBankAssertions` of `smoke-helpers.ts`, after the check of `configuredStatus`:

```ts
  // The chat has no template yet, so nothing became a transaction.
  const transactions = await client.callTool({ name: 'list_transactions', arguments: { filter: { state: 'open' } } });
  expect(transactions.structuredContent).toMatchObject({ transactions: [], next_cursor: null });
```
In the scenario "ledger_status stores each bank message once" of `mock-line-smoke.test.ts`, before the final report, and without the comment "No tool lists transactions yet, …" above it:

```ts
      const list = async (args: Record<string, unknown>): Promise<{ transactions: Array<{ id: string }>; next_cursor: string | null }> =>
        (await client.callTool({ name: 'list_transactions', arguments: args })).structuredContent as Awaited<ReturnType<typeof list>>;
      const firstPage = await list({ limit: 2 });
      const secondPage = await list({ limit: 2, cursor: firstPage.next_cursor });
      const stored = first.transactions as Array<{ id: string }>;
      expect([...firstPage.transactions, ...secondPage.transactions].map(({ id }) => id)).toEqual(stored.map(({ id }) => id));
      expect(firstPage.transactions).toMatchObject([{ amount: '100.00', direction: 'out' }, { amount: '1234.50' }]);
      expect(secondPage).toMatchObject({ transactions: [{ amount: '7', currency: 'JPY' }], next_cursor: null });
```
- [ ] **Step 3: See the route counts fail**

Run: `pnpm run build && pnpm exec vitest run tests/smoke`
Expected: FAIL in "composed seeded credentials" and "ledger_status stores each bank message once", both with a verification error on the `recent` route.

- [ ] **Step 4: Update the pinned counts.** Each `list_transactions` call reads one page per source: `SEEDED_COMPOSED_ROUTE_COUNTS.recent` 10 → 11, `LEDGER_ROUTE_COUNTS.recent` 2 → 4. The comments above both name the new calls.

- [ ] **Step 5: See everything pass**

Run: `pnpm run build && pnpm exec vitest run packages/server/src/ledger-isolation.test.ts tests/smoke`
Expected: PASS.

- [ ] **Step 6: Commit** — `test: cover list_transactions across owners and in the smoke scenarios`

---

## Task 3.1: Documentation

**Files and what changes:**

- `packages/bank-mcp/docs/guide/tools/ledger_status.md`, `manage_accounts.md`: `limit` (1 to 200, default 50), `cursor`, `next_cursor`; `invalid_argument` as an error of `ledger_status`; every page refreshes all sources; `last_caught_up_at` is set by `list_transactions` too; `list_transactions` as next step.
- `packages/bank-mcp/docs/guide/tools/manage_templates.md`: the two sentences on how `ledger_status` reads dates and retries failed messages name `list_transactions` too, because both run the refresh.
- Both `docs/guide/overview.md` (`packages/bank-mcp`, `packages/server`): a workflow row for `list_transactions` with `cursor`; the ledger notes name all three tools; the guide URI.
- `README.md`: thirteen tools, eight bank tools, a row in the tool table, a step in the ledger workflow.
- `docs/ARCHITECTURE.md`: the tool and resource lists and counts; `list_transactions` under `tools/`; under `ledger/` what `filter.ts`, `period.ts`, `filter-sql.ts`, `cursor.ts` and `resolveFilter` do, and that tagging and figures reuse them; `tools/paging.ts` and `tools/raw-text.ts`.
- Counts only (twelve → thirteen tools, thirteen → fourteen resources, seven → eight bank tools): `AGENTS.md`, comments in `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, `packages/server/src/data-layout.ts`, `packages/server/src/registrations.ts`.

- [ ] **Step 1: Make the changes.** Do not touch `openspec/` or `docs/superpowers/`: they describe earlier states.
- [ ] **Step 2: Check**

Run the Verify command of task 3.1 in `tasks.md`. Expected: lint and tests pass, and no old count ("twelve", "seven bank tools") is left.

- [ ] **Step 3: Commit** — `docs: describe list_transactions and paged source lists`

---

## Task 3.2: Gate

- [ ] **Step 1:** Commit everything, including `tasks.md` and `handoff.md`; `git status --porcelain` prints nothing.
- [ ] **Step 2:** Run `./verify task-end` (timeout at least 320 s). Expected: PASS.
- [ ] **Step 3:** Run `pnpm run verify:all`. It needs a Docker daemon; without one it fails, which leaves this task open.
- [ ] **Step 4:** Write both results and the change size (`git diff --shortstat origin/main...HEAD`, with and without `openspec/`) into `handoff.md`; commit `docs(openspec): record the gate results`.
