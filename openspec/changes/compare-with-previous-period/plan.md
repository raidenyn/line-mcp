Planning: detailed

# Compare a period with the previous one and per day Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `analyze_transactions` gives the figures of the previous period, the same-span total of a period that lasts, and daily averages.

**Architecture:** Pure functions in `ledger/comparison.ts` work out the days. The same resolved filter is read again for them. `withPrevious` joins the rows of both periods, so `summarise` groups them once. The tool writes the new fields.

**Tech Stack:** TypeScript (CommonJS), better-sqlite3, zod, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `design.md` in this folder; decisions and constraints in `brainstorm.md`.

## Global Constraints

- All paths below are under `packages/bank-mcp/src` unless they start with `packages/`, `docs/`, `tests/`, `openspec/` or are `README.md`. Diffs name full paths and apply to `68987de`.
- `list_transactions` answers as before: `tools/list-transactions.test.ts` is not changed. In `ledger/figures.test.ts` and `ledger/money.test.ts` tests are only added.
- `today` is only `ResolvedFilter.today`. Nothing in this change reads the clock or resolves the filter a second time.
- All reads of one answer happen with no `await` in between.
- Sums are `bigint` in minor units; no floating-point arithmetic for money.
- A function has a cognitive complexity of at most 15 (`pnpm run complexity <path>`); no limit in `biome.json` goes up.
- Commits follow Conventional Commits, lines of at most 100 characters.
- When a test named in the last criterion of the issue fails, run its file alone first; do not weaken it.

## Order and intermediate states

1. After task 1.1 `comparison.ts` and `perDay` exist and nothing uses them.
2. After task 1.2 `summarise` can carry `previous`; no caller passes such rows, so every answer is as before.
3. Task 2.1 brings all new fields into the answer at once, with the existing tests that state exact answers.
4. Task 3.1 changes documents only, 3.2 runs the gate.

The whole change ran as a prototype; it built, linted and passed its tests at the first two states and at the end of 2.1.

## Review Focus

Checked; each has its test in the task named.

- The last day of a period: it still lasts, and the span is all of a shorter previous period (1.1; 2.1, 31 March and the first totals test).
- A period of 31 days that is no calendar month: compared with 31 days, not with a month (1.1).
- An open period whose first transaction does not count: the days start with the first that does (2.1, "starts an open period").
- A period at the first day of the calendar: `null`, no internal error (1.1; 2.1, "compares nothing with an open end").
- Transactions dated after today in an open period: no day has passed, so no average (2.1, "starts an open period").

---

## Task 1.1: Periods and division

**Files:** Create `ledger/comparison.ts`, `ledger/comparison.test.ts`. Modify `ledger/buckets.ts` (export `bucketStart`; say in its comment that a negative `ahead` goes back), `ledger/money.ts` (before `readDecimal`). Test `ledger/money.test.ts`.

**Interfaces:**
- Consumes: `bucketStart(unit: TimeBucket, day: number, ahead = 0): number`, `dayMs(day: string): number`, `dayText(utcMs: number): string`, `Period`.
- Produces: `interface Days { from: string; to: string }`, `previousPeriod(period: Period): Days | null`, `sameSpan(period: Period, previous: Days | null, today: string): Days | null`, `daysPassed(period: Period, today: string): number | null`, all in `ledger/comparison.ts`; `perDay(amount: bigint, days: number): bigint` in `ledger/money.ts`.

- [ ] **Step 1: Write the failing tests.** `ledger/comparison.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { daysPassed, previousPeriod, sameSpan } from './comparison';

const days = (text: string): { from: string; to: string } => ({ from: text.split('..')[0], to: text.split('..')[1] });

describe('previousPeriod', () => {
  it.each([
    ['a day', '2026-03-01..2026-03-01', '2026-02-28..2026-02-28'],
    ['a week', '2026-05-30..2026-06-05', '2026-05-23..2026-05-29'],
    ['a month', '2026-03-01..2026-03-31', '2026-02-01..2026-02-28'],
    ['a February', '2028-02-01..2028-02-29', '2028-01-01..2028-01-31'],
    ['a January', '2026-01-01..2026-01-31', '2025-12-01..2025-12-31'],
    ['a quarter', '2026-01-01..2026-03-31', '2025-10-01..2025-12-31'],
    ['a year', '2025-01-01..2025-12-31', '2024-01-01..2024-12-31'],
    ['10 days', '2026-03-05..2026-03-14', '2026-02-23..2026-03-04'],
    // As long as a month, a quarter or a year, but none.
    ['31 other days', '2026-03-02..2026-04-01', '2026-01-30..2026-03-01'],
    ['two months', '2026-05-01..2026-06-30', '2026-03-01..2026-04-30'],
    ['three other months', '2026-02-01..2026-04-30', '2025-11-04..2026-01-31'],
    ['the last month', '9999-12-01..9999-12-31', '9999-11-01..9999-11-30'],
    ['the second month', '0000-02-01..0000-02-29', '0000-01-01..0000-01-31'],
  ])('compares %s: %s', (_name, period, expected) => {
    expect(previousPeriod(days(period))).toEqual(days(expected));
  });

  it('has none for an open end or before the first day of the calendar', () => {
    expect(previousPeriod({ from: null, to: '2026-06-30' })).toBeNull();
    expect(previousPeriod({ from: '2026-06-01', to: null })).toBeNull();
    expect(previousPeriod(days('0000-01-01..0000-01-31'))).toBeNull();
    expect(previousPeriod(days('0001-01-01..9999-12-31'))).toBeNull();
  });
});

describe('sameSpan', () => {
  const span = (period: string, today: string): unknown => sameSpan(days(period), previousPeriod(days(period)), today);

  it.each([
    ['2026-06-01..2026-06-30', '2026-06-01', '2026-05-01..2026-05-01'],
    ['2026-06-01..2026-06-30', '2026-06-10', '2026-05-01..2026-05-10'],
    ['2026-03-01..2026-03-31', '2026-03-31', '2026-02-01..2026-02-28'],
    ['2026-02-01..2026-02-28', '2026-02-28', '2026-01-01..2026-01-28'],
    ['2024-01-01..2024-12-31', '2024-12-31', '2023-01-01..2023-12-31'],
  ])('of %s on %s', (period, today, expected) => {
    expect(span(period, today)).toEqual(days(expected));
  });

  it('has none unless today is in a compared period', () => {
    expect(span('2026-06-01..2026-06-30', '2026-05-31')).toBeNull();
    expect(span('2026-06-01..2026-06-30', '2026-07-01')).toBeNull();
    expect(sameSpan({ from: '2026-06-01', to: null }, null, '2026-06-10')).toBeNull();
  });
});

describe('daysPassed', () => {
  it.each([
    ['2026-06-01', '2026-06-30', 10], ['2026-06-01', '2026-06-05', 5], ['2026-06-10', '2026-06-30', 1], ['2026-05-31', null, 11],
    ['2026-06-11', '2026-06-30', null], ['2026-06-11', null, null], [null, '2026-06-30', null], ['2026-06-08', '2026-06-07', null],
  ])('from %s to %s on 2026-06-10: %s', (from, to, expected) => {
    expect(daysPassed({ from, to }, '2026-06-10')).toBe(expected);
  });
});
```

```diff
diff --git a/packages/bank-mcp/src/ledger/money.test.ts b/packages/bank-mcp/src/ledger/money.test.ts
index a2b451b..ee5d357 100644
--- a/packages/bank-mcp/src/ledger/money.test.ts
+++ b/packages/bank-mcp/src/ledger/money.test.ts
@@ -1,5 +1,5 @@
 import { describe, expect, it } from 'vitest';
-import { amountBound, convertAmount, formatAmount, minorDigits, parseAmount, rateText, readDecimal } from './money';
+import { amountBound, convertAmount, formatAmount, minorDigits, parseAmount, perDay, rateText, readDecimal } from './money';
 
 describe('parseAmount', () => {
   it.each([
@@ -92,3 +92,11 @@ describe('readDecimal', () => {
     expect(readDecimal(captured)).toBe(text);
   });
 });
+
+describe('perDay', () => {
+  it.each([
+    [10n, 4, 3n], [-10n, 4, -3n], [9n, 4, 2n], [-9n, 4, -2n], [0n, 7, 0n], [5n, 1, 5n], [2n ** 70n + 1n, 2, 2n ** 69n + 1n],
+  ])('%s over %s days is %s, a half away from zero', (amount, days, expected) => {
+    expect(perDay(amount, days)).toBe(expected);
+  });
+});
```

- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/bank-mcp/src/ledger/comparison.test.ts packages/bank-mcp/src/ledger/money.test.ts` — expected: FAIL, `./comparison` is not found and `perDay` is not a function.

- [ ] **Step 3: Implement.** The rule of `previousPeriod`, with the first day a filter can name as the bound:

```ts
export function previousPeriod({ from, to }: Period): Days | null {
  if (from === null || to === null) return null;
  const start = dayMs(from);
  const next = dayMs(to) + DAY_MS;
  const unit = CALENDAR_UNITS.find((each) => bucketStart(each, start) === start && bucketStart(each, start, 1) === next);
  const before = unit ? bucketStart(unit, start, -1) : start - (next - start);
  return before < FIRST_DAY ? null : { from: dayText(before), to: dayText(start - DAY_MS) };
}
```

`CALENDAR_UNITS` is `['month', 'quarter', 'year']` and `FIRST_DAY` is `dayMs('0000-01-01')`. Compare days in `sameSpan` and `daysPassed` as text: they have four-digit years. `perDay` works like `convertAmount`: `(2n * amount + divisor) / (2n * divisor)` for amounts from zero, and the negated result of the positive amount below zero.

- [ ] **Step 4: Run them again.** Same command — expected: PASS. Then the `Verify:` command of task 1.1 in `tasks.md`.

- [ ] **Step 5: Commit.** `git commit -m "feat(bank-mcp): work out the previous period and the days passed"`

## Task 1.2: Both periods in one grouping

**Files:** Modify `ledger/figures.ts`. Test `ledger/figures.test.ts`.

**Interfaces:**
- Consumes: `Figures`, `FigureRow`, `summarise(rows, limit, levels)`.
- Produces: `interface ComparedFigures extends Figures { previous?: Figures }`, from which `FigureRow` and `FigureGroup` extend and which `Grouping.other` and `FigureSummary.total` use; `NO_FIGURES: Readonly<Figures>`, all zero; `withPrevious(rows: readonly FigureRow[], previous: readonly FigureRow[]): FigureRow[]`.

- [ ] **Step 1: Write the failing test.**

```diff
diff --git a/packages/bank-mcp/src/ledger/figures.test.ts b/packages/bank-mcp/src/ledger/figures.test.ts
index cbef8bd..587a88c 100644
--- a/packages/bank-mcp/src/ledger/figures.test.ts
+++ b/packages/bank-mcp/src/ledger/figures.test.ts
@@ -1,5 +1,5 @@
 import { describe, expect, it } from 'vitest';
-import { shareTenths, summarise, type FigureRow, type Level } from './figures';
+import { shareTenths, summarise, withPrevious, type FigureRow, type Level } from './figures';
 
 const row = (names: string[], outcome: bigint, ids = names): FigureRow => (
   { values: names.map((name, index) => ({ id: ids[index], name })), left_out: null, income: 0n, outcome, count: 1 }
@@ -30,6 +30,20 @@ describe('summarise', () => {
   });
 });
 
