Planning: detailed

# Break figures down over time and by two dimensions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `analyze_transactions` takes five time buckets and up to two breakdowns in one call.

**Architecture:** The one figures query groups by the values of both breakdowns; a time breakdown reads the day of each row through an SQL function over `startOfDay`. `intoBuckets` puts the days into the buckets of the period, and `summarise` builds one or two levels of groups. The tool counts the groups, refuses more than 1,000 and writes the nested answer.

**Tech Stack:** TypeScript (CommonJS), better-sqlite3, zod, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `design.md` in this folder; decisions and constraints in `brainstorm.md`.

## Global Constraints

- All paths below are under `packages/bank-mcp/src` unless they start with `packages/`, `docs/`, `openspec/` or are `README.md`.
- At most two breakdowns, at most one time bucket, 1,000 groups over both levels (`other` not counted), `limit` 1 to 100, default 20.
- Weeks run from Saturday to Friday. Days are days in the owner's timezone, placed as the period filter places them.
- The answers to the seven single breakdowns and of `include_summary` stay as they are. `list-transactions.test.ts` and `contracts.test.ts` are not changed; in `figures.test.ts` and `dates.test.ts` tests are only added.
- A function has a cognitive complexity of at most 15 (`pnpm run complexity <path>`); no limit in `biome.json` goes up.
- Sums are `bigint` in minor units. Commits follow Conventional Commits, lines of at most 100 characters.
- When a test named in the last criterion of the issue fails, run its file alone first; do not weaken it.

## Order and intermediate states

1. After task 1.1 `dayFinder` exists and nothing uses it.
2. After task 1.2 `figures` and `summarise` can do two levels; the tool still takes one breakdown and answers as before. `BREAKDOWNS` has no time buckets yet, since the table `SELECT` of the tool must cover every breakdown.
3. Task 2.1 adds the time buckets to `BREAKDOWNS` and to the tool in one step, so every state builds.
4. Task 3.1 changes documents only, 3.2 runs the gate.

The code below was run as a prototype at each of these states.

## Review Focus

Checked; each has its test in the task named.

- A preset that has not ended (`this_month` on the 5th): the buckets reach to its end, with zeros (2.1, "has the whole period of a preset").
- The owner changes the timezone between two calls: days follow at once, no start of the old zone is reused (2.1, "follows a changed timezone").
- A clock change that repeats an hour of the day before: the bucket agrees with its filter (1.1, `America/St_Johns`).
- `date_from: 0001-01-01` to `9999-12-31` by day: refused at once (2.1, "gives 1000 groups and refuses more").
- A transaction with two tags inside a second breakdown: in both tags, once in `total` (2.1, `tag` by `card`).

---

## Task 1.1: The day of an instant

**Files:** Modify `ledger/dates.ts` (after `startOfDay`), `ledger/period.ts`. Test `ledger/dates.test.ts`.

**Interfaces:**
- Consumes: `startOfDay(timezone, utcMidnightMs)`, `dayMs`, `dayText` of `ledger/dates.ts`.
- Produces: `dayFinder(): (timezone: string, instantMs: number) => string`, `weekStart(day: number): number` (UTC midnights).

- [ ] **Step 1: Write the failing test**

```diff
diff --git a/packages/bank-mcp/src/ledger/dates.test.ts b/packages/bank-mcp/src/ledger/dates.test.ts
index 036ec56..08f9abd 100644
--- a/packages/bank-mcp/src/ledger/dates.test.ts
+++ b/packages/bank-mcp/src/ledger/dates.test.ts
@@ -1,5 +1,5 @@
 import { afterEach, describe, expect, it } from 'vitest';
-import { dayMs, readDate, startOfDay } from './dates';
+import { dayFinder, dayMs, dayText, readDate, startOfDay } from './dates';
 
 const BANGKOK = 'Asia/Bangkok';
 const MESSAGE = Date.parse('2026-06-01T03:00:00Z');
@@ -121,6 +121,27 @@ describe('startOfDay', () => {
   });
 });
 
+describe('dayFinder', () => {
+  it.each([
+    ['Asia/Bangkok', '2026-05-31'], ['America/New_York', '2026-03-08'], ['America/New_York', '2026-11-01'],
+    // midnight is skipped, or comes twice, or a whole day is skipped
+    ['America/Sao_Paulo', '2018-11-04'], ['America/Havana', '2026-11-01'], ['Pacific/Apia', '2011-12-30'],
+    // at 00:01 the clock goes back to 23:01 of the day before
+    ['America/St_Johns', '2010-11-07'],
+    // the furthest from UTC on either side
+    ['Pacific/Kiritimati', '2026-05-31'], ['Etc/GMT+12', '2026-05-31'],
+  ])('puts an instant on the day whose start is the last one before it: %s %s', (timezone, day) => {
+    const dayOf = dayFinder();
+    const middle = dayMs(day);
+    const days = [-3, -2, -1, 0, 1, 2, 3].map((away) => middle + away * 86_400_000);
+    const starts = days.map((start) => startOfDay(timezone, start));
+    for (let instant = days[1]; instant < days[5]; instant += 15 * 60_000) {
+      const expected = days[starts.filter((start) => start <= instant).length - 1];
+      expect(dayOf(timezone, instant), new Date(instant).toISOString()).toBe(dayText(expected));
+    }
+  });
+});
+
 describe('readDate with the timezone of a template', () => {
   const read = (captured: string | undefined, format?: string, messageMs = MESSAGE) =>
     readDate(captured, format, messageMs, BANGKOK, 'America/New_York');
```

- [ ] **Step 2: Run it.** `pnpm exec vitest run packages/bank-mcp/src/ledger/dates.test.ts` — expected: FAIL, `dayFinder is not a function`.

- [ ] **Step 3: Implement `dayFinder`.** Not the clock of the timezone, which differs from the filter when an hour of the day before repeats:

```ts
/**
 * Gives the day whose hours, from its `startOfDay` to that of the next day, hold an instant. It is the day on which a
 * period puts the instant, also when a clock change repeats midnight and the clock shows the day before again.
 * The starts are kept, because working one out is slow.
 */
export function dayFinder(): (timezone: string, instantMs: number) => string {
  const starts = new Map<string, number>();
  const start = (timezone: string, day: number): number => {
    const key = `${day} ${timezone}`;
    const known = starts.get(key);
    if (known !== undefined) return known;
    const found = startOfDay(timezone, day);
    starts.set(key, found);
    return found;
  };
  return (timezone, instantMs) => {
    // No timezone is a whole day away from UTC, so it is the UTC day, the one before or the one after.
    const day = Math.floor(instantMs / DAY_MS) * DAY_MS;
    if (instantMs >= start(timezone, day + DAY_MS)) return dayText(day + DAY_MS);
    return dayText(instantMs >= start(timezone, day) ? day : day - DAY_MS);
  };
}
```

- [ ] **Step 4: Share the start of a week** in `ledger/period.ts`: `weekStart(day)` returns `day - ((new Date(day).getUTCDay() + 1) % 7) * DAY_MS`, exported, "The Saturday that starts the week of a day; both are UTC midnights."; `presetPeriod` uses it for `saturday`.

- [ ] **Step 5: Run the `Verify` command of task 1.1** — expected: all pass.

- [ ] **Step 6: Commit** `feat(bank-mcp): find the day on which a period puts an instant`

## Task 1.2: Figures by two breakdowns

**Files:** Modify `ledger/figures.ts`, `ledger/ledger-store.ts` (`breakdownValues`, `figures`), `tools/list-transactions.ts` and `tools/analyze-transactions.ts` (their calls of `figures`). Test `ledger/figures.test.ts`.

**Interfaces:**
- Produces, in `ledger/figures.ts`:
  - `FigureRow.within?: readonly GroupValue[]` — the values of the second breakdown
  - `interface Grouping { groups: FigureGroup[]; other: (Figures & { groups: number }) | null }`; `FigureSummary extends Grouping`; `FigureGroup.inner?: Grouping`
  - `type Level = readonly GroupValue[] | null` — fixed groups in their order, or `null` for the largest values
  - `summarise(found: readonly FigureRow[], limit: number, levels: readonly Level[] = [null]): FigureSummary`
- Produces, in `LedgerStore`: `figures(owner, { resolved, ids }, breakdowns: readonly Breakdown[]): FigureRow[]`

- [ ] **Step 1: Write the failing test**

