Planning: detailed

# Ingest Bank Messages Implementation Plan

> **For agentic workers:** follow the schema's apply step. Every task follows superpowers:test-driven-development.

**Goal:** `ledger_status` fetches new messages of the owner's sources, stores each bank message once as one transaction with its own id, and reports the open and needs-review counts.

**Architecture:** A refresh function in `ledger/` drives a source port in three phases: fetch, read, publish in one SQLite transaction. The LINE adapter of the port lives outside `ledger/`. Amounts and dates are read by the ledger's own exact functions.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, vitest, the existing regex worker pool. No new dependency.

Read with this plan: `design.md` (contracts and rules), `specs/expense-ledger/spec.md` (behaviour), `brainstorm.md` (decisions and constraints).

## Global constraints

- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`; `bank-mcp` never imports `line-mcp`.
- Schema step 1 is not edited. The LINE cache schema and the results of the five older bank tools do not change.
- No new dependency. No release is dispatched.
- Never log or return a chat id, message text, a template, a credential or the `cause` of a LINE error from the new code. One older line stays: `loadTemplates` names the chat when it migrates a template file with legacy group names, once per file, as it does for the older tools.
- `pnpm run lint` passes. Commit messages are Conventional Commits, lines of at most 100 characters.

## Order and intermediate states

1.1, 1.2 and 1.3 do not depend on each other. 2.1 needs all three, 2.2 needs 2.1, 3.1 needs 2.2, 3.2 needs 3.1, 4.1 and 4.2
come last. Every task leaves the build and all suites passing. Until 3.2 the new code is not reachable from any tool.

The code below was built and tested in a throwaway copy at `6f93cab`, task by task. Diffs are against that commit, or the
state the earlier tasks leave; `git apply` takes each one as it stands. When `main` has moved and a hunk does not apply, keep the intent and the contract in `design.md`.

---

## Task 1.1: Money and dates

Pure functions with no dependency on the rest. `money.ts` and `dates.ts` are used by task 2.1.

- [ ] **Step 1: Write the failing tests**

Create `packages/bank-mcp/src/ledger/money.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { minorDigits, parseAmount } from './money';

describe('parseAmount', () => {
  it.each([
    // zero, two, three and four minor digits
    ['1,234', 'JPY', 1234, null],
    ['1,234.50', 'THB', 123450, null],
    ['1.234', 'KWD', 1234, null],
    ['1.2345', 'CLF', 12345, null],
    // half up, exactly where floating point fails
    ['1.005', 'THB', 101, null],
    ['1.004', 'THB', 100, null],
    ['0.5', 'JPY', 1, null],
    ['0.999', 'THB', 100, null],
    // signs and spacing
    ['-125.50', 'THB', 12550, '-'],
    ['−100', 'THB', 10000, '-'],
    ['+50', 'THB', 5000, '+'],
    ['1 234.50', 'THB', 123450, null],
    ['.5', 'THB', 50, null],
    ['100฿', 'THB', 10000, null],
    // Intl reports no minor digits for these; ISO 4217 has two
    ['1.25', 'HUF', 125, null],
    ['1.25', 'IDR', 125, null],
    ['1.25', 'constructor', 125, null],
  ])('reads %s %s as %i', (captured, currency, amount, sign) => {
    expect(parseAmount(captured, minorDigits(currency))).toEqual({ amount, sign });
  });

  it.each(['N/A', '', '-', '99999999999999999.00'])('refuses %j', (captured) => {
    expect(parseAmount(captured, 2)).toBeNull();
  });
});
```

Create `packages/bank-mcp/src/ledger/dates.test.ts`:

```ts
import { afterEach, describe, expect, it } from 'vitest';
import { readDate } from './dates';

const BANGKOK = 'Asia/Bangkok';
const MESSAGE = Date.parse('2026-06-01T03:00:00Z');
const FROM_MESSAGE = { date: '2026-06-01', occurred_at: MESSAGE };
const at = (iso: string): number => Date.parse(iso);

const processTimezone = process.env.TZ;
afterEach(() => {
  if (processTimezone === undefined) delete process.env.TZ;
  else process.env.TZ = processTimezone;
});

describe.each(['UTC', 'America/New_York', 'Asia/Tokyo'])('readDate with the process in %s', (tz) => {
  it.each([
    // day only
    ['31/05/2026', 'DD/MM/YYYY', '2026-05-31', null],
    ['31/05/2026 @10:00', 'DD/MM/YYYY', '2026-05-31', null],
    ['31/05. Available', 'DD/MM', '2026-05-31', null],
    ['31 May 2026', undefined, '2026-05-31', null],
    ['31-May-2026', undefined, '2026-05-31', null],
    ['31 May 26', undefined, '2026-05-31', null],
    ['May 31, 26 14:05', undefined, '2026-05-31', '2026-05-31T07:05:00Z'],
    ['31 May 14:05', undefined, '2026-05-31', '2026-05-31T07:05:00Z'],
    ['Sunday, May 31, 2026', undefined, '2026-05-31', null],
    ['2026/05/31', undefined, '2026-05-31', null],
    ['31 May', undefined, '2026-05-31', null],
    // wall clock in the source's timezone
    ['31/05/2026 23:30', 'DD/MM/YYYY HH:mm', '2026-05-31', '2026-05-31T16:30:00Z'],
    ['31/05/2026 02:30 PM', 'DD/MM/YYYY HH:mm', '2026-05-31', '2026-05-31T07:30:00Z'],
    ['31 May 2026 23:30', undefined, '2026-05-31', '2026-05-31T16:30:00Z'],
    ['31 May 2026 at 12:05 AM', undefined, '2026-05-31', '2026-05-30T17:05:00Z'],
    ['2026-05-31T14:05:09', 'YYYY-MM-DD', '2026-05-31', '2026-05-31T07:05:09Z'],
    // an offset makes it an instant
    ['2026-05-31T23:30:00.000Z', undefined, '2026-06-01', '2026-05-31T23:30:00Z'],
    ['31 May 2026 14:30 +0700', undefined, '2026-05-31', '2026-05-31T07:30:00Z'],
    ['31 May 2026 14:30 GMT', undefined, '2026-05-31', '2026-05-31T14:30:00Z'],
    ['31 May 2026 20:30 GMT+7', undefined, '2026-05-31', '2026-05-31T13:30:00Z'],
    ['31/05/2026 20:30 GMT+7', 'DD/MM/YYYY HH:mm', '2026-05-31', '2026-05-31T13:30:00Z'],
    ['31/05/2026 20:30 UTC +07:00. Bye', 'DD/MM/YYYY', '2026-05-31', '2026-05-31T13:30:00Z'],
    ['31/05/2026 20:30 -0330', 'DD/MM/YYYY HH:mm', '2026-06-01', '2026-06-01T00:00:00Z'],
    ['31/05/2026 20:30 GMT−3', 'DD/MM/YYYY HH:mm', '2026-06-01', '2026-05-31T23:30:00Z'],
    ['31/05/2026 20:30 Available', 'DD/MM/YYYY HH:mm', '2026-05-31', '2026-05-31T13:30:00Z'],
    ['31/05/2026 23:30 +00:00', 'DD/MM/YYYY HH:mm', '2026-06-01', '2026-05-31T23:30:00Z'],
  ])('reads %s (%s)', (captured, format, date, instant) => {
    process.env.TZ = tz;
    expect(readDate(captured, format, MESSAGE, BANGKOK)).toEqual({
      date, occurred_at: instant === null ? null : at(instant),
    });
  });

  it.each([
    [undefined, undefined],
    ['', undefined],
    ['30 Feb 2026', undefined],
    ['05/11/2026', undefined],
    ['14:05', undefined],
    ['31 May 2026 14:30 EST', undefined],
    ['31 May 2026 25:00', undefined],
    ['31 May 2026 13:05 PM', undefined],
    ['31/05/26', 'DD/MM/YYYY'],
    ['31/05/2026 20:30 GMT - 7', 'DD/MM/YYYY HH:mm'],
    ['31/05/2026 20:30 GMT+7:3', 'DD/MM/YYYY HH:mm'],
    ['31/05/2026 20:30 +2026', 'DD/MM/YYYY HH:mm'],
    ['31/05/2026 20:30 (GMT+8)', 'DD/MM/YYYY HH:mm'],
    ['31/05/2026 20:30, GMT+8', 'DD/MM/YYYY HH:mm'],
    ['31/02/2026', 'DD/MM/YYYY'],
  ])('takes the message time for %s (%s)', (captured, format) => {
    process.env.TZ = tz;
    expect(readDate(captured, format, MESSAGE, BANGKOK)).toEqual(FROM_MESSAGE);
  });
});

describe('readDate', () => {
  it('chooses the year nearest to the message', () => {
    expect(readDate('31/12', 'DD/MM', at('2027-01-01T03:00:00Z'), BANGKOK).date).toBe('2026-12-31');
    // 20:00 UTC on 31 December is already 1 January in Bangkok.
    expect(readDate('01/01', 'DD/MM', at('2026-12-31T20:00:00Z'), BANGKOK).date).toBe('2027-01-01');
    expect(readDate('29 Feb', undefined, at('2028-03-01T03:00:00Z'), BANGKOK).date).toBe('2028-02-29');
    expect(readDate('29 Feb', undefined, at('2026-03-01T03:00:00Z'), BANGKOK).date).toBe('2026-03-01');
  });

  it('keeps the day in a clock change', () => {
    const gap = readDate('8 Mar 2026 02:30', undefined, MESSAGE, 'America/New_York');
    expect(gap).toEqual({ date: '2026-03-08', occurred_at: at('2026-03-08T06:30:00Z') });
    const twice = readDate('1 Nov 2026 01:30', undefined, MESSAGE, 'America/New_York');
    expect(twice).toEqual({ date: '2026-11-01', occurred_at: at('2026-11-01T05:30:00Z') });
  });
});
```

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/money.test.ts packages/bank-mcp/src/ledger/dates.test.ts`
Expected: both files fail to load, `Cannot find module './money'` and `'./dates'`.

- [ ] **Step 3: Implement**

Create `packages/bank-mcp/src/ledger/money.ts`:

```ts
/** ISO 4217 currencies whose minor unit is not two digits. */
const MINOR_DIGITS: Readonly<Record<string, number>> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0,
  VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
};

/**
 * Digits of a currency's minor unit. The runtime's `Intl` data is no source:
 * it reports 0 for HUF and IDR, where ISO 4217 has 2.
 */
export function minorDigits(currency: string): number {
  return Object.hasOwn(MINOR_DIGITS, currency) ? MINOR_DIGITS[currency] : 2;
}

export interface ParsedAmount {
  /** Non-negative integer in the currency's minor unit. */
  amount: number;
  /** The sign written in the text, if any. */
  sign: '+' | '-' | null;
}

/**
 * Reads a captured amount exactly, without floating-point arithmetic. Digits
 * beyond the minor unit round half up. `null` when the text does not start
 * with a number or the result is not a safe integer.
 */
export function parseAmount(captured: string, digits: number): ParsedAmount | null {
  const match = /^([+\-−])?(?:(\d+)(?:\.(\d*))?|\.(\d+))/.exec(captured.replace(/[\s,]/g, ''));
  if (!match) return null;
  const whole = match[2] ?? '0';
  const fraction = match[3] ?? match[4] ?? '';
  const kept = fraction.slice(0, digits).padEnd(digits, '0');
  const roundUp = fraction.charAt(digits) >= '5';
  const minor = BigInt(whole + kept) + (roundUp ? 1n : 0n);
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const sign = match[1] === undefined ? null : match[1] === '+' ? '+' : '-';
  return { amount: Number(minor), sign };
}
```

Create `packages/bank-mcp/src/ledger/dates.ts`:

```ts
/** When a transaction happened, as the ledger stores it. */
export interface TransactionDate {
  /** Calendar day `YYYY-MM-DD` in the source's timezone. */
  date: string;
  /** Epoch milliseconds, or `null` when the message states only a day. */
  occurred_at: number | null;
}

interface Day {
  year: number | null;
  month: number;
  day: number;
}

interface Clock {
  hour: number;
  minute: number;
  second: number;
  ms: number;
  /** Minutes east of UTC, or `null` for wall-clock time. */
  offset: number | null;
}

const DAY_MS = 86_400_000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAY = '(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?,?\\s+)?';

const YEAR_FIRST = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?!\d)/;
const DAY_FIRST = new RegExp(`^${WEEKDAY}(\\d{1,2})(?:\\s+|-)${MONTH}\\b(?:(?:,?\\s+|-)(\\d{4}|\\d{2})(?![\\d:]))?`, 'i');
const MONTH_FIRST = new RegExp(`^${WEEKDAY}${MONTH}\\s+(\\d{1,2})(?![\\d:])(?:,?\\s+(\\d{4}|\\d{2})(?![\\d:]))?`, 'i');
const TIME =
  /^(?:t|,?\s+(?:at\s+)?)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?(?!\d)(?:\s*(am|pm)\b)?(?:\s*(?:z|(?:utc|gmt)(?!\s*[+\-−]\s*\d)|(?:utc|gmt)?\s*([+\-−])(\d{1,2})(?::?(\d{2}))?)(?![\w:+\-−]|\.\d))?/i;
/** An offset that `TIME` could not read must not be dropped silently. */
const UNREAD_OFFSET = /^[\s,(]*(?:(?:z|utc|gmt)(?![a-z])|[+\-−]\d)/i;

const pad = (value: number, length = 2): string => String(value).padStart(length, '0');

/** Milliseconds of the UTC midnight of a real day, else `null`. */
function utcDay(year: number, month: number, day: number): number | null {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.getTime()
    : null;
}

/** The wall clock of `timezone` at an instant, as if it were UTC. */
function wallClockAt(timezone: string, instantMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(instantMs));
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  const midnight = Date.UTC(get('year'), get('month') - 1, get('day'));
  return midnight + (get('hour') * 3600 + get('minute') * 60 + get('second')) * 1000 + (instantMs % 1000);
}

/** The instant of a wall-clock time. In a clock change it always takes the same one of two readings. */
function instantOf(timezone: string, wallMs: number): number {
  const offsetAt = (instantMs: number): number => wallClockAt(timezone, instantMs) - instantMs;
  return wallMs - offsetAt(wallMs - offsetAt(wallMs));
}

function dayOf(utcMs: number): string {
  const date = new Date(utcMs);
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** The time after a day: `null` when there is none, `undefined` when it is not real. */
function readClock(match: RegExpExecArray | null): Clock | null | undefined {
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] ?? 0);
  const half = match[5]?.toLowerCase();
  if (half !== undefined) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  }
  if (hour > 23 || minute > 59 || second > 59) return undefined;
  let offset: number | null = null;
  if (match[6] !== undefined) {
    const hours = Number(match[7]);
    const minutes = Number(match[8] ?? 0);
    if (hours > 14 || minutes > 59) return undefined;
    offset = (hours * 60 + minutes) * (match[6] === '+' ? 1 : -1);
  } else if (/(?:z|utc|gmt)$/i.test(match[0])) {
    offset = 0;
  }
  return { hour, minute, second, ms: Number((match[4] ?? '0').padEnd(3, '0')), offset };
}

function readFormatted(text: string, format: string): { day: Day; rest: string } | null {
  const match = format === 'DD/MM'
    ? /^(\d{1,2})\/(\d{1,2})(?!\d)/.exec(text)
    : /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/.exec(text);
  if (!match) return null;
  return {
    day: { day: Number(match[1]), month: Number(match[2]), year: match[3] === undefined ? null : Number(match[3]) },
    rest: text.slice(match[0].length),
  };
}

function readFree(text: string): { day: Day; rest: string } | null {
  const year = (value: string | undefined): number | null =>
    value === undefined ? null : value.length === 2 ? 2000 + Number(value) : Number(value);
  const month = (value: string): number => MONTHS.indexOf(value.slice(0, 3).toLowerCase()) + 1;
  let match = YEAR_FIRST.exec(text);
  if (match) {
    return { day: { year: Number(match[1]), month: Number(match[3]), day: Number(match[4]) }, rest: text.slice(match[0].length) };
  }
  match = DAY_FIRST.exec(text);
  if (match) {
    return { day: { day: Number(match[1]), month: month(match[2]), year: year(match[3]) }, rest: text.slice(match[0].length) };
  }
  match = MONTH_FIRST.exec(text);
  if (match) {
    return { day: { month: month(match[1]), day: Number(match[2]), year: year(match[3]) }, rest: text.slice(match[0].length) };
  }
  return null;
}

/** UTC midnight of the day; without a year, of the real one nearest to the message's day. */
function resolveDay(day: Day, messageDay: number): number | null {
  if (day.year !== null) return utcDay(day.year, day.month, day.day);
  const messageYear = new Date(messageDay).getUTCFullYear();
  let nearest: number | null = null;
  for (const year of [messageYear - 1, messageYear, messageYear + 1]) {
    const candidate = utcDay(year, day.month, day.day);
    if (candidate === null) continue;
    if (nearest === null || Math.abs(candidate - messageDay) < Math.abs(nearest - messageDay)) nearest = candidate;
  }
  return nearest;
}

const FORMATS = new Set(['DD/MM', 'DD/MM/YYYY', 'DD/MM/YYYY HH:mm']);

/**
 * Reads a captured date as wall-clock time in `timezone`, or as an instant
 * when it carries an offset. Only real days in a closed set of forms are read;
 * anything else falls back to the message's own time, because a wrong date
 * stored silently is worse. Never depends on the process timezone.
 */
export function readDate(
  captured: string | undefined,
  format: string | undefined,
  messageMs: number,
  timezone: string,
): TransactionDate {
  const messageWall = wallClockAt(timezone, messageMs);
  const fallback: TransactionDate = { date: dayOf(messageWall), occurred_at: messageMs };
  const text = captured?.trim();
  if (!text) return fallback;

  const formatted = format !== undefined && FORMATS.has(format);
  const read = formatted ? readFormatted(text, format) : readFree(text);
  if (!read) return fallback;
  const time = format === 'DD/MM' ? null : TIME.exec(read.rest);
  const unread = read.rest.slice(time?.[0].length ?? 0);
  if (formatted ? time !== null && UNREAD_OFFSET.test(unread) : unread.trim() !== '') return fallback;

  const day = resolveDay(read.day, Math.floor(messageWall / DAY_MS) * DAY_MS);
  const clock = readClock(time);
  if (day === null || clock === undefined) return fallback;
  if (clock === null) return { date: dayOf(day), occurred_at: null };

  const wall = day + ((clock.hour * 60 + clock.minute) * 60 + clock.second) * 1000 + clock.ms;
  if (clock.offset === null) return { date: dayOf(day), occurred_at: instantOf(timezone, wall) };
  const instant = wall - clock.offset * 60_000;
  return { date: dayOf(wallClockAt(timezone, instant)), occurred_at: instant };
}
```