+describe('withPrevious', () => {
+  const NOW = [row(['A'], 5n), row(['B'], 5n), row(['C'], 5n), { ...row([], 9n), left_out: 'refunded' as const }];
+  const BEFORE = [row(['B'], 1n), row(['C'], 2n), row(['D'], 99n), row(['D', 'E'], 1n), { ...row([], 7n), left_out: 'refunded' as const }];
+
+  it('orders by the period, then by the previous one, then by name, and keeps the figures apart', () => {
+    const { total, groups, other, left_out: leftOut } = summarise(withPrevious(NOW, BEFORE), 3);
+    expect(groups.map(({ value, outcome, previous }) => [value!.name, outcome, previous?.outcome])).toEqual([['C', 5n, 2n], ['B', 5n, 1n], ['A', 5n, undefined]]);
+    // The transaction with both D and E is in it once.
+    expect(other).toEqual({ groups: 2, income: 0n, outcome: 0n, count: 0, previous: { income: 0n, outcome: 100n, count: 2 } });
+    expect(total).toEqual({ income: 0n, outcome: 15n, count: 3, previous: { income: 0n, outcome: 103n, count: 4 } });
+    expect(leftOut).toEqual([{ reason: 'refunded', income: 0n, outcome: 9n, count: 1 }]);
+  });
+});
+
 describe('summarise by two breakdowns', () => {
   const both = (values: string[], within: string[], outcome: bigint): FigureRow => (
     { ...row(values, outcome), within: within.map((name) => ({ id: name, name })) }
```

- [ ] **Step 2: Run it.** `pnpm exec vitest run packages/bank-mcp/src/ledger/figures.test.ts` — expected: FAIL, `withPrevious` is not a function.

- [ ] **Step 3: Implement.**
  - `withPrevious` returns `rows`, then each previous row with `left_out === null` as `{ ...row, ...NO_FIGURES, previous: { income, outcome, count } }` of its own figures.
  - `sum` also adds up `previous`. The field stays absent when no row has one: the existing tests compare groups without it.
  - `largestFirst` splits off `bySize(a, b)` (sum of `income` and `outcome`, then `count`, both descending) and orders by `bySize` of the figures, then `bySize` of `previous ?? NO_FIGURES`, then name and id as now.

- [ ] **Step 4: Run it again.** Same command — expected: PASS, the existing tests included. Then the `Verify:` command of task 1.2.

- [ ] **Step 5: Commit.** `git commit -m "feat(bank-mcp): group the figures of two periods together"`

## Task 2.1: The new fields of the answer

**Files:** Modify `ledger/ledger-store.ts` (after `figures`), `tools/envelope.ts`, `tools/analyze-transactions.ts`. Test `tools/analyze-transactions.test.ts`, `tests/smoke/mock-line-smoke.test.ts` (line 814).

**Interfaces:**
- Consumes: everything produced by tasks 1.1 and 1.2; `LedgerStore.figures`, `LedgerStore.unvalued`, `toPeriod(resolved)`, `toFigures(figures, base)`.
- Produces: `LedgerStore.firstDay(owner: string, query: Pick<TransactionQuery, 'resolved' | 'ids'>): string | null`; `toUnvalued(unvalued: readonly UnvaluedTotal[]): Record<string, unknown>` in `tools/envelope.ts`, cut out of `transactionsResult`, which calls it; the answer of `design.md`, Answer.

- [ ] **Step 1: Write the failing tests.** `alone` takes the new fields off where an existing test is about something else; the first totals test states them exactly.

```diff
diff --git a/packages/bank-mcp/src/tools/analyze-transactions.test.ts b/packages/bank-mcp/src/tools/analyze-transactions.test.ts
index 8a5061c..d3eaa2f 100644
--- a/packages/bank-mcp/src/tools/analyze-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/analyze-transactions.test.ts
@@ -22,15 +22,21 @@ interface Figures {
   net: string;
   count: number;
 }
+type Average = { income: string; outcome: string; net: string; days: number } | null;
+/** The figures of an answer with what stands beside them; a time breakdown has no `previous`. */
+type Compared = Figures & { daily_average: Average; previous?: Figures | null };
+type ComparedDays = { from: string; to: string; timezone: string; unvalued: Answer['unvalued'] };
 type Shared = Figures & { share: { income: string | null; outcome: string | null } };
-type Other = (Shared & { group_count: number }) | null;
-type Group = Shared & { filter: Args | null; groups?: Group[]; other?: Other } & Record<string, unknown>;
+type Other = (Shared & Compared & { group_count: number }) | null;
+type Group = Shared & Compared & { filter: Args | null; groups?: Group[]; other?: Other } & Record<string, unknown>;
 interface Answer {
   base_currency: string;
   unvalued: { count: number; totals: unknown[] };
   period: { from: string | null; to: string | null; timezone: string } | null;
   filter: Args | null;
-  total: Figures;
+  previous_period?: ComparedDays | null;
+  previous_same_span: (ComparedDays & { total: Figures }) | null;
+  total: Compared;
   groups?: Group[];
   other?: Other;
   left_out: Array<Figures & { reason: string }>;
@@ -83,12 +89,14 @@ const codes = async (filter: Args): Promise<string[]> =>
 
 const figures = (income: string, outcome: string, net: string, count: number): Figures => ({ income, outcome, net, count });
 const shared = (sums: Figures, income: string | null, outcome: string | null): Shared => ({ ...sums, share: { income, outcome } });
+/** Figures without their daily average and those of the previous period, which have tests of their own. */
+const alone = <T extends Partial<Compared>>({ daily_average: _average, previous: _previous, ...rest }: T): Omit<T, 'daily_average' | 'previous'> => rest;
 const NOTHING = figures('0.00', '0.00', '0.00', 0);
 
 /** A bank message: sign, amount, currency, date, merchant code and account, as the template below reads them. */
-function pay(chat: string, text: string): void {
+function pay(chat: string, text: string, at = NOW - 1_000_000): void {
   const held = (messages[chat] ??= []);
-  held.push({ id: `${chat}-${held.length}`, createdAtMs: NOW - 1_000_000 + held.length, text: `PAY ${text}`, imported: false });
+  held.push({ id: `${chat}-${held.length}`, createdAtMs: at + held.length, text: `PAY ${text}`, imported: false });
 }
 
 const addSource = (source: string, currency = 'THB', label?: string): unknown => store.addSource(owner, {
@@ -221,7 +229,14 @@ describe('analyze_transactions totals', () => {
       unvalued: { count: 1, totals: [{ currency: 'USD', count: 1, in: '0.00', out: '10.00' }] },
       period: { from: '2026-05-30', to: '2026-06-05', timezone: 'Asia/Bangkok' },
       filter: { date_from: '2026-05-30', date_to: '2026-06-05', counts_in_totals: true },
-      total: TOTAL,
+      previous_period: { from: '2026-05-23', to: '2026-05-29', timezone: 'Asia/Bangkok', unvalued: { count: 0, totals: [] } },
+      // It is the last day of the week, so the span is all of the week before.
+      previous_same_span: {
+        from: '2026-05-23', to: '2026-05-29', timezone: 'Asia/Bangkok', unvalued: { count: 0, totals: [] }, total: figures('0.00', '7.00', '-7.00', 1),
+      },
+      total: {
+        ...TOTAL, daily_average: { income: '147.14', outcome: '24.29', net: '122.86', days: 7 }, previous: figures('0.00', '7.00', '-7.00', 1),
+      },
       left_out: LEFT_OUT,
       sources: [{ provider: 'line', source_id: CARD, ...caughtUp }, { provider: 'line', source_id: BANK, ...caughtUp }],
     });
@@ -299,7 +314,7 @@ describe('analyze_transactions breakdowns', () => {
     const answer = await analyze({ filter: WEEK, group_by: [breakdown] });
     expect(answer).toMatchObject({ total: TOTAL, other: null, left_out: LEFT_OUT });
     const expected = EXPECTED[breakdown]();
-    expect(answer.groups!.map(({ filter: _filter, ...group }) => group)).toEqual(
+    expect(answer.groups!.map(({ filter: _filter, ...group }) => alone(group))).toEqual(
       expected.map(([value, sums]) => ({ [breakdown]: value, ...sums })),
     );
     // After midnight, in the next week, the filters still select the same rows.
@@ -310,7 +325,7 @@ describe('analyze_transactions breakdowns', () => {
 
   it('has groups only for the tags that the filter names', async () => {
     const answer = await analyze({ filter: { ...WEEK, tags: ['ai'] }, group_by: ['tag'] });
-    expect(answer.total).toEqual(figures('0.00', '100.00', '-100.00', 2));
+    expect(answer.total).toMatchObject(figures('0.00', '100.00', '-100.00', 2));
     expect(answer.groups).toMatchObject([{ tag: 'AI', count: 2, filter: { tags: ['AI'] } }]);
     expect((await codes({ ...answer.filter, ...answer.groups![0].filter })).sort()).toEqual(['book', 'lunch']);
   });
@@ -360,10 +375,10 @@ describe('analyze_transactions limit', () => {
     expect(all).toMatchObject({ total, other: null });
     expect(all.groups!.map(({ tag, outcome }) => [tag, outcome])).toEqual([['A', '12.00'], ['B', '6.00'], ['C', '3.00'], [null, '0.50']]);
     const capped = await analyze({ group_by: ['tag'], limit: 1 });
-    expect(capped.total).toEqual(total);
+    expect(capped.total).toEqual(all.total);
     expect(capped.groups).toEqual([all.groups![0], all.groups![3]]);
     // b, c and d, although c has two of the tags; 7 of 15.50 is 45.16 %.
-    expect(capped.other).toEqual({ group_count: 2, ...shared(figures('0.00', '7.00', '-7.00', 3), null, '45.2') });
+    expect(alone(capped.other!)).toEqual({ group_count: 2, ...shared(figures('0.00', '7.00', '-7.00', 3), null, '45.2') });
     expect((await analyze({ group_by: ['tag'], limit: 3 })).other).toBeNull();
   });
 
@@ -494,11 +509,13 @@ describe('analyze_transactions over time', () => {
   it('has the buckets of the period with zeros and no filter when nothing counts', async () => {
     await fill();
     const filter = { ...WEEK, counts_in_totals: false };
-    const zeros = (unit: string, from: string, to: string): Args => ({ [unit]: { from, to }, ...shared(NOTHING, null, null), filter: null });
+    const zeros = (unit: string, from: string, to: string): Args => ({
+      [unit]: { from, to }, ...shared(NOTHING, null, null), filter: null,
+    });
     const weeks = await analyze({ filter, group_by: ['week'] });
     expect(weeks).toMatchObject({ filter: null, total: NOTHING, left_out: LEFT_OUT, other: null });
-    expect(weeks.groups).toEqual([zeros('week', '2026-05-30', '2026-06-05')]);
-    expect((await analyze({ filter, group_by: ['month', 'tag'] })).groups).toEqual([
+    expect(weeks.groups!.map(alone)).toEqual([zeros('week', '2026-05-30', '2026-06-05')]);
+    expect((await analyze({ filter, group_by: ['month', 'tag'] })).groups!.map(alone)).toEqual([
       { ...zeros('month', '2026-05-30', '2026-05-31'), groups: [], other: null },
       { ...zeros('month', '2026-06-01', '2026-06-05'), groups: [], other: null },
     ]);
@@ -578,7 +595,7 @@ describe('analyze_transactions by two breakdowns', () => {
     const months = await analyze({ filter: SPAN, group_by: ['month', 'category'], limit: 1 });
     expect(months.other).toBeNull();
     expect(months.groups!.map(({ groups }) => groups!.map(({ category }) => category))).toEqual([['Work', 'uncategorised'], ['Work', 'uncategorised']]);
-    expect(months.groups!.map(({ other }) => other)).toEqual([
+    expect(months.groups!.map(({ other }) => alone(other!))).toEqual([
       { group_count: 1, ...shared(NOTHING, '0.0', '0.0') },
       { group_count: 1, ...shared(figures('30.00', '150.00', '-120.00', 3), '2.9', '84.7') },
     ]);
@@ -595,6 +612,204 @@ describe('analyze_transactions by two breakdowns', () => {
   });
 });
 
+describe('analyze_transactions beside the previous period', () => {
+  const merchants = async (...names: string[]): Promise<void> => {
+    await ok('manage_categories', { action: 'add_category', name: 'Shops' });
+    for (const name of names) await ok('manage_merchants', { action: 'add_merchant', name, patterns: [name.toLowerCase()], categories: ['Shops'] });
+  };
+  const ZERO = figures('0.00', '0.00', '0.00', 0);
+  const day = (text: string, away: number): string => new Date(Date.parse(text) + away * 86_400_000).toISOString().slice(0, 10);
+
+  /** A finished period and the one before it. */
+  const PERIODS: Array<[string, Args, [string, string], [string, string]]> = [
+    ['week', { period: 'previous_week' }, ['2026-05-23', '2026-05-29'], ['2026-05-16', '2026-05-22']],
+    ['month', { date_from: '2026-03-01', date_to: '2026-03-31' }, ['2026-03-01', '2026-03-31'], ['2026-02-01', '2026-02-28']],
+    ['quarter', { date_from: '2026-01-01', date_to: '2026-03-31' }, ['2026-01-01', '2026-03-31'], ['2025-10-01', '2025-12-31']],
+    ['year', { period: 'previous_year' }, ['2025-01-01', '2025-12-31'], ['2024-01-01', '2024-12-31']],
+    ['range of 10 days', { date_from: '2026-03-05', date_to: '2026-03-14' }, ['2026-03-05', '2026-03-14'], ['2026-02-23', '2026-03-04']],
+  ];
+
+  /** Amounts that are powers of two on the first and the last day of both periods, and one beyond each end. */
+  const fillPeriods = async ([from, to]: [string, string], [before, last]: [string, string]): Promise<void> => {
+    for (const [chat, amount, date, shop] of [
+      [CARD, '-1', day(before, -1), 'a'], [CARD, '-2', before, 'a'], [CARD, '-128', before, 'x'], [BANK, '+64', last, 'a'], [BANK, '-4', last, 'b'],
+      [CARD, '-8', from, 'a'], [BANK, '-16', to, 'c'], [BANK, '-32', day(to, 1), 'c'],
+    ]) pay(chat, `${amount}.00 THB ${date} ${shop}`, Date.parse(date));
+    await merchants('A', 'B', 'C');
+  };
+  /** The value, the outcome and count of the period, and the figures of the previous one. */
+  const lines = (breakdown: string, groups: Group[]): unknown[] => (
+    groups.map((group) => [group[breakdown], group.outcome, group.count, group.previous])
+  );
+
+  it.each(PERIODS)('compares a finished %s with the one before', async (_name, filter, period, previous) => {
+    await fillPeriods(period, previous);
+    const total = { ...figures('0.00', '24.00', '-24.00', 2), previous: figures('64.00', '134.00', '-70.00', 4) };
+    const compared = {
+      period: { from: period[0], to: period[1] },
+      previous_period: { from: previous[0], to: previous[1], timezone: 'Asia/Bangkok', unvalued: { count: 0, totals: [] } },
+      previous_same_span: null, total,
+    };
+    expect(await analyze({ filter })).toMatchObject(compared);
+
+    const one = await analyze({ filter, group_by: ['merchant'] });
+    expect(one).toMatchObject({ ...compared, other: null });
+    // Largest first in this period, then in the previous one; B and the group without a merchant are only in that.
+    const [c, a, b, none] = [
+      ['C', '16.00', 1, ZERO], ['A', '8.00', 1, figures('64.00', '2.00', '62.00', 2)],
+      ['B', '0.00', 0, figures('0.00', '4.00', '-4.00', 1)], [null, '0.00', 0, figures('0.00', '128.00', '-128.00', 1)],
+    ];
+    expect(lines('merchant', one.groups!)).toEqual([c, a, b, none]);
+
+    const capped = await analyze({ filter, group_by: ['merchant'], limit: 1 });
+    expect(lines('merchant', capped.groups!)).toEqual([c, none]);
+    expect(capped.other).toMatchObject({ group_count: 2, ...figures('0.00', '8.00', '-8.00', 1), previous: figures('64.00', '6.00', '58.00', 3) });
+
+    const two = await analyze({ filter, group_by: ['merchant', 'source'], limit: 2 });
+    expect(two.groups!.map(({ groups }) => groups!.map((group) => [(group.source as { source_id: string }).source_id, group.outcome, group.previous]))).toEqual([
+      [[BANK, '16.00', ZERO]],
+      [[CARD, '8.00', figures('0.00', '2.00', '-2.00', 1)], [BANK, '0.00', figures('64.00', '0.00', '64.00', 1)]],
+      [[CARD, '0.00', figures('0.00', '128.00', '-128.00', 1)]],
+    ]);
+    expect(two.other).toMatchObject({ group_count: 1, ...ZERO, previous: figures('0.00', '4.00', '-4.00', 1) });
+    const inner = (await analyze({ filter, group_by: ['merchant', 'source'], limit: 1 })).groups!;
+    expect(inner.map(({ other }) => other)).toMatchObject([null, null]);
+    const sources = await analyze({ filter, group_by: ['source', 'merchant'], limit: 1 });
+    // BANK names C; A and B, both only in the previous period there, are its other.
+    expect(sources.groups![0].other).toMatchObject({ group_count: 2, ...ZERO, previous: figures('64.00', '4.00', '60.00', 2) });
+  });
+
+  it('says nothing about it in a time breakdown', async () => {
+    const [, filter, period, previous] = PERIODS[1];
+    await fillPeriods(period, previous);
+    for (const breakdowns of [['week'], ['month', 'merchant'], ['merchant', 'month']]) {
+      const answer = await analyze({ filter, group_by: breakdowns });
+      expect(answer.total.count).toBe(2);
+      expect(JSON.stringify(answer), breakdowns.join()).not.toMatch(/"previous"|"previous_period"/);
+    }
+    const outer = await analyze({ filter, group_by: ['merchant', 'month'] });
+    // B and the group without a merchant are only in the previous period.
+    expect(outer.groups!.map(({ merchant }) => merchant)).toEqual(['C', 'A']);
+  });
+
+  it('compares nothing with an open end, and nothing before the first day of the calendar', async () => {
+    pay(CARD, '-1.00 THB 2026-06-05 shop');
+    for (const filter of [{}, { date_from: '2026-06-01' }, { date_to: '2026-06-30' }, { date_from: '0000-01-01', date_to: '2026-06-30' }]) {
+      const answer = await analyze({ filter, group_by: ['merchant'] });
+      expect(answer, JSON.stringify(filter)).toMatchObject({
+        previous_period: null, previous_same_span: null, total: { count: 1, previous: null }, groups: [{ previous: null }],
+      });
+    }
+  });
+
+  it('has zeros for both periods when only what does not count is asked for', async () => {
+    await fill();
+    expect(await analyze({ filter: { ...WEEK, counts_in_totals: false }, group_by: ['tag'] })).toMatchObject({
+      previous_period: { from: '2026-05-23' }, previous_same_span: { total: NOTHING }, total: { ...NOTHING, previous: NOTHING }, groups: [], other: null,
+    });
+  });
+
+  it('gives the same first days of the previous period while a period lasts', async () => {
+    const at = (date: string): void => { now = Date.parse(`${date}T05:00:00Z`); };
+    for (const [amount, date] of [
+      ['1', '2026-01-31'], ['2', '2026-02-01'], ['4', '2026-02-28'], ['8', '2026-04-30'], ['16', '2026-05-01'], ['32', '2026-05-10'], ['64', '2026-05-11'],
+      ['128', '2026-06-02'],
+    ]) pay(CARD, `-${amount}.00 THB ${date} shop`);
+    const span = async (filter: Args, breakdowns: string[] = []): Promise<unknown> => {
+      const found = (await analyze({ filter, group_by: breakdowns })).previous_same_span;
+      return found && [found.from, found.to, found.total];
+    };
+    at('2026-06-10');
+    const tenDays = ['2026-05-01', '2026-05-10', figures('0.00', '48.00', '-48.00', 2)];
+    for (const breakdowns of [[], ['merchant'], ['day'], ['month', 'merchant']]) {
+      expect(await span({ period: 'this_month' }, breakdowns), breakdowns.join()).toEqual(tenDays);
+    }
+    expect(await span({ date_from: '2026-06-01', date_to: '2026-06-10' })).toEqual(['2026-05-22', '2026-05-31', ZERO]);
+    for (const filter of [
+      { period: 'previous_month' }, { date_from: '2026-06-11', date_to: '2026-06-20' }, { date_from: '2026-06-01' }, { date_to: '2026-06-30' }, {},
+    ]) {
+      for (const breakdowns of [[], ['month']]) expect(await span(filter, breakdowns), JSON.stringify(filter)).toBeNull();
+    }
+    at('2026-03-31');
+    expect(await span({ period: 'this_month' })).toEqual(['2026-02-01', '2026-02-28', figures('0.00', '6.00', '-6.00', 2)]);
+  });
+
+  it('gives what has no base amount in the previous period and in the same span on its own', async () => {
+    pay(CARD, '-10.00 USD 2026-05-02 book');
+    pay(CARD, '+3.00 USD 2026-05-04 book');
+    pay(CARD, '-500 JPY 2026-05-20 book');
+    pay(CARD, '-1.00 THB 2026-06-05 lunch');
+    const usd = { currency: 'USD', count: 2, in: '3.00', out: '10.00' };
+    const answer = await analyze({ filter: { period: 'this_month' } });
+    expect(answer).toMatchObject({
+      unvalued: { count: 0, totals: [] },
+      previous_period: { from: '2026-05-01', to: '2026-05-31', unvalued: { count: 3, totals: [{ currency: 'JPY', count: 1, in: '0', out: '500' }, usd] } },
+      previous_same_span: { from: '2026-05-01', to: '2026-05-05', unvalued: { count: 2, totals: [usd] }, total: { ...ZERO, count: 2 } },
+      total: { count: 1, previous: { ...ZERO, count: 3 } },
+    });
+  });
+});
+
+describe('analyze_transactions per day', () => {
+  const average = (income: string, outcome: string, net: string, days: number): Average => ({ income, outcome, net, days });
+
+  it('divides by every day of a finished period and by the days passed of another', async () => {
+    pay(CARD, '-100.00 THB 2026-05-23 a');
+    pay(BANK, '+50.00 THB 2026-05-24 b');
+    pay(CARD, '-1.00 THB 2026-06-02 a');
+    const finished = await analyze({ filter: { period: 'previous_week' }, group_by: ['source'], limit: 1 });
+    expect(finished.total.daily_average).toEqual(average('7.14', '14.29', '-7.14', 7));
+    expect(finished.groups![0].daily_average).toEqual(average('0.00', '14.29', '-14.29', 7));
+    expect(finished.other!.daily_average).toEqual(average('7.14', '0.00', '7.14', 7));
+    const lasting = await analyze({ filter: { period: 'this_month' }, group_by: ['source', 'currency'] });
+    const five = average('0.00', '0.20', '-0.20', 5);
+    expect([lasting.total, lasting.groups![0], lasting.groups![0].groups![0]].map((part) => part.daily_average)).toEqual([five, five, five]);
+    const ahead = await analyze({ filter: { date_from: '2026-06-06', date_to: '2026-06-07' } });
+    expect(ahead).toMatchObject({ previous_period: { from: '2026-06-04', to: '2026-06-05' }, total: { daily_average: null } });
+  });
+
+  it('divides a bucket, and what is inside it, by its own days passed', async () => {
+    pay(CARD, '-10.00 THB 2026-05-30 a');
+    pay(CARD, '-30.00 THB 2026-06-05 a');
+    const filter = { date_from: '2026-05-28', date_to: '2026-07-31' };
+    const [may, june] = [average('0.00', '2.50', '-2.50', 4), average('0.00', '6.00', '-6.00', 5)];
+    const months = await analyze({ filter, group_by: ['month', 'currency'], limit: 1 });
+    expect(months.total.daily_average).toEqual(average('0.00', '4.44', '-4.44', 9));
+    expect(months.groups!.map((group) => group.daily_average)).toEqual([may, june, null]);
+    expect(months.groups!.map(({ groups }) => groups![0].daily_average)).toEqual([may, june, null]);
+    const [thb] = (await analyze({ filter, group_by: ['currency', 'month'] })).groups!;
+    expect([thb, ...thb.groups!].map((group) => group.daily_average)).toEqual([months.total.daily_average, may, june, null]);
+  });
+
+  it('starts an open period with the first transaction that counts', async () => {
+    expect((await analyze()).total.daily_average).toBeNull();
+    pay(CARD, '-3.00 THB 2026-07-01 later');
+    expect((await analyze()).total.daily_average).toBeNull();
+    // 00:30 on 27 May in Bangkok.
+    pay(CARD, '-7.00 THB 2026-05-26T17:30:00Z first');
+    pay(CARD, '-10.00 THB 2026-06-01 second');
+    const open = await analyze({ group_by: ['month'] });
+    expect(open.total.daily_average).toEqual(average('0.00', '2.00', '-2.00', 10));
+    expect(open.groups!.map(({ daily_average: own }) => own)).toEqual([average('0.00', '1.40', '-1.40', 5), average('0.00', '2.00', '-2.00', 5), null]);
+    expect((await analyze({ filter: { date_to: '2026-05-30' } })).total.daily_average).toEqual(average('0.00', '1.75', '-1.75', 4));
+    expect((await analyze({ filter: { date_from: '2026-05-31' } })).total.daily_average!.days).toBe(6);
+    // What does not count starts no period, and a day without an instant does.
+    const { transactions } = await ok<Listed>('list_transactions');
+    const first = transactions.find((row) => row.merchant_code === 'first')!;
+    await ok('classify_transactions', { answers: [{ transaction_id: first.id, refunded: true }] });
+    expect((await analyze()).total.daily_average!.days).toBe(5);
+  });
+
+  it('rounds to a base currency without decimals', async () => {
+    owner = 'u-bob';
+    addSource(CARD, 'JPY');
+    pay(CARD, '-5 JPY 2026-06-01 a');
+    pay(CARD, '+2 JPY 2026-06-02 a');
+    const { total } = await analyze({ filter: { date_from: '2026-06-01', date_to: '2026-06-02' } });
+    expect(total.daily_average).toEqual(average('1', '3', '-2', 2));
+  });
+});
+
 describe('analyze_transactions size of an answer', () => {
   const TOO_MANY = 'This would give more than 1000 groups. What helps: ';
 
@@ -659,7 +874,7 @@ describe('analyze_transactions answers', () => {
     messages[CARD] = [{ ...messages[CARD][0], text: 'PAY -5 JPY 2026-06-05 lunch FROM x1' }];
     for (const breakdown of ['category', 'account', 'card', 'merchant', 'tag']) {
       const { base_currency: base, total, groups } = await analyze({ group_by: [breakdown] });
-      expect([base, total], breakdown).toEqual(['JPY', figures('0', '5', '-5', 1)]);
+      expect([base, alone(total)], breakdown).toEqual(['JPY', figures('0', '5', '-5', 1)]);
       expect(groups, breakdown).toMatchObject([{ [breakdown]: breakdown === 'category' ? 'uncategorised' : null, count: 1 }]);
     }
     fetches = 0;
@@ -710,6 +925,7 @@ describe('analyze_transactions answers', () => {
     const description = (name: string): string => tools.find((tool) => tool.name === name)!.description!;
     expect(description('analyze_transactions')).toContain('list_transactions shows the rows');
     expect(description('analyze_transactions')).toContain('The bucket before is the comparison');
+    for (const field of ['previous_period', 'previous_same_span', 'daily_average']) expect(description('analyze_transactions')).toContain(field);
     expect(description('list_transactions')).toContain('analyze_transactions answers every question about how much');
     for (const name of ['analyze_transactions', 'list_transactions']) expect(description(name)).toContain('Never add amounts up');
   });
```

```diff
diff --git a/tests/smoke/mock-line-smoke.test.ts b/tests/smoke/mock-line-smoke.test.ts
index 9fcc1b4..f85d566 100644
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -811,7 +811,7 @@ describe.sequential('mock-backed LINE smoke', () => {
       const figures = await call<{ filter: Record<string, unknown>; total: Figure; groups: Array<{ category: string; count: number; filter: Record<string, unknown> }> }>(
         'analyze_transactions', { filter: span, group_by: ['category'] },
       );
-      expect(figures.total).toEqual(last.summary.total);
+      expect(figures.total).toMatchObject(last.summary.total);
       expect(figures.groups).toMatchObject(last.summary.groups);
       const food = figures.groups.find(({ category }) => category === 'Food')!;
       expect((await list({ ...figures.filter, ...food.filter })).transactions.map(({ id }) => id).sort())
```

- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/bank-mcp/src/tools/analyze-transactions.test.ts` — expected: FAIL in the new describes and in the first totals test, where the new fields are missing.

- [ ] **Step 3: Implement `firstDay`.** The smallest `t.date` of rows without an instant and the smallest `t.occurred_at`, over `matching(...)` and `COUNTS_IN_TOTALS`; the instant becomes a day by `dayFinder()`, not by the clock, so it equals the first bucket:

```ts
  /** The day of the first transaction that a query matches and that counts in totals, `null` without one. */
  firstDay(owner: string, { resolved, ids }: Pick<TransactionQuery, 'resolved' | 'ids'>): string | null {
    const { conditions, params } = this.matching(owner, resolved, ids);
    const { day, instant } = this.database.prepare(`
      SELECT MIN(CASE WHEN t.occurred_at IS NULL THEN t.date END) AS day, MIN(t.occurred_at) AS instant
      FROM ledger_transactions t
      JOIN ledger_sources s ON s.id = t.source
      ${ACCOUNT_JOIN}
      WHERE ${[...conditions, COUNTS_IN_TOTALS].join(' AND ')}
    `).get(params) as { day: string | null; instant: number | null };
    if (instant === null) return day;
    const instantDay = dayFinder()(resolved.timezone, instant);
    return day !== null && day < instantDay ? day : instantDay;
  }
```

- [ ] **Step 4: Implement the answer** in `tools/analyze-transactions.ts`:
  - `previous = previousPeriod(period)` and `span = sameSpan(period, previous, today)`, both from the resolved filter. With a time bucket the span stays and the previous period is not read.
  - Another period is read with `{ ...resolved, period }`. Without a time bucket and with a previous period, `store.figures` of both go through `withPrevious` before `intoBuckets`.
  - `previous_period` is `{ ...toPeriod(during), unvalued }`, `previous_same_span` the same with `total`: `toFigures(summarise(store.figures(owner, { resolved: during }, []), GROUPS_DEFAULT).total, base)`. They stand after `filter`.
  - Every figure of `total`, groups and `other` is `toFigures` with `daily_average`, and with `previous` unless there is a time bucket: `null` when nothing is compared, else the figures or `NO_FIGURES`. `share` still measures against `total` of the period.
  - Days of the whole period: `daysPassed({ from: period.from ?? store.firstDay(owner, { resolved }), to: period.to }, today)`. `toGroups` hands down the days beside the filter of the group around: a bucket replaces them by `daysPassed(value.days, today)`, any other group and `other` use those from outside.
  - `daily_average` is `null` without days, else `income`, `outcome` and `net` through `perDay` — `net` from the exact `income - outcome` — and `days`.
  - Split the functions so that each stays at a complexity of at most 15.
  - Add to `DESCRIPTION`, after "The bucket before is the comparison. ":

```ts
  'Without a time bucket previous, in total, every group and other, has the figures of the period before, whose days and own unvalued are in previous_period: ' +
  'the month, quarter or year before, otherwise the same number of days before; null when the period has an open end. ' +
  'Compare an unfinished period with previous_same_span instead, the total of the first days of the period before, as many as have passed in this one; null for any other period. ' +
  'daily_average is the figure per calendar day passed, today included, over its days; never divide yourself. ' +
```

- [ ] **Step 5: Run them again.** Same command — expected: PASS. Then the `Verify:` command of task 2.1.

- [ ] **Step 6: Commit.** `git commit -m "feat(bank-mcp): compare a period with the previous one and per day"`

## Task 3.1: Documents

**Files:** Modify `packages/bank-mcp/docs/guide/tools/analyze_transactions.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`.

- [ ] **Step 1: Apply the texts.**

```diff
diff --git a/packages/bank-mcp/docs/guide/tools/analyze_transactions.md b/packages/bank-mcp/docs/guide/tools/analyze_transactions.md
index b3d403b..7e0e5b9 100644
--- a/packages/bank-mcp/docs/guide/tools/analyze_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/analyze_transactions.md
@@ -1,6 +1,6 @@
 # analyze_transactions
 
-**When to use:** For every question about how much: what was spent this month, on what, with which card, at which merchant, on a trip. It totals the stored transactions that a filter matches and breaks them down by one thing or by two, also over time. It fetches new messages of the queried sources from LINE first, and returns figures only. Never add amounts up yourself.
+**When to use:** For every question about how much: what was spent this month, on what, with which card, at which merchant, on a trip. It totals the stored transactions that a filter matches and breaks them down by one thing or by two, also over time, beside the figures of the period before and per day. It fetches new messages of the queried sources from LINE first, and returns figures only. Never add, subtract or divide amounts yourself to get a figure that the answer has.
 
 **Prerequisites:** The same as `list_transactions`: a source and templates for its chat. Before the first source it answers `setup_required`.
 
@@ -26,19 +26,34 @@ All are optional. Without any, the answer totals every transaction but the marke
   "unvalued": { "count": 1, "totals": [{ "currency": "VND", "count": 1, "in": "0", "out": "1200000" }] },
   "period": { "from": "2026-06-01", "to": "2026-06-30", "timezone": "Asia/Bangkok" },
   "filter": { "date_from": "2026-06-01", "date_to": "2026-06-30", "counts_in_totals": true },
-  "total": { "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40 },
+  "previous_period": { "from": "2026-05-01", "to": "2026-05-31", "timezone": "Asia/Bangkok", "unvalued": { "count": 0, "totals": [] } },
+  "previous_same_span": {
+    "from": "2026-05-01", "to": "2026-05-05", "timezone": "Asia/Bangkok", "unvalued": { "count": 0, "totals": [] },
+    "total": { "income": "52000.00", "outcome": "9500.00", "net": "42500.00", "count": 44 }
+  },
+  "total": {
+    "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40,
+    "daily_average": { "income": "10400.00", "outcome": "1600.00", "net": "8800.00", "days": 5 },
+    "previous": { "income": "52000.00", "outcome": "41000.00", "net": "11000.00", "count": 210 }
+  },
   "groups": [
     {
       "merchant": "7-Eleven", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
+      "daily_average": { "income": "0.00", "outcome": "1000.00", "net": "-1000.00", "days": 5 },
+      "previous": { "income": "0.00", "outcome": "21000.00", "net": "-21000.00", "count": 120 },
       "share": { "income": "0.0", "outcome": "62.5" }, "filter": { "merchants": ["7-Eleven"] }
     },
     {
       "merchant": null, "income": "52000.00", "outcome": "1000.00", "net": "51000.00", "count": 5,
+      "daily_average": { "income": "10400.00", "outcome": "200.00", "net": "10200.00", "days": 5 },
+      "previous": { "income": "52000.00", "outcome": "11000.00", "net": "41000.00", "count": 40 },
       "share": { "income": "100.0", "outcome": "12.5" }, "filter": { "has_merchant": false }
     }
   ],
   "other": {
     "group_count": 3, "income": "0.00", "outcome": "2000.00", "net": "-2000.00", "count": 10,
+    "daily_average": { "income": "0.00", "outcome": "400.00", "net": "-400.00", "days": 5 },
+    "previous": { "income": "0.00", "outcome": "9000.00", "net": "-9000.00", "count": 50 },
     "share": { "income": "0.0", "outcome": "25.0" }
   },
   "left_out": [{ "reason": "internal_transfer", "income": "0.00", "outcome": "15000.00", "net": "-15000.00", "count": 2 }],
@@ -57,6 +72,25 @@ All are optional. Without any, the answer totals every transaction but the marke
 - A transaction without a base amount is in its `count` and in no amount. `unvalued` has those amounts, the left-out ones included.
 - `period`, `sources` and `incomplete` are those of `list_transactions`.
 
+## Beside the period before
+
+Without a time bucket, `previous` in `total`, in every group at both levels and in `other` has the figures of the period before, for the same filter. `previous_period` states its days and has its own `unvalued`: report that too when you compare.
+
+- A calendar month, quarter or year is compared with the one before it, any other period with the same number of days just before it: a day with the day before, a week from Saturday to Friday with the week before.
+- A period with an open end is not compared: `previous_period` and every `previous` are `null`. In a time breakdown they are absent, because the bucket before is the comparison.
+- A group that has transactions only in the period before is there too, with zeros for this one: a category that fell to nothing. Groups are ordered, and chosen for `limit`, by this period first and then by the one before. `other` has the same groups in both.
+- **A period that has not ended** is compared with `previous_same_span`: the total of the first days of the period before, as many as have passed in this one, today included, and never more than that period has. On the 10th it is the first 10 days of the month before, and on 31 March all of February. It states its days, has its own `unvalued`, and comes with and without a time bucket. It is `null` for a period that has ended, has not begun or has an open end. `previous` is the whole period before, so say so when you report it beside a month that is still running.
+
+To see the rows behind a figure of the period before, take the filter for this period, see [Rows behind a figure](#rows-behind-a-figure), and put `from` and `to` of `previous_period` or `previous_same_span` into its `date_from` and `date_to`.
+
+## Per day
+
+`daily_average` in `total`, in every group and in `other` is the figure divided by `days`: the calendar days of the period up to today, today included, whether or not they have transactions. It is rounded to the base currency, so the averages of groups need not add up to that of `total`.
+
+- A time bucket, and every group inside it, has the days of that bucket.
+- Without `date_from` the days start with the first transaction that counts.
+- It is `null` when no day has passed, or when there is no first transaction to start from.
+
 ## Over time
 
 A time bucket answers "how did it develop": the category Car&Bike by month is one call, everything tagged "AI" by quarter another.
@@ -69,6 +103,7 @@ A time bucket answers "how did it develop": the category Car&Bike by month is on
 ```json
 {
   "month": { "from": "2026-05-01", "to": "2026-05-31" }, "income": "0.00", "outcome": "2400.00", "net": "-2400.00", "count": 3,
+  "daily_average": { "income": "0.00", "outcome": "77.42", "net": "-77.42", "days": 31 },
   "share": { "income": null, "outcome": "30.0" }, "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31" }
 }
 ```
@@ -85,16 +120,19 @@ With two, the first one is outside: each of its groups has `groups` and `other`
 ```json
 {
   "month": { "from": "2026-05-01", "to": "2026-05-31" }, "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40,
+  "daily_average": { "income": "1677.42", "outcome": "258.06", "net": "1419.35", "days": 31 },
   "share": { "income": "50.0", "outcome": "40.0" }, "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31" },
   "groups": [
     {
       "category": "Food", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
+      "daily_average": { "income": "0.00", "outcome": "161.29", "net": "-161.29", "days": 31 },
       "share": { "income": "0.0", "outcome": "25.0" },
       "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31", "categories": ["Food"] }
     }
   ],
   "other": {
     "group_count": 3, "income": "52000.00", "outcome": "3000.00", "net": "49000.00", "count": 15,
+    "daily_average": { "income": "1677.42", "outcome": "96.77", "net": "1580.65", "days": 31 },
     "share": { "income": "50.0", "outcome": "15.0" }
   }
 }
diff --git a/README.md b/README.md
index 8c9de62..9c2a20a 100644
--- a/README.md
+++ b/README.md
@@ -43,7 +43,7 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
 | `manage_categories` | Add, list, rename and delete the owner's categories and tags, named by their names; the category `internal transfer` is built in |
 | `manage_merchants` | Add, list, update and delete the owner's merchants: patterns for the merchant codes of bank messages and the categories they stand for. Every write is applied at once to all open transactions |
 | `list_transactions` | List the ledger's stored transactions by period, source, account, card, merchant, category, tag, state, currency, direction, amount, change date and more, in pages, without marked duplicates unless asked for; a summary by category over everything the query matches, the change log and the bank message text only on request |
-| `analyze_transactions` | Total the ledger's transactions by the same filter: income, outcome, net and count in the base currency, with up to two breakdowns by category, source, account, card, merchant, currency, tag, day, week, month, quarter or year, the share of each group, and the filter that lists the rows behind it |
+| `analyze_transactions` | Total the ledger's transactions by the same filter: income, outcome, net and count in the base currency, with up to two breakdowns by category, source, account, card, merchant, currency, tag, day, week, month, quarter or year, the share of each group, the figures of the period before, the average per day, and the filter that lists the rows behind it |
 | `classify_transactions` | Store the owner's answers: the category of each transaction, `internal transfer` included, or a full refund. An answered transaction is `checked`, and only another answer changes its category or mark. One call also accepts the automatic categories of all pages the owner saw, and accepts or rejects any number of proposed corrections. It marks a transaction as a duplicate of another one, or unmarks it. Also puts tags on transactions or takes them off, by id or for everything a filter matches |
 
 > **Removed:** `get_transactions` and `summarize_transactions` are gone without an alias; use the expense ledger (`list_transactions`). Figures come from `analyze_transactions`. `manage_categories` keeps its name but has a new contract: categories belong to one LINE account and hold no regex. Categories saved with the old one stay in `bank/bank.db`, unread.
@@ -65,7 +65,7 @@ ledger feature:
 5. `list_transactions` — returns the stored transactions, all or by a `filter`, in pages (`next_cursor`). It names
    possible duplicates, and `include_changes` shows how a row changed after the bank message or a template did.
    `include_summary` adds income, outcome, net and count by category over the whole filter, and names what was left out.
-   `analyze_transactions` takes the same `filter` and answers how much: totals and up to two breakdowns, also over time, without rows.
+   `analyze_transactions` takes the same `filter` and answers how much: totals and up to two breakdowns, also over time, beside the period before and per day, without rows.
 6. `manage_accounts` (`add_account`, `add_card`) — optional: name the accounts of a chat and the cards under them by the
    identifier their messages carry. Transactions stored before and after are then listed under them, and the filter
    takes `accounts` and `cards`.
diff --git a/docs/ARCHITECTURE.md b/docs/ARCHITECTURE.md
index 9af422b..d2dd09d 100644
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -70,7 +70,7 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
   - `manage_categories` — `add_category` / `list_categories` / `rename_category` / `delete_category` over the owner's categories and `add_tag` / `list_tags` / `rename_tag` / `delete_tag` over the owner's tags, all named by their names and never by an id.
   - `manage_merchants` — `add_merchant` / `list_merchants` / `update_merchant` / `delete_merchant` over the owner's merchants, named by their names. Each write classifies the owner's open transactions again in the same transaction and answers with the numbers changed, per new state.
   - `list_transactions` — refreshes the sources the query covers, then returns one page of stored rows by the shared filter set, with the unvalued remainder and, on request, a summary by category over everything the query matches. Its input schema is loose, so an argument outside `filter` is refused instead of dropped.
-  - `analyze_transactions` — refreshes the sources the query covers, then returns figures only: totals and up to two breakdowns, at most one of them a time bucket, over everything the shared filter set matches, each group with its share and the filter fields that list its rows. It has the loose input schema of `list_transactions` and shares its answer parts (`tools/query.ts`).
+  - `analyze_transactions` — refreshes the sources the query covers, then returns figures only: totals and up to two breakdowns, at most one of them a time bucket, over everything the shared filter set matches, each group with its share, its daily average, its figures in the previous period and the filter fields that list its rows, and beside them the total of the same span of the previous period while a period lasts. It has the loose input schema of `list_transactions` and shares its answer parts (`tools/query.ts`).
   - An `ack_token` (`ledger/acknowledge.ts`) comes with each page of a review or open list in ingest order. It is not stored: it holds the filter with its resolved days, the first and last `seq`, a fingerprint of the page's `auto` rows and a check value over these and the owner. `LedgerStore.classify` selects the rows again with `listTransactions` and refuses the whole call with `conflict` when a fingerprint differs.
   - `classify_transactions` — stores the owner's `answers` (a category, the refunded mark or both per transaction; a reversal by its id alone), its `tags` (added or removed, by ids or by a filter), its `acknowledge` (the `ack_token` of pages the owner saw, whose `auto` rows become checked), its `corrections` (accept or reject, by the id of the proposal) and its `duplicates` (a transaction marked as a duplicate of another one, or unmarked), all or none, and answers with the numbers checked, changed and still open, also on the acknowledged pages, those matched and changed per entry of `tags`, those accepted and rejected, those marked and unmarked, and the classification revision. It fetches nothing.
 - **`tools/envelope.ts`** — `okResult` / `errorResult` / `runTool`: one place builds `structuredContent` plus the identical text JSON, maps a `LedgerError` to its contract code, and answers any other exception as a fixed `internal_error` (original written to stderr). `transactionsResult` puts `base_currency` and `unvalued` in front of the fields of every answer that returns or totals transactions.
@@ -88,7 +88,7 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
   - **Duplicate marks** — `duplicates.ts` (the shape and checks of `duplicates`) and `LedgerStore`: `ledger_transactions.duplicate_of` holds the transaction that the owner says a row is a duplicate of. `LedgerStore.classify` plans the entries (`planMarks`) by their joint result: no marked transaction may be the duplicate of a marked one, so a chain or a circle cannot arise, and a call that would make one is `conflict`. A mark changes neither state nor category, writes the trace and not the change log, and raises the classification revision. A row marked in a call is not checked by a token of that call. Nothing sets a mark automatically, and `duplicate_group` (Compare) stays as it is.
   - **Tags** — `tags.ts` (the shape and checks of `tags`) and `LedgerStore`: the tables `ledger_tags` and `ledger_transaction_tags` (schema step 11), so that a rename changes no transaction. `LedgerStore.classify` plans every entry on the state before the call: `matchingIds` resolves a filter with the same `resolveFilter` and `matching` as the list, without its pages, and then the entries are applied in their order. A changed tag raises the classification revision and writes neither the trace nor the change log. A transaction carries at most `TAGS_MAX` (20) tags, counted after the whole call.
   - **Filter set and lists** — `filter.ts` declares the filter set and checks a filter argument, `period.ts` cuts the presets in the owner's timezone (weeks run Saturday to Friday), `filter-sql.ts` holds the SQL conditions, among them the one definition of "open", "needs review" (which includes what a re-request found and every pending correction) and `counts_in_totals`. `filterConditions` hides marked duplicates unless the filter has `marked_duplicate`, the query names ids, or `needs_review: true` finds one with a pending correction; the counts of `ledger_status` use the same conditions (`OPEN_UNMARKED`), so each equals its list. `LedgerStore.resolveFilter` answers every unknown name with `not_found`. `cursor.ts` makes the opaque cursor of every list: the position after the last row plus a fingerprint of the query, nothing stored. Tagging and figures reuse the same filter set. `has_account`, `has_card`, `has_merchant` and `has_tag` select what has no name to filter by, so that every group of a breakdown can be listed.
-  - **Figures** — `LedgerStore.figures` is the one calculation of income, outcome and count over the rows that a resolved filter matches, for the rows that count in totals per set of values of each breakdown (`BREAKDOWN_VALUES`, `DAY_VALUE` and `tagValues` in `filter-sql.ts`), and per reason (`LEFT_OUT_REASON`) for the others. A row is in one set, also with several tags, so `summarise` in `figures.ts` can put it in the group of each tag and still count it once in `other` and `total`; it also orders the groups, names as many as the limit allows, and puts the groups of a second breakdown inside those of the first. A time breakdown reads days: `dayFinder` in `dates.ts`, registered as an SQL function, gives the day on which the period filter puts an instant, and `intoBuckets` in `buckets.ts` puts the days into the buckets of the period. Sums are exact integers in minor units of the base currency. `list_transactions` (`include_summary`, by category) reads the figures in the same synchronous step as the page; `analyze_transactions` is the other caller.
+  - **Figures** — `LedgerStore.figures` is the one calculation of income, outcome and count over the rows that a resolved filter matches, for the rows that count in totals per set of values of each breakdown (`BREAKDOWN_VALUES`, `DAY_VALUE` and `tagValues` in `filter-sql.ts`), and per reason (`LEFT_OUT_REASON`) for the others. A row is in one set, also with several tags, so `summarise` in `figures.ts` can put it in the group of each tag and still count it once in `other` and `total`; it also orders the groups, names as many as the limit allows, and puts the groups of a second breakdown inside those of the first. A time breakdown reads days: `dayFinder` in `dates.ts`, registered as an SQL function, gives the day on which the period filter puts an instant, and `intoBuckets` in `buckets.ts` puts the days into the buckets of the period. `comparison.ts` works out the previous period, the same span of it and the days passed, all from the one `today` of the resolved filter; the tool reads the same filter again with these days, and `withPrevious` adds the rows of the previous period to those of the period, so both are grouped once and together. `LedgerStore.firstDay` gives an open period its first day for the daily average. Sums are exact integers in minor units of the base currency. `list_transactions` (`include_summary`, by category) reads the figures in the same synchronous step as the page; `analyze_transactions` is the other caller.
 - **`tools/actions.ts`** — what the four tools with an `action` argument share: `field` (an argument shown with its type and checked in the handler), `parseAction` and `refuseUnusedFields`.
 - **`tools/query.ts`** — what `list_transactions` and `analyze_transactions` share: the check of argument names, the figures as text, the period, `sources` and `incomplete`.
 - **`tools/paging.ts`, `tools/raw-text.ts`** — the paging arguments, the source page shared by `ledger_status` and `manage_accounts` and the account, card, category, tag and merchant pages (`planListPage`); the one rule that shortens raw message text (500 characters) in bank tool answers; `list_transactions`, `manage_templates` and `sample_messages` use it.
diff --git a/packages/bank-mcp/docs/guide/overview.md b/packages/bank-mcp/docs/guide/overview.md
index 8221780..8b46580 100644
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -8,7 +8,7 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
 |----------|--------------|
 | Set up the expense ledger | `ledger_status` (expect `setup_required`) → `sample_messages` → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `manage_templates` for the chat, whose effect shows what each template reads → `ledger_status` |
 | List stored transactions | `list_transactions` with a `filter`, then the same call with `cursor` until `next_cursor` is `null` |
-| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one or two breakdowns, such as `["month", "category"]` → report `groups` and `total` with `unvalued` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
+| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one or two breakdowns, such as `["month", "category"]` → report `groups` and `total` with `unvalued`, beside `previous`, or `previous_same_span` while the period lasts, and `daily_average` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
 | Close a gap in history | `manage_accounts` (`request_range`) → `list_transactions` with `needs_review` |
 | Keep accounts and cards | `list_transactions` (read `account_identifier`) → `manage_accounts` (`add_account`, then `add_card`) → `list_transactions` with `accounts` or `cards` in `filter` |
 | Keep categories | `manage_categories` (`list_categories`, then `add_category`) → `list_transactions` with `categories` in `filter` |
@@ -28,7 +28,7 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
 - **A duplicate is marked, never deleted:** `possible_duplicates` of a row is only a hint. When the owner says that two rows are one payment, `duplicates` of `classify_transactions` marks the copy: it is hidden from lists, counts in no figure and needs no review, until it is unmarked. Any row can be marked, such as the copies of an export that was imported with a wrong timezone.
 - **Tags are free labels:** `manage_categories` keeps them, and one entry of `tags` in `classify_transactions` puts them on every transaction that a filter matches, or on given ids. They fit any state and change neither state nor totals. The server never sets one by itself.
 - **A cancelled charge is two transactions:** a template with `reversal: true` marks the bank's cancellation message, which its `transaction_id` alone then checks. The cancelled charge itself is marked by the owner, with `refunded: true`.
-- **Two tools for transactions:** `analyze_transactions` answers how much: totals and up to two breakdowns for any filter, also by day, week, month, quarter or year. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
+- **Two tools for transactions:** `analyze_transactions` answers how much: totals and up to two breakdowns for any filter, also by day, week, month, quarter or year, with the figures of the period before and the average per day. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
 - **`ledger_status`, `list_transactions` and `analyze_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Add the chat as a source before its templates: without the source the effect of a template write checks no message. After a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` or `analyze_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
 - **Templates persist per chat:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and used by `ledger_status`, `list_transactions` and `analyze_transactions` in all future sessions. No need to re-derive patterns each session.
 - **Templates are shared, not per-account:** on one data root every account sees the same saved templates — the intentional trusted-tenant model.
diff --git a/packages/server/docs/guide/overview.md b/packages/server/docs/guide/overview.md
index 78ab471..6ebd1d6 100644
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -9,7 +9,7 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
 | Set up the expense ledger | `ledger_status` (expect `setup_required`) → `sample_messages` → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `manage_templates` for the chat, whose effect shows what each template reads → `ledger_status` |
 | List stored transactions | `list_transactions` with a `filter`, then the same call with `cursor` until `next_cursor` is `null` |
 | Browse chats & messages | `list_chats` → `get_messages` → `get_image` (optional) |
-| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one or two breakdowns, such as `["month", "category"]` → report `groups` and `total` with `unvalued` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
+| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one or two breakdowns, such as `["month", "category"]` → report `groups` and `total` with `unvalued`, beside `previous`, or `previous_same_span` while the period lasts, and `daily_average` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
 | Close a gap in history | `manage_accounts` (`request_range`) → `list_transactions` with `needs_review` |
 | Keep accounts and cards | `list_transactions` (read `account_identifier`) → `manage_accounts` (`add_account`, then `add_card`) → `list_transactions` with `accounts` or `cards` in `filter` |
 | Keep categories | `manage_categories` (`list_categories`, then `add_category`) → `list_transactions` with `categories` in `filter` |
@@ -30,7 +30,7 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
 - **A duplicate is marked, never deleted:** `possible_duplicates` of a row is only a hint. When the owner says that two rows are one payment, `duplicates` of `classify_transactions` marks the copy: it is hidden from lists, counts in no figure and needs no review, until it is unmarked. Any row can be marked, such as the copies of an export that was imported with a wrong timezone.
 - **Tags are free labels:** `manage_categories` keeps them, and one entry of `tags` in `classify_transactions` puts them on every transaction that a filter matches, or on given ids. They fit any state and change neither state nor totals. The server never sets one by itself.
 - **A cancelled charge is two transactions:** a template with `reversal: true` marks the bank's cancellation message, which its `transaction_id` alone then checks. The cancelled charge itself is marked by the owner, with `refunded: true`.
-- **Two tools for transactions:** `analyze_transactions` answers how much: totals and up to two breakdowns for any filter, also by day, week, month, quarter or year. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
+- **Two tools for transactions:** `analyze_transactions` answers how much: totals and up to two breakdowns for any filter, also by day, week, month, quarter or year, with the figures of the period before and the average per day. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
 - **`ledger_status`, `list_transactions` and `analyze_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Add the chat as a source before its templates: without the source the effect of a template write checks no message. After a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` or `analyze_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
 - **Message cache:** Every message fetched is stored in a local SQLite database under the server's data folder. The cache persists history beyond LINE's ~2-week API window — `since` dates from months ago work without special configuration.
 - **Templates persist:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and used by `ledger_status`, `list_transactions` and `analyze_transactions` in all future sessions. No need to re-derive patterns each session.
```

- [ ] **Step 2: Check.** The `Verify:` command of task 3.1 — expected: PASS and every `grep` finds its text.

- [ ] **Step 3: Commit.** `git commit -m "docs: describe the previous period and the daily average"`

## Task 3.2: Gate

- [ ] **Step 1:** Commit everything, run `./verify task-end` on the clean checkout (timeout at least 320 s) — expected: every check passes.
- [ ] **Step 2:** Write `handoff.md` from `openspec/templates/handoff.md` with the results, the change size (`git diff --shortstat origin/main -- . ':!openspec/changes'`; the prototype had 578 insertions and 73 deletions in 17 files, against an estimate of about 800 lines in 10 files) and the changed existing assertions.
- [ ] **Step 3:** Commit it, run the gate again, then push.