```diff
diff --git a/packages/bank-mcp/src/ledger/figures.test.ts b/packages/bank-mcp/src/ledger/figures.test.ts
index 6ee3f04..cbef8bd 100644
--- a/packages/bank-mcp/src/ledger/figures.test.ts
+++ b/packages/bank-mcp/src/ledger/figures.test.ts
@@ -1,5 +1,5 @@
 import { describe, expect, it } from 'vitest';
-import { shareTenths, summarise, type FigureRow } from './figures';
+import { shareTenths, summarise, type FigureRow, type Level } from './figures';
 
 const row = (names: string[], outcome: bigint, ids = names): FigureRow => (
   { values: names.map((name, index) => ({ id: ids[index], name })), left_out: null, income: 0n, outcome, count: 1 }
@@ -30,6 +30,42 @@ describe('summarise', () => {
   });
 });
 
+describe('summarise by two breakdowns', () => {
+  const both = (values: string[], within: string[], outcome: bigint): FigureRow => (
+    { ...row(values, outcome), within: within.map((name) => ({ id: name, name })) }
+  );
+  const ROWS = [
+    both(['A'], ['x'], 5n), both(['A'], ['y'], 3n), both(['A'], [], 1n),
+    both(['B'], ['y'], 4n), both(['B'], ['z'], 2n),
+  ];
+  const fixed = (...names: string[]): Level => names.map((name) => ({ id: name, name }));
+  /** Per outer group its name, its inner groups, and the number and the outcome of its `other`. */
+  const nested = (levels: Level[], limit: number): unknown[] => summarise(ROWS, limit, levels).groups.map(({ value, inner }) => [
+    value && value.name,
+    inner!.groups.map((group) => [group.value && group.value.name, group.outcome]),
+    inner!.other && [inner!.other.groups, inner!.other.outcome],
+  ]);
+
+  it('lets each outer group name its own largest inner groups', () => {
+    expect(nested([null, null], 1)).toEqual([['A', [['x', 5n], [null, 1n]], [1, 3n]]]);
+    expect(summarise(ROWS, 1, [null, null]).other).toEqual({ groups: 1, income: 0n, outcome: 6n, count: 2 });
+    expect(nested([null, null], 2)).toEqual([['A', [['x', 5n], ['y', 3n], [null, 1n]], null], ['B', [['y', 4n], ['z', 2n]], null]]);
+  });
+
+  it('names the same inner groups in every fixed outer one, by their size over all, also where they have nothing', () => {
+    // y has 7 over all, although x is the largest of A.
+    expect(nested([fixed('B', 'C', 'A'), null], 1)).toEqual([
+      ['B', [['y', 4n], [null, 0n]], [2, 2n]], ['C', [['y', 0n], [null, 0n]], [2, 0n]], ['A', [['y', 3n], [null, 1n]], [2, 5n]],
+    ]);
+  });
+
+  it('gives fixed inner groups in their order, whatever the limit', () => {
+    const { groups, other } = summarise(ROWS.filter(({ within }) => within!.length > 0), 1, [null, fixed('z', 'y', 'x')]);
+    expect(groups.map(({ inner }) => inner!.groups.map(({ outcome }) => outcome))).toEqual([[0n, 3n, 5n]]);
+    expect([groups[0].inner!.other, other!.groups]).toEqual([null, 1]);
+  });
+});
+
 describe('shareTenths', () => {
   it.each([
     [1n, 3n, 333n], [2n, 3n, 667n], [1n, 2000n, 1n], [1n, 2001n, 0n], [0n, 5n, 0n], [5n, 5n, 1000n], [0n, 0n, null],
```

- [ ] **Step 2: Run it.** `pnpm exec vitest run packages/bank-mcp/src/ledger/figures.test.ts` — expected: the three new tests FAIL (`inner` is undefined), the others pass.

- [ ] **Step 3: Rewrite the grouping in `ledger/figures.ts`.** This replaces `valueGroups` and `summarise`; `sum`, `byText`, `largestFirst` and `shareTenths` stay:

```ts
type ValuesOf = (row: FigureRow) => readonly GroupValue[];

/** The values that get a group of their own, `null` last, and the ids of those that go into `other`. */
interface Choice {
  named: Array<GroupValue | null>;
  rest: ReadonlySet<string>;
}

/** The rows of each value, `null` holding those without one: a transaction with several values is in each of theirs. */
function rowsByValue(rows: readonly FigureRow[], valuesOf: ValuesOf): Map<string | null, { value: GroupValue | null; rows: FigureRow[] }> {
  const found = new Map<string | null, { value: GroupValue | null; rows: FigureRow[] }>();
  for (const row of rows) {
    const values = valuesOf(row);
    for (const value of values.length > 0 ? values : [null]) {
      const id = value && value.id;
      const group = found.get(id);
      if (group) group.rows.push(row);
      else found.set(id, { value, rows: [row] });
    }
  }
  return found;
}

function chooseLargest(rows: readonly FigureRow[], valuesOf: ValuesOf, limit: number): Choice {
  const found = rowsByValue(rows, valuesOf);
  const values = [...found.values()]
    .flatMap((group) => (group.value === null ? [] : [{ value: group.value, ...sum(group.rows) }]))
    .sort(largestFirst)
    .map(({ value }) => value);
  return { named: [...values.slice(0, limit), ...(found.has(null) ? [null] : [])], rest: new Set(values.slice(limit).map(({ id }) => id)) };
}

function group(
  rows: readonly FigureRow[], valuesOf: ValuesOf, { named, rest }: Choice, innerOf?: (rows: readonly FigureRow[]) => Grouping,
): Grouping {
  const found = rowsByValue(rows, valuesOf);
  return {
    groups: named.map((value) => {
      const own = found.get(value && value.id)?.rows ?? [];
      return { value, ...sum(own), ...(innerOf && { inner: innerOf(own) }) };
    }),
    other: rest.size > 0 ? { groups: rest.size, ...sum(rows.filter((row) => valuesOf(row).some(({ id }) => rest.has(id)))) } : null,
  };
}

/**
 * Groups what `LedgerStore.figures` read by one breakdown or by two, the first one outside, and names at most `limit`
 * values of each. Within time buckets the same values are named in each, chosen by their size over all of them.
 */
export function summarise(found: readonly FigureRow[], limit: number, [outer, inner]: readonly Level[] = [null]): FigureSummary {
  const counted = found.filter((row) => row.left_out === null);
  const choose = (level: Level, rows: readonly FigureRow[], valuesOf: ValuesOf): Choice => (
    level ? { named: [...level], rest: new Set() } : chooseLargest(rows, valuesOf, limit)
  );
  const values: ValuesOf = (row) => row.values;
  const within: ValuesOf = (row) => row.within ?? [];
  const same = inner !== undefined && outer ? choose(inner, counted, within) : null;
  const innerOf = inner === undefined
    ? undefined
    : (rows: readonly FigureRow[]): Grouping => group(rows, within, same ?? choose(inner, rows, within));
  return {
    total: sum(counted),
    ...group(counted, values, choose(outer, counted, values), innerOf),
    left_out: LEFT_OUT_REASONS.flatMap((reason) => (
      found.filter((row) => row.left_out === reason).map((row) => ({ reason, ...sum([row]) }))
    )),
  };
}
```

- [ ] **Step 4: Let `figures` read two breakdowns.** The inner select gives `outer_values` and `inner_values` by `breakdownValues(outer, resolved)` and `breakdownValues(inner, resolved)`, where an `undefined` breakdown is `'[]'`; the outer select keeps both for rows that count and `'[]'` for the others, and ends with `GROUP BY 1, 2, 3`. `outer_values` becomes `values`, `inner_values` becomes `within`. Extend the comment: rows come per set of values of each breakdown.

- [ ] **Step 5: Follow the signature.** `list-transactions.ts` passes `['category']`; `analyze-transactions.ts` passes `breakdown === null ? [] : [breakdown]`.

- [ ] **Step 6: Run the `Verify` command of task 1.2** — expected: all pass, `list-transactions.test.ts` unchanged.

- [ ] **Step 7: Commit** `refactor(bank-mcp): group figures by one breakdown or two`

## Task 2.1: Time buckets and two breakdowns in the tool

**Files:** Create `ledger/buckets.ts`, `ledger/buckets.test.ts`. Modify `ledger/figures.ts`, `ledger/filter-sql.ts`, `ledger/ledger-store.ts`, `tools/analyze-transactions.ts`. Test `tools/analyze-transactions.test.ts`.

**Interfaces:**
- Consumes: `dayFinder`, `weekStart` (1.1); `Level`, `summarise`, `figures`, `Grouping` (1.2).
- Produces, in `ledger/figures.ts`: `TIME_BUCKETS`, `type TimeBucket`, `isTimeBucket(breakdown): breakdown is TimeBucket`, `BREAKDOWNS` ending with `...TIME_BUCKETS`, `ANSWER_GROUPS_MAX = 1000`, `GroupValue.days?: { from: string; to: string }`.
- Produces, in `ledger/buckets.ts`: `bucketsBetween(unit, from, to, most): GroupValue[]`, `intoBuckets(found, breakdowns, period, today, most): { rows: readonly FigureRow[]; levels: Level[] }`.
- Produces: `ResolvedFilter.today: string`; in `ledger/filter-sql.ts` `DAY_FUNCTION = 'ledger_day'` and `DAY_VALUE`.

- [ ] **Step 1: Write the failing tests.** `ledger/buckets.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { bucketsBetween } from './buckets';
import type { TimeBucket } from './figures';

const between = (unit: TimeBucket, from: string, to: string, most = 100): string[] => (
  bucketsBetween(unit, from, to, most).map(({ days }) => `${days!.from}..${days!.to}`)
);

describe('bucketsBetween', () => {
  it.each<[TimeBucket, string, string, string[]]>([
    ['day', '2028-02-28', '2028-03-01', ['2028-02-28..2028-02-28', '2028-02-29..2028-02-29', '2028-03-01..2028-03-01']],
    // 2026-06-05 is a Friday
    ['week', '2026-06-05', '2026-06-13', ['2026-06-05..2026-06-05', '2026-06-06..2026-06-12', '2026-06-13..2026-06-13']],
    ['month', '2028-01-31', '2028-03-01', ['2028-01-31..2028-01-31', '2028-02-01..2028-02-29', '2028-03-01..2028-03-01']],
    ['quarter', '2025-11-15', '2026-04-01', ['2025-11-15..2025-12-31', '2026-01-01..2026-03-31', '2026-04-01..2026-04-01']],
    ['year', '2024-12-31', '2026-01-01', ['2024-12-31..2024-12-31', '2025-01-01..2025-12-31', '2026-01-01..2026-01-01']],
    // the years 0 to 99 are years of their own, and the last year ends the calendar
    ['year', '0098-05-01', '0100-01-01', ['0098-05-01..0098-12-31', '0099-01-01..0099-12-31', '0100-01-01..0100-01-01']],
    ['month', '9999-12-01', '9999-12-31', ['9999-12-01..9999-12-31']],
    ['week', '2026-06-08', '2026-06-08', ['2026-06-08..2026-06-08']],
    ['day', '2026-06-08', '2026-06-07', []],
  ])('%s from %s to %s', (unit, from, to, expected) => {
    expect(between(unit, from, to)).toEqual(expected);
  });

  it('stops at the most buckets asked for', () => {
    expect(between('day', '0001-01-01', '9999-12-31', 2)).toEqual(['0001-01-01..0001-01-01', '0001-01-02..0001-01-02']);
  });
});
```