- [ ] **Step 4: See everything pass**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/money.test.ts packages/bank-mcp/src/ledger/dates.test.ts`
Expected: all pass.

- [ ] **Step 5: Tick the task, run the fast level and commit**

Tick 1.1 in `tasks.md` with its evidence, run `./verify`, then:

```bash
git add packages/bank-mcp/src/ledger/money* packages/bank-mcp/src/ledger/dates* openspec/changes/ingest-bank-messages
git commit -m "feat(bank-mcp): read exact amounts and dates for the ledger" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```


## Task 1.2: Schema step 2

Adds tables only. Nothing reads them until task 2.1. Never edit step 1. The step assertions change because the spec requirement "Ledger schema steps" changes; the failing-step case moves from step 2 to step 3.

- [ ] **Step 1: Write the failing tests**

Apply to `packages/bank-mcp/src/ledger/ledger-store.test.ts`:

```diff
--- a/packages/bank-mcp/src/ledger/ledger-store.test.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.test.ts
@@ -31,11 +31,14 @@
     try {
       const tables = tableNames(path);
       expect(tables).toEqual(
-        expect.arrayContaining(['ledger_idempotency', 'ledger_owners', 'ledger_schema_steps', 'ledger_sources']),
+        expect.arrayContaining([
+          'ledger_changes', 'ledger_idempotency', 'ledger_messages', 'ledger_owners',
+          'ledger_schema_steps', 'ledger_sources', 'ledger_transactions',
+        ]),
       );
       const db = new Database(path, { readonly: true });
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }]);
       } finally {
         db.close();
       }
@@ -89,7 +92,7 @@
         expect(check.prepare('SELECT owner, base_currency FROM ledger_owners').all()).toEqual([
           { owner: 'u-owner', base_currency: 'THB' },
         ]);
-        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }]);
+        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }]);
       } finally {
         check.close();
       }
@@ -103,7 +106,7 @@
     const { dir, path } = tempDbPath();
     const badSteps: readonly SchemaStep[] = [
       ...LEDGER_SCHEMA_STEPS,
-      { step: 2, sql: 'CREATE TABLE ledger_x (a); SELECT nope FROM missing;' },
+      { step: 3, sql: 'CREATE TABLE ledger_x (a); SELECT nope FROM missing;' },
     ];
     const closeSpy = vi.spyOn(Database.prototype, 'close');
     try {
@@ -124,7 +127,7 @@
     try {
       const db = new Database(path, { readonly: true });
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }]);
       } finally {
         db.close();
       }
@@ -147,12 +150,24 @@
     mkdirSync(join(dir, 'bank'), { recursive: true });
     const db = new Database(path);
     try {
-      const applied = applySchemaSteps(db, undefined, 1000);
-      expect(applied).toEqual([1]);
+      expect(applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 1), 1000)).toEqual([1]);
+      db.exec(`
+        INSERT INTO ledger_owners VALUES ('u-owner', 'THB', 'UTC', 1, 1, 1);
+        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
+          VALUES ('u-owner', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
+      `);
+      const rows = (): unknown[] => [
+        db.prepare('SELECT * FROM ledger_owners').all(), db.prepare('SELECT * FROM ledger_sources').all(),
+      ];
+      const before = rows();
+      const applied = applySchemaSteps(db, undefined, 1500);
+      expect(applied).toEqual([2]);
+      expect(rows()).toEqual(before);
       const again = applySchemaSteps(db, undefined, 2000);
       expect(again).toEqual([]);
       expect(db.prepare('SELECT step, applied_at FROM ledger_schema_steps').all()).toEqual([
         { step: 1, applied_at: 1000 },
+        { step: 2, applied_at: 1500 },
       ]);
     } finally {
       db.close();
```

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts`
Expected: four lifecycle cases fail: step 2 and its tables are missing.

- [ ] **Step 3: Implement**

Apply to `packages/bank-mcp/src/ledger/schema.ts`:

```diff
--- a/packages/bank-mcp/src/ledger/schema.ts
+++ b/packages/bank-mcp/src/ledger/schema.ts
@@ -66,6 +66,62 @@
         ON ledger_idempotency(owner, created_at);
     `,
   },
+  {
+    // Step 2: the ingest record, the transactions and their change log.
+    // `category_id` has no foreign key because its table comes with M2, and
+    // `kind` has no CHECK because later tasks add kinds.
+    step: 2,
+    sql: `
+      CREATE TABLE ledger_transactions (
+        id TEXT PRIMARY KEY,                       -- random UUID
+        owner TEXT NOT NULL,
+        source INTEGER NOT NULL REFERENCES ledger_sources(id),
+        seq INTEGER NOT NULL,                      -- per owner, review order
+        first_seen_at INTEGER NOT NULL,
+        amount INTEGER NOT NULL CHECK (amount >= 0),
+        currency TEXT NOT NULL,
+        direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
+        date TEXT NOT NULL,
+        occurred_at INTEGER NULL,
+        account_identifier TEXT NULL,
+        merchant_code TEXT NULL,
+        state TEXT NOT NULL CHECK (state IN ('auto', 'suggested', 'unidentified', 'checked')),
+        category_id INTEGER NULL,
+        reversal INTEGER NOT NULL DEFAULT 0 CHECK (reversal IN (0, 1)),
+        refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded IN (0, 1)),
+        duplicate_of TEXT NULL REFERENCES ledger_transactions(id),
+        UNIQUE (owner, seq)
+      );
+      CREATE INDEX ledger_transactions_owner_source ON ledger_transactions (owner, source, date);
+
+      CREATE TABLE ledger_messages (
+        id INTEGER PRIMARY KEY AUTOINCREMENT,
+        owner TEXT NOT NULL,
+        source INTEGER NOT NULL REFERENCES ledger_sources(id),
+        message_id TEXT NOT NULL,
+        created_at_ms INTEGER NOT NULL,
+        text TEXT NOT NULL,
+        imported INTEGER NOT NULL CHECK (imported IN (0, 1)),
+        transaction_id TEXT NULL UNIQUE REFERENCES ledger_transactions(id),
+        read_failed_at INTEGER NULL,
+        first_seen_at INTEGER NOT NULL,
+        UNIQUE (source, message_id),
+        CHECK (transaction_id IS NULL OR read_failed_at IS NULL)
+      );
+      CREATE INDEX ledger_messages_read_failed ON ledger_messages (source, read_failed_at) WHERE read_failed_at IS NOT NULL;
+
+      CREATE TABLE ledger_changes (
+        id INTEGER PRIMARY KEY AUTOINCREMENT,
+        owner TEXT NOT NULL,
+        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
+        kind TEXT NOT NULL,
+        at INTEGER NOT NULL,
+        old_values TEXT NULL,
+        new_values TEXT NULL
+      );
+      CREATE INDEX ledger_changes_transaction ON ledger_changes (transaction_id);
+    `,
+  },
 ];
 
 /**
```

- [ ] **Step 4: See everything pass**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts`
Expected: all pass.

- [ ] **Step 5: Tick the task, run the fast level and commit**

Tick 1.2 in `tasks.md` with its evidence, run `./verify`, then:

```bash
git add packages/bank-mcp/src/ledger/schema.ts packages/bank-mcp/src/ledger/ledger-store.test.ts openspec/changes/ingest-bank-messages
git commit -m "feat(bank-mcp): add ledger tables for messages and transactions" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```


## Task 1.3: Split the template match

A refactoring under existing tests: no test changes, no result changes. `matchTemplate` and `TemplateMatch` are used by task 2.1.

- [ ] **Step 1: Implement**

Apply to `packages/bank-mcp/src/transaction-parser.ts`:

```diff
--- a/packages/bank-mcp/src/transaction-parser.ts
+++ b/packages/bank-mcp/src/transaction-parser.ts
@@ -113,6 +113,33 @@
   return Number.isFinite(d.getTime()) ? d.toISOString() : fallback();
 }
 
+/** The first template that reads a message, with what it captured. */
+export interface TemplateMatch {
+  template: TransactionTemplate;
+  captures: Record<string, string | undefined> & { original_amount: string; original_currency: string };
+}
+
+/**
+ * Finds the first template, in saved order, that captures an original amount
+ * and currency. A template that fails to run throws `RegexExecutionError`.
+ */
+export async function matchTemplate(
+  regex: RegexExecutorPort,
+  text: string,
+  templates: readonly TransactionTemplate[],
+): Promise<TemplateMatch | null> {
+  for (const [index, template] of templates.entries()) {
+    const name = 'name' in template && typeof template.name === 'string' ? ` "${template.name}"` : ` #${index + 1}`;
+    const match = await regex.exec(
+      template.pattern, 's', text, `transaction template${name}`, TRANSACTION_CAPTURES,
+    );
+    const { original_amount, original_currency } = match?.groups ?? {};
+    if (!original_amount || !original_currency) continue;
+    return { template, captures: { ...match?.groups, original_amount, original_currency } };
+  }
+  return null;
+}
+
 export async function parseTransaction(
   regex: RegexExecutorPort,
   message: { id: string; createdTime: string; text?: string; contentType: number },
@@ -121,48 +148,39 @@
 ): Promise<Transaction | null> {
   if (message.contentType !== 0 || !message.text) return null;
 
-  for (const [index, tmpl] of templates.entries()) {
-    const name = 'name' in tmpl && typeof tmpl.name === 'string' ? ` "${tmpl.name}"` : ` #${index + 1}`;
-    const match = await regex.exec(
-      tmpl.pattern, 's', message.text, `transaction template${name}`, TRANSACTION_CAPTURES,
-    );
-    if (!match?.groups) continue;
-
-    const g = match.groups;
-    if (!g.original_amount || !g.original_currency) continue;
-
-    let original_amount = parseNumeric(g.original_amount);
-    if (tmpl.amount_sign && !/^[\s]*[+\-−]/.test(g.original_amount)) {
-      if (tmpl.amount_sign === 'debit') original_amount = -Math.abs(original_amount);
-      else if (tmpl.amount_sign === 'credit') original_amount = Math.abs(original_amount);
-    }
+  const match = await matchTemplate(regex, message.text, templates);
+  if (!match) return null;
+  const { template: tmpl, captures: g } = match;
+
+  let original_amount = parseNumeric(g.original_amount);
+  if (tmpl.amount_sign && !/^[\s]*[+\-−]/.test(g.original_amount)) {
+    if (tmpl.amount_sign === 'debit') original_amount = -Math.abs(original_amount);
+    else if (tmpl.amount_sign === 'credit') original_amount = Math.abs(original_amount);
+  }
 
-    const rawCurrency = g.original_currency.trim();
-    const tx: Transaction = {
-      id: message.id,
-      date: parseDate(g.date, tmpl.date_format, message.createdTime),
-      original_amount,
-      original_currency: aliases[rawCurrency] ?? rawCurrency,
-      rawText: message.text,
-    };
-
-    if (g.currency) tx.currency = aliases[g.currency.trim()] ?? g.currency.trim();
-    if (g.amount) {
-      let amount = parseNumeric(g.amount);
-      if (tmpl.amount_sign && !/^[\s]*[+\-−]/.test(g.amount)) {
-        if (tmpl.amount_sign === 'debit') amount = -Math.abs(amount);
-        else if (tmpl.amount_sign === 'credit') amount = Math.abs(amount);
-      }
-      tx.amount = amount;
+  const rawCurrency = g.original_currency.trim();
+  const tx: Transaction = {
+    id: message.id,
+    date: parseDate(g.date, tmpl.date_format, message.createdTime),
+    original_amount,
+    original_currency: aliases[rawCurrency] ?? rawCurrency,
+    rawText: message.text,
+  };
+
+  if (g.currency) tx.currency = aliases[g.currency.trim()] ?? g.currency.trim();
+  if (g.amount) {
+    let amount = parseNumeric(g.amount);
+    if (tmpl.amount_sign && !/^[\s]*[+\-−]/.test(g.amount)) {
+      if (tmpl.amount_sign === 'debit') amount = -Math.abs(amount);
+      else if (tmpl.amount_sign === 'credit') amount = Math.abs(amount);
     }
-    if (g.merchant) tx.merchant = g.merchant.trim();
-    if (g.account) tx.account = g.account.trim();
-    if (g.balance) tx.balance = parseNumeric(g.balance);
-
-    return tx;
+    tx.amount = amount;
   }
+  if (g.merchant) tx.merchant = g.merchant.trim();
+  if (g.account) tx.account = g.account.trim();
+  if (g.balance) tx.balance = parseNumeric(g.balance);
 
-  return null;
+  return tx;
 }
 
 export function expandUntilBound(until: string): string {
```

- [ ] **Step 2: See everything pass**

Run: `pnpm exec vitest run packages/bank-mcp/src/transaction-parser.test.ts packages/bank-mcp/src/register-tools.test.ts`
Expected: all pass, unedited.

- [ ] **Step 3: Tick the task, run the fast level and commit**

Tick 1.3 in `tasks.md` with its evidence, run `./verify`, then:

```bash
git add packages/bank-mcp/src/transaction-parser.ts openspec/changes/ingest-bank-messages
git commit -m "refactor(bank-mcp): split the template match out of parseTransaction" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```


## Task 2.1: The refresh

Needs 1.1, 1.2 and 1.3. `refreshSources` is the Refresh entry point that later tasks of the milestone call. Its order is a constraint: fetch, then read (asynchronous, templates run in workers), then one synchronous immediate transaction that checks every planned message again. After this task nothing calls it yet.

- [ ] **Step 1: Write the failing tests**

Create `packages/bank-mcp/src/ledger/refresh.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { RegexExecutionError, type RegexErrorCode, type RegexExecutorPort, type RegexMatch } from '../regex-executor';
import { TemplateStore } from '../template-store';
import { LedgerStore } from './ledger-store';
import { refreshSources, type SourceRefresh } from './refresh';
import type { SourceError, SourceMessage, SourcePort } from './source-port';

const START = Date.parse('2026-06-01T03:00:00Z');
const OWNER = 'u-owner';
const TEMPLATE = {
  name: 'pay',
  pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)(?: at (?<merchant>[^|]+))?(?:\\| (?<account>\\S+))?',
  amount_sign: 'debit' as const,
};

/** Runs patterns in-process; `failing` texts throw, and `calls` records every text tried. */
class FakeRegex implements RegexExecutorPort {
  readonly failing = new Map<string, RegexErrorCode>();
  readonly calls: string[] = [];
  validate(): Promise<void> { return Promise.resolve(); }
  test(): Promise<boolean> { return Promise.resolve(false); }
  exec(pattern: string, flags: string, subject: string): Promise<RegexMatch | null> {
    this.calls.push(subject);
    const code = this.failing.get(subject);
    if (code) return Promise.reject(new RegexExecutionError(code, 'test', pattern, 'x'));
    const match = new RegExp(pattern, flags).exec(subject);
    return Promise.resolve(match && { match: match[0], groups: match.groups });
  }
}

let dir: string;
let dbPath: string;
let db: Database.Database;
let store: LedgerStore;
let now: number;
let templates: TemplateStore;
let regex: FakeRegex;
let stored: Map<string, SourceMessage[]>;
let failures: Map<string, SourceError>;
let logged: string[];

const port: SourcePort = {
  catchUp: (source) => {
    const error = failures.get(source.source_id);
    return Promise.resolve(error ? { ok: false, error } : { ok: true, messages: [], caughtUpAt: now });
  },
  read: (source) => stored.get(source.source_id) ?? [],
};

function message(id: string, text: string, createdAtMs = START - 1000): SourceMessage {
  return { id, text, createdAtMs, imported: id.startsWith('export-') };
}

function addSource(sourceId: string, owner = OWNER): void {
  store.addSource(owner, { provider: 'line', source_id: sourceId, base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }, {});
}

function refresh(owner = OWNER): Promise<SourceRefresh[]> {
  return refreshSources(
    { store, port, templates, regex, log: (line) => logged.push(line) },
    owner,
    store.listSources(owner).sources,
  );
}

interface TransactionRow { id: string; owner: string; seq: number; amount: number; direction: string; state: string }
const transactions = (): TransactionRow[] =>
  db.prepare('SELECT * FROM ledger_transactions ORDER BY owner, seq').all() as TransactionRow[];
const messages = (): Array<{ message_id: string; transaction_id: string | null; read_failed_at: number | null; imported: number }> =>
  db.prepare('SELECT * FROM ledger_messages ORDER BY id').all() as ReturnType<typeof messages>;
const failedIds = (): string[] =>
  messages().filter((row) => row.read_failed_at !== null).map((row) => row.message_id);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ledger-refresh-'));
  dbPath = join(dir, 'bank.db');
  now = START;
  store = new LedgerStore(dbPath, { now: () => now });
  db = new Database(dbPath);
  templates = new TemplateStore(join(dir, 'templates'));
  regex = new FakeRegex();
  stored = new Map();
  failures = new Map();
  logged = [];
  addSource('c-1');
  templates.upsert('c-1', TEMPLATE);
});