`tools/analyze-transactions.test.ts` (the two removed rows state the replaced rule, as the task says):

```diff
diff --git a/packages/bank-mcp/src/tools/analyze-transactions.test.ts b/packages/bank-mcp/src/tools/analyze-transactions.test.ts
index 7c194db..8a5061c 100644
--- a/packages/bank-mcp/src/tools/analyze-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/analyze-transactions.test.ts
@@ -23,14 +23,16 @@ interface Figures {
   count: number;
 }
 type Shared = Figures & { share: { income: string | null; outcome: string | null } };
+type Other = (Shared & { group_count: number }) | null;
+type Group = Shared & { filter: Args | null; groups?: Group[]; other?: Other } & Record<string, unknown>;
 interface Answer {
   base_currency: string;
   unvalued: { count: number; totals: unknown[] };
   period: { from: string | null; to: string | null; timezone: string } | null;
   filter: Args | null;
   total: Figures;
-  groups?: Array<Shared & { filter: Args } & Record<string, unknown>>;
-  other?: (Shared & { group_count: number }) | null;
+  groups?: Group[];
+  other?: Other;
   left_out: Array<Figures & { reason: string }>;
   sources: unknown[];
   incomplete?: unknown[];
@@ -376,6 +378,265 @@ describe('analyze_transactions limit', () => {
   });
 });
 
+/** The first and last day, the outcome and the count of each time bucket. */
+const buckets = (unit: string, groups: Group[]): unknown[] => groups.map((group) => {
+  const { from, to } = group[unit] as { from: string; to: string };
+  expect(group.filter, unit).toMatchObject({ date_from: from, date_to: to });
+  return [from, to, group.outcome, group.count];
+});
+
+describe('analyze_transactions over time', () => {
+  /** Each amount is a power of two, so a sum tells which transactions are in it. Midnight in Bangkok is 17:00Z. */
+  const EDGES: Array<[string, string]> = [
+    ['1', '2025-12-31'], ['2', '2025-12-31T16:59:59Z'], ['4', '2025-12-31T17:00:00Z'], ['8', '2026-01-02'],
+    ['16', '2026-01-02T17:00:00Z'], ['32', '2026-03-31'], ['64', '2026-03-31T17:00:00Z'], ['256', '2026-06-05T17:00:00Z'],
+  ];
+  const EDGE_FILTER = { date_from: '2025-12-30', date_to: '2026-06-06' };
+
+  const fillEdges = (): void => {
+    store.addSource(owner, { provider: 'line', source_id: 'c-tokyo', timezone: 'Asia/Tokyo' }, {});
+    templates.upsert('c-tokyo', { name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)' });
+    for (const [amount, date] of EDGES) pay(CARD, `-${amount}.00 THB ${date} e${amount}`);
+    // Saturday 01:30 in Tokyo, still Friday in Bangkok.
+    pay('c-tokyo', '-128.00 THB 2026-06-05T16:30:00Z e128');
+  };
+
+  /** The buckets with transactions, and the number of all buckets. */
+  const EXPECTED: Record<string, [number, unknown[]]> = {
+    day: [159, [
+      ['2025-12-31', '2025-12-31', '3.00', 2], ['2026-01-01', '2026-01-01', '4.00', 1], ['2026-01-02', '2026-01-02', '8.00', 1],
+      ['2026-01-03', '2026-01-03', '16.00', 1], ['2026-03-31', '2026-03-31', '32.00', 1], ['2026-04-01', '2026-04-01', '64.00', 1],
+      ['2026-06-05', '2026-06-05', '128.00', 1], ['2026-06-06', '2026-06-06', '256.00', 1],
+    ]],
+    week: [24, [
+      ['2025-12-30', '2026-01-02', '15.00', 4], ['2026-01-03', '2026-01-09', '16.00', 1], ['2026-03-28', '2026-04-03', '96.00', 2],
+      ['2026-05-30', '2026-06-05', '128.00', 1], ['2026-06-06', '2026-06-06', '256.00', 1],
+    ]],
+    month: [7, [
+      ['2025-12-30', '2025-12-31', '3.00', 2], ['2026-01-01', '2026-01-31', '28.00', 3], ['2026-03-01', '2026-03-31', '32.00', 1],
+      ['2026-04-01', '2026-04-30', '64.00', 1], ['2026-06-01', '2026-06-06', '384.00', 2],
+    ]],
+    quarter: [3, [
+      ['2025-12-30', '2025-12-31', '3.00', 2], ['2026-01-01', '2026-03-31', '60.00', 4], ['2026-04-01', '2026-06-06', '448.00', 3],
+    ]],
+    year: [2, [['2025-12-30', '2025-12-31', '3.00', 2], ['2026-01-01', '2026-06-06', '508.00', 7]]],
+  };
+
+  it.each(Object.keys(EXPECTED))('puts each transaction into the %s of its day in the timezone of the owner', async (unit) => {
+    fillEdges();
+    const answer = await analyze({ filter: EDGE_FILTER, group_by: [unit], limit: 1 });
+    const groups = answer.groups!;
+    const [number, filled] = EXPECTED[unit];
+    expect(answer).toMatchObject({ total: figures('0.00', '511.00', '-511.00', 9), other: null });
+    expect(groups).toHaveLength(number);
+    expect(buckets(unit, groups).filter((bucket) => (bucket as unknown[])[3] !== 0)).toEqual(filled);
+    // Without a gap or an overlap, from the first day to the last.
+    const days = groups.map((group) => group[unit] as { from: string; to: string });
+    expect([days[0].from, days.at(-1)!.to]).toEqual(['2025-12-30', '2026-06-06']);
+    for (const [index, { from }] of days.slice(1).entries()) {
+      expect(Date.parse(from) - Date.parse(days[index].to)).toBe(86_400_000);
+    }
+    expect(groups.find(({ count }) => count === 0) ?? NOTHING).toMatchObject(NOTHING);
+    for (const group of groups.filter(({ count }) => count > 0)) {
+      const sum = (await codes({ ...answer.filter, ...group.filter })).reduce((all, code) => all + Number(code.slice(1)), 0);
+      expect(`${sum}.00`).toBe(group.outcome);
+    }
+  });
+
+  it('starts a day at the clock change that skips its midnight', async () => {
+    owner = 'u-havana';
+    store.addSource(owner, { provider: 'line', source_id: CARD, base_currency: 'THB', owner_timezone: 'America/Havana' }, {});
+    // The clock goes from 24:00 on 7 March to 01:00 on 8 March, at 05:00Z.
+    for (const [amount, date] of [['1', '2026-03-08T04:59:59Z'], ['2', '2026-03-08T05:00:00Z'], ['4', '2026-03-09T03:59:59Z'], ['8', '2026-03-09T04:00:00Z']]) {
+      pay(CARD, `-${amount}.00 THB ${date} shop`);
+    }
+    const { groups } = await analyze({ filter: { date_from: '2026-03-07', date_to: '2026-03-09' }, group_by: ['day'] });
+    expect(buckets('day', groups!)).toEqual([
+      ['2026-03-07', '2026-03-07', '1.00', 1], ['2026-03-08', '2026-03-08', '6.00', 2], ['2026-03-09', '2026-03-09', '8.00', 1],
+    ]);
+  });
+
+  it('follows a changed timezone of the owner', async () => {
+    pay(CARD, '-1.00 THB 2026-06-04T16:00:00Z shop');
+    const days = async (): Promise<unknown[]> => (await analyze({ group_by: ['day'], filter: { date_to: '2026-06-05' } })).groups!.map(({ day, count }) => [day, count]);
+    expect((await days())[0]).toEqual([{ from: '2026-06-04', to: '2026-06-04' }, 1]);
+    store.updateSettings(owner, { timezone: 'Asia/Tokyo' }, {});
+    expect(await days()).toEqual([[{ from: '2026-06-05', to: '2026-06-05' }, 1]]);
+  });
+
+  it('has the whole period of a preset, also the days to come', async () => {
+    const { groups } = await analyze({ filter: { period: 'this_month' }, group_by: ['week'] });
+    expect(buckets('week', groups!)).toEqual([
+      ['2026-06-01', '2026-06-05', '0.00', 0], ['2026-06-06', '2026-06-12', '0.00', 0], ['2026-06-13', '2026-06-19', '0.00', 0],
+      ['2026-06-20', '2026-06-26', '0.00', 0], ['2026-06-27', '2026-06-30', '0.00', 0],
+    ]);
+  });
+
+  it('ends an open period today or with the last transaction, and starts it with the first', async () => {
+    const months = async (filter: Args): Promise<unknown[]> => buckets('month', (await analyze({ filter, group_by: ['month'] })).groups!);
+    expect(await months({})).toEqual([]);
+    expect(await months({ date_to: '2026-06-30' })).toEqual([]);
+    expect(await months({ date_from: '2026-05-10' })).toEqual([['2026-05-10', '2026-05-31', '0.00', 0], ['2026-06-01', '2026-06-05', '0.00', 0]]);
+    expect(await months({ date_from: '2026-06-06' })).toEqual([]);
+    pay(CARD, '-1.00 THB 2026-04-20 first');
+    expect(await months({})).toEqual([
+      ['2026-04-20', '2026-04-30', '1.00', 1], ['2026-05-01', '2026-05-31', '0.00', 0], ['2026-06-01', '2026-06-05', '0.00', 0],
+    ]);
+    pay(CARD, '-2.00 THB 2026-07-02 later');
+    expect(await months({ date_from: '2026-06-06' })).toEqual([['2026-06-06', '2026-06-30', '0.00', 0], ['2026-07-01', '2026-07-02', '2.00', 1]]);
+    expect(await months({ date_to: '2026-05-01' })).toEqual([['2026-04-20', '2026-04-30', '1.00', 1], ['2026-05-01', '2026-05-01', '0.00', 0]]);
+    // What does not count opens no period.
+    const { transactions: [first] } = await ok<Listed>('list_transactions');
+    await ok('classify_transactions', { answers: [{ transaction_id: first.id, refunded: true }] });
+    expect(await months({})).toEqual([['2026-07-02', '2026-07-02', '2.00', 1]]);
+  });
+
+  it('has the buckets of the period with zeros and no filter when nothing counts', async () => {
+    await fill();
+    const filter = { ...WEEK, counts_in_totals: false };
+    const zeros = (unit: string, from: string, to: string): Args => ({ [unit]: { from, to }, ...shared(NOTHING, null, null), filter: null });
+    const weeks = await analyze({ filter, group_by: ['week'] });
+    expect(weeks).toMatchObject({ filter: null, total: NOTHING, left_out: LEFT_OUT, other: null });
+    expect(weeks.groups).toEqual([zeros('week', '2026-05-30', '2026-06-05')]);
+    expect((await analyze({ filter, group_by: ['month', 'tag'] })).groups).toEqual([
+      { ...zeros('month', '2026-05-30', '2026-05-31'), groups: [], other: null },
+      { ...zeros('month', '2026-06-01', '2026-06-05'), groups: [], other: null },
+    ]);
+    expect(await analyze({ filter, group_by: ['tag', 'month'] })).toMatchObject({ groups: [], other: null });
+    expect((await analyze({ filter: { counts_in_totals: false }, group_by: ['week'] })).groups).toEqual([]);
+  });
+});
+
+describe('analyze_transactions by two breakdowns', () => {
+  beforeEach(fill);
+
+  const SPAN = { date_from: '2026-05-01', date_to: '2026-06-30' };
+  const MAY = { from: '2026-05-01', to: '2026-05-31' };
+  const JUNE = { from: '2026-06-01', to: '2026-06-30' };
+  /** Per outer group its value and the inner groups: the value, income, outcome and the transactions behind it. */
+  type Inner = [unknown, string, string, string[]];
+  const EXPECTED: Array<[string, string, Args, () => Array<[unknown, Inner[]]>]> = [
+    // One category by month, and a tag by quarter, as the owner asks for them.
+    ['category', 'month', { categories: ['food'] }, () => [
+      ['Food', [[MAY, '0.00', '0.00', []], [JUNE, '30.00', '150.00', ['cashback', 'dinner', 'lunch']]]],
+    ]],
+    ['tag', 'quarter', { tags: ['ai'], date_from: '2026-03-31' }, () => [
+      ['AI', [
+        [{ from: '2026-03-31', to: '2026-03-31' }, '0.00', '0.00', []],
+        [{ from: '2026-04-01', to: '2026-06-30' }, '0.00', '100.00', ['book', 'lunch']],
+      ]],
+    ]],
+    // The same names in each month, by their size over both.
+    ['month', 'category', {}, () => [
+      [MAY, [['Work', '0.00', '0.00', []], ['Food', '0.00', '0.00', []], ['uncategorised', '0.00', '7.00', ['old']]]],
+      [JUNE, [
+        ['Work', '1000.00', '0.00', ['salary']], ['Food', '30.00', '150.00', ['cashback', 'dinner', 'lunch']],
+        ['uncategorised', '0.00', '20.00', ['book', 'fee']],
+      ]],
+    ]],
+    // Two breakdowns that are not time: only what each outer group has.
+    ['account', 'category', {}, () => [
+      [{ id: daily, name: 'Daily' }, [['Work', '1000.00', '0.00', ['salary']]]],
+      [{ id: savings, name: 'Savings' }, [
+        ['Food', '30.00', '150.00', ['cashback', 'dinner', 'lunch']], ['uncategorised', '0.00', '27.00', ['fee', 'old']],
+      ]],
+      [null, [['uncategorised', '0.00', '0.00', ['book']]]],
+    ]],
+    // lunch carries both tags.
+    ['tag', 'card', {}, () => [
+      ['Trip', [[{ id: visa, name: 'Visa' }, '0.00', '150.00', ['dinner', 'lunch']]]],
+      ['AI', [[{ id: visa, name: 'Visa' }, '0.00', '100.00', ['lunch']], [null, '0.00', '0.00', ['book']]]],
+      [null, [[{ id: visa, name: 'Visa' }, '30.00', '7.00', ['cashback', 'old']], [null, '1000.00', '20.00', ['fee', 'salary']]]],
+    ]],
+  ];
+
+  it.each(EXPECTED)('gives %s by %s, and the rows behind each inner group by the filters together', async (outer, inner, filter, expected) => {
+    const answer = await analyze({ filter: { ...SPAN, ...filter }, group_by: [outer, inner] });
+    const found = await Promise.all(answer.groups!.map(async (group) => {
+      expect([group.other, answer.other]).toEqual([null, null]);
+      const rows = await Promise.all(group.groups!.map(async (own): Promise<Inner> => {
+        const behind = await codes({ ...answer.filter, ...own.filter });
+        expect(behind).toHaveLength(own.count);
+        // The filter of an inner group holds the one around it.
+        expect(own.filter).toMatchObject(group.filter!);
+        return [own[inner], own.income, own.outcome, behind.sort()];
+      }));
+      return [group[outer], rows];
+    }));
+    expect(found).toEqual(expected());
+  });
+
+  it('gives the outer groups the figures of the breakdown alone, and every share of the whole total', async () => {
+    const alone = await analyze({ filter: SPAN, group_by: ['month'] });
+    const both = await analyze({ filter: SPAN, group_by: ['month', 'category'] });
+    expect(both.groups!.map(({ groups: _groups, other: _other, ...group }) => group)).toEqual(alone.groups);
+    // 150 of 177, though it is 88.2 % of June.
+    expect(both.groups![1].groups![1]).toMatchObject({ category: 'Food', share: { income: '2.9', outcome: '84.7' } });
+  });
+
+  it('gives each outer group its own other, the same names in each bucket, and never sums buckets', async () => {
+    const months = await analyze({ filter: SPAN, group_by: ['month', 'category'], limit: 1 });
+    expect(months.other).toBeNull();
+    expect(months.groups!.map(({ groups }) => groups!.map(({ category }) => category))).toEqual([['Work', 'uncategorised'], ['Work', 'uncategorised']]);
+    expect(months.groups!.map(({ other }) => other)).toEqual([
+      { group_count: 1, ...shared(NOTHING, '0.0', '0.0') },
+      { group_count: 1, ...shared(figures('30.00', '150.00', '-120.00', 3), '2.9', '84.7') },
+    ]);
+    const categories = await analyze({ filter: SPAN, group_by: ['category', 'month'], limit: 1 });
+    expect(categories.other).toMatchObject({ group_count: 1, count: 3 });
+    expect(categories.groups!.map(({ category, groups, other }) => [category, groups!.map(({ month }) => month), other])).toEqual([
+      ['Work', [MAY, JUNE], null], ['uncategorised', [MAY, JUNE], null],
+    ]);
+    // Not time: each outer group chooses its own largest.
+    const accounts = await analyze({ filter: { ...SPAN, currency: 'THB' }, group_by: ['card', 'tag'], limit: 1 });
+    expect(accounts.groups!.map(({ groups, other }) => [groups!.map(({ tag }) => tag), other && other.group_count])).toEqual([
+      [['Trip', null], 1], [[null], null],
+    ]);
+  });
+});
+
+describe('analyze_transactions size of an answer', () => {
+  const TOO_MANY = 'This would give more than 1000 groups. What helps: ';
+
+  it('gives 1000 groups and refuses more, saying what helps', async () => {
+    const filter = { date_from: '2023-01-01', date_to: '2025-09-26' };
+    expect((await analyze({ filter, group_by: ['day'] })).groups).toHaveLength(1000);
+    expect(await refused({ filter: { ...filter, date_to: '2025-09-27' }, group_by: ['day'] })).toEqual({
+      code: 'invalid_argument', message: `${TOO_MANY}a longer time bucket, a shorter period.`, details: { field: 'group_by' },
+    });
+    // From the first day a filter can name to the last one: refused, not computed.
+    expect(await refused({ filter: { date_from: '0001-01-01', date_to: '9999-12-31' }, group_by: ['day'] })).toMatchObject({ code: 'invalid_argument' });
+  });
+
+  it('counts the groups of both levels', async () => {
+    for (const currency of ['THB', 'USD', 'EUR']) pay(CARD, `-1.00 ${currency} 2026-06-05 shop`);
+    // 250 days with 3 currencies each are 1000 groups.
+    const filter = { date_from: '2025-10-01', date_to: '2026-06-07' };
+    expect((await analyze({ filter, group_by: ['day', 'currency'] })).groups).toHaveLength(250);
+    const longer = { ...filter, date_to: '2026-06-08' };
+    // The other way round they are 3 and 753.
+    expect((await analyze({ filter: longer, group_by: ['currency', 'day'] })).groups).toHaveLength(3);
+    expect((await refused({ filter: longer, group_by: ['day', 'currency'] }))!.message)
+      .toBe(`${TOO_MANY}a longer time bucket, a shorter period, a lower limit.`);
+  });
+
+  it('names no longer bucket for two breakdowns that are not time', async () => {
+    const currencies = 'THB USD EUR GBP JPY CHF AUD CAD NZD SEK NOK DKK PLN CZK HUF SGD HKD KRW INR IDR MYR'.split(' ');
+    // A transaction can carry 20 tags, so three of each currency carry 17 tags each.
+    const days = ['2026-06-01', '2026-06-02', '2026-06-03'];
+    for (const day of days) for (const currency of currencies) pay(CARD, `-1.00 ${currency} ${day} shop`);
+    await analyze();
+    for (const day of days) {
+      const add = Array.from({ length: 17 }, (_, index) => `${day} ${index}`);
+      for (const name of add) await ok('manage_categories', { action: 'add_tag', name });
+      await ok('classify_transactions', { tags: [{ add, filter: { date_from: day, date_to: day } }] });
+    }
+    // 21 currencies with 51 tags each are 1092 groups.
+    expect((await refused({ group_by: ['currency', 'tag'], limit: 100 }))!.message).toBe(`${TOO_MANY}a shorter period, a lower limit.`);
+    expect((await analyze({ group_by: ['currency', 'tag'], limit: 21 })).groups).toHaveLength(21);
+  });
+});
+
 describe('analyze_transactions answers', () => {
   it('answers from the stored ledger when LINE cannot be read, and says so like the list', async () => {
     pay(CARD, '-1.00 THB 2026-06-05 lunch');
@@ -418,8 +679,12 @@ describe('analyze_transactions answers', () => {
 
   it.each([
     ['group_by', { group_by: 'category' }],
-    ['group_by', { group_by: ['category', 'tag'] }],
-    ['group_by', { group_by: ['month'] }],
+    ['group_by', { group_by: ['shop'] }],
+    ['group_by', { group_by: ['month', 'day'] }],
+    ['group_by', { group_by: ['tag', 'tag'] }],
+    ['group_by', { group_by: ['week', 'week'] }],
+    ['group_by', { group_by: ['category', 'tag', 'month'] }],
+    ['group_by', { group_by: ['category', null] }],
     ['group_by', { group_by: [null] }],
     ['group_by', { group_by: null }],
     ['limit', { limit: 0 }],
@@ -444,6 +709,7 @@ describe('analyze_transactions answers', () => {
     const { tools } = await client.listTools();
     const description = (name: string): string => tools.find((tool) => tool.name === name)!.description!;
     expect(description('analyze_transactions')).toContain('list_transactions shows the rows');
+    expect(description('analyze_transactions')).toContain('The bucket before is the comparison');
     expect(description('list_transactions')).toContain('analyze_transactions answers every question about how much');
     for (const name of ['analyze_transactions', 'list_transactions']) expect(description(name)).toContain('Never add amounts up');
   });
```

- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/bank-mcp/src/ledger/buckets.test.ts packages/bank-mcp/src/tools/analyze-transactions.test.ts` — expected: FAIL, no module `./buckets`, and the new breakdowns are `invalid_argument`.

- [ ] **Step 3: Extend `ledger/figures.ts`** by the names above. `TIME_BUCKETS` is `['day', 'week', 'month', 'quarter', 'year'] as const`; `ANSWER_GROUPS_MAX` is commented "The most groups of an answer, those inside other groups included."

- [ ] **Step 4: Create `ledger/buckets.ts`:**

```ts
import { dayMs, dayText } from './dates';
import { isTimeBucket, type Breakdown, type FigureRow, type GroupValue, type Level, type TimeBucket } from './figures';
import { weekStart, type Period } from './period';

const DAY_MS = 86_400_000;

/** The UTC midnight of the first day of a month; `month` may lie outside 0 to 11. */
function monthStart(year: number, month: number): number {
  // Not `Date.UTC`, which reads the years 0 to 99 as 1900 to 1999.
  return new Date(0).setUTCFullYear(year, month, 1);
}

/** The first day of the bucket that holds `day`, or of the one `ahead` buckets later. */
function bucketStart(unit: TimeBucket, day: number, ahead = 0): number {
  const date = new Date(day);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  switch (unit) {
    case 'day': return day + ahead * DAY_MS;
    case 'week': return weekStart(day) + ahead * 7 * DAY_MS;
    case 'month': return monthStart(year, month + ahead);
    case 'quarter': return monthStart(year, month - (month % 3) + ahead * 3);
    case 'year': return monthStart(year + ahead, 0);
  }
}

const bucketId = (unit: TimeBucket, day: number): string => dayText(bucketStart(unit, day));

/**
 * The buckets from the day `from` to the day `to` in time order, the first and the last cut to these days, but no
 * more than `most` of them.
 */
export function bucketsBetween(unit: TimeBucket, from: string, to: string, most: number): GroupValue[] {
  const buckets: GroupValue[] = [];
  const last = dayMs(to);
  let start = dayMs(from);
  while (start <= last && buckets.length < most) {
    const next = bucketStart(unit, start, 1);
    buckets.push({ id: bucketId(unit, start), name: null, days: { from: dayText(start), to: dayText(Math.min(next - DAY_MS, last)) } });
    start = next;
  }
  return buckets;
}

/** The buckets of a period. An open start is the first of `days`; an open end is today, or the last of `days` when that is later. */
function periodBuckets(unit: TimeBucket, { from, to }: Period, today: string, days: readonly string[], most: number): GroupValue[] {
  const sorted = [...days].sort();
  const start = from ?? sorted[0];
  const last = sorted.at(-1) ?? today;
  const end = to ?? (last > today ? last : today);
  return start === undefined ? [] : bucketsBetween(unit, start, end, most);
}

/**
 * Puts the days of a time breakdown into its buckets, and says for each breakdown how its groups are chosen. More
 * than `most` buckets are cut off: such an answer is refused.
 */
export function intoBuckets(
  found: readonly FigureRow[], breakdowns: readonly Breakdown[], period: Period, today: string, most: number,
): { rows: readonly FigureRow[]; levels: Level[] } {
  const unit = breakdowns.find(isTimeBucket);
  if (unit === undefined) return { rows: found, levels: breakdowns.map(() => null) };
  const field = breakdowns[0] === unit ? 'values' : 'within';
  const days = found.filter((row) => row.left_out === null).map((row) => row[field]![0].id);
  const buckets = periodBuckets(unit, period, today, days, most);
  return {
    rows: found.map((row) => ({ ...row, [field]: row[field]?.map(({ id }) => ({ id: bucketId(unit, dayMs(id)), name: null })) })),
    levels: breakdowns.map((breakdown) => (breakdown === unit ? buckets : null)),
  };
}
```

- [ ] **Step 5: Read days in SQL.** In `ledger/filter-sql.ts` `BREAKDOWN_VALUES` becomes `Record<Exclude<Breakdown, 'tag' | TimeBucket>, string>`, and beside it:

```ts
/** The name under which the store registers `dayFinder` of `dates.ts` for SQL. */
export const DAY_FUNCTION = 'ledger_day';

/** The same for a time bucket: the day of a transaction in the timezone `@timezone`, as `filterConditions` places it. */
export const DAY_VALUE = `json_array(json_array(
  CASE WHEN t.occurred_at IS NULL THEN t.date ELSE ${DAY_FUNCTION}(@timezone, t.occurred_at) END, NULL))`;
```

In `ledger/ledger-store.ts`: register `DAY_FUNCTION` beside `MINOR_DIGITS_FUNCTION`, deterministic, over one `dayFinder()` of the store, with `String(timezone)` and `Number(instant)`; `breakdownValues` returns `DAY_VALUE` for a time bucket; `figures` runs with `{ ...params, timezone: resolved.timezone }`; `resolveFilter` reads `this.now()` once, for the preset and for `today: dayAt(settings.timezone, now)`.

- [ ] **Step 6: Take and answer two breakdowns in `tools/analyze-transactions.ts`.** `AnalyzeRequest.breakdown` becomes `breakdowns: Breakdown[]`; `SELECT` gives each breakdown a `Selection`, whose `value` now takes the `GroupValue`; `toValue` returns `value.days` for a time bucket.

```ts
function parseGroupBy(value: unknown): Breakdown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 2) {
    throw invalidArgument('group_by', `group_by must be a list of at most two of ${BREAKDOWNS.join(', ')}`);
  }
  const breakdowns = value.map((entry: unknown) => optionalChoice(entry ?? null, 'group_by', BREAKDOWNS)!);
  if (breakdowns.length === 2 && breakdowns[0] === breakdowns[1]) {
    throw invalidArgument('group_by', `group_by names ${breakdowns[0]} twice`);
  }
  if (breakdowns.filter(isTimeBucket).length > 1) {
    throw invalidArgument('group_by', `group_by takes at most one of ${TIME_BUCKETS.join(', ')}`);
  }
  return breakdowns;
}

/** The filter fields that select the transactions with a value of a breakdown and those without one. */
interface Selection {
  value: (value: GroupValue) => TransactionFilter;
  none?: TransactionFilter;
}

const TIME_BUCKET: Selection = { value: ({ days }) => ({ date_from: days!.from, date_to: days!.to }) };

const SELECT: Record<Breakdown, Selection> = {
  category: { value: ({ id }) => ({ categories: [id] }), none: { categories: [UNCATEGORISED] } },
  source: { value: ({ id }) => ({ sources: [id] }) },
  account: { value: ({ id }) => ({ accounts: [id] }), none: { has_account: false } },
  card: { value: ({ id }) => ({ cards: [id] }), none: { has_card: false } },
  merchant: { value: ({ id }) => ({ merchants: [id] }), none: { has_merchant: false } },
  currency: { value: ({ id }) => ({ currency: id }) },
  tag: { value: ({ id }) => ({ tags: [id] }), none: { has_tag: false } },
  day: TIME_BUCKET, week: TIME_BUCKET, month: TIME_BUCKET, quarter: TIME_BUCKET, year: TIME_BUCKET,
};