afterEach(() => {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('refreshSources: ingest', () => {
  it('stores each readable message once, with its facts and a change entry', async () => {
    stored.set('c-1', [message('m1', 'PAY 1,234.50 THB at  7-11   BANGKOK | x12'), message('m2', 'hello')]);
    expect(await refresh()).toEqual([
      { provider: 'line', source_id: 'c-1', last_caught_up_at: START, error: null, failed_reads: 0 },
    ]);
    const facts = {
      amount: 123450, currency: 'THB', direction: 'out', date: '2026-06-01', occurred_at: START - 1000,
      account_identifier: 'x12', merchant_code: '7-11 BANGKOK',
    };
    const first = transactions();
    expect(first).toEqual([expect.objectContaining({
      ...facts, owner: OWNER, seq: 1, first_seen_at: START, state: 'unidentified', category_id: null,
      reversal: 0, refunded: 0, duplicate_of: null,
    })]);
    expect(messages()).toEqual([
      expect.objectContaining({ message_id: 'm1', transaction_id: first[0].id, created_at_ms: START - 1000 }),
      expect.objectContaining({ message_id: 'm2', transaction_id: null, read_failed_at: null, text: 'hello' }),
    ]);
    const changes = db.prepare('SELECT * FROM ledger_changes').all() as Array<{ new_values: string }>;
    expect(changes).toEqual([expect.objectContaining({ transaction_id: first[0].id, kind: 'new', at: START, old_values: null })]);
    expect(JSON.parse(changes[0].new_values)).toEqual({ ...facts, state: 'unidentified' });

    regex.calls.length = 0;
    await refresh();
    expect(transactions()).toEqual(first);
    expect(messages()).toHaveLength(2);
    expect(regex.calls).toEqual([]);
  });

  it('takes direction from the sign, then the template, and applies aliases', async () => {
    templates.upsertAlias('c-1', 'บาท', 'THB');
    stored.set('c-1', [message('m1', 'PAY 100.00 บาท', 1), message('m2', 'PAY +50.00 thb', 2), message('m3', 'PAY N/A THB', 3)]);
    await refresh();
    expect(transactions()).toEqual([
      expect.objectContaining({ amount: 10000, currency: 'THB', direction: 'out' }),
      expect.objectContaining({ amount: 5000, currency: 'THB', direction: 'in' }),
    ]);
    expect(messages()[2]).toMatchObject({ message_id: 'm3', transaction_id: null, read_failed_at: null });
  });

  it('numbers by message time within a refresh, and a late message last', async () => {
    stored.set('c-1', [message('b', 'PAY 2 THB', 200), message('a', 'PAY 1 THB', 100)]);
    await refresh();
    stored.get('c-1')!.push(message('c', 'PAY 3 THB', 50));
    await refresh();
    expect(transactions().map((row) => [row.seq, row.amount])).toEqual([[1, 100], [2, 200], [3, 300]]);
  });

  it('keeps two owners of one chat apart', async () => {
    addSource('c-1', 'u-other');
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    await refresh();
    await refresh('u-other');
    const rows = transactions();
    expect(rows.map((row) => [row.owner, row.seq])).toEqual([['u-other', 1], [OWNER, 1]]);
    expect(rows[0].id).not.toBe(rows[1].id);
    const [source] = store.listSources(OWNER).sources;
    expect(store.transactionCounts(OWNER, source)).toEqual({ open: 1, needs_review: 1 });
  });

  it('keeps stored dates when the timezone changes later', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    await refresh();
    const before = transactions();
    store.updateSource(OWNER, 'line', 'c-1', { timezone: 'America/New_York' }, {});
    await refresh();
    expect(transactions()).toEqual(before);
  });
});

describe('refreshSources: fetch', () => {
  it('goes on after a failed fetch and still reads what is stored', async () => {
    addSource('c-2');
    templates.upsert('c-2', TEMPLATE);
    failures.set('c-1', { code: 'session_expired', message: 'expired' });
    stored.set('c-1', [message('export-1', 'PAY 1 THB')]);
    stored.set('c-2', [message('m2', 'PAY 2 THB')]);
    expect(await refresh()).toEqual([
      { provider: 'line', source_id: 'c-1', last_caught_up_at: null, error: { code: 'session_expired', message: 'expired' }, failed_reads: 0 },
      { provider: 'line', source_id: 'c-2', last_caught_up_at: START, error: null, failed_reads: 0 },
    ]);
    expect(transactions()).toHaveLength(2);
    expect(messages().map((row) => [row.message_id, row.imported])).toEqual([['export-1', 1], ['m2', 0]]);
    expect(logged).toEqual(['ledger source 1: catch-up failed (session_expired)']);
  });

  it('keeps a later catch-up time unless it is in the future, and never the revision', async () => {
    const [before] = store.listSources(OWNER).sources;
    const publish = (at: number): number | null => {
      store.publishRefresh(OWNER, [{ source: before, at }], []);
      return store.listSources(OWNER).sources[0].last_caught_up_at;
    };
    expect(publish(START - 100)).toBe(START - 100);
    expect(publish(START - 200)).toBe(START - 100);
    now = START - 1000;
    expect(publish(START - 1000)).toBe(START - 1000);
    expect(store.listSources(OWNER).sources[0]).toEqual({ ...before, last_caught_up_at: START - 1000 });
  });
});

describe('refreshSources: publish whole', () => {
  it('leaves nothing behind when the write fails half way', async () => {
    addSource('c-2');
    templates.upsert('c-2', TEMPLATE);
    stored.set('c-1', [message('m1', 'PAY 1 THB', 1)]);
    stored.set('c-2', [message('m2', 'PAY 2 THB', 2)]);
    db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON ledger_changes
      WHEN (SELECT COUNT(*) FROM ledger_changes) = 1 BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    await expect(refresh()).rejects.toThrow('injected');
    expect(transactions()).toEqual([]);
    expect(messages()).toEqual([]);
    expect(db.prepare('SELECT * FROM ledger_changes').all()).toEqual([]);
    expect(store.listSources(OWNER).sources.map((source) => source.last_caught_up_at)).toEqual([null, null]);

    db.exec('DROP TRIGGER fail_second');
    await refresh();
    expect(transactions()).toHaveLength(2);
  });

  it('stores a message once when two refreshes overlap', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    await Promise.all([refresh(), refresh()]);
    expect(transactions()).toHaveLength(1);
    expect(messages()).toHaveLength(1);
  });
});

describe('refreshSources: failed reads', () => {
  it('records a failure without trying later templates, and reads it later', async () => {
    templates.upsert('c-1', { ...TEMPLATE, name: 'second' });
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    regex.failing.set('PAY 1 THB', 'timeout');
    expect((await refresh())[0].failed_reads).toBe(1);
    expect(regex.calls).toEqual(['PAY 1 THB']);
    expect(failedIds()).toEqual(['m1']);
    expect(transactions()).toEqual([]);

    regex.failing.clear();
    await Promise.all([refresh(), refresh()]);
    expect(failedIds()).toEqual([]);
    expect(transactions()).toHaveLength(1);
    expect(messages()).toEqual([expect.objectContaining({ transaction_id: transactions()[0].id })]);
  });

  it('clears the mark when the retry finds no template', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB')]);
    regex.failing.set('PAY 1 THB', 'timeout');
    await refresh();
    templates.delete('c-1', TEMPLATE.name);
    await refresh();
    expect(messages()).toEqual([expect.objectContaining({ transaction_id: null, read_failed_at: null })]);
  });

  it('stops after five failures in a row, goes on next time, and lets retries take turns', async () => {
    const all = Array.from({ length: 7 }, (_, index) => message(`m${index}`, `PAY ${index} THB`, index + 1));
    for (const { text } of all) regex.failing.set(text, 'timeout');
    stored.set('c-1', all.slice(0, 6));
    await refresh();
    expect(messages().map((row) => row.message_id)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);

    now += 1000;
    stored.set('c-1', all);
    regex.calls.length = 0;
    await refresh();
    // The two never-tried messages come first, then retries until five failed in a row.
    expect(regex.calls).toEqual(['PAY 5 THB', 'PAY 6 THB', 'PAY 0 THB', 'PAY 1 THB', 'PAY 2 THB']);

    now += 1000;
    regex.calls.length = 0;
    await refresh();
    expect(regex.calls.slice(0, 2)).toEqual(['PAY 3 THB', 'PAY 4 THB']);
    expect(regex.calls).toHaveLength(5);
  });

  it('retries at most five recorded failures, also when they succeed', async () => {
    const all = Array.from({ length: 7 }, (_, index) => message(`m${index}`, `PAY ${index + 1} THB`, index + 1));
    for (const { text } of all) regex.failing.set(text, 'timeout');
    stored.set('c-1', all);
    await refresh();
    await refresh();
    expect(failedIds()).toHaveLength(7);
    regex.failing.clear();
    await refresh();
    expect(transactions()).toHaveLength(5);
    expect(failedIds()).toHaveLength(2);
  });

  it('reads a new message although five old ones always fail', async () => {
    const old = Array.from({ length: 5 }, (_, index) => message(`m${index}`, `PAY ${index} THB`, index + 1));
    for (const { text } of old) regex.failing.set(text, 'timeout');
    stored.set('c-1', old);
    await refresh();
    stored.get('c-1')!.push(message('new', 'PAY 9 THB', 9));
    await refresh();
    expect(transactions()).toEqual([expect.objectContaining({ amount: 900 })]);
  });

  it('writes nothing when the executor was closed', async () => {
    stored.set('c-1', [message('m1', 'PAY 1 THB', 1), message('m2', 'PAY 2 THB', 2)]);
    regex.failing.set('PAY 2 THB', 'closed');
    await expect(refresh()).rejects.toThrow(RegexExecutionError);
    expect(messages()).toEqual([]);
    expect(store.listSources(OWNER).sources[0].last_caught_up_at).toBeNull();
  });

  it('skips a source whose templates cannot be loaded, and logs nothing private', async () => {
    addSource('c-2');
    writeFileSync(join(dir, 'templates', 'c-2.json'), '{ "private content');
    stored.set('c-1', [message('m1', 'PAY 1 THB', 1), message('m2', 'PAY 2 THB', 2), message('m3', 'PAY 3 THB', 3)]);
    stored.set('c-2', [message('m4', 'PAY 4 THB')]);
    regex.failing.set('PAY 1 THB', 'timeout').set('PAY 2 THB', 'timeout');
    await refresh();
    expect(messages().map((row) => row.message_id)).toEqual(['m1', 'm2', 'm3']);
    expect(transactions()).toHaveLength(1);
    expect(logged).toEqual([
      'ledger source 1: 2 message(s) could not be read',
      'ledger source 2: templates could not be loaded',
    ]);
  });
});
```

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/refresh.test.ts`
Expected: the file fails to load, `Cannot find module './refresh'`.

- [ ] **Step 3: Implement**

Create `packages/bank-mcp/src/ledger/source-port.ts`:

```ts
/** The immutable identity of a message source. */
export interface SourceRef {
  provider: 'line';
  native_id: string;
  source_id: string;
}

/** One stored text message of a source. */
export interface SourceMessage {
  id: string;
  createdAtMs: number;
  text: string;
  /** From an imported chat export, not fetched. */
  imported: boolean;
}

export interface SourceError {
  code: 'session_expired' | 'unavailable';
  message: string;
}

export type CatchUpResult =
  /** `caughtUpAt` is the end of the fetched range, in epoch milliseconds. */
  | { ok: true; messages: SourceMessage[]; caughtUpAt: number }
  | { ok: false; error: SourceError };

/**
 * The ledger's only way to a message source. Only the refresh calls it; tools
 * never do. The LINE adapter lives outside `ledger/`.
 */
export interface SourcePort {
  /**
   * Fetches from the source's last successful catch-up to now and stores the
   * result where `read` finds it. `deadlineMs` is the longest time the fetch
   * may take; `null` means no limit.
   */
  catchUp(
    source: SourceRef & { last_caught_up_at: number | null },
    deadlineMs: number | null,
  ): Promise<CatchUpResult>;
  /** Stored messages, oldest first, without any network call. */
  read(source: SourceRef, range: { sinceMs?: number; untilMs?: number }): SourceMessage[];
}
```

Create `packages/bank-mcp/src/ledger/facts.ts`:

```ts
import type { TemplateMatch } from '../transaction-parser';
import { readDate } from './dates';
import { minorDigits, parseAmount } from './money';

/** What a bank message says about one transaction, in its original currency. */
export interface TransactionFacts {
  /** Non-negative integer in the currency's minor unit. */
  amount: number;
  currency: string;
  direction: 'in' | 'out';
  /** Calendar day `YYYY-MM-DD` in the source's timezone. */
  date: string;
  /** Epoch milliseconds, or `null` when the message states only a day. */
  occurred_at: number | null;
  account_identifier: string | null;
  merchant_code: string | null;
}

/**
 * Turns a template's captures into facts. `null` when the captured amount is
 * not a number the ledger can store.
 */
export function readFacts(
  match: TemplateMatch,
  aliases: Record<string, string>,
  createdAtMs: number,
  timezone: string,
): TransactionFacts | null {
  const { template, captures } = match;
  const captured = captures.original_currency.trim();
  const aliased = Object.hasOwn(aliases, captured) ? aliases[captured] : captured;
  const currency = /^[a-z]{3}$/i.test(aliased) ? aliased.toUpperCase() : aliased;
  const parsed = parseAmount(captures.original_amount, minorDigits(currency));
  if (!parsed) return null;

  const outgoing = parsed.sign === null ? template.amount_sign === 'debit' : parsed.sign === '-';
  return {
    amount: parsed.amount,
    currency,
    direction: outgoing ? 'out' : 'in',
    ...readDate(captures.date, template.date_format, createdAtMs, timezone),
    account_identifier: captures.account?.trim() || null,
    merchant_code: captures.merchant?.trim().replace(/\s+/g, ' ') || null,
  };
}
```

Apply to `packages/bank-mcp/src/ledger/ledger-store.ts`:

```diff
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -1,8 +1,11 @@
+import { randomUUID } from 'crypto';
 import Database from 'better-sqlite3';
 import { mkdirSync } from 'fs';
 import { dirname } from 'path';
 import { LEDGER_SCHEMA_STEPS, applySchemaSteps, type SchemaStep } from './schema';
 import { LedgerError, invalidArgument } from './errors';
+import type { TransactionFacts } from './facts';
+import type { SourceMessage, SourceRef } from './source-port';
 import { defaultReviewFrom, normalizeTimezone } from './validation';
 
 /** The setup hint shared by `ledger_status` and every non-adding action. */
@@ -65,6 +68,23 @@
   base_currency?: string;
 }
 
+/** What a refresh learned about one message, before it is written. */
+export interface IngestOutcome {
+  source: LedgerSource;
+  message: SourceMessage;
+  /** The message was recorded as failed before. */
+  retry: boolean;
+  /** Facts, `null` when no template reads the message, `failed` when one failed to run. */
+  result: TransactionFacts | null | 'failed';
+}
+
+export interface TransactionCounts {
+  /** Every transaction that is not checked. */
+  open: number;
+  /** Open, dated on or after the source's review start, not a marked duplicate. */
+  needs_review: number;
+}
+
 interface SourceRow {
   provider: 'line';
   source_id: string;
@@ -360,6 +380,117 @@
     return update();
   }
 
+  /** The ledger's own number of a source: safe to log, unlike its chat id. */
+  sourceNumber(owner: string, source: SourceRef): number {
+    const row = this.database
+      .prepare('SELECT id FROM ledger_sources WHERE owner = ? AND provider = ? AND source_id = ?')
+      .get(owner, source.provider, source.source_id) as { id: number } | undefined;
+    if (!row) throw new LedgerError('not_found', 'No such source.');
+    return row.id;
+  }
+
+  recordedMessageIds(owner: string, source: SourceRef): Set<string> {
+    const ids = this.database
+      .prepare('SELECT message_id FROM ledger_messages WHERE source = ?')
+      .pluck()
+      .all(this.sourceNumber(owner, source)) as string[];
+    return new Set(ids);
+  }
+
+  /** Messages whose template failed to run, the least recently tried first. */
+  failedMessages(owner: string, source: SourceRef, limit: number): SourceMessage[] {
+    const rows = this.database.prepare(`
+      SELECT message_id AS id, created_at_ms AS createdAtMs, text, imported
+      FROM ledger_messages
+      WHERE source = ? AND read_failed_at IS NOT NULL
+      ORDER BY read_failed_at, created_at_ms, id
+      LIMIT ?
+    `).all(this.sourceNumber(owner, source), limit) as Array<Omit<SourceMessage, 'imported'> & { imported: number }>;
+    return rows.map((row) => ({ ...row, imported: row.imported === 1 }));
+  }
+
+  transactionCounts(owner: string, source: SourceRef): TransactionCounts {
+    return this.database.prepare(`
+      SELECT COUNT(*) AS open,
+             COUNT(*) FILTER (WHERE t.date >= s.review_from AND t.duplicate_of IS NULL) AS needs_review
+      FROM ledger_transactions t
+      JOIN ledger_sources s ON s.id = t.source
+      WHERE t.owner = ? AND t.source = ? AND t.state <> 'checked'
+    `).get(owner, this.sourceNumber(owner, source)) as TransactionCounts;
+  }
+
+  /**
+   * Writes everything one refresh found, in one transaction. Each outcome is
+   * checked against the record again, because another refresh may have written
+   * since it was planned; one that no longer applies is dropped.
+   */
+  publishRefresh(
+    owner: string,
+    caughtUp: ReadonlyArray<{ source: SourceRef; at: number }>,
+    outcomes: readonly IngestOutcome[],
+  ): void {
+    const publish = this.database.transaction((): void => {
+      const now = this.now();
+      const setCaughtUp = this.database.prepare(`
+        UPDATE ledger_sources SET last_caught_up_at = @at
+        WHERE id = @id AND (last_caught_up_at IS NULL OR last_caught_up_at < @at OR last_caught_up_at > @now)
+      `);
+      for (const { source, at } of caughtUp) {
+        setCaughtUp.run({ id: this.sourceNumber(owner, source), at, now });
+      }
+      for (const outcome of outcomes) this.writeOutcome(owner, outcome, now);
+    });
+    publish.immediate();
+  }
+
+  private writeOutcome(owner: string, { source, message, retry, result }: IngestOutcome, now: number): void {
+    const sourceNumber = this.sourceNumber(owner, source);
+    const row = this.database
+      .prepare('SELECT id, read_failed_at FROM ledger_messages WHERE source = ? AND message_id = ?')
+      .get(sourceNumber, message.id) as { id: number; read_failed_at: number | null } | undefined;
+    // The schema allows no failure mark on a message that has a transaction.
+    if (retry ? !row || row.read_failed_at === null : row) return;
+
+    const failedAt = result === 'failed' ? now : null;
+    const transactionId = result === 'failed' || result === null
+      ? null
+      : this.insertTransaction(owner, sourceNumber, result, now);
+    if (row) {
+      this.database
+        .prepare('UPDATE ledger_messages SET transaction_id = ?, read_failed_at = ? WHERE id = ?')
+        .run(transactionId, failedAt, row.id);
+      return;
+    }
+    this.database.prepare(`
+      INSERT INTO ledger_messages
+        (owner, source, message_id, created_at_ms, text, imported, transaction_id, read_failed_at, first_seen_at)
+      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
+    `).run(
+      owner, sourceNumber, message.id, message.createdAtMs, message.text, message.imported ? 1 : 0,
+      transactionId, failedAt, now,
+    );
+  }
+
+  /** Until merchants exist, every transaction starts `unidentified` without a category. */
+  private insertTransaction(owner: string, sourceNumber: number, facts: TransactionFacts, now: number): string {
+    const id = randomUUID();
+    const state = 'unidentified';
+    this.database.prepare(`
+      INSERT INTO ledger_transactions
+        (id, owner, source, seq, first_seen_at, amount, currency, direction, date, occurred_at,
+         account_identifier, merchant_code, state)
+      VALUES
+        (@id, @owner, @source,
+         (SELECT COALESCE(MAX(seq), 0) + 1 FROM ledger_transactions WHERE owner = @owner),
+         @now, @amount, @currency, @direction, @date, @occurred_at, @account_identifier, @merchant_code, @state)
+    `).run({ ...facts, id, owner, source: sourceNumber, now, state });
+    this.database.prepare(`
+      INSERT INTO ledger_changes (owner, transaction_id, kind, at, old_values, new_values)
+      VALUES (?, ?, 'new', ?, NULL, ?)
+    `).run(owner, id, now, JSON.stringify({ ...facts, state }));
+    return id;
+  }
+
   /**
    * Purges this owner's expired records, then replays a stored answer when the
    * key and request hash match. A key reused with other arguments is a
```

Create `packages/bank-mcp/src/ledger/refresh.ts`:

```ts
import { RegexExecutionError, type RegexExecutorPort } from '../regex-executor';
import { filterByTime, type TemplateStore } from '../template-store';
import { matchTemplate } from '../transaction-parser';
import { readFacts } from './facts';
import type { IngestOutcome, LedgerSource, LedgerStore } from './ledger-store';
import type { SourceError, SourceMessage, SourcePort } from './source-port';

/** Recorded failures tried again per source and refresh. */
export const RETRY_LIMIT = 5;
/** Failed reads in a row that end the reading of a source for this refresh. */
export const FAILURE_LIMIT = 5;

export interface RefreshDeps {
  store: LedgerStore;
  port: SourcePort;
  templates: Pick<TemplateStore, 'load'>;
  regex: RegexExecutorPort;
  /** One line per problem, without chat ids, message text or templates. */
  log?: (line: string) => void;
}

export interface SourceRefresh {
  provider: 'line';
  source_id: string;
  /** The last successful catch-up, epoch milliseconds. */
  last_caught_up_at: number | null;
  error: SourceError | null;
  /** Messages on which a template failed to run in this refresh. */
  failed_reads: number;
}

const logToStderr = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

/**
 * The refresh entry point: fetches the given sources, reads the messages the
 * ledger has not recorded, and publishes everything in one database
 * transaction. Tools call this and never the source port.
 *
 * Templates run in worker threads, so all reading happens before the write;
 * the store checks each outcome again when it writes, which keeps overlapping
 * refreshes from storing a transaction twice.
 */
export async function refreshSources(
  deps: RefreshDeps,
  owner: string,
  sources: readonly LedgerSource[],
): Promise<SourceRefresh[]> {
  const { store, port, log = logToStderr } = deps;
  const caughtUp: Array<{ source: LedgerSource; at: number }> = [];
  const errors: Array<SourceError | null> = [];
  for (const source of sources) {
    const result = await port.catchUp(source, null);
    if (result.ok) {
      caughtUp.push({ source, at: result.caughtUpAt });
      errors.push(null);
    } else {
      errors.push(result.error);
      log(`ledger source ${store.sourceNumber(owner, source)}: catch-up failed (${result.error.code})`);
    }
  }

  const outcomes: IngestOutcome[] = [];
  const failedReads: number[] = [];
  for (const source of sources) {
    const read = await readSource(deps, owner, source, log);
    outcomes.push(...read);
    const failed = read.filter((outcome) => outcome.result === 'failed').length;
    failedReads.push(failed);
    if (failed > 0) log(`ledger source ${store.sourceNumber(owner, source)}: ${failed} message(s) could not be read`);
  }

  const position = new Map(sources.map((source, index) => [source, index]));
  outcomes.sort((a, b) =>
    a.message.createdAtMs - b.message.createdAtMs
    || position.get(a.source)! - position.get(b.source)!
    || (a.message.id < b.message.id ? -1 : a.message.id > b.message.id ? 1 : 0));
  store.publishRefresh(owner, caughtUp, outcomes);

  return sources.map((source, index) => ({
    provider: source.provider,
    source_id: source.source_id,
    last_caught_up_at: store.getSource(owner, source.provider, source.source_id).source.last_caught_up_at,
    error: errors[index],
    failed_reads: failedReads[index],
  }));
}

/** Reads what is new in one source, then a few messages that failed before. */
async function readSource(
  { store, port, templates, regex }: RefreshDeps,
  owner: string,
  source: LedgerSource,
  log: (line: string) => void,
): Promise<IngestOutcome[]> {
  let saved: ReturnType<TemplateStore['load']>;
  try {
    saved = templates.load(source.source_id);
  } catch {
    // The error may quote the file, so only the fact is logged.
    log(`ledger source ${store.sourceNumber(owner, source)}: templates could not be loaded`);
    return [];
  }

  const recorded = store.recordedMessageIds(owner, source);
  const plan: Array<{ message: SourceMessage; retry: boolean }> = [
    ...port.read(source, {})
      .filter((message) => !recorded.has(message.id))
      .map((message) => ({ message, retry: false })),
    ...store.failedMessages(owner, source, RETRY_LIMIT).map((message) => ({ message, retry: true })),
  ];

  const outcomes: IngestOutcome[] = [];
  let failuresInARow = 0;
  for (const { message, retry } of plan) {
    let result: IngestOutcome['result'];
    try {
      const candidates = filterByTime(saved.templates, message.createdAtMs);
      const match = await matchTemplate(regex, message.text, candidates);
      result = match && readFacts(match, saved.currency_aliases, message.createdAtMs, source.timezone);
      failuresInARow = 0;
    } catch (error) {
      // `closed` means the server is stopping: nothing of this refresh is kept.
      if (!(error instanceof RegexExecutionError) || error.code === 'closed') throw error;
      result = 'failed';
      failuresInARow += 1;
    }
    outcomes.push({ source, message, retry, result });
    if (failuresInARow === FAILURE_LIMIT) break;
  }
  return outcomes;
}
```

- [ ] **Step 4: See everything pass**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger tests/architecture/import-boundaries.test.ts`
Expected: all pass; the boundary test proves that `ledger/` still does not reach `@raidenyn/line-client`.

- [ ] **Step 5: Tick the task, run the fast level and commit**

Tick 2.1 in `tasks.md` with its evidence, run `./verify`, then:

```bash
git add packages/bank-mcp/src/ledger openspec/changes/ingest-bank-messages
git commit -m "feat(bank-mcp): ingest source messages as ledger transactions" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```


## Task 2.2: The LINE adapter

Needs the port types of 2.1. It lives outside `ledger/`, because it imports `@raidenyn/line-client`.

- [ ] **Step 1: Write the failing tests**

Create `packages/bank-mcp/src/line-source-port.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest';
import type { LineReadResult, Message } from '@raidenyn/line-client';
import { createLineSourcePort } from './line-source-port';

const NOW = Date.parse('2026-06-01T03:00:00Z');
const SOURCE = { provider: 'line', native_id: 'c-1', source_id: 'c-1' } as const;

function message(id: string, extra: Partial<Message> = {}): Message {
  return {
    id, from: 'x', to: 'c-1', toType: 1, createdTime: '1000', contentType: 0, hasContent: false, text: `text ${id}`, ...extra,
  } as Message;
}