/** What every group of an answer needs: the totals for its share, and whether anything the query matches can count. */
interface AnswerParts {
  total: Figures;
  base: string;
  counts: boolean;
}

/** The groups of the first breakdown, with those of the second inside; `outside` is the filter of the group around them. */
function toGroups(
  [breakdown, ...inside]: readonly Breakdown[], { groups, other }: Grouping, parts: AnswerParts, outside: TransactionFilter = {},
): Record<string, unknown> {
  const { total, base, counts } = parts;
  const toGroup = ({ value, inner, ...figures }: FigureGroup): Record<string, unknown> => {
    const filter = { ...outside, ...(value === null ? SELECT[breakdown].none : SELECT[breakdown].value(value)) };
    return {
      [breakdown]: toValue(breakdown, value), ...toShared(figures, total, base), filter: counts ? filter : null,
      ...(inner && toGroups(inside, inner, parts, filter)),
    };
  };
  return {
    groups: groups.map(toGroup),
    other: other && { group_count: other.groups, ...toShared(other, total, base) },
  };
}

/** Refuses an answer that would be too long, and says what makes it shorter. */
function refuseTooManyGroups(breakdowns: readonly Breakdown[], groups: readonly FigureGroup[]): void {
  const count = groups.reduce((sum, { inner }) => sum + 1 + (inner?.groups.length ?? 0), 0);
  if (count <= ANSWER_GROUPS_MAX) return;
  const helps = [
    ...(breakdowns.some(isTimeBucket) ? ['a longer time bucket'] : []),
    'a shorter period',
    ...(breakdowns.length > 1 ? ['a lower limit'] : []),
  ];
  throw invalidArgument('group_by', `This would give more than ${ANSWER_GROUPS_MAX} groups. What helps: ${helps.join(', ')}.`);
}
```

In `readAnswer`, still with no `await`:

```ts
  const { rows, levels } = intoBuckets(
    store.figures(owner, { resolved }, breakdowns), breakdowns, resolved.period, resolved.today, ANSWER_GROUPS_MAX + 1,
  );
  const summary = summarise(rows, limit, levels);
  refuseTooManyGroups(breakdowns, summary.groups);
  const base = store.getSettings(owner).base_currency;
  const filter = countedFilter(resolved);
  return transactionsResult(base, unvalued, {
    period: toPeriod(resolved),
    filter,
    total: toFigures(summary.total, base),
    ...(breakdowns.length > 0 && toGroups(breakdowns, summary, { total: summary.total, base, counts: filter !== null })),
```

- [ ] **Step 7: Describe it.** `group_by` has `maxItems: 2` and the description `The breakdowns, at most two, the first one outside; at most one of day, week, month, quarter, year. Without it, only the totals.` (from `TIME_BUCKETS`); `limit` says that it holds for each breakdown and that time buckets are never limited. `DESCRIPTION`:

```ts
const DESCRIPTION =
  'Total the stored transactions of the signed-in owner, after fetching new messages from LINE: income, outcome, net and count in base_currency ' +
  'over everything that `filter` matches. Use it for every question about how much, for a period or any other filter; ' +
  'list_transactions shows the rows. Never add amounts up. ' +
  '`filter` is the filter of list_transactions, and all filter fields go inside it. ' +
  '`group_by` names one breakdown, such as ["category"]: groups then has the figures of each value, largest first, and share, its percentage of the ' +
  'income and of the outcome of total, null when that is zero. ' +
  'day, week (Saturday to Friday), month, quarter and year break down over time: every bucket of the period in time order, with its first and last day. ' +
  'The bucket before is the comparison. ' +
  'Two breakdowns, such as ["month", "category"], give each group of the first its own groups and other by the second; at most one of them is a time bucket. ' +
  'The transactions without a value are the last group (category "uncategorised", otherwise null). ' +
  'other sums the groups beyond `limit`, never a time bucket: raise limit or narrow the filter to see them. ' +
  'With "tag" a transaction is in the group of each of its tags, so groups may overlap and need not add up to total. ' +
  'left_out gives what is no income or spending, by reason: duplicate, reversal, refunded and internal_transfer; it is in no other figure. ' +
  'Transactions without a base amount are in each count and in no amount: report unvalued beside the figures. ' +
  'To see the rows behind a figure, call list_transactions with the filter of the answer; for a group, first replace in it the fields of the filter of the group, which for a group inside another has the fields of both. ' +
  'sources gives the last successful catch-up of every source in the query. It waits at most 15 seconds for LINE. ' +
  'When a source could not be caught up, incomplete names it with the error: the figures may not be full, so tell the owner.';
```

- [ ] **Step 8: Run the `Verify` command of task 2.1** — expected: all pass.

- [ ] **Step 9: Commit** `feat(bank-mcp): break figures down over time and by two dimensions`

## Task 3.1: Documents

**Files:** Modify `packages/bank-mcp/docs/guide/tools/analyze_transactions.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`.

- [ ] **Step 1: Apply this copy:**

````diff
diff --git a/README.md b/README.md
index fa30280..8c9de62 100644
--- a/README.md
+++ b/README.md
@@ -43,7 +43,7 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
 | `manage_categories` | Add, list, rename and delete the owner's categories and tags, named by their names; the category `internal transfer` is built in |
 | `manage_merchants` | Add, list, update and delete the owner's merchants: patterns for the merchant codes of bank messages and the categories they stand for. Every write is applied at once to all open transactions |
 | `list_transactions` | List the ledger's stored transactions by period, source, account, card, merchant, category, tag, state, currency, direction, amount, change date and more, in pages, without marked duplicates unless asked for; a summary by category over everything the query matches, the change log and the bank message text only on request |
-| `analyze_transactions` | Total the ledger's transactions by the same filter: income, outcome, net and count in the base currency, with one breakdown by category, source, account, card, merchant, currency or tag, the share of each group, and the filter that lists the rows behind it |
+| `analyze_transactions` | Total the ledger's transactions by the same filter: income, outcome, net and count in the base currency, with up to two breakdowns by category, source, account, card, merchant, currency, tag, day, week, month, quarter or year, the share of each group, and the filter that lists the rows behind it |
 | `classify_transactions` | Store the owner's answers: the category of each transaction, `internal transfer` included, or a full refund. An answered transaction is `checked`, and only another answer changes its category or mark. One call also accepts the automatic categories of all pages the owner saw, and accepts or rejects any number of proposed corrections. It marks a transaction as a duplicate of another one, or unmarks it. Also puts tags on transactions or takes them off, by id or for everything a filter matches |
 
 > **Removed:** `get_transactions` and `summarize_transactions` are gone without an alias; use the expense ledger (`list_transactions`). Figures come from `analyze_transactions`. `manage_categories` keeps its name but has a new contract: categories belong to one LINE account and hold no regex. Categories saved with the old one stay in `bank/bank.db`, unread.
@@ -65,7 +65,7 @@ ledger feature:
 5. `list_transactions` — returns the stored transactions, all or by a `filter`, in pages (`next_cursor`). It names
    possible duplicates, and `include_changes` shows how a row changed after the bank message or a template did.
    `include_summary` adds income, outcome, net and count by category over the whole filter, and names what was left out.
-   `analyze_transactions` takes the same `filter` and answers how much: totals and one breakdown, without rows.
+   `analyze_transactions` takes the same `filter` and answers how much: totals and up to two breakdowns, also over time, without rows.
 6. `manage_accounts` (`add_account`, `add_card`) — optional: name the accounts of a chat and the cards under them by the
    identifier their messages carry. Transactions stored before and after are then listed under them, and the filter
    takes `accounts` and `cards`.
diff --git a/docs/ARCHITECTURE.md b/docs/ARCHITECTURE.md
index ef3a6fd..9af422b 100644
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -70,7 +70,7 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
   - `manage_categories` — `add_category` / `list_categories` / `rename_category` / `delete_category` over the owner's categories and `add_tag` / `list_tags` / `rename_tag` / `delete_tag` over the owner's tags, all named by their names and never by an id.
   - `manage_merchants` — `add_merchant` / `list_merchants` / `update_merchant` / `delete_merchant` over the owner's merchants, named by their names. Each write classifies the owner's open transactions again in the same transaction and answers with the numbers changed, per new state.
   - `list_transactions` — refreshes the sources the query covers, then returns one page of stored rows by the shared filter set, with the unvalued remainder and, on request, a summary by category over everything the query matches. Its input schema is loose, so an argument outside `filter` is refused instead of dropped.
-  - `analyze_transactions` — refreshes the sources the query covers, then returns figures only: totals and one breakdown over everything the shared filter set matches, each group with its share and the filter fields that list its rows. It has the loose input schema of `list_transactions` and shares its answer parts (`tools/query.ts`).
+  - `analyze_transactions` — refreshes the sources the query covers, then returns figures only: totals and up to two breakdowns, at most one of them a time bucket, over everything the shared filter set matches, each group with its share and the filter fields that list its rows. It has the loose input schema of `list_transactions` and shares its answer parts (`tools/query.ts`).
   - An `ack_token` (`ledger/acknowledge.ts`) comes with each page of a review or open list in ingest order. It is not stored: it holds the filter with its resolved days, the first and last `seq`, a fingerprint of the page's `auto` rows and a check value over these and the owner. `LedgerStore.classify` selects the rows again with `listTransactions` and refuses the whole call with `conflict` when a fingerprint differs.
   - `classify_transactions` — stores the owner's `answers` (a category, the refunded mark or both per transaction; a reversal by its id alone), its `tags` (added or removed, by ids or by a filter), its `acknowledge` (the `ack_token` of pages the owner saw, whose `auto` rows become checked), its `corrections` (accept or reject, by the id of the proposal) and its `duplicates` (a transaction marked as a duplicate of another one, or unmarked), all or none, and answers with the numbers checked, changed and still open, also on the acknowledged pages, those matched and changed per entry of `tags`, those accepted and rejected, those marked and unmarked, and the classification revision. It fetches nothing.
 - **`tools/envelope.ts`** — `okResult` / `errorResult` / `runTool`: one place builds `structuredContent` plus the identical text JSON, maps a `LedgerError` to its contract code, and answers any other exception as a fixed `internal_error` (original written to stderr). `transactionsResult` puts `base_currency` and `unvalued` in front of the fields of every answer that returns or totals transactions.
@@ -88,7 +88,7 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
   - **Duplicate marks** — `duplicates.ts` (the shape and checks of `duplicates`) and `LedgerStore`: `ledger_transactions.duplicate_of` holds the transaction that the owner says a row is a duplicate of. `LedgerStore.classify` plans the entries (`planMarks`) by their joint result: no marked transaction may be the duplicate of a marked one, so a chain or a circle cannot arise, and a call that would make one is `conflict`. A mark changes neither state nor category, writes the trace and not the change log, and raises the classification revision. A row marked in a call is not checked by a token of that call. Nothing sets a mark automatically, and `duplicate_group` (Compare) stays as it is.
   - **Tags** — `tags.ts` (the shape and checks of `tags`) and `LedgerStore`: the tables `ledger_tags` and `ledger_transaction_tags` (schema step 11), so that a rename changes no transaction. `LedgerStore.classify` plans every entry on the state before the call: `matchingIds` resolves a filter with the same `resolveFilter` and `matching` as the list, without its pages, and then the entries are applied in their order. A changed tag raises the classification revision and writes neither the trace nor the change log. A transaction carries at most `TAGS_MAX` (20) tags, counted after the whole call.
   - **Filter set and lists** — `filter.ts` declares the filter set and checks a filter argument, `period.ts` cuts the presets in the owner's timezone (weeks run Saturday to Friday), `filter-sql.ts` holds the SQL conditions, among them the one definition of "open", "needs review" (which includes what a re-request found and every pending correction) and `counts_in_totals`. `filterConditions` hides marked duplicates unless the filter has `marked_duplicate`, the query names ids, or `needs_review: true` finds one with a pending correction; the counts of `ledger_status` use the same conditions (`OPEN_UNMARKED`), so each equals its list. `LedgerStore.resolveFilter` answers every unknown name with `not_found`. `cursor.ts` makes the opaque cursor of every list: the position after the last row plus a fingerprint of the query, nothing stored. Tagging and figures reuse the same filter set. `has_account`, `has_card`, `has_merchant` and `has_tag` select what has no name to filter by, so that every group of a breakdown can be listed.
-  - **Figures** — `LedgerStore.figures` is the one calculation of income, outcome and count over the rows that a resolved filter matches, for the rows that count in totals per set of values of a breakdown (`BREAKDOWN_VALUES` and `tagValues` in `filter-sql.ts`), and per reason (`LEFT_OUT_REASON`) for the others. A row is in one set, also with several tags, so `summarise` in `figures.ts` can put it in the group of each tag and still count it once in `other` and `total`; it also orders the groups and names as many as the limit allows. Sums are exact integers in minor units of the base currency. `list_transactions` (`include_summary`, by category) reads the figures in the same synchronous step as the page; `analyze_transactions` is the other caller.
+  - **Figures** — `LedgerStore.figures` is the one calculation of income, outcome and count over the rows that a resolved filter matches, for the rows that count in totals per set of values of each breakdown (`BREAKDOWN_VALUES`, `DAY_VALUE` and `tagValues` in `filter-sql.ts`), and per reason (`LEFT_OUT_REASON`) for the others. A row is in one set, also with several tags, so `summarise` in `figures.ts` can put it in the group of each tag and still count it once in `other` and `total`; it also orders the groups, names as many as the limit allows, and puts the groups of a second breakdown inside those of the first. A time breakdown reads days: `dayFinder` in `dates.ts`, registered as an SQL function, gives the day on which the period filter puts an instant, and `intoBuckets` in `buckets.ts` puts the days into the buckets of the period. Sums are exact integers in minor units of the base currency. `list_transactions` (`include_summary`, by category) reads the figures in the same synchronous step as the page; `analyze_transactions` is the other caller.
 - **`tools/actions.ts`** — what the four tools with an `action` argument share: `field` (an argument shown with its type and checked in the handler), `parseAction` and `refuseUnusedFields`.
 - **`tools/query.ts`** — what `list_transactions` and `analyze_transactions` share: the check of argument names, the figures as text, the period, `sources` and `incomplete`.
 - **`tools/paging.ts`, `tools/raw-text.ts`** — the paging arguments, the source page shared by `ledger_status` and `manage_accounts` and the account, card, category, tag and merchant pages (`planListPage`); the one rule that shortens raw message text (500 characters) in bank tool answers; `list_transactions`, `manage_templates` and `sample_messages` use it.
diff --git a/packages/bank-mcp/docs/guide/overview.md b/packages/bank-mcp/docs/guide/overview.md
index 5317502..8221780 100644
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -8,7 +8,7 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
 |----------|--------------|
 | Set up the expense ledger | `ledger_status` (expect `setup_required`) → `sample_messages` → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `manage_templates` for the chat, whose effect shows what each template reads → `ledger_status` |
 | List stored transactions | `list_transactions` with a `filter`, then the same call with `cursor` until `next_cursor` is `null` |
-| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one breakdown → report `groups` and `total` with `unvalued` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
+| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one or two breakdowns, such as `["month", "category"]` → report `groups` and `total` with `unvalued` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
 | Close a gap in history | `manage_accounts` (`request_range`) → `list_transactions` with `needs_review` |
 | Keep accounts and cards | `list_transactions` (read `account_identifier`) → `manage_accounts` (`add_account`, then `add_card`) → `list_transactions` with `accounts` or `cards` in `filter` |
 | Keep categories | `manage_categories` (`list_categories`, then `add_category`) → `list_transactions` with `categories` in `filter` |
@@ -28,7 +28,7 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
 - **A duplicate is marked, never deleted:** `possible_duplicates` of a row is only a hint. When the owner says that two rows are one payment, `duplicates` of `classify_transactions` marks the copy: it is hidden from lists, counts in no figure and needs no review, until it is unmarked. Any row can be marked, such as the copies of an export that was imported with a wrong timezone.
 - **Tags are free labels:** `manage_categories` keeps them, and one entry of `tags` in `classify_transactions` puts them on every transaction that a filter matches, or on given ids. They fit any state and change neither state nor totals. The server never sets one by itself.
 - **A cancelled charge is two transactions:** a template with `reversal: true` marks the bank's cancellation message, which its `transaction_id` alone then checks. The cancelled charge itself is marked by the owner, with `refunded: true`.
-- **Two tools for transactions:** `analyze_transactions` answers how much: totals and one breakdown for any filter. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
+- **Two tools for transactions:** `analyze_transactions` answers how much: totals and up to two breakdowns for any filter, also by day, week, month, quarter or year. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
 - **`ledger_status`, `list_transactions` and `analyze_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Add the chat as a source before its templates: without the source the effect of a template write checks no message. After a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` or `analyze_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
 - **Templates persist per chat:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and used by `ledger_status`, `list_transactions` and `analyze_transactions` in all future sessions. No need to re-derive patterns each session.
 - **Templates are shared, not per-account:** on one data root every account sees the same saved templates — the intentional trusted-tenant model.
diff --git a/packages/bank-mcp/docs/guide/tools/analyze_transactions.md b/packages/bank-mcp/docs/guide/tools/analyze_transactions.md
index 60bca8f..b3d403b 100644
--- a/packages/bank-mcp/docs/guide/tools/analyze_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/analyze_transactions.md
@@ -1,6 +1,6 @@
 # analyze_transactions
 
-**When to use:** For every question about how much: what was spent this month, on what, with which card, at which merchant, on a trip. It totals the stored transactions that a filter matches and breaks them down by one thing. It fetches new messages of the queried sources from LINE first, and returns figures only. Never add amounts up yourself.
+**When to use:** For every question about how much: what was spent this month, on what, with which card, at which merchant, on a trip. It totals the stored transactions that a filter matches and breaks them down by one thing or by two, also over time. It fetches new messages of the queried sources from LINE first, and returns figures only. Never add amounts up yourself.
 
 **Prerequisites:** The same as `list_transactions`: a source and templates for its chat. Before the first source it answers `setup_required`.
 
@@ -13,8 +13,8 @@ All are optional. Without any, the answer totals every transaction but the marke
 | Argument | Meaning |
 |---|---|
 | `filter` | The filter of `list_transactions`, whose guide describes every field, such as `{ "period": "this_month" }`. All filter fields go inside it. |
-| `group_by` | A list with one breakdown: `["category"]`, `["source"]`, `["account"]`, `["card"]`, `["merchant"]`, `["currency"]` or `["tag"]`. Without it, or with an empty list, only the totals are returned. |
-| `limit` | The most groups to name, 1 to 100, default 20. |
+| `group_by` | A list with one or two breakdowns: `category`, `source`, `account`, `card`, `merchant`, `currency`, `tag`, or a time bucket: `day`, `week`, `month`, `quarter`, `year`. Such as `["category"]`, or `["month", "category"]` for the categories within each month, see [Two breakdowns](#two-breakdowns). At most one is a time bucket. Without it, or with an empty list, only the totals are returned. |
+| `limit` | The most groups to name of each breakdown, 1 to 100, default 20. Time buckets are never limited. |
 
 ## Result
 
@@ -48,15 +48,63 @@ All are optional. Without any, the answer totals every transaction but the marke
 
 - All amounts are exact decimals in `base_currency`. `net` is `income` minus `outcome` and has a `-` when more went out.
 - `total` covers every transaction that the filter matches and that is income or spending, each once. It does not depend on `group_by` or `limit`.
-- `groups` has one entry per value, the ones with the most money moved in and out first. The value is under the name of the breakdown: a name for `category`, `merchant` and `tag`, a code for `currency`, `{ id, name }` for `account` and `card`, `{ source_id, label }` for `source`. An account includes its cards.
+- `groups` has one entry per value; time buckets come in time order, see [Over time](#over-time), other values with the most money moved in and out first. The value is under the name of the breakdown: a name for `category`, `merchant` and `tag`, a code for `currency`, `{ id, name }` for `account` and `card`, `{ source_id, label }` for `source`. An account includes its cards.
 - The transactions without a value come last and are always named, on top of `limit`: `uncategorised` for a category, `null` for an account, a card, a merchant or a tag.
 - `share` is the part of the `income` and of the `outcome` of `total`, in percent with one digit after the point, `null` when that total is zero. Rounded shares need not add up to 100.
-- `other` sums the groups beyond `limit` and says how many they are in `group_count`; it is `null` when all are named. Raise `limit` or narrow the filter to see them.
+- `other` sums the groups beyond `limit` and says how many they are in `group_count`; it is `null` when all are named, and time buckets are never in it. Raise `limit` or narrow the filter to see them.
 - With `tag`, a transaction is in the group of each of its tags. The groups may overlap and add up to more than `total`; `other` holds each transaction of the unnamed tags once, also one that a named tag has too. When the filter has `tags`, only these tags have a group.
 - `left_out` holds what is no income or spending and in no other figure, by reason: `duplicate`, `reversal`, `refunded`, `internal_transfer`.
 - A transaction without a base amount is in its `count` and in no amount. `unvalued` has those amounts, the left-out ones included.
 - `period`, `sources` and `incomplete` are those of `list_transactions`.
 
+## Over time
+
+A time bucket answers "how did it develop": the category Car&Bike by month is one call, everything tagged "AI" by quarter another.
+
+```json
+{ "filter": { "period": "this_year", "categories": ["Car&Bike"] }, "group_by": ["month"] }
+{ "filter": { "tags": ["AI"] }, "group_by": ["quarter"] }
+```
+
+```json
+{
+  "month": { "from": "2026-05-01", "to": "2026-05-31" }, "income": "0.00", "outcome": "2400.00", "net": "-2400.00", "count": 3,
+  "share": { "income": null, "outcome": "30.0" }, "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31" }
+}
+```
+
+- The bucket before is the comparison: compare a month with the entry before it, and make no second call for the previous period.
+- A bucket states its first and last day. A week runs from Saturday to Friday. A transaction is on its day in the owner's timezone, as in the `period` of a filter.
+- The first and the last bucket end where the period ends, so they may be shorter than the others: say so when you compare them.
+- Every bucket of the period is there, one without transactions with zeros. Without `date_from` they start with the first transaction that counts; without `date_to` they end today, or with the last transaction when that is later.
+
+## Two breakdowns
+
+With two, the first one is outside: each of its groups has `groups` and `other` of its own by the second. `["month", "category"]` gives the categories of each month, `["category", "month"]` the months of each category.
+
+```json
+{
+  "month": { "from": "2026-05-01", "to": "2026-05-31" }, "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40,
+  "share": { "income": "50.0", "outcome": "40.0" }, "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31" },
+  "groups": [
+    {
+      "category": "Food", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
+      "share": { "income": "0.0", "outcome": "25.0" },
+      "filter": { "date_from": "2026-05-01", "date_to": "2026-05-31", "categories": ["Food"] }
+    }
+  ],
+  "other": {
+    "group_count": 3, "income": "52000.00", "outcome": "3000.00", "net": "49000.00", "count": 15,
+    "share": { "income": "50.0", "outcome": "15.0" }
+  }
+}
+```
+
+- `share` is always the part of `total` of the whole answer, also in an inner group.
+- With a time bucket outside, every bucket names the same inner groups, chosen by their size over the whole period, so they can be compared line by line. One without transactions in a bucket has zeros there, and `group_count` of `other` is the same in every bucket.
+- Otherwise each outer group names its own largest inner groups.
+- An answer has at most 1,000 groups, inner ones included. A call that would give more is `invalid_argument`: take a longer time bucket, a shorter period or a lower `limit`.
+
 ## Rows behind a figure
 
 `filter` of the answer selects exactly the transactions of `total`: the filter of the call with the days of the period, so it still means the same days tomorrow, and `counts_in_totals: true`. The `filter` of a group holds the fields that differ: replace these fields and keep the others. For the first group above:
@@ -65,9 +113,9 @@ All are optional. Without any, the answer totals every transaction but the marke
 { "filter": { "date_from": "2026-06-01", "date_to": "2026-06-30", "counts_in_totals": true, "merchants": ["7-Eleven"] } }
 ```
 
-`list_transactions` with it returns the 25 rows. `other` has no filter: raise `limit` first. For the rows of `left_out`, use `counts_in_totals: false`.
+`list_transactions` with it returns the 25 rows. The `filter` of a group inside another holds the fields of both, so take only that one. `other` has no filter: raise `limit` first. For the rows of `left_out`, use `counts_in_totals: false`.
 
-When the call itself has `counts_in_totals: false`, nothing it matches is income or spending: `total` is zero, there are no groups, `filter` is `null`, and the figures are in `left_out`.
+When the call itself has `counts_in_totals: false`, nothing it matches is income or spending: `total` is zero, there are no groups but the buckets of a time breakdown, with zeros, `filter` is `null` everywhere, and the figures are in `left_out`.
 
 ## When LINE cannot be read
 
diff --git a/packages/server/docs/guide/overview.md b/packages/server/docs/guide/overview.md
index 7a70d39..78ab471 100644
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -9,7 +9,7 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
 | Set up the expense ledger | `ledger_status` (expect `setup_required`) → `sample_messages` → `manage_accounts` (`add_source` with `base_currency` + `owner_timezone`) → `manage_templates` for the chat, whose effect shows what each template reads → `ledger_status` |
 | List stored transactions | `list_transactions` with a `filter`, then the same call with `cursor` until `next_cursor` is `null` |
 | Browse chats & messages | `list_chats` → `get_messages` → `get_image` (optional) |
-| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one breakdown → report `groups` and `total` with `unvalued` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
+| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one or two breakdowns, such as `["month", "category"]` → report `groups` and `total` with `unvalued` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
 | Close a gap in history | `manage_accounts` (`request_range`) → `list_transactions` with `needs_review` |
 | Keep accounts and cards | `list_transactions` (read `account_identifier`) → `manage_accounts` (`add_account`, then `add_card`) → `list_transactions` with `accounts` or `cards` in `filter` |
 | Keep categories | `manage_categories` (`list_categories`, then `add_category`) → `list_transactions` with `categories` in `filter` |
@@ -30,7 +30,7 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
 - **A duplicate is marked, never deleted:** `possible_duplicates` of a row is only a hint. When the owner says that two rows are one payment, `duplicates` of `classify_transactions` marks the copy: it is hidden from lists, counts in no figure and needs no review, until it is unmarked. Any row can be marked, such as the copies of an export that was imported with a wrong timezone.
 - **Tags are free labels:** `manage_categories` keeps them, and one entry of `tags` in `classify_transactions` puts them on every transaction that a filter matches, or on given ids. They fit any state and change neither state nor totals. The server never sets one by itself.
 - **A cancelled charge is two transactions:** a template with `reversal: true` marks the bank's cancellation message, which its `transaction_id` alone then checks. The cancelled charge itself is marked by the owner, with `refunded: true`.
-- **Two tools for transactions:** `analyze_transactions` answers how much: totals and one breakdown for any filter. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
+- **Two tools for transactions:** `analyze_transactions` answers how much: totals and up to two breakdowns for any filter, also by day, week, month, quarter or year. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
 - **`ledger_status`, `list_transactions` and `analyze_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Add the chat as a source before its templates: without the source the effect of a template write checks no message. After a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` or `analyze_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
 - **Message cache:** Every message fetched is stored in a local SQLite database under the server's data folder. The cache persists history beyond LINE's ~2-week API window — `since` dates from months ago work without special configuration.
 - **Templates persist:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and used by `ledger_status`, `list_transactions` and `analyze_transactions` in all future sessions. No need to re-derive patterns each session.
````

- [ ] **Step 2: Run the `Verify` command of task 3.1** — expected: all pass, no `one breakdown` left in the documents.

- [ ] **Step 3: Commit** `docs: describe time buckets and two breakdowns`

## Task 3.2: Gate

- [ ] **Step 1: Run `./verify task-end`** on the committed, clean checkout (shell timeout at least 320 s) — expected: exit 0. `verify:all` is not needed: no Docker file and no line-client packaging is touched.
- [ ] **Step 2: Write `handoff.md`** in this folder from `openspec/templates/handoff.md`: the results, the change size outside `openspec/changes/` against the estimate (about 900 lines, 10 files; the prototype: 17 files, +727 / -92), and the two replaced test rows.
- [ ] **Step 3: Commit** `docs(openspec): record the gate of break-figures-down-over-time` and run `./verify task-end` again before the push.