function setup(result: LineReadResult = { ok: true, value: { messages: [], coverage: 'complete', oldestReachedMs: null } }) {
  const stored: Message[] = [];
  const getMessagesBetween = vi.fn(() => Promise.resolve(result));
  const openClient = vi.fn(() => Promise.resolve<{ getMessagesBetween: typeof getMessagesBetween } | null>({ getMessagesBetween }));
  const cache = {
    getMessages: vi.fn(() => stored),
    upsertMessages: vi.fn((_owner: string, _chat: string, messages: Message[]) => { stored.push(...messages); }),
  };
  const port = createLineSourcePort({ ownerMid: 'u-1', cache, openClient, now: () => NOW });
  return { port, stored, cache, openClient, getMessagesBetween };
}

describe('LINE source port, catchUp', () => {
  it.each([
    ['the start of the history when never caught up', null, 0],
    ['ten minutes before the last catch-up', NOW - 3_600_000, NOW - 3_600_000 - 600_000],
    ['0 when the overlap would be negative', 1000, 0],
    ['the start of the history when the last catch-up is in the future', NOW + 1, 0],
  ])('fetches from %s', async (_name, last, since) => {
    const { port, getMessagesBetween } = setup();
    const result = await port.catchUp({ ...SOURCE, last_caught_up_at: last }, null);
    expect(getMessagesBetween).toHaveBeenCalledWith('c-1', since, NOW, { signal: undefined });
    expect(result).toEqual({ ok: true, messages: [], caughtUpAt: NOW });
  });

  it('stores what it fetched and returns the text messages', async () => {
    const { port, cache } = setup({
      ok: true,
      value: { messages: [message('m1'), message('m2', { contentType: 1, text: undefined })], coverage: 'history_end', oldestReachedMs: 1 },
    });
    const result = await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null);
    expect(result).toMatchObject({ ok: true, messages: [{ id: 'm1' }] });
    expect(cache.upsertMessages).toHaveBeenCalledWith('u-1', 'c-1', expect.arrayContaining([expect.objectContaining({ id: 'm2' })]));
  });

  it('is unavailable and stores nothing when the walk was truncated', async () => {
    const { port, cache } = setup({ ok: true, value: { messages: [message('m1')], coverage: 'truncated', oldestReachedMs: 1 } });
    const result = await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null);
    expect(result).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(cache.upsertMessages).not.toHaveBeenCalled();
  });

  it('passes a LINE error on without its cause', async () => {
    const { port } = setup({ ok: false, error: { kind: 'session_expired', message: 'expired', cause: new Error('secret') } });
    expect(await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null))
      .toEqual({ ok: false, error: { code: 'session_expired', message: 'expired' } });
  });

  it('is session_expired without credentials and unavailable when no client can be built', async () => {
    const { port, openClient, getMessagesBetween } = setup();
    openClient.mockResolvedValueOnce(null);
    expect(await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null)).toMatchObject({ ok: false, error: { code: 'session_expired' } });
    openClient.mockRejectedValueOnce(new Error('u-1 secret'));
    const failed = await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null);
    expect(failed).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(JSON.stringify(failed)).not.toContain('secret');
    expect(getMessagesBetween).not.toHaveBeenCalled();
  });

  it('gives the fetch a signal that ends with the deadline', async () => {
    const { port, getMessagesBetween } = setup();
    await port.catchUp({ ...SOURCE, last_caught_up_at: null }, 5000);
    expect(getMessagesBetween).toHaveBeenCalledWith('c-1', 0, NOW, { signal: expect.any(AbortSignal) as AbortSignal });
  });
});

describe('LINE source port, read', () => {
  it('returns stored text messages without opening a client', () => {
    const { port, stored, cache, openClient } = setup();
    stored.push(message('m1'), message('m2', { contentType: 1 }), message('m3', { text: '' }), message('export-9'));
    expect(port.read(SOURCE, { sinceMs: 5, untilMs: 9 })).toEqual([
      { id: 'm1', createdAtMs: 1000, text: 'text m1', imported: false },
      { id: 'export-9', createdAtMs: 1000, text: 'text export-9', imported: true },
    ]);
    expect(cache.getMessages).toHaveBeenCalledWith('u-1', 'c-1', 5, 9);
    expect(openClient).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/line-source-port.test.ts`
Expected: the file fails to load, `Cannot find module './line-source-port'`.

- [ ] **Step 3: Implement**

Create `packages/bank-mcp/src/line-source-port.ts`:

```ts
import {
  fetchMessageRange,
  type LineReadClient,
  type Message,
  type MessageCache,
} from '@raidenyn/line-client';
import type { SourceMessage, SourcePort } from './ledger/source-port';

/** A catch-up starts this long before the last one, so late messages are not missed. */
const OVERLAP_MS = 10 * 60_000;
/** Prefix the export parser gives the ids of imported messages. */
const IMPORTED_ID_PREFIX = 'export-';
const TEXT_CONTENT_TYPE = 0;

export interface LineSourcePortOptions {
  /** The LINE account that owns the cached messages. */
  ownerMid: string;
  cache: Pick<MessageCache, 'getMessages' | 'upsertMessages'>;
  /** Called only by `catchUp`; `null` means the owner has no LINE credentials. */
  openClient: () => Promise<Pick<LineReadClient, 'getMessagesBetween'> | null>;
  now?: () => number;
}

function toSourceMessages(messages: readonly Message[]): SourceMessage[] {
  return messages.flatMap((message) =>
    message.contentType === TEXT_CONTENT_TYPE && message.text
      ? [{
          id: message.id,
          createdAtMs: Number(message.createdTime),
          text: message.text,
          imported: message.id.startsWith(IMPORTED_ID_PREFIX),
        }]
      : []);
}

/** The LINE adapter of the ledger's source port, bound to one owner. */
export function createLineSourcePort(options: LineSourcePortOptions): SourcePort {
  const { ownerMid, cache, openClient, now = Date.now } = options;
  return {
    async catchUp(source, deadlineMs) {
      // Taken before the fetch, so a message that arrives during it is fetched next time.
      const untilMs = now();
      const last = source.last_caught_up_at;
      const sinceMs = last !== null && last <= untilMs ? Math.max(0, last - OVERLAP_MS) : 0;
      const signal = deadlineMs === null ? undefined : AbortSignal.timeout(deadlineMs);

      let client: Awaited<ReturnType<typeof openClient>>;
      try {
        client = await openClient();
      } catch {
        return { ok: false, error: { code: 'unavailable', message: 'LINE unavailable: no client' } };
      }
      if (!client) {
        return { ok: false, error: { code: 'session_expired', message: 'LINE session expired: sign in again' } };
      }

      const result = await fetchMessageRange(client, cache, ownerMid, source.source_id, {
        sinceMs, untilMs, signal, rejectTruncated: true,
      });
      return result.ok
        ? { ok: true, messages: toSourceMessages(result.value.messages), caughtUpAt: untilMs }
        : { ok: false, error: { code: result.error.kind, message: result.error.message } };
    },

    read(source, { sinceMs, untilMs }) {
      return toSourceMessages(cache.getMessages(ownerMid, source.source_id, sinceMs, untilMs));
    },
  };
}
```

Apply to `packages/bank-mcp/src/index.ts`:

```diff
--- a/packages/bank-mcp/src/index.ts
+++ b/packages/bank-mcp/src/index.ts
@@ -48,6 +48,8 @@
 // ─── Ledger (owner-scoped, separate connection to bank/bank.db) ─────────────
 export { LedgerStore, type LedgerSettings, type LedgerSource } from './ledger/ledger-store';
 export { LEDGER_SCHEMA_STEPS } from './ledger/schema';
+export type { SourcePort } from './ledger/source-port';
+export { createLineSourcePort, type LineSourcePortOptions } from './line-source-port';
 
 export {
   loadAllPresets,
```

- [ ] **Step 4: See everything pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/line-source-port.test.ts`
Expected: the build and all tests pass.

- [ ] **Step 5: Tick the task, run the fast level and commit**

Tick 2.2 in `tasks.md` with its evidence, run `./verify`, then:

```bash
git add packages/bank-mcp/src/line-source-port* packages/bank-mcp/src/index.ts openspec/changes/ingest-bank-messages
git commit -m "feat(bank-mcp): add the LINE adapter of the source port" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```


## Task 3.1: A source port per owner

Needs 2.2. Wiring only: `createSourcePort` becomes a required dependency, and no tool calls it yet, so every existing test passes. `RequestLineClient` keeps its shape, so existing fakes of it stay valid. `packages/server` compiles against the built `dist` of the other packages, hence the build before its tests.

- [ ] **Step 1: Write the failing tests**

Apply to `packages/server/src/test-support.ts`:

```diff
--- a/packages/server/src/test-support.ts
+++ b/packages/server/src/test-support.ts
@@ -11,10 +11,10 @@
 import * as fs from 'fs';
 import * as path from 'path';
 import * as os from 'os';
-import { withMessageCache, type LineApiClient, type MessageCache } from '@raidenyn/line-client';
+import { withMessageCache, type LineReadClient, type MessageCache } from '@raidenyn/line-client';
 import { SqliteMessageCache } from '@raidenyn/line-client-sqlite';
 import { ImportService, type LineToolDeps, type LinePrincipal } from '@raidenyn/line-mcp';
-import { CategoryStore, TemplateStore, PresetStore, RegexExecutor, LedgerStore, type BankToolDeps } from '@raidenyn/bank-mcp';
+import { CategoryStore, TemplateStore, PresetStore, RegexExecutor, LedgerStore, createLineSourcePort, type BankToolDeps } from '@raidenyn/bank-mcp';
 import type { RequestLineClient } from './request-client';
 import { buildRegistrations, type ComposedDeps } from './registrations';
 
@@ -22,11 +22,11 @@
   return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
 }
 
-/** A LineApiClient stub that never touches the network — every LINE call site
+/** A LineReadClient stub that never touches the network — every LINE call site
  * used by the composed tools returns an empty/no-op result, so the ONLY data
  * a test observes comes from whatever was pre-seeded directly into the real
  * SqliteMessageCache. */
-export function fakeLineApi(): LineApiClient {
+export function fakeLineApi(): LineReadClient {
   return {
     isAuthenticated: () => true,
     getCompletedAuth: () => null,
@@ -37,6 +37,10 @@
     listChats: () => Promise.resolve([]),
     getMessages: () => Promise.resolve([]),
     getMessagesInRange: () => Promise.resolve([]),
+    getMessagesBetween: () => Promise.resolve({
+      ok: true,
+      value: { messages: [], coverage: 'complete', oldestReachedMs: null },
+    }),
     getImageBuffer: () => Promise.reject(
       new Error('fakeLineApi: getImageBuffer is not exercised by this test fixture'),
     ),
@@ -89,6 +93,11 @@
   const line: LineToolDeps = { createRequestClient, importService };
   const bank: BankToolDeps<LinePrincipal> = {
     createMessageReader: async (principal) => (await createRequestClient(principal)).messages,
+    createSourcePort: (principal) => createLineSourcePort({
+      ownerMid: principal.mid,
+      cache: cacheInstance,
+      openClient: () => Promise.resolve(fakeLineApi()),
+    }),
     templates,
     categories,
     presets,
```

Apply to `packages/bank-mcp/src/register-tools.test.ts`:

```diff
--- a/packages/bank-mcp/src/register-tools.test.ts
+++ b/packages/bank-mcp/src/register-tools.test.ts
@@ -90,6 +90,10 @@
       readerCreations.push(p.subject);
       return fakeReader(messagesByPrincipal[p.subject] ?? []);
     },
+    createSourcePort: () => ({
+      catchUp: () => Promise.resolve({ ok: true, messages: [], caughtUpAt: 0 }),
+      read: () => [],
+    }),
     // Real stores, pointed at throwaway temp locations — deliberately ONE
     // instance each, shared by every principal (trusted-tenant model).
     templates: new TemplateStore(templatesDir),
```

- [ ] **Step 2: See them fail**

Run: `pnpm run build`
Expected: fails in `test-support.ts`: `createSourcePort` does not exist in type `BankToolDeps<LinePrincipal>`.

- [ ] **Step 3: Implement**

Apply to `packages/line-mcp/src/request-client.ts`:

```diff
--- a/packages/line-mcp/src/request-client.ts
+++ b/packages/line-mcp/src/request-client.ts
@@ -3,6 +3,7 @@
   withMessageCache,
   type AuthData,
   type LineApiClient,
+  type LineReadClient,
   type MessageCache,
   type MessageReader,
 } from '@raidenyn/line-client';
@@ -20,6 +21,11 @@
   messages: MessageReader;
 }
 
+/** What the factory builds: `api` also has the typed read of a time range. */
+export interface LineReadRequestClient extends RequestLineClient {
+  api: LineReadClient;
+}
+
 export interface RequestClientFactoryOptions {
   cache: MessageCache;
   /**
@@ -34,7 +40,7 @@
 }
 
 /**
- * Builds a `(principal) => Promise<RequestLineClient>` factory — the single
+ * Builds a `(principal) => Promise<LineReadRequestClient>` factory — the single
  * seam both `registerLineTools` (via `LineToolDeps.createRequestClient`) and
  * the sync loop use to construct a LINE client for a given account. Kept as
  * one function so both call sites share identical credential-resolution and
@@ -42,8 +48,8 @@
  */
 export function createRequestClientFactory(
   options: RequestClientFactoryOptions,
-): (principal: LinePrincipal) => Promise<RequestLineClient> {
-  return async (principal: LinePrincipal): Promise<RequestLineClient> => {
+): (principal: LinePrincipal) => Promise<LineReadRequestClient> {
+  return async (principal: LinePrincipal): Promise<LineReadRequestClient> => {
     const authData = await options.resolveCredentials(principal);
     if (!authData) {
       throw new Error(`No LINE credentials available for ${principal.mid}`);
```

Apply to `packages/line-mcp/src/index.ts`:

```diff
--- a/packages/line-mcp/src/index.ts
+++ b/packages/line-mcp/src/index.ts
@@ -49,6 +49,7 @@
 
 export {
   type RequestLineClient,
+  type LineReadRequestClient,
   type RequestClientFactoryOptions,
   createRequestClientFactory,
 } from './request-client';
```

Apply to `packages/server/src/request-client.ts`:

```diff
--- a/packages/server/src/request-client.ts
+++ b/packages/server/src/request-client.ts
@@ -1,5 +1,6 @@
 import {
   createRequestClientFactory,
+  type LineReadRequestClient,
   type RequestLineClient,
   type LinePrincipal,
 } from '@raidenyn/line-mcp';
@@ -29,10 +30,10 @@
   lineApiBaseUrl?: string;
 }
 
-/** Builds the `(principal) => Promise<RequestLineClient>` factory the composed server wires everywhere. */
+/** Builds the `(principal) => Promise<LineReadRequestClient>` factory the composed server wires everywhere. */
 export function createServerRequestClientFactory(
   options: ServerRequestClientOptions,
-): (principal: LinePrincipal) => Promise<RequestLineClient> {
+): (principal: LinePrincipal) => Promise<LineReadRequestClient> {
   return createRequestClientFactory({
     cache: options.cache,
     resolveCredentials: options.resolveCredentials,
```

Apply to `packages/bank-mcp/src/tools/deps.ts`:

```diff
--- a/packages/bank-mcp/src/tools/deps.ts
+++ b/packages/bank-mcp/src/tools/deps.ts
@@ -5,14 +5,16 @@
 import type { PresetStore } from '../preset-store';
 import type { RegexExecutorPort } from '../regex-executor';
 import type { LedgerStore } from '../ledger/ledger-store';
+import type { SourcePort } from '../ledger/source-port';
 
 /**
  * Everything the seven bank tools need, injected explicitly rather than
  * reached for through module globals.
  *
- * `createMessageReader(principal)` yields a per-principal, cache-backed
- * `MessageReader` — this is the ONLY per-owner seam; two different principals
- * get two isolated readers. The stores, by contrast, are shared across every
+ * Two per-owner seams give two different principals two isolated views:
+ * `createMessageReader(principal)` yields the cache-backed `MessageReader` of
+ * the message tools, and `createSourcePort(principal)` the source port that
+ * only the ledger's refresh calls. The stores, by contrast, are shared across every
  * principal on one data root: bank categories and templates are the explicit
  * trusted-tenant model (one set of spending categories / per-chat templates for
  * the whole server), deliberately unlike the owner-scoped line-message cache.
@@ -22,6 +24,7 @@
  */
 export interface BankToolDeps<P extends Principal> {
   createMessageReader(principal: P): Promise<MessageReader>;
+  createSourcePort(principal: P): SourcePort;
   templates: TemplateStore;
   categories: CategoryStore;
   presets: PresetStore;
```

Apply to `packages/server/src/server.ts`:

```diff
--- a/packages/server/src/server.ts
+++ b/packages/server/src/server.ts
@@ -21,6 +21,7 @@
   PresetStore,
   RegexExecutor,
   LedgerStore,
+  createLineSourcePort,
   type BankToolDeps,
 } from '@raidenyn/bank-mcp';
 import { resolveDataLayout } from './data-layout';
@@ -133,7 +134,8 @@
       // did. The bank category + template stores (Task 10) are shared across
       // every principal on this data root — the explicit trusted-tenant model,
       // unlike the owner-scoped line-message cache.
-      cache = new SqliteMessageCache({ dbPath: active.lineDbPath });
+      const messageCache = new SqliteMessageCache({ dbPath: active.lineDbPath });
+      cache = messageCache;
       const categories = new CategoryStore(active.bankDbPath);
       categoryStore = categories;
       // The ledger applies its ordered schema steps on open. Assign it at once
@@ -193,6 +195,12 @@
       const lineToolDeps: LineToolDeps = { createRequestClient, importService };
       const bankToolDeps: BankToolDeps<LinePrincipal> = {
         createMessageReader: async (principal) => (await createRequestClient(principal)).messages,
+        createSourcePort: (principal) => createLineSourcePort({
+          ownerMid: principal.mid,
+          cache: messageCache,
+          openClient: async () =>
+            (await authProvider.resolveCredentials(principal)) ? (await createRequestClient(principal)).api : null,
+        }),
         templates,
         categories,
         presets,
```

- [ ] **Step 4: See everything pass**

Run: `pnpm run build && pnpm exec vitest run packages/server packages/line-mcp packages/bank-mcp/src/register-tools.test.ts`
Expected: the build and all tests pass.

- [ ] **Step 5: Tick the task, run the fast level and commit**

Tick 3.1 in `tasks.md` with its evidence, run `./verify`, then:

```bash
git add packages openspec/changes/ingest-bank-messages
git commit -m "feat(server): give the ledger tools a source port per owner" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```


## Task 3.2: `ledger_status` refreshes

Needs 3.1. This is the visible change, so everything it affects moves in one commit: the tool, its tests, the isolation test, and the smoke suite, whose pinned LINE route counts rise because the tool now fetches. The counts below were measured.

- [ ] **Step 1: Write the failing tests**

Apply to `packages/bank-mcp/src/tools/ledger-tools.test.ts`:

```diff
--- a/packages/bank-mcp/src/tools/ledger-tools.test.ts
+++ b/packages/bank-mcp/src/tools/ledger-tools.test.ts
@@ -2,18 +2,20 @@
 import { mkdtempSync, rmSync } from 'fs';
 import { tmpdir } from 'os';
 import { join } from 'path';
+import type { Database } from 'better-sqlite3';
 import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
 import { Client } from '@modelcontextprotocol/sdk/client';
 import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
 import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
 import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
-import type { MessageReader } from '@raidenyn/line-client';
+import type { LineReadResult, Message, MessageReader } from '@raidenyn/line-client';
 import { registerBankTools, type BankToolDeps } from './index';
 import { LedgerStore } from '../ledger/ledger-store';
 import { TemplateStore } from '../template-store';
 import { CategoryStore } from '../category-store';
 import { PresetStore } from '../preset-store';
 import { RegexExecutor } from '../regex-executor';
+import { createLineSourcePort } from '../line-source-port';
 
 interface ToolBody {
   settings?: {
@@ -34,6 +36,10 @@
 let regex: RegexExecutor;
 let templatesDir: string;
 let presetsDir: string;
+let templates: TemplateStore;
+let cached: Message[];
+let liveFetch: (chatMid: string, sinceMs: number, untilMs: number) => LineReadResult;
+let fetches: number;
 
 function emptyReader(): MessageReader {
   return {
@@ -42,6 +48,17 @@
   };
 }
 
+/** A LINE text message; the fake LINE below serves it to every chat. */
+function lineMessage(id: string, text: string, createdAt: string): Message {
+  return {
+    id, from: 'bank', to: 'c', toType: 1, createdTime: String(Date.parse(createdAt)), contentType: 0, hasContent: false, text,
+  } as Message;
+}
+
+function served(messages: Message[]): LineReadResult {
+  return { ok: true, value: { messages, coverage: 'complete', oldestReachedMs: null } };
+}
+
 function makeContext(): RequestContext<Principal> {
   return {
     get principal(): Principal {
@@ -88,9 +105,30 @@
   presetsDir = mkdtempSync(join(tmpdir(), 'ledger-tools-presets-'));
   store = new LedgerStore(':memory:', { now: () => currentNow });
   regex = new RegexExecutor();
+  templates = new TemplateStore(templatesDir);
+  cached = [];
+  fetches = 0;
+  liveFetch = () => served([]);
   const deps: BankToolDeps<Principal> = {
     createMessageReader: async () => emptyReader(),
-    templates: new TemplateStore(templatesDir),
+    // The real LINE adapter over a fake client and an in-memory cache.
+    createSourcePort: (principal) => createLineSourcePort({
+      ownerMid: principal.subject,
+      cache: {
+        getMessages: () => cached,
+        upsertMessages: (_owner, _chat, messages) => {
+          cached.push(...messages.filter((message) => !cached.some((known) => known.id === message.id)));
+        },
+      },
+      openClient: () => Promise.resolve({
+        getMessagesBetween: (chatMid, sinceMs, untilMs) => {
+          fetches += 1;
+          return Promise.resolve(liveFetch(chatMid, sinceMs, untilMs));
+        },
+      }),
+      now: () => currentNow,
+    }),
+    templates,
     categories: new CategoryStore(':memory:'),
     presets: new PresetStore(presetsDir),
     regex,
@@ -122,6 +160,70 @@
     expect(body(result).error?.action).toMatch(/manage_accounts.*add_source.*base_currency.*owner_timezone/s);
     // The text carries the same structured JSON.
     expect(result.content[0]).toEqual({ type: 'text', text: JSON.stringify(result.structuredContent) });
+    expect(fetches).toBe(0);
+  });
+});
+
+describe('ledger_status ingests', () => {
+  const PAY = {
+    name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) on (?<date>\\S+)', date_format: 'DD/MM/YYYY',
+  };
+  const BANK = [
+    lineMessage('m1', 'PAY 100.00 THB on 30/05/2026', '2026-05-30T05:00:00Z'),
+    lineMessage('m2', 'PAY 200.00 THB on 31/05/2026', '2026-05-31T05:00:00Z'),
+    lineMessage('m3', 'PAY 300.00 THB on 31/05/2026', '2026-05-31T06:00:00Z'),
+    lineMessage('m4', 'Your statement is ready', '2026-05-31T07:00:00Z'),
+  ];
+  const recorded = (): Array<{ message_id: string; transaction_id: string | null }> =>
+    // The store keeps its connection private; the test reads the same in-memory database.
+    (store as unknown as { db: Database }).db
+      .prepare('SELECT message_id, transaction_id FROM ledger_messages ORDER BY id')
+      .all() as ReturnType<typeof recorded>;
+
+  it('stores three transactions once and records the unread message', async () => {
+    await setupLedger('u-alice');
+    templates.upsert('c-primary', PAY);
+    liveFetch = () => served(BANK);
+
+    const first = body(await call({}, 'ledger_status')).sources?.[0];
+    expect(first).toMatchObject({
+      last_caught_up_at: currentNow, revision: 1, last_error: null, transactions: { open: 3, needs_review: 3 },
+    });
+    const rows = recorded();
+    expect(rows.map((row) => [row.message_id, row.transaction_id !== null])).toEqual([
+      ['m1', true], ['m2', true], ['m3', true], ['m4', false],
+    ]);
+
+    currentNow += 60_000;
+    const second = body(await call({}, 'ledger_status')).sources?.[0];
+    expect(second).toMatchObject({ last_caught_up_at: currentNow, transactions: { open: 3, needs_review: 3 } });
+    expect(recorded()).toEqual(rows);
+
+    const update = await call({
+      action: 'update_source', provider: 'line', source_id: 'c-primary', label: 'Bank', expected_revision: 1,
+    });
+    expect(update.isError).toBeFalsy();
+  });
+
+  it('counts an open transaction from before review_from, but not for review', async () => {
+    await setupLedger('u-alice');
+    await call({ action: 'update_source', provider: 'line', source_id: 'c-primary', review_from: '2026-05-31' });
+    templates.upsert('c-primary', PAY);
+    liveFetch = () => served(BANK.slice(0, 2));
+    expect(body(await call({}, 'ledger_status')).sources?.[0]).toMatchObject({ transactions: { open: 2, needs_review: 1 } });
+  });
+
+  it('answers from the stored ledger when LINE cannot be read', async () => {
+    await setupLedger('u-alice');
+    templates.upsert('c-primary', PAY);
+    liveFetch = () => served(BANK);
+    await call({}, 'ledger_status');
+    const caughtUpAt = currentNow;
+    currentNow += 60_000;
+    liveFetch = () => ({ ok: false, error: { kind: 'session_expired', message: 'expired' } });
+    const status = await call({}, 'ledger_status');
+    expect(status.isError).toBeFalsy();
+    expect(body(status).sources?.[0]).toMatchObject({ last_caught_up_at: caughtUpAt, transactions: { open: 3 } });
   });
 });
 
```

Apply to `packages/server/src/ledger-isolation.test.ts`:

```diff
--- a/packages/server/src/ledger-isolation.test.ts
+++ b/packages/server/src/ledger-isolation.test.ts
@@ -5,7 +5,10 @@
 import { Client } from '@modelcontextprotocol/sdk/client';
 import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
 import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
+import type { Message } from '@raidenyn/line-client';
+import Database from 'better-sqlite3';
 import * as fs from 'fs';
+import * as path from 'path';
 import { buildComposedFixture, mkdtemp, type ComposedFixture } from './test-support';
 import { buildRegistrations } from './registrations';
 
@@ -147,6 +150,37 @@
     expect(body(bobGet).source?.label).toBe('B');
   });
 
+  it('ingests a shared chat into each owner\u2019s own transactions', async () => {
+    fixture.templates.upsert(SHARED_CHAT, {
+      name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)',
+    });
+    const payment = (id: string, createdAt: string): Message => ({
+      id, from: 'bank', to: SHARED_CHAT, toType: 2, createdTime: String(Date.parse(createdAt)),
+      contentType: 0, hasContent: false, text: 'PAY 10.00 THB',
+    });
+    // Both follow the chat; only Alice's account holds the second message.
+    fixture.cache.upsertMessages('u-alice', SHARED_CHAT, [
+      payment('s1', '2026-05-30T05:00:00Z'), payment('s2', '2026-05-31T05:00:00Z'),
+    ]);
+    fixture.cache.upsertMessages('u-bob', SHARED_CHAT, [payment('s1', '2026-05-30T05:00:00Z')]);
+
+    const open = async (client: Client): Promise<unknown> =>
+      body(await callStatus(client)).sources?.find((source) => source.source_id === SHARED_CHAT)?.transactions;
+    expect(await open(aliceClient)).toMatchObject({ open: 2 });
+    expect(await open(bobClient)).toMatchObject({ open: 1 });
+    expect(await open(aliceClient)).toMatchObject({ open: 2 });
+
+    const db = new Database(path.join(fixture.dataRoot, 'bank', 'bank.db'), { readonly: true });
+    try {
+      const rows = db.prepare('SELECT id, owner, seq FROM ledger_transactions ORDER BY owner, seq')
+        .all() as Array<{ id: string; owner: string; seq: number }>;
+      expect(rows.map(({ owner, seq }) => [owner, seq])).toEqual([['u-alice', 1], ['u-alice', 2], ['u-bob', 1]]);
+      expect(new Set(rows.map((row) => row.id)).size).toBe(3);
+    } finally {
+      db.close();
+    }
+  });
+
   it('treats the same idempotency key as a new write for the other owner', async () => {
     const aliceUpdate = await callManage(aliceClient, {
       action: 'update_source', provider: 'line', source_id: ALICE_CHAT, label: 'alice-renamed', idempotency_key: 'same-key',
```

Apply to `tests/support/mock-line-server/fixtures.ts`:

```diff
--- a/tests/support/mock-line-server/fixtures.ts
+++ b/tests/support/mock-line-server/fixtures.ts
@@ -2,6 +2,8 @@
 
 export const MOCK_ACCOUNT_MID = 'u_mock_account_0001';
 export const MOCK_GROUP_MID = 'c_mock_bank_group_0001';
+/** A bank chat for the ledger: three messages a template reads and one it does not. */
+export const MOCK_LEDGER_MID = 'c_mock_ledger_bank_0001';
 export const MOCK_DIRECT_MID = 'u_mock_alice_0001';
 export const MOCK_BANK_SENDER_MID = 'u_mock_bank_sender_0001';
 export const MOCK_PIN = '592130';
@@ -148,9 +150,20 @@
     }),
   ];
 
+  const ledgerMessages = [
+    'LEDGER TX 100.00 THB at Mock Shop A',
+    'LEDGER TX 1,234.50 THB at Mock Shop B',
+    'LEDGER TX 7 JPY at Mock Shop C',
+    'Your monthly statement is ready',
+  ].map((text, index) => rawMessage({
+    id: `ledger-${index + 1}`, from: MOCK_BANK_SENDER_MID, to: MOCK_LEDGER_MID,
+    createdTime: String(Date.UTC(2026, 6, 17, 5, index)), text,
+  }));
+
   const messagesByChat: Record<string, MockRawMessage[]> = {
     [MOCK_GROUP_MID]: groupMessages,
     [MOCK_DIRECT_MID]: directMessages,
+    [MOCK_LEDGER_MID]: ledgerMessages,
   };
 
   const image = {
```

Apply to `tests/support/smoke-helpers.ts`:

```diff
--- a/tests/support/smoke-helpers.ts
+++ b/tests/support/smoke-helpers.ts
@@ -135,7 +135,7 @@
 export async function runComposedBankAssertions(client: Client, fixtures: MockFixtures): Promise<void> {
   // The ledger is exercised on the generation's real bankDbPath: a fresh data
   // root starts unconfigured, the first source sets it up, and ledger_status
-  // then lists it. No LINE request is made by either tool.
+  // then fetches the chat's whole history from LINE and lists the source.
   const initialStatus = await client.callTool({ name: 'ledger_status', arguments: {} });
   expect(initialStatus.isError).toBe(true);
   expect((initialStatus.structuredContent as { error?: { code?: string } }).error?.code).toBe('setup_required');
```

Apply to `tests/smoke/mock-line-smoke.test.ts`:

```diff
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -1,6 +1,7 @@
 import { describe, it, expect, beforeAll, afterAll } from 'vitest';
 import * as fs from 'fs';
 import * as path from 'path';
+import Database from 'better-sqlite3';
 import {
   startMockLineServer,
   reserveFreePort,
@@ -15,6 +16,7 @@
   buildMockFixtures,
   MOCK_ACCOUNT_MID,
   MOCK_GROUP_MID,
+  MOCK_LEDGER_MID,
 } from '../support/mock-line-server/fixtures';
 import { loadStoredAuthRecord } from '@raidenyn/line-mcp';
 import {
@@ -46,30 +48,33 @@
 //                      chat_mid is supplied).
 //   allContactIds:2  — same two listChats calls.
 //   chats:2          — same.
-//   contacts:4       — list_chats (1) + complete_import (1) +
+//   contacts:5       — list_chats (1) + complete_import (1) +
 //                      get_messages #1 contact-name resolution (1) +
-//                      get_messages #2 contact-name resolution (1).
-//   recent:9         — get_messages #1 (1) + get_messages #2 (1) +
+//                      get_messages #2 contact-name resolution (1) +
+//                      ledger_status catch-up name resolution (1).
+//   recent:10        — get_messages #1 (1) + get_messages #2 (1) +
 //                      bank sample_messages (1) + get_transactions x2 (2) +
 //                      get_transactions with `since` (1) +
 //                      summarize_transactions x2 (2) + the third cache-backed
-//                      get_messages repeat (1). (get_messages warms the cache
+//                      get_messages repeat (1) + ledger_status (1).
+//                      (get_messages warms the cache
 //                      for MOCK_GROUP_MID, so bank reads and the repeat hit
 //                      the getRecentMessagesV2 first page only.)
-//   previous:1       — get_messages #1 paginates backwards (cache empty for
+//   previous:2       — get_messages #1 paginates backwards (cache empty for
 //                      MOCK_GROUP_MID, 205 fixture messages > 200 first page).
 //                      Drives getPreviousMessagesV2WithRequest via the real
 //                      MCP -> cache wrapper -> LineClient.getMessagesInRange
-//                      production path.
-// The standalone scenario is identical minus the bank reads (recent:2); the ledger tools make no LINE call.
+//                      production path. The first ledger_status walks the
+//                      whole history again: it was never caught up (1).
+// The standalone scenario is identical minus the bank reads.
 const SEEDED_COMPOSED_ROUTE_COUNTS = {
   refresh: 1,
   allChatMids: 2,
   allContactIds: 2,
   chats: 2,
-  contacts: 4,
-  recent: 9,
-  previous: 1,
+  contacts: 5,
+  recent: 10,
+  previous: 2,
 } as const;
 
 const SEEDED_STANDALONE_ROUTE_COUNTS = {
@@ -82,6 +87,15 @@
   previous: 1,
 } as const;
 
+// The ledger scenario: one token refresh, then one getRecentMessagesV2 page per
+// ledger_status call. Only the first call finds messages, so only it resolves
+// a sender name.
+const LEDGER_ROUTE_COUNTS = {
+  refresh: 1,
+  contacts: 1,
+  recent: 2,
+} as const;
+
 // Pinned route-count expectations for the full-OAuth scenarios. Two full
 // logins (PIN branch, then certificate branch) drive every pre-auth route
 // twice except createPin/checkPin (PIN branch only, once each). The auth
@@ -156,11 +170,12 @@
       if (target === 'composed') await runComposedBankAssertions(connection.client, fixtures);
 
       // A third get_messages call (another cache-backed repeat) must also NOT
-      // trigger another getPreviousMessagesV2WithRequest call — the previous
-      // count is unchanged relative to after runMessengerAssertions.
+      // trigger another getPreviousMessagesV2WithRequest call. The ledger's
+      // first catch-up walks the history once more, so measure again here.
+      const previousBeforeRepeat = (await mock.report()).routeCounts.previous ?? 0;
       await connection.client.callTool({ name: 'get_messages', arguments: { chatMid: MOCK_GROUP_MID, count: 5 } });
       const previousAfterRepeat = (await mock.report()).routeCounts.previous ?? 0;
-      expect(previousAfterRepeat).toBe(previousAfterHelper);
+      expect(previousAfterRepeat).toBe(previousBeforeRepeat);
 
       const stored = loadStoredAuthRecord(MOCK_ACCOUNT_MID, path.join(dataRoot, 'auth'))!;
       expect(stored.accessToken).toBe(fixtures.tokenFixtures.rotatedAccessToken);
@@ -173,6 +188,86 @@
       const finalReport = await mock.report();
       expect(finalReport.verificationErrors).toEqual([]);
       expect(finalReport.ok).toBe(true);
+    } finally {
+      await connection?.close().catch(() => {});
+      await app?.stop().catch(() => {});
+      fs.rmSync(dataRoot, { recursive: true, force: true });
+    }
+  }, 120_000);
+
+  it('ledger_status stores each bank message once', async () => {
+    const port = await reserveFreePort();
+    const dataRoot = createTemporaryDataRoot('line-smoke-ledger-');
+    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
+    let app: RunningApp | undefined;
+    let connection: McpConnection | undefined;
+    try {
+      await mock.reset();
+      await mock.configure({
+        scenarioId: 'ledger-ingest', mode: 'seeded', epochSeconds,
+        expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
+        expectedRouteCounts: LEDGER_ROUTE_COUNTS,
+      });
+      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
+      app = await startApplication({ target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin });
+      connection = await connectMcp(app.mcpUrl, bearer);
+      const { client } = connection;
+
+      const setup = await client.callTool({
+        name: 'manage_accounts',
+        arguments: {
+          action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID,
+          base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-01-01',
+        },
+      });
+      expect(setup.isError).toBeFalsy();
+      await client.callTool({
+        name: 'manage_templates',
+        arguments: {
+          chatMid: MOCK_LEDGER_MID, action: 'upsert',
+          template: {
+            name: 'ledger-tx',
+            pattern: 'LEDGER TX (?<original_amount>[\\d,.]+) (?<original_currency>[A-Z]+) at (?<merchant>.+)',
+            amount_sign: 'debit',
+          },
+        },
+      });
+
+      // No tool lists transactions yet, so the ids are read from the database.
+      const [generation] = fs.readdirSync(path.join(dataRoot, 'persistence-generations'));
+      const bankDb = path.join(dataRoot, 'persistence-generations', generation, 'bank', 'bank.db');
+      const readLedger = (): { transactions: unknown[]; messages: unknown[] } => {
+        const db = new Database(bankDb, { readonly: true });
+        try {
+          return {
+            transactions: db.prepare('SELECT id, seq, amount, currency FROM ledger_transactions ORDER BY seq').all(),
+            messages: db.prepare('SELECT message_id, transaction_id FROM ledger_messages ORDER BY id').all(),
+          };
+        } finally {
+          db.close();
+        }
+      };
+      const counts = async (): Promise<unknown> => {
+        const status = await client.callTool({ name: 'ledger_status', arguments: {} });
+        return (status.structuredContent as { sources: Array<{ transactions: unknown }> }).sources[0].transactions;
+      };
+
+      expect(await counts()).toEqual({ open: 3, needs_review: 3 });
+      const first = readLedger();
+      expect(first.transactions).toMatchObject([
+        { seq: 1, amount: 10_000, currency: 'THB' },
+        { seq: 2, amount: 123_450, currency: 'THB' },
+        { seq: 3, amount: 7, currency: 'JPY' },
+      ]);
+      expect(first.messages).toHaveLength(4);
+      expect(first.messages[3]).toEqual({ message_id: 'ledger-4', transaction_id: null });
+
+      expect(await counts()).toEqual({ open: 3, needs_review: 3 });
+      expect(readLedger()).toEqual(first);
+
+      const finalReport = await mock.report();
+      expect(finalReport.verificationErrors).toEqual([]);
+      expect(finalReport.ok).toBe(true);
     } finally {
       await connection?.close().catch(() => {});
       await app?.stop().catch(() => {});
```

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/ledger-tools.test.ts packages/server/src/ledger-isolation.test.ts`
Expected: the new cases fail: `transactions` is missing in the answers.

- [ ] **Step 3: Implement**

Apply to `packages/bank-mcp/src/tools/ledger-status.ts`:

```diff
--- a/packages/bank-mcp/src/tools/ledger-status.ts
+++ b/packages/bank-mcp/src/tools/ledger-status.ts
@@ -2,10 +2,13 @@
 import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
 import type { BankToolDeps } from './deps';
 import { runTool } from './envelope';
+import { refreshSources } from '../ledger/refresh';
 
 const DESCRIPTION =
-  'Report the expense ledger status for the signed-in owner: the base currency and owner timezone, and every source (chat) ' +
-  'with its label, effective timezone, review start and revision. ' +
+  'Fetch new messages of every source (chat) from LINE into the expense ledger, then report its status for the signed-in owner: ' +
+  'the base currency and owner timezone, and every source with its label, effective timezone, review start, revision, ' +
+  'last successful catch-up (last_caught_up_at) and the number of open transactions and of those that need review. ' +
+  'When LINE cannot be reached it answers from the stored ledger and last_caught_up_at stays as it was. ' +
   'Before any source exists the answer is the structured error setup_required with an action that names manage_accounts add_source, ' +
   'a base_currency and an owner_timezone. This tool takes no arguments.';
 
@@ -15,10 +18,22 @@
   deps: BankToolDeps<P>,
 ): void {
   server.registerTool('ledger_status', { description: DESCRIPTION }, async () => {
-    const owner = context.principal.subject;
-    return runTool(() => {
-      const { settings, sources } = deps.ledger.listSources(owner);
-      return { settings, sources };
+    const principal = context.principal;
+    const owner = principal.subject;
+    const store = deps.ledger;
+    return runTool(async () => {
+      // Before setup this throws `setup_required`, so nothing is fetched.
+      const registered = store.listSources(owner).sources;
+      await refreshSources(
+        { store, port: deps.createSourcePort(principal), templates: deps.templates, regex: deps.regex },
+        owner,
+        registered,
+      );
+      const { settings, sources } = store.listSources(owner);
+      return {
+        settings,
+        sources: sources.map((source) => ({ ...source, transactions: store.transactionCounts(owner, source) })),
+      };
     });
   });
 }
```

- [ ] **Step 4: See everything pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools packages/server/src/ledger-isolation.test.ts tests/smoke`
Expected: the build and all tests pass.

- [ ] **Step 5: Tick the task, run the fast level and commit**

Tick 3.2 in `tasks.md` with its evidence, run `./verify`, then:

```bash
git add packages tests openspec/changes/ingest-bank-messages
git commit -m "feat(bank-mcp): fetch and count transactions in ledger_status" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```


## Task 4.1: Documentation

Needs 3.2.

- [ ] **Step 1: Implement**

Apply to `packages/bank-mcp/docs/guide/tools/ledger_status.md`:

````diff
--- a/packages/bank-mcp/docs/guide/tools/ledger_status.md
+++ b/packages/bank-mcp/docs/guide/tools/ledger_status.md
@@ -1,12 +1,12 @@
 # ledger_status
 
-**When to use:** As the first call of a ledger session, to learn whether the expense ledger is set up and which sources (chats) it covers. It reports the owner settings and every source with its label, effective timezone, review start and revision.
+**When to use:** As the first call of a ledger session, to bring the ledger up to date and learn what it covers. It fetches the new messages of every source (chat) from LINE, stores each bank message that a saved template reads as one transaction, and then reports the owner settings and every source with its label, effective timezone, review start, revision, last successful catch-up and transaction counts.
 
-**Prerequisites:** None. Before setup it answers `setup_required`, which is the signal to call `manage_accounts` with `action: "add_source"`.
+**Prerequisites:** None to call it. A chat needs saved templates (`manage_templates`) before its messages become transactions: save them before the first call, because a message that no template reads is recorded and not read again. Before setup it answers `setup_required`, which is the signal to call `manage_accounts` with `action: "add_source"`.
 
 **Next steps:** `manage_accounts` (`add_source` or `update_source`) to add a chat or change a source; later ledger tasks use the listed sources.
 
-**Arguments:** None. This is a read tool; its schema advertises no write keys.
+**Arguments:** None. The first call for a chat reads its whole history and can take a while.
 
 **Result:**
 
@@ -22,18 +22,21 @@
       "timezone": "Asia/Bangkok",
       "own_timezone": null,
       "review_from": "2026-02-28",
-      "last_caught_up_at": null,
+      "last_caught_up_at": 1770000300000,
       "last_error": null,
       "revision": 1,
       "created_at": 1770000000000,
-      "updated_at": 1770000000000
+      "updated_at": 1770000000000,
+      "transactions": { "open": 12, "needs_review": 9 }
     }
   ]
 }
 ```
 
 - `timezone` is the effective zone; `own_timezone` is `null` when the source follows the owner timezone.
-- `last_caught_up_at` and `last_error` are `null` until ingestion exists.
+- `last_caught_up_at` is the time of the last successful catch-up in epoch milliseconds, `null` before the first. When LINE cannot be read, the tool still answers from the stored ledger and this time stays as it was: compare it with the current time before you call the counts complete.
+- `last_error` is always `null` for now.
+- `transactions.open` counts the transactions the owner has not checked. `transactions.needs_review` counts those of them dated on or after `review_from` that are not marked as a duplicate.
 - Sources are ordered by insertion.
 
 **Before setup:** the answer is `isError` with `structuredContent.error = { code: "setup_required", message, action }`. The `action` names `manage_accounts`, `add_source`, `base_currency` and `owner_timezone`. Do not guess a base currency: it can never be changed afterwards.
````

Apply to `packages/bank-mcp/docs/guide/tools/manage_templates.md`:

```diff
--- a/packages/bank-mcp/docs/guide/tools/manage_templates.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_templates.md
@@ -10,6 +10,7 @@
 - `action`: `upsert` | `delete` | `list` | `upsert_alias` | `delete_alias` | `list_aliases` | `list_presets` | `apply_preset`
 - `pattern`: regex with named capture groups. **Required:** `(?<original_amount>...)`, `(?<original_currency>...)`. Optional: `(?<balance>...)`, `(?<merchant>...)`, `(?<date>...)`, `(?<account>...)`, `(?<amount>...)`, `(?<currency>...)`
 - `amount_sign`: `debit` | `credit` — required for `upsert`
+- `date_format`: how `(?<date>...)` is written: `DD/MM`, `DD/MM/YYYY` or `DD/MM/YYYY HH:mm`. See **Dates in the ledger**
 - `valid_from` / `valid_until`: ISO 8601 with timezone offset — use when a bank changes format so old messages use old templates and new messages use new ones
 - `alias`: the raw currency string captured by the regex (required for `upsert_alias` and `delete_alias`)
 - `canonical`: the normalised currency code to map to, e.g. `"THB"` (required for `upsert_alias`)
@@ -23,6 +24,13 @@
 
 **Currency aliases:** When a template captures a non-standard currency string (e.g. Thai `"บาท"` or abbreviated `"บ"`), use `upsert_alias` to map it to a standard code. Aliases are applied at parse time so `get_transactions` and `summarize_transactions` always return the canonical code. Presets include aliases — `apply_preset` loads them automatically.
 
+**Dates in the ledger:** The expense ledger (`ledger_status`) reads a captured date strictly and in the source's timezone; `get_transactions` and `summarize_transactions` read dates as before. With one of the three `date_format` values the date is read by it, and a time after a full date may have seconds, `AM`/`PM` and an offset. Without one, the whole capture must have one of these forms:
+- day: `2026-05-31`, `2026/05/31`, `31 May [2026]`, `31-May-2026` or `May 31[, 2026]`, with a short or full English month name and an optional weekday in front; next to a month name the year may have two digits (`31 May 26`)
+- then optionally a time: `14:05[:09]`, with `AM`/`PM` if needed
+- then optionally an offset: `Z`, `UTC`, `GMT`, `+07:00`, `+0700`, `+7` or `GMT+7`
+
+A slash date such as `05/11/2026` needs a `date_format`. A day without a year takes the year nearest to the message. When the date cannot be read, the ledger uses the time of the message.
+
 **Avoid:** Never use literal spaces in patterns — LINE bank messages frequently contain non-breaking spaces (U+00A0) that look identical but break literal-space matches. Always use `\\s+`. The `s` (dotAll) flag is applied automatically so `.` matches newlines in bilingual messages.
 
-**Regex safety:** Template syntax is validated before save, and every match runs in a bounded worker pool (issue #61) with a per-match timeout (default 100 ms, clamped to 10-1000 ms via `BANK_REGEX_TIMEOUT_MS`). `apply_preset` validates all preset templates before writing any, so a malformed preset never partially lands. A timed-out or invalid pattern fails the whole tool call rather than returning partial results.
+**Regex safety:** Template syntax is validated before save, and every match runs in a bounded worker pool (issue #61) with a per-match timeout (default 100 ms, clamped to 10-1000 ms via `BANK_REGEX_TIMEOUT_MS`). `apply_preset` validates all preset templates before writing any, so a malformed preset never partially lands. In `get_transactions` and `summarize_transactions` a timed-out or invalid pattern fails the whole tool call rather than returning partial results. `ledger_status` goes on instead: it records the message as failed and tries at most five such messages per chat again on each later call.
```

Apply to `packages/bank-mcp/docs/guide/tools/manage_accounts.md`:

```diff
--- a/packages/bank-mcp/docs/guide/tools/manage_accounts.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_accounts.md
@@ -6,7 +6,7 @@
 
 **Prerequisites:** None for `add_source`; sign in through the same LINE account that owns the chats.
 
-**Next steps:** `ledger_status` to confirm the setup and list the sources.
+**Next steps:** `manage_templates` for the new chat, then `ledger_status` to fetch its messages and list the sources.
 
 ## Actions
 
@@ -26,7 +26,8 @@
 ## Setup flow
 
 1. Call `add_source` with `provider: "line"`, `source_id` (the chat MID), `base_currency` (an ISO 4217 code such as `THB`) and `owner_timezone` (an IANA name such as `Asia/Bangkok`). This creates the owner settings and the first source together.
-2. Call `ledger_status` to confirm. Before the first source it answers `setup_required` with an `action`.
+2. Save the chat's templates with `manage_templates` (`list_presets` and `apply_preset`, or `upsert`). Do this before step 3: `ledger_status` reads the whole history of the chat, and a message that no template reads is recorded without a transaction and not read again.
+3. Call `ledger_status`. It fetches the chat, stores its transactions and confirms the setup. Before the first source it answers `setup_required` with an `action`.
 
 **The base currency is set once.** A later `add_source` or `update_settings` with another value is refused with `conflict`; repeating the same value is accepted. Changing it would silently rewrite the meaning of every stored amount.
 
@@ -42,7 +43,7 @@
 
 **Review start.** `review_from` is the first date the ledger reviews, written `YYYY-MM-DD`; it can be set and changed. Without a value it defaults to today in the source's effective timezone minus three calendar months, with the day clamped to the month's end (31 May → 28 or 29 February). When an imported history is shorter, pass an explicit date.
 
-**Freshness fields.** `last_caught_up_at` and `last_error` are always `null` for now; later ingestion fills them.
+**Freshness fields.** `last_caught_up_at` is the time of the last successful catch-up in epoch milliseconds, set by `ledger_status` and `null` before the first one. `last_error` is always `null` for now.
 
 ## Write keys
 
```

Apply to `packages/bank-mcp/docs/guide/overview.md`:

```diff
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -6,13 +6,14 @@
 
 | Workflow | Tool sequence |
 |----------|--------------|
-| Set up the expense ledger | `ledger_status` (expect `setup_required`) → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `ledger_status` |
+| Set up the expense ledger | `ledger_status` (expect `setup_required`) → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `manage_templates` for that chat → `ledger_status` |
 | Parse bank transactions | `sample_messages` → `manage_templates` → `get_transactions` → `summarize_transactions` |
 | Categorize transactions | `manage_categories` (any time) → categorization is applied automatically inside `get_transactions` / `summarize_transactions` |
 
 ## Key Facts
 
 - **The ledger is per account:** `ledger_status` and `manage_accounts` keep one owner's settings and sources; another account on the same server never sees them. The base currency is set once with the first source.
+- **`ledger_status` fetches:** it reads new messages of every source from LINE and stores each one that a saved template reads as one transaction. Save a chat's templates before the first call.
 - **Templates persist per chat:** Regex templates saved with `manage_templates` are stored per-chat in `data/templates/<chatMid>.json` and loaded automatically by `get_transactions` in all future sessions. No need to re-derive patterns each session.
 - **Categories are global:** Spending categories saved with `manage_categories` apply across every chat (not per-chat) and are applied automatically to every transaction returned by `get_transactions` and `summarize_transactions`.
 - **Templates and categories are shared, not per-account:** on one data root every account sees the same saved templates and categories — the intentional trusted-tenant model.
```

Apply to `packages/server/docs/guide/overview.md`:

```diff
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -6,7 +6,7 @@
 
 | Workflow | Tool sequence |
 |----------|--------------|
-| Set up the expense ledger | `ledger_status` (expect `setup_required`) → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `ledger_status` |
+| Set up the expense ledger | `ledger_status` (expect `setup_required`) → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `manage_templates` for that chat → `ledger_status` |
 | Browse chats & messages | `list_chats` → `get_messages` → `get_image` (optional) |
 | Parse bank transactions | `sample_messages` → `manage_templates` → `get_transactions` → `summarize_transactions` |
 | Categorize transactions | `manage_categories` (any time) → categorization is applied automatically inside `get_transactions` / `summarize_transactions` |
@@ -15,6 +15,7 @@
 ## Key Facts
 
 - **The ledger is per account:** `ledger_status` and `manage_accounts` keep one owner's base currency, timezone and sources; another account on the same server never sees them. The base currency is set once with the first source.
+- **`ledger_status` fetches:** it reads new messages of every source from LINE and stores each one that a saved template reads as one transaction. Save a chat's templates before the first call.
 - **Message cache:** Every message fetched is stored in a local SQLite database (`data/cache/messages.db`). The cache persists history beyond LINE's ~2-week API window — `since` dates from months ago work without special configuration.
 - **Templates persist:** Regex templates saved with `manage_templates` are stored per-chat in `data/templates/<chatMid>.json` and loaded automatically by `get_transactions` in all future sessions. No need to re-derive patterns each session.
 - **Categories persist:** Spending categories saved with `manage_categories` are stored globally in `data/cache/messages.db` (not per-chat) and applied automatically to every transaction returned by `get_transactions` and `summarize_transactions`.
```

Apply to `README.md`:

```diff
--- a/README.md
+++ b/README.md
@@ -41,7 +41,7 @@
 | `manage_categories` | CRUD for global spending categories (not scoped per chat) |
 | `get_transactions` | Parse bank notifications into structured transactions; paginates full history with `since`; auto-loads saved templates; filters by category, currency, merchant regex, amount range |
 | `summarize_transactions` | Aggregate transactions into totals grouped by month, merchant, or category |
-| `ledger_status` | Report the owner's ledger settings and sources; before setup it answers the structured error `setup_required` |
+| `ledger_status` | Fetch new messages of every ledger source from LINE, store the bank transactions in them, and report the owner's settings, sources, last catch-up and transaction counts; before setup it answers the structured error `setup_required` |
 | `manage_accounts` | Add, get, list and update ledger sources (LINE chats); read and update the owner's base currency (set once) and timezone |
 
 ### Expense ledger
@@ -53,7 +53,10 @@
 2. `manage_accounts` (`action: add_source`) — pass the chat MID, an ISO 4217 `base_currency` and an
    IANA `owner_timezone`. The base currency is set once with the first source and can never change;
    the owner timezone changes only through `update_settings`.
-3. `ledger_status` — now lists the source with its effective timezone and `review_from` date.
+3. `manage_templates` — save the templates (or a preset) of that chat. A message that no template reads is recorded
+   without a transaction and not read again.
+4. `ledger_status` — fetches the chat, stores one transaction per bank message, and lists the source with its effective
+   timezone, `review_from` date, last catch-up and the number of open transactions and of those that need review.
 
 A source without its own timezone follows the owner's, also after later changes. Writes accept an
 `idempotency_key` (retry-safe for 24 hours) and an `expected_revision` (optimistic concurrency).
```

Apply to `docs/ARCHITECTURE.md`:

```diff
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -67,10 +67,13 @@
   - `manage_categories` — CRUD for **global** spending categories (not per-chat).
   - `get_transactions` — auto-loads saved templates when `templates` omitted; `filterByTime()` per message; `getMessagesInRange()` when `since` given (else latest 200); `applyBalanceDiffs()` then `categorize()` then `filterTransactions()` (validated eagerly via `validateFilters()`).
   - `summarize_transactions` — pure-math totals grouped by month / merchant / category. Transactions with `amount` but no `currency` are separated into `unknown_currency` totals and `unknown_by_group` breakdowns (both always present, zeroed when none); the fetch pipeline warns when unlabelled amounts remain.
-  - `ledger_status` — the owner's settings and sources, or the structured error `setup_required` with an `action` before the first source.
+  - `ledger_status` — refreshes all sources, then answers the owner's settings and sources with the last catch-up and the open and needs-review counts, or the structured error `setup_required` with an `action` before the first source.
   - `manage_accounts` — `add_source` / `get_source` / `list_sources` / `update_source` / `get_settings` / `update_settings` over the owner-scoped ledger. Input schemas are permissive (`z.unknown()` per field) and every rule runs in the handler, so no argument escapes the structured envelope; write keys are refused on read actions.
 - **`tools/envelope.ts`** — `okResult` / `errorResult` / `runTool`: one place builds `structuredContent` plus the identical text JSON, maps a `LedgerError` to its contract code, and answers any other exception as a fixed `internal_error` (original written to stderr).
 - **`ledger/`** — the expense ledger, owner-scoped by the principal's `subject`. `ledger-store.ts` (`LedgerStore`, its own better-sqlite3 connection to `bank/bank.db`, `busy_timeout`, idempotent `close()`), `schema.ts` (ordered additive `{ step, sql, run? }` steps applied in one transaction and recorded in `ledger_schema_steps`), `validation.ts` (ISO 4217 currency, canonical IANA timezone, real `YYYY-MM-DD`, LINE chat-MID shape, default `review_from`), `errors.ts` (the six contract codes) and `request-hash.ts` (canonical SHA-256 of a write's arguments). Writes enforce `expected_revision` and a 24-hour `idempotency_key` window inside the same transaction. Nothing reachable from `ledger/` imports `@raidenyn/line-client`; `tests/architecture/import-boundaries.test.ts` proves it with fixture cases.
+  - **Ingest** — `refresh.ts` (`refreshSources`) is the only caller of the source port (`source-port.ts`: `catchUp` fetches, `read` returns stored messages). It fetches each source, reads the messages the ledger has not recorded through the chat's templates (`matchTemplate` of the parser, `facts.ts`, `money.ts`, `dates.ts`), and publishes all sources in one immediate transaction. The store checks each message again when it writes, so overlapping refreshes store it once. A message whose template failed to run keeps a mark (`read_failed_at`); later refreshes retry at most five per source after the new messages.
+  - **Facts** — amounts are integers in the ISO 4217 minor unit with a direction, computed without floating point; dates are read in the source's timezone by a closed grammar and fall back to the message time. The older tools keep `parseTransaction`'s own amounts and dates.
+- **`line-source-port.ts`** — the LINE adapter of the source port, outside `ledger/` because it imports `line-client`: `fetchMessageRange` from ten minutes before the last catch-up, and the shared message cache, bound to one owner by `BankToolDeps.createSourcePort(principal)`.
 - **`resources.ts`** — `registerBankResources(server, { includeOverview? })`: the bank `overview.md` (optional) plus the seven bank tool guides.
 - **`transaction-parser.ts`** — `parseTransaction`, `summarize` (separates transactions with `amount` but no `currency` into `unknown_currency` totals and `unknown_by_group` breakdowns, both always present and zeroed when none), `applyBalanceDiffs` (dominant-currency exact stamp, else historical-FX conversion with `amount_estimated` / `amount_gap_suspected` flags), `categorize`, `validateFilters`, `filterTransactions`. dotAll (`s`) flag throughout for bilingual blobs. Zod schemas for templates/transactions/categories/filters.
 - **`fx-rates.ts`** — `getHistoricalRate(date, from, to)` from `api.frankfurter.dev`; in-memory cache of successful lookups (historical rates never change); `null` on failure.
@@ -126,7 +129,7 @@
 ## Data model & one-process-per-root rule
 
 - The **line-message cache is owner-scoped** (per MID); the **bank category/template stores are shared across every principal** on a data root by explicit design (trusted-tenant model, Task 10). Only trust principals that may share bank/category state on the same root.
-- The **expense ledger is owner-scoped**: every `ledger_owners` / `ledger_sources` / `ledger_idempotency` row is keyed by the principal's subject and another owner's source is answered exactly like an unknown one (`not_found`). Its tables live in the same `bank/bank.db` file as the legacy `categories` table, created by ordered additive steps (`ledger_schema_steps`, never `PRAGMA user_version`), and the legacy table and LINE cache schema are untouched. Two owners may register the same chat MID; each sees only their own row and idempotency keys are per owner.
+- The **expense ledger is owner-scoped**: every `ledger_owners` / `ledger_sources` / `ledger_idempotency` / `ledger_messages` / `ledger_transactions` / `ledger_changes` row is keyed by the principal's subject and another owner's source is answered exactly like an unknown one (`not_found`). Its tables live in the same `bank/bank.db` file as the legacy `categories` table, created by ordered additive steps (`ledger_schema_steps`, never `PRAGMA user_version`), and the legacy table and LINE cache schema are untouched. Two owners may register the same chat MID; each sees only their own row and idempotency keys are per owner.
 - **Never run two servers against the same data root on one host.** The composed server owns bank/category data the standalone server knows nothing about, and the standalone server refuses a legacy pre-migration combined database. Under Docker, give each target its own `/data` volume.
 
 ## Docker
```

- [ ] **Step 2: See everything pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/register-tools.test.ts packages/server/src/composition.test.ts && grep -q 'Dates in the ledger' packages/bank-mcp/docs/guide/tools/manage_templates.md && grep -q needs_review packages/bank-mcp/docs/guide/tools/ledger_status.md && grep -q line-source-port docs/ARCHITECTURE.md`
Expected: all pass, and grep finds each text.

- [ ] **Step 3: Tick the task, run the fast level and commit**

Tick 4.1 in `tasks.md` with its evidence, run `./verify`, then:

```bash
git add README.md docs packages openspec/changes/ingest-bank-messages
git commit -m "docs: describe how the ledger ingests bank messages" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```


## Task 4.2: Gate

Needs all other tasks, committed.

- [ ] **Step 1: Run the full level on the clean checkout**

Run: `./verify task-end` (shell timeout at least 320 s)
Expected: lint, build, strict OpenSpec validation and all suites pass.

- [ ] **Step 2: Record it**

Write the result, the head commit and the size (`git diff --shortstat origin/main...HEAD -- . ':!openspec'`) into
`handoff.md`, tick 4.2, and commit with the subject `docs(openspec): record the gate of ingest-bank-messages`.
