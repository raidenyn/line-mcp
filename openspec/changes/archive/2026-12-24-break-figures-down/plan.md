Planning: detailed

# Break Figures Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** `analyze_transactions` totals what a filter matches, with at most one breakdown, and gives for each figure the filter that lists its transactions.

**Architecture:** `LedgerStore.figures` reads one grouped query over the conditions of the list: one row per set of values of the breakdown for what counts, one per reason for the rest. `summarise` in `ledger/figures.ts`, a pure function, builds groups, `other` and `total`. `list_transactions` uses both for its summary and the new tool for its answer; `tools/query.ts` holds the parts of the answer both share.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (request, answer, store), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- `COUNTS_IN_TOTALS` alone decides what counts; figures are calculated in `LedgerStore.figures` and `summarise` only.
- Sums and shares are `bigint` arithmetic; no floating point.
- After the refresh the tool reads `unvalued`, `figures` and the settings with no `await` in between.
- The answer of `list_transactions` does not change, `include_summary` included.
- Every argument rule is checked in the handler (`invalid_argument`), before names and before any fetch.
- No schema step, no index, nothing stored.
- No SQL statement of the ledger holds the word `categories` alone (`packages/server/src/legacy-categories.test.ts`).
- `get_transactions` and `summarize_transactions` stay out of every guide and tool description.
- Cognitive complexity of a function at most 15; `filterConditions` is at its own limit of 30 and gets one call, no branch.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong, with their tests:

1. A transaction with two tags that are both beyond the limit is in `other` once ("names the largest groups and the one without a value, and sums the rest once", "counts a transaction with several values in each group, and once in other and in total").
2. The filter names a tag and a match carries another one too: no group for that other tag, whose filter would list too much ("has groups only for the tags that the filter names").
3. The group of an account without a card, when the request names the account: the filters combined give the account's own transactions ("replaces the names of the request in the filter of a group and keeps its other fields").
4. The week ends between the two calls: the answer's filter has days and no preset ("gives the figures by …, and the rows behind each by its filter").
5. `counts_in_totals: false` with a breakdown: `groups: []`, `other: null`, `filter: null` ("has nothing to total when only what does not count is asked for").
6. Two cards of the same name are two groups ("keeps two values of one name apart, ordered by id").

## Dependencies and intermediate states

1.1 → 1.2 → 2.1 → 3.1 → 3.2. The code and tests below ran in a throwaway prototype on `9353e3a`, the base of this branch, and the diffs come from it, one commit for each task. With all of it, lint and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke/mock-line-smoke.test.ts` passed; the Docker smoke did not run there.

- After 1.1 nothing changes for a client. After 1.2 the filter has four more fields that no guide describes yet. After 2.1 the tool is complete, and overviews and counts in the documents follow in 3.1. Each state can be merged.

The task names tests that failed once on a loaded machine: two in `tests/smoke/process-harness.test.ts`, "reports an outage, ingests an export during it, and recovers" in `mock-line-smoke.test.ts`, "refuses a cursor of another list, filter or order" in `list-transactions.test.ts` and two in `manage-templates.test.ts`. Run such a file alone before looking for a cause in the change, and do not weaken it.

**Applying a diff:** each block is a patch. Save it to a file outside the worktree and run `git apply` on it, for those of 3.1 `git apply --unidiff-zero`, since they have no context lines. A hunk that no longer fits is applied by its meaning.

---

## Task 1.1: Figures for any breakdown

**Files:**
- Create: `packages/bank-mcp/src/tools/query.ts`
- Modify: `figures.ts`, `filter-sql.ts` and `ledger-store.ts` in `packages/bank-mcp/src/ledger/`, `packages/bank-mcp/src/tools/list-transactions.ts`
- Test: `packages/bank-mcp/src/ledger/figures.test.ts`

**Interfaces**

- Consumes: `LedgerStore.matching`, `LEFT_OUT_REASON`, `ACCOUNT_JOIN`, `CATEGORY_JOIN`, `MERCHANT_JOIN`, `formatAmount`, `minorDigits`, `FILTER_SCHEMA`.
- Produces: `BREAKDOWNS`, `Breakdown`, `GROUPS_DEFAULT = 20`, `GROUPS_MAX = 100`, `GroupValue`, `FigureRow`, `FigureGroup`, `FigureSummary`, `summarise(found, limit)`, `shareTenths(part, total): bigint | null`; `BREAKDOWN_VALUES`, `tagValues(only)`; `LedgerStore.figures(owner, { resolved, ids }, breakdown): FigureRow[]`; `refuseUnknownArguments`, `toPeriod`, `toFigures`, `toLeftOut`, `fetchFields` in `tools/query.ts`.

- [ ] **Step 1: Write the tests**

````diff
--- a/packages/bank-mcp/src/ledger/figures.test.ts
+++ b/packages/bank-mcp/src/ledger/figures.test.ts
@@ -1,11 +1,39 @@
 import { describe, expect, it } from 'vitest';
-import { summarise, type FigureGroup } from './figures';
+import { shareTenths, summarise, type FigureRow } from './figures';
+
+const row = (names: string[], outcome: bigint, ids = names): FigureRow => (
+  { values: names.map((name, index) => ({ id: ids[index], name })), left_out: null, income: 0n, outcome, count: 1 }
+);
+const labels = (rows: FigureRow[], limit = 20): unknown[] => summarise(rows, limit).groups.map(({ value }) => value && value.name);
 
 describe('summarise', () => {
-  it('orders categories of the same size and count by name, however they were read', () => {
-    const group = (category: string | null): FigureGroup => ({ category, left_out: null, income: 0n, outcome: 5n, count: 1 });
-    for (const read of [[null, 'C', 'B', 'A'], ['A', null, 'B', 'C']]) {
-      expect(summarise(read.map(group)).groups.map(({ category }) => category)).toEqual(['A', 'B', 'C', null]);
+  it('orders groups of the same size and count by name, however they were read', () => {
+    for (const read of [[[], ['C'], ['B'], ['A']], [['A'], [], ['B'], ['C']]]) {
+      expect(labels(read.map((names) => row(names, 5n)))).toEqual(['A', 'B', 'C', null]);
     }
   });
+
+  it('keeps two values of one name apart, ordered by id', () => {
+    for (const ids of [['1', '2'], ['2', '1']]) {
+      const { groups } = summarise(ids.map((id) => row(['Visa'], 5n, [id])), 20);
+      expect(groups.map(({ value }) => value!.id)).toEqual(['1', '2']);
+    }
+  });
+
+  it('counts a transaction with several values in each group, and once in other and in total', () => {
+    const { total, groups, other } = summarise([row(['A', 'B', 'C'], 4n), row(['A'], 3n), row(['C'], 1n), row([], 9n)], 1);
+    expect(groups).toEqual([
+      { value: { id: 'A', name: 'A' }, income: 0n, outcome: 7n, count: 2 }, { value: null, income: 0n, outcome: 9n, count: 1 },
+    ]);
+    expect(other).toEqual({ groups: 2, income: 0n, outcome: 5n, count: 2 });
+    expect(total).toEqual({ income: 0n, outcome: 17n, count: 4 });
+  });
+});
+
+describe('shareTenths', () => {
+  it.each([
+    [1n, 3n, 333n], [2n, 3n, 667n], [1n, 2000n, 1n], [1n, 2001n, 0n], [0n, 5n, 0n], [5n, 5n, 1000n], [0n, 0n, null],
+  ])('%i of %i is %s tenths of a percent', (part, total, tenths) => {
+    expect(shareTenths(part, total)).toBe(tenths);
+  });
 });
````

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/figures.test.ts`
Expected: all 10 tests fail, those of `shareTenths` with "shareTenths is not a function".

- [ ] **Step 3: Write the code**

````diff
--- a/packages/bank-mcp/src/ledger/figures.ts
+++ b/packages/bank-mcp/src/ledger/figures.ts
@@ -4,4 +4,9 @@ export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number];
 
-/** The most categories an answer names; `other` sums the rest. */
-export const CATEGORY_GROUPS_MAX = 20;
+/** What figures can be broken down by. */
+export const BREAKDOWNS = ['category', 'source', 'account', 'card', 'merchant', 'currency', 'tag'] as const;
+export type Breakdown = (typeof BREAKDOWNS)[number];
+
+/** How many groups an answer names unless it is asked for another number; `other` sums the rest. */
+export const GROUPS_DEFAULT = 20;
+export const GROUPS_MAX = 100;
 
@@ -14,5 +19,11 @@ export interface Figures {
 
-/** The transactions of one category (`null` without one) that count, or those left out for one reason. */
-export interface FigureGroup extends Figures {
-  category: string | null;
+/** One value of a breakdown. What has no id of its own is known by its name; `name` is `null` for a source without a label. */
+export interface GroupValue {
+  id: string;
+  name: string | null;
+}
+
+/** Transactions that count and share the same values of a breakdown (several tags, or none), or those left out for one reason. */
+export interface FigureRow extends Figures {
+  values: readonly GroupValue[];
   left_out: LeftOutReason | null;
@@ -20,8 +31,14 @@ export interface FigureGroup extends Figures {
 
-export interface CategorySummary {
+/** The transactions with one value, `null` for those without any. */
+export interface FigureGroup extends Figures {
+  value: GroupValue | null;
+}
+
+export interface FigureSummary {
+  /** Every transaction that counts, once. */
   total: Figures;
-  /** The categories by size, largest first; `null`, the transactions without one, comes last. */
-  groups: Array<Figures & { category: string | null }>;
-  /** The categories beyond the limit, `null` when all are named. */
-  other: (Figures & { categories: number }) | null;
+  /** The groups by size, largest first; `null`, the transactions without a value, comes last. */
+  groups: FigureGroup[];
+  /** The groups beyond the limit, each of their transactions once; `null` when all are named. */
+  other: (Figures & { groups: number }) | null;
   left_out: Array<Figures & { reason: LeftOutReason }>;
@@ -39,20 +56,39 @@ function sum(figures: readonly Figures[]): Figures {
 
-/** By the money moved in and out, then by the count; the name makes the order repeatable. */
-function largestFirst(a: FigureGroup, b: FigureGroup): number {
+function byText(a: string, b: string): number {
+  if (a === b) return 0;
+  return a < b ? -1 : 1;
+}
+
+/** By the money moved in and out, then by the count; name and id make the order repeatable. */
+function largestFirst(a: Figures & { value: GroupValue }, b: Figures & { value: GroupValue }): number {
   const [sizeA, sizeB] = [a.income + a.outcome, b.income + b.outcome];
   if (sizeA !== sizeB) return sizeA > sizeB ? -1 : 1;
-  return b.count - a.count || (a.category! < b.category! ? -1 : 1);
+  return b.count - a.count || byText(a.value.name ?? a.value.id, b.value.name ?? b.value.id) || byText(a.value.id, b.value.id);
 }
 
-/** Orders and caps the groups that `LedgerStore.figures` read. */
-export function summarise(found: readonly FigureGroup[]): CategorySummary {
-  const counted = found.filter((group) => group.left_out === null);
-  const named = counted.filter((group) => group.category !== null).sort(largestFirst);
-  const rest = named.slice(CATEGORY_GROUPS_MAX);
+/** One group per value: a transaction with several values is in each of their groups. */
+function valueGroups(rows: readonly FigureRow[]): Array<Figures & { value: GroupValue }> {
+  const found = new Map<string, { value: GroupValue; rows: FigureRow[] }>();
+  for (const row of rows) {
+    for (const value of row.values) {
+      const group = found.get(value.id);
+      if (group) group.rows.push(row);
+      else found.set(value.id, { value, rows: [row] });
+    }
+  }
+  return [...found.values()].map((group) => ({ value: group.value, ...sum(group.rows) }));
+}
+
+/** Orders the groups of what `LedgerStore.figures` read and names at most `limit` of them. */
+export function summarise(found: readonly FigureRow[], limit: number): FigureSummary {
+  const counted = found.filter((row) => row.left_out === null);
+  const without = counted.filter((row) => row.values.length === 0);
+  const named = valueGroups(counted).sort(largestFirst);
+  const rest = new Set(named.slice(limit).map(({ value }) => value.id));
   return {
     total: sum(counted),
-    groups: [...named.slice(0, CATEGORY_GROUPS_MAX), ...counted.filter((group) => group.category === null)],
-    other: rest.length > 0 ? { categories: rest.length, ...sum(rest) } : null,
+    groups: [...named.slice(0, limit), ...(without.length > 0 ? [{ value: null, ...sum(without) }] : [])],
+    other: rest.size > 0 ? { groups: rest.size, ...sum(counted.filter((row) => row.values.some(({ id }) => rest.has(id)))) } : null,
     left_out: LEFT_OUT_REASONS.flatMap((reason) => (
-      found.filter((group) => group.left_out === reason).map((group) => ({ reason, ...sum([group]) }))
+      found.filter((row) => row.left_out === reason).map((row) => ({ reason, ...sum([row]) }))
     )),
@@ -60 +96,6 @@ export function summarise(found: readonly FigureGroup[]): CategorySummary {
 }
+
+/** `part` of `total` in tenths of a percent, rounded half up; `null` when there is no total. */
+export function shareTenths(part: bigint, total: bigint): bigint | null {
+  return total === 0n ? null : (2000n * part + total) / (2n * total);
+}
--- a/packages/bank-mcp/src/ledger/filter-sql.ts
+++ b/packages/bank-mcp/src/ledger/filter-sql.ts
@@ -1,2 +1,3 @@
 import { dayMs, startOfDay } from './dates';
+import type { Breakdown } from './figures';
 import type { TransactionFilter } from './filter';
@@ -63,2 +64,25 @@ export const TAG_NAMES = `(
 
+/** One value of a transaction as a JSON list of `[id, name]`, empty when `id` is null. */
+const oneValue = (id: string, name: string): string => `CASE WHEN ${id} IS NULL THEN '[]' ELSE json_array(json_array(${id}, ${name})) END`;
+
+/**
+ * The values of a transaction `t` in a breakdown, as a JSON list of `[id, name]`, over its source `s`,
+ * `ACCOUNT_JOIN`, `CATEGORY_JOIN` and `MERCHANT_JOIN`. An expression gives the same text for the same values.
+ */
+export const BREAKDOWN_VALUES: Record<Exclude<Breakdown, 'tag'>, string> = {
+  category: oneValue('g.name', 'g.name'),
+  source: oneValue('s.source_id', 's.label'),
+  account: oneValue('COALESCE(p.id, a.id)', 'COALESCE(p.name, a.name)'),
+  card: oneValue('CASE WHEN a.parent IS NOT NULL THEN a.id END', 'a.name'),
+  merchant: oneValue('h.name', 'h.name'),
+  currency: oneValue('t.currency', 't.currency'),
+};
+
+/** The same for the tags; `only` keeps those that the parameter `@tag_ids` names. */
+export const tagValues = (only: boolean): string => `(
+  SELECT json_group_array(json_array(l.name, l.name) ORDER BY l.id)
+  FROM ledger_transaction_tags x
+  JOIN ledger_tags l ON l.id = x.tag_id
+  WHERE x.transaction_id = t.id${only ? ' AND l.id IN (SELECT value FROM json_each(@tag_ids))' : ''})`;
+
 /** The name under which the store registers `minorDigits` of `money.ts` for SQL. */
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -23,8 +23,8 @@ import { LedgerError, atField, fetchError, invalidArgument } from './errors';
 import type { MessageRead, TransactionFacts } from './facts';
-import type { FigureGroup } from './figures';
+import type { Breakdown, FigureRow } from './figures';
 import { UNCATEGORISED, type TransactionFilter } from './filter';
 import {
-  ACCOUNT_JOIN, CATEGORY_JOIN, COUNTS_IN_TOTALS, HAS_CORRECTION, LEFT_OUT_REASON, MERCHANT_JOIN, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN,
+  ACCOUNT_JOIN, BREAKDOWN_VALUES, CATEGORY_JOIN, COUNTS_IN_TOTALS, HAS_CORRECTION, LEFT_OUT_REASON, MERCHANT_JOIN, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN,
   OPEN_UNMARKED, POSSIBLE_DUPLICATES, TAG_NAMES,
-  filterConditions, type CategoryChoice,
+  filterConditions, tagValues, type CategoryChoice,
 } from './filter-sql';
@@ -313,2 +313,8 @@ interface PlannedDecision {
 
+/** The SQL of a transaction's values in a breakdown, `null` being none. */
+function breakdownValues(breakdown: Breakdown | null, { tags }: ResolvedFilter): string {
+  if (breakdown === null) return `'[]'`;
+  return breakdown === 'tag' ? tagValues(tags !== null) : BREAKDOWN_VALUES[breakdown];
+}
+
 const SETTINGS_COLUMNS = 'base_currency, timezone, revision';
@@ -1690,9 +1696,11 @@ export class LedgerStore {
    * The one calculation of figures: income, outcome and count of all that a
-   * query matches, whatever its page, per category for the transactions that
-   * count in totals and per reason for the others.
+   * query matches, whatever its page. Transactions that count in totals come per
+   * set of values of the breakdown (one value, several tags, or none), so each is
+   * in one row; the others come per reason. A breakdown by tag of a query that
+   * names tags knows only these.
    */
-  figures(owner: string, { resolved, ids }: Pick<TransactionQuery, 'resolved' | 'ids'>): FigureGroup[] {
+  figures(owner: string, { resolved, ids }: Pick<TransactionQuery, 'resolved' | 'ids'>, breakdown: Breakdown | null): FigureRow[] {
     const { conditions, params } = this.matching(owner, resolved, ids);
     const rows = this.database.prepare(`
-      SELECT found.left_out, CASE WHEN found.left_out IS NULL THEN found.category END AS category, COUNT(*) AS count,
+      SELECT found.left_out, CASE WHEN found.left_out IS NULL THEN found.group_values ELSE '[]' END AS group_values, COUNT(*) AS count,
              CAST(SUM(CASE found.direction WHEN 'in' THEN found.base_amount ELSE 0 END) AS TEXT) AS income,
@@ -1700,3 +1708,4 @@ export class LedgerStore {
       FROM (
-        SELECT ${LEFT_OUT_REASON} AS left_out, g.name AS category, t.direction, COALESCE(t.base_amount, 0) AS base_amount
+        SELECT ${LEFT_OUT_REASON} AS left_out, ${breakdownValues(breakdown, resolved)} AS group_values,
+               t.direction, COALESCE(t.base_amount, 0) AS base_amount
         FROM ledger_transactions t
@@ -1705,2 +1714,3 @@ export class LedgerStore {
         ${CATEGORY_JOIN}
+        ${MERCHANT_JOIN}
         WHERE ${conditions.join(' AND ')}
@@ -1708,4 +1718,10 @@ export class LedgerStore {
       GROUP BY 1, 2
-    `).all(params) as Array<Pick<FigureGroup, 'left_out' | 'category' | 'count'> & { income: string; outcome: string }>;
-    return rows.map(({ income, outcome, ...group }) => ({ ...group, income: BigInt(income), outcome: BigInt(outcome) }));
+    `).all(params) as Array<Pick<FigureRow, 'left_out' | 'count'> & { group_values: string; income: string; outcome: string }>;
+    return rows.map(({ group_values: values, left_out, count, income, outcome }) => ({
+      left_out,
+      values: (JSON.parse(values) as Array<[string, string | null]>).map(([id, name]) => ({ id, name })),
+      count,
+      income: BigInt(income),
+      outcome: BigInt(outcome),
+    }));
   }
--- a/packages/bank-mcp/src/tools/list-transactions.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.ts
@@ -5,4 +5,3 @@ import { encodeAckToken, fingerprint, isReviewList } from '../ledger/acknowledge
 import { decodeCursor, encodeCursor, isPosition, queryHash } from '../ledger/cursor';
-import { fetchError, invalidArgument } from '../ledger/errors';
-import { summarise, type CategorySummary, type Figures } from '../ledger/figures';
+import { GROUPS_DEFAULT, summarise, type FigureSummary } from '../ledger/figures';
 import { FILTER_SCHEMA, UNCATEGORISED, comparedFilter, parseFilter, type TransactionFilter } from '../ledger/filter';
@@ -16,2 +15,3 @@ import { toFactValues, toLoggedValues } from './logged-values';
 import { PAGING_FIELDS } from './paging';
+import { fetchFields, refuseUnknownArguments, toFigures, toLeftOut, toPeriod } from './query';
 import { truncateRawText } from './raw-text';
@@ -133,15 +133,8 @@ function toRow(
 
-function toFigures({ income, outcome, count }: Figures, base: string): Record<string, unknown> {
-  const digits = minorDigits(base);
-  return {
-    income: formatAmount(income, digits), outcome: formatAmount(outcome, digits), net: formatAmount(income - outcome, digits), count,
-  };
-}
-
-function toSummary({ total, groups, other, left_out: leftOut }: CategorySummary, base: string): Record<string, unknown> {
+function toSummary({ total, groups, other, left_out: leftOut }: FigureSummary, base: string): Record<string, unknown> {
   return {
     total: toFigures(total, base),
-    groups: groups.map((group) => ({ category: group.category ?? UNCATEGORISED, ...toFigures(group, base) })),
-    other: other && { categories: other.categories, ...toFigures(other, base) },
-    left_out: leftOut.map((group) => ({ reason: group.reason, ...toFigures(group, base) })),
+    groups: groups.map((group) => ({ category: group.value?.name ?? UNCATEGORISED, ...toFigures(group, base) })),
+    other: other && { categories: other.groups, ...toFigures(other, base) },
+    left_out: toLeftOut(leftOut, base),
   };
@@ -149,17 +142,2 @@ function toSummary({ total, groups, other, left_out: leftOut }: CategorySummary,
 
-/** Says, for each source whose catch-up failed, that the list may not be full. */
-function incompleteEntries(refreshed: readonly SourceRefresh[]): Array<Record<string, unknown>> {
-  return refreshed.flatMap(({ provider, source_id, last_caught_up_at, error }) => error
-    ? [{
-        provider,
-        source_id,
-        last_caught_up_at,
-        error: fetchError(error),
-        message: 'The transaction list may not be full: LINE could not be read, so ' + (last_caught_up_at === null
-          ? 'any message may be missing: this source has never been read to the end.'
-          : 'messages after last_caught_up_at may be missing.') + ' Tell the owner.',
-      }]
-    : []);
-}
-
 /** The checked arguments of one call. */
@@ -177,14 +155,4 @@ interface ListRequest {
 
-function refuseUnknownArguments(input: Record<string, unknown>): void {
-  for (const name of Object.keys(input)) {
-    if (!Object.hasOwn(INPUT, name)) {
-      throw invalidArgument(name, Object.hasOwn(FILTER_SCHEMA.properties, name)
-        ? `${name} belongs inside filter`
-        : `list_transactions has no argument ${JSON.stringify(name)}`);
-    }
-  }
-}
-
 function parseRequest(input: Record<string, unknown>): ListRequest {
-  refuseUnknownArguments(input);
+  refuseUnknownArguments('list_transactions', INPUT, input);
   const filter = parseFilter(input.filter);
@@ -221,6 +189,5 @@ function readAnswer(
   const unvalued = store.unvalued(owner, { resolved, ids });
-  const summary = withSummary ? summarise(store.figures(owner, { resolved, ids })) : undefined;
+  const summary = withSummary ? summarise(store.figures(owner, { resolved, ids }, 'category'), GROUPS_DEFAULT) : undefined;
   const classificationRevision = store.classificationRevision(owner);
   const { from, to } = resolved.period;
-  const incomplete = incompleteEntries(refreshed);
   const base = store.getSettings(owner).base_currency;
@@ -228,3 +195,3 @@ function readAnswer(
   return transactionsResult(base, unvalued, {
-    period: from === null && to === null ? null : { from, to, timezone: resolved.timezone },
+    period: toPeriod(resolved),
     ...(summary ? { summary: toSummary(summary, base) } : {}),
@@ -234,4 +201,3 @@ function readAnswer(
     ...(ackToken === null ? {} : { ack_token: ackToken }),
-    sources: refreshed.map(({ provider, source_id, last_caught_up_at }) => ({ provider, source_id, last_caught_up_at })),
-    ...(incomplete.length > 0 ? { incomplete } : {}),
+    ...fetchFields(refreshed),
   });
--- /dev/null
+++ b/packages/bank-mcp/src/tools/query.ts
@@ -0,0 +1,58 @@
+import { fetchError, invalidArgument } from '../ledger/errors';
+import type { Figures, LeftOutReason } from '../ledger/figures';
+import { FILTER_SCHEMA } from '../ledger/filter';
+import type { ResolvedFilter } from '../ledger/ledger-store';
+import { formatAmount, minorDigits } from '../ledger/money';
+import type { SourceRefresh } from '../ledger/refresh';
+
+/** What the tools that take the filter set share: the check of the argument names and the parts of the answer. */
+
+export function refuseUnknownArguments(tool: string, known: object, input: Record<string, unknown>): void {
+  for (const name of Object.keys(input)) {
+    if (!Object.hasOwn(known, name)) {
+      throw invalidArgument(name, Object.hasOwn(FILTER_SCHEMA.properties, name)
+        ? `${name} belongs inside filter`
+        : `${tool} has no argument ${JSON.stringify(name)}`);
+    }
+  }
+}
+
+/** The resolved days of a query, `null` without a period. */
+export function toPeriod({ period: { from, to }, timezone }: ResolvedFilter): Record<string, unknown> | null {
+  return from === null && to === null ? null : { from, to, timezone };
+}
+
+export function toFigures({ income, outcome, count }: Figures, base: string): Record<string, unknown> {
+  const digits = minorDigits(base);
+  return {
+    income: formatAmount(income, digits), outcome: formatAmount(outcome, digits), net: formatAmount(income - outcome, digits), count,
+  };
+}
+
+export function toLeftOut(leftOut: ReadonlyArray<Figures & { reason: LeftOutReason }>, base: string): Array<Record<string, unknown>> {
+  return leftOut.map((group) => ({ reason: group.reason, ...toFigures(group, base) }));
+}
+
+/** Says, for each source whose catch-up failed, that the list may not be full. */
+function incompleteEntries(refreshed: readonly SourceRefresh[]): Array<Record<string, unknown>> {
+  return refreshed.flatMap(({ provider, source_id, last_caught_up_at, error }) => error
+    ? [{
+        provider,
+        source_id,
+        last_caught_up_at,
+        error: fetchError(error),
+        message: 'The transaction list may not be full: LINE could not be read, so ' + (last_caught_up_at === null
+          ? 'any message may be missing: this source has never been read to the end.'
+          : 'messages after last_caught_up_at may be missing.') + ' Tell the owner.',
+      }]
+    : []);
+}
+
+/** The last fields of an answer: the catch-up of every source in the query, and `incomplete` when one failed. */
+export function fetchFields(refreshed: readonly SourceRefresh[]): Record<string, unknown> {
+  const incomplete = incompleteEntries(refreshed);
+  return {
+    sources: refreshed.map(({ provider, source_id, last_caught_up_at }) => ({ provider, source_id, last_caught_up_at })),
+    ...(incomplete.length > 0 ? { incomplete } : {}),
+  };
+}
````

- [ ] **Step 4: Run the Verify command of 1.1**, then `./verify`

Expected: all pass, `list-transactions.test.ts` unchanged.

- [ ] **Step 5: Tick 1.1 and commit** the files above with `tasks.md`: `refactor(bank-mcp): compute figures for any breakdown`

## Task 1.2: Filter fields for a missing value

**Files:**
- Modify: `packages/bank-mcp/src/ledger/filter.ts`, `packages/bank-mcp/src/ledger/filter-sql.ts`
- Test: `packages/bank-mcp/src/ledger/filter.test.ts`, `packages/bank-mcp/src/tools/list-transactions.test.ts`, `packages/bank-mcp/src/contracts.test.ts`

**Interfaces**

- Consumes: `optionalBoolean`, the joins of `LedgerStore.matching`.
- Produces: `has_account`, `has_card`, `has_merchant`, `has_tag` in `TransactionFilter` and `FILTER_SCHEMA`; `presenceConditions(filter)` inside `filter-sql.ts`.

- [ ] **Step 1: Write the tests**

````diff
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -517,2 +517,4 @@ describe('contract: Filter set', () => {
       'merchants', 'tags', 'currency', 'direction', 'amount_min', 'amount_max', 'counts_in_totals', 'marked_duplicate',
+      // M3
+      'has_account', 'has_card', 'has_merchant', 'has_tag',
     ]));
@@ -590,2 +592,3 @@ describe('contract: Filter set', () => {
       amount_min: 99, amount_max: '100.00', counts_in_totals: true, marked_duplicate: false,
+      has_account: true, has_card: true, has_merchant: true, has_tag: true,
     };
@@ -604,2 +607,3 @@ describe('contract: Filter set', () => {
       amount_max: 99.99, counts_in_totals: false, marked_duplicate: true,
+      has_account: false, has_card: false, has_merchant: false, has_tag: false,
     };
@@ -610,2 +614,9 @@ describe('contract: Filter set', () => {
 
+    // Without a name to filter by. Only the lunch is tagged so far, and each call tags what it finds.
+    expect(await found({ has_tag: false })).toEqual(['book']);
+    expect(await found({ has_tag: false })).toEqual([]);
+    expect(await found({ has_account: false })).toEqual(['book']);
+    expect(await found({ has_card: false })).toEqual(['book']);
+    expect(await found({ has_merchant: false })).toEqual([]);
+
     // A field added later must join this test.
--- a/packages/bank-mcp/src/ledger/filter.test.ts
+++ b/packages/bank-mcp/src/ledger/filter.test.ts
@@ -7,3 +7,3 @@ describe('parseFilter', () => {
       'accounts', 'amount_max', 'amount_min', 'cards', 'categories', 'changed_since', 'counts_in_totals', 'currency',
-      'date_from', 'date_to', 'direction', 'marked_duplicate', 'merchants', 'needs_review', 'period', 'sources', 'state', 'tags',
+      'date_from', 'date_to', 'direction', 'has_account', 'has_card', 'has_merchant', 'has_tag', 'marked_duplicate', 'merchants', 'needs_review', 'period', 'sources', 'state', 'tags',
     ]);
@@ -48,2 +48,6 @@ describe('parseFilter', () => {
     ['filter.currency', { currency: ' ' }],
+    ['filter.has_account', { has_account: 'false' }],
+    ['filter.has_card', { has_card: null }],
+    ['filter.has_merchant', { has_merchant: 0 }],
+    ['filter.has_tag', { has_tag: [] }],
     ['filter.direction', { direction: 'debit' }],
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -1006,3 +1006,3 @@ describe('list_transactions arguments', () => {
     expect(filter.properties.sources).toMatchObject({ type: 'array', items: { type: 'string' } });
-    expect(Object.keys(filter.properties)).toHaveLength(18);
+    expect(Object.keys(filter.properties)).toHaveLength(22);
   });
````

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/filter.test.ts packages/bank-mcp/src/tools/list-transactions.test.ts packages/bank-mcp/src/contracts.test.ts`
Expected: 4 failures: the three tests that count the declared fields and "combines every field with real names, alike for the list, the summary and tagging". The refused values of the new fields pass already, as unknown fields.

- [ ] **Step 3: Write the code**

````diff
--- a/packages/bank-mcp/src/ledger/filter-sql.ts
+++ b/packages/bank-mcp/src/ledger/filter-sql.ts
@@ -64,2 +64,17 @@ export const TAG_NAMES = `(
 
+/** What the `has_*` fields of a filter ask for, over `t` and `ACCOUNT_JOIN`. */
+const HAS = {
+  has_account: 'a.id IS NOT NULL',
+  has_card: 'a.parent IS NOT NULL',
+  has_merchant: 't.merchant_id IS NOT NULL',
+  has_tag: 'EXISTS (SELECT 1 FROM ledger_transaction_tags x WHERE x.transaction_id = t.id)',
+} as const;
+
+function presenceConditions(filter: TransactionFilter): string[] {
+  return (Object.keys(HAS) as Array<keyof typeof HAS>).flatMap((field) => {
+    if (filter[field] === undefined) return [];
+    return [filter[field] ? HAS[field] : `NOT (${HAS[field]})`];
+  });
+}
+
 /** One value of a transaction as a JSON list of `[id, name]`, empty when `id` is null. */
@@ -168,2 +183,3 @@ export function filterConditions(
   }
+  where.push(...presenceConditions(filter));
   if (filter.changed_since !== undefined) {
--- a/packages/bank-mcp/src/ledger/filter.ts
+++ b/packages/bank-mcp/src/ledger/filter.ts
@@ -40,2 +40,7 @@ export interface TransactionFilter {
   marked_duplicate?: boolean;
+  /** `false`: without an account, a card, a merchant or a tag; a card transaction has an account too. */
+  has_account?: boolean;
+  has_card?: boolean;
+  has_merchant?: boolean;
+  has_tag?: boolean;
 }
@@ -68,2 +73,6 @@ export const FILTER_SCHEMA = {
     marked_duplicate: { type: 'boolean', description: 'true: only transactions that the owner marked as a duplicate. false: only the others. Without it marked duplicates are hidden, except with needs_review: true when one has a proposed correction, and those named in transaction_ids.' },
+    has_account: { type: 'boolean', description: 'false: only transactions that no account or card of manage_accounts holds. true: only the others.' },
+    has_card: { type: 'boolean', description: 'false: only transactions made with no card of manage_accounts, those of an account itself included. true: only the others.' },
+    has_merchant: { type: 'boolean', description: 'false: only transactions without a merchant. true: only the others.' },
+    has_tag: { type: 'boolean', description: 'false: only transactions without a tag. true: only the others.' },
   },
@@ -109,2 +118,6 @@ export function parseFilter(value: unknown): TransactionFilter {
     marked_duplicate: optionalBoolean(input.marked_duplicate, 'filter.marked_duplicate'),
+    has_account: optionalBoolean(input.has_account, 'filter.has_account'),
+    has_card: optionalBoolean(input.has_card, 'filter.has_card'),
+    has_merchant: optionalBoolean(input.has_merchant, 'filter.has_merchant'),
+    has_tag: optionalBoolean(input.has_tag, 'filter.has_tag'),
   };
````

- [ ] **Step 4: Run the Verify command of 1.2**, then `./verify`

Expected: all pass.

- [ ] **Step 5: Tick 1.2 and commit** the files above with `tasks.md`: `feat(bank-mcp): filter transactions without an account or tag`

## Task 2.1: `analyze_transactions`

**Files:**
- Create: `packages/bank-mcp/src/tools/analyze-transactions.ts`, `packages/bank-mcp/docs/guide/tools/analyze_transactions.md`
- Modify: `index.ts`, `deps.ts` and `list-transactions.ts` (description) in `packages/bank-mcp/src/tools/`, `packages/bank-mcp/src/resources.ts`, `packages/server/src/registrations.ts` and `packages/server/src/data-layout.ts` (comments)
- Test: new `packages/bank-mcp/src/tools/analyze-transactions.test.ts`; `contracts.test.ts` and `register-tools.test.ts` in `packages/bank-mcp/src/`; `composition.test.ts`, `ledger-isolation.test.ts` and `legacy-categories.test.ts` in `packages/server/src/`; `tests/support/smoke-helpers.ts`, `tests/docker/docker-smoke.test.ts`, `tests/e2e.test.ts`

**Interfaces**

- Consumes: everything 1.1 and 1.2 produce, `parseFilter`, `parseLimit`, `optionalChoice`, `runTool`, `transactionsResult`, `BankToolDeps`.
- Produces: `registerAnalyzeTransactions(server, context, deps)`; the tool and the guide `line://guide/tools/analyze_transactions`.

- [ ] **Step 1: Write the tests**

````diff
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -202,2 +202,3 @@ describe('contract: Tool envelope', () => {
   const TOOLS: Record<string, Args> = {
+    analyze_transactions: { group_by: ['category'] },
     // Its arguments name a stored transaction, so the test fills them in.
@@ -520,2 +521,4 @@ describe('contract: Filter set', () => {
     ]));
+    const figures = (await client.listTools()).tools.find(({ name }) => name === 'analyze_transactions')!;
+    expect((figures.inputSchema.properties as Record<string, { properties: unknown }>).filter.properties).toEqual(filter.properties);
     expect(filter.properties.state.enum).toEqual(expect.arrayContaining(['open', 'auto', 'suggested', 'unidentified', 'checked']));
@@ -559,3 +562,3 @@ describe('contract: Filter set', () => {
 
-  it('combines every field with real names, alike for the list, the summary and tagging', async () => {
+  it('combines every field with real names, alike for the list, the summary, the figures and tagging', async () => {
     await setUp();
@@ -579,5 +582,6 @@ describe('contract: Filter set', () => {
 
-    /** What the list, the summary and tagging find for one filter; they must agree. */
+    /** What the list, the summary, the figures and tagging find for one filter; they must agree. */
     const found = async (filter: Args): Promise<string[]> => {
       const { transactions, summary } = await ok('list_transactions', { filter, include_summary: true });
+      expect(await ok('analyze_transactions', { filter }), JSON.stringify(filter)).toMatchObject({ total: summary.total, left_out: summary.left_out });
       const { tags } = await ok('classify_transactions', { tags: [{ add: ['Seen'], filter }] });
--- a/packages/bank-mcp/src/register-tools.test.ts
+++ b/packages/bank-mcp/src/register-tools.test.ts
@@ -131,3 +131,3 @@ afterEach(async () => {
 describe('registerBankTools', () => {
-  it('registers exactly the eight bank tools', () => {
+  it('registers exactly the nine bank tools', () => {
     const server = new FakeServer();
@@ -137,3 +137,3 @@ describe('registerBankTools', () => {
         'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
-        'manage_merchants', 'classify_transactions',
+        'manage_merchants', 'analyze_transactions', 'classify_transactions',
       ].sort(),
@@ -343,6 +343,6 @@ describe('registerBankTools', () => {
 describe('registerBankResources', () => {
-  it('registers the shared overview plus eight tool guides by default', () => {
+  it('registers the shared overview plus nine tool guides by default', () => {
     const server = new FakeServer();
     registerBankResources(server as unknown as McpServer);
-    expect(server.resources.size).toBe(9);
+    expect(server.resources.size).toBe(10);
     expect([...server.resources.keys()]).toContain('line://guide');
@@ -354,3 +354,3 @@ describe('registerBankResources', () => {
     const uris = [...server.resources.keys()];
-    expect(uris).toHaveLength(8);
+    expect(uris).toHaveLength(9);
     expect(uris).not.toContain('line://guide');
@@ -361,3 +361,3 @@ describe('registerBankResources', () => {
     registerBankResources(server as unknown as McpServer);
-    for (const uri of ['ledger_status', 'manage_accounts', 'manage_categories', 'manage_merchants', 'list_transactions'].map((name) => `line://guide/tools/${name}`)) {
+    for (const uri of ['ledger_status', 'manage_accounts', 'manage_categories', 'manage_merchants', 'list_transactions', 'analyze_transactions'].map((name) => `line://guide/tools/${name}`)) {
       const reader = server.readers.get(uri);
--- /dev/null
+++ b/packages/bank-mcp/src/tools/analyze-transactions.test.ts
@@ -0,0 +1,450 @@
+import { afterEach, beforeEach, describe, expect, it } from 'vitest';
+import { mkdtempSync, rmSync } from 'fs';
+import { tmpdir } from 'os';
+import { join } from 'path';
+import type { Database } from 'better-sqlite3';
+import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
+import { Client } from '@modelcontextprotocol/sdk/client';
+import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
+import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
+import { registerBankTools } from './index';
+import { LedgerRefresher } from '../ledger/refresh';
+import { LedgerStore } from '../ledger/ledger-store';
+import type { SourceMessage } from '../ledger/source-port';
+import { PresetStore } from '../preset-store';
+import { RegexExecutor } from '../regex-executor';
+import { TemplateStore } from '../template-store';
+
+type Args = Record<string, unknown>;
+interface Figures {
+  income: string;
+  outcome: string;
+  net: string;
+  count: number;
+}
+type Shared = Figures & { share: { income: string | null; outcome: string | null } };
+interface Answer {
+  base_currency: string;
+  unvalued: { count: number; totals: unknown[] };
+  period: { from: string | null; to: string | null; timezone: string } | null;
+  filter: Args | null;
+  total: Figures;
+  groups?: Array<Shared & { filter: Args } & Record<string, unknown>>;
+  other?: (Shared & { group_count: number }) | null;
+  left_out: Array<Figures & { reason: string }>;
+  sources: unknown[];
+  incomplete?: unknown[];
+  error?: { code: string; message: string; details?: Args };
+}
+interface Listed {
+  transactions: Array<{ id: string; merchant_code: string }>;
+  summary: { total: Figures; left_out: unknown[] };
+  unvalued: unknown;
+  period: unknown;
+  sources: unknown[];
+  incomplete?: unknown[];
+}
+
+// Friday 2026-06-05, 23:00 in Bangkok.
+const NOW = Date.parse('2026-06-05T16:00:00Z');
+const CARD = 'c-card';
+const BANK = 'c-bank';
+
+let root: string;
+let now: number;
+let owner: string;
+let fetches: number;
+let offline: boolean;
+let store: LedgerStore;
+let templates: TemplateStore;
+let regex: RegexExecutor;
+let server: McpServer;
+let client: Client;
+let messages: Record<string, SourceMessage[]>;
+
+async function call<T>(name: string, args: Args = {}): Promise<T> {
+  const result = await client.callTool({ name, arguments: args });
+  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
+  return result.structuredContent as T;
+}
+
+async function ok<T>(name: string, args: Args = {}): Promise<T> {
+  const body = await call<T & { error?: unknown }>(name, args);
+  expect(body.error, `${name} ${JSON.stringify(args)}`).toBeUndefined();
+  return body;
+}
+
+const analyze = (args: Args = {}): Promise<Answer> => ok('analyze_transactions', args);
+const refused = async (args: Args): Promise<Answer['error']> => (await call<Answer>('analyze_transactions', args)).error;
+const codes = async (filter: Args): Promise<string[]> =>
+  (await ok<Listed>('list_transactions', { filter })).transactions.map((row) => row.merchant_code);
+
+const figures = (income: string, outcome: string, net: string, count: number): Figures => ({ income, outcome, net, count });
+const shared = (sums: Figures, income: string | null, outcome: string | null): Shared => ({ ...sums, share: { income, outcome } });
+const NOTHING = figures('0.00', '0.00', '0.00', 0);
+
+/** A bank message: sign, amount, currency, date, merchant code and account, as the template below reads them. */
+function pay(chat: string, text: string): void {
+  const held = (messages[chat] ??= []);
+  held.push({ id: `${chat}-${held.length}`, createdAtMs: NOW - 1_000_000 + held.length, text: `PAY ${text}`, imported: false });
+}
+
+const addSource = (source: string, currency = 'THB', label?: string): unknown => store.addSource(owner, {
+  provider: 'line', source_id: source, base_currency: currency, owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01', label,
+}, {});
+
+beforeEach(async () => {
+  root = mkdtempSync(join(tmpdir(), 'analyze-transactions-'));
+  now = NOW;
+  owner = 'u-alice';
+  fetches = 0;
+  offline = false;
+  messages = {};
+  store = new LedgerStore(':memory:', { now: () => now });
+  // These tests do not test the time limit, so load must not reach it.
+  regex = new RegexExecutor({ timeoutMs: 1000 });
+  templates = new TemplateStore(join(root, 'templates'));
+  const context = {
+    get principal(): Principal { return { subject: owner, scopes: [] }; },
+    request: {},
+  } as unknown as RequestContext<Principal>;
+  server = new McpServer({ name: 'test', version: '0.0.0' });
+  registerBankTools(server, context, {
+    createMessageReader: async () => ({ getMessages: async () => [], getMessagesInRange: async () => [] }),
+    refresher: new LedgerRefresher({
+      store,
+      openPort: () => ({
+        catchUp: async () => {
+          fetches += 1;
+          if (offline) return { ok: false, error: { code: 'unavailable', message: 'offline' } };
+          return { ok: true, messages: [], caughtUpAt: now };
+        },
+        read: (source) => messages[source.source_id] ?? [],
+      }),
+      templates,
+      regex,
+      rates: async () => null,
+    }),
+    templates,
+    presets: new PresetStore(join(root, 'presets')),
+    regex,
+    ledger: store,
+  });
+  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
+  await server.connect(serverSide);
+  client = new Client({ name: 'test', version: '0.0.0' });
+  await client.connect(clientSide);
+  addSource(CARD, 'THB', 'Cards');
+  addSource(BANK);
+  for (const source of [CARD, BANK]) {
+    templates.upsert(source, {
+      name: 'pay',
+      pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)(?: FROM (?<account>\\S+))?',
+    });
+  }
+});
+
+afterEach(async () => {
+  await client.close();
+  await server.close();
+  store.close();
+  await regex.close();
+  rmSync(root, { recursive: true, force: true });
+});
+
+/** The ids of the records that `fill` adds. */
+let savings: string;
+let daily: string;
+let visa: string;
+
+/**
+ * Six transactions of this week that count, 1,030.00 in and 170.00 out, one of them without a base amount; three
+ * that do not; and one of the week before.
+ */
+async function fill(): Promise<void> {
+  pay(CARD, '-100.00 THB 2026-06-01 lunch FROM x1');
+  pay(CARD, '-50.00 THB 2026-06-02 dinner FROM x1');
+  pay(BANK, '+1000.00 THB 2026-06-03 salary FROM x9');
+  pay(CARD, '-20.00 THB 2026-06-03 fee FROM x0');
+  pay(CARD, '-10.00 USD 2026-06-04 book');
+  pay(CARD, '+30.00 THB 2026-06-04 cashback FROM x1');
+  pay(BANK, '-500.00 THB 2026-06-04 card-bill FROM x9');
+  pay(CARD, '+40.00 THB 2026-06-04 cancelled FROM x1');
+  pay(CARD, '-70.00 THB 2026-06-05 returned FROM x1');
+  pay(CARD, '-7.00 THB 2026-05-29 old FROM x1');
+
+  const account = async (source: string, name: string, identifier: string): Promise<string> => (
+    await ok<{ account: { id: string } }>('manage_accounts', { action: 'add_account', provider: 'line', source_id: source, name, identifier })
+  ).account.id;
+  savings = await account(CARD, 'Savings', 'x0');
+  daily = await account(BANK, 'Daily', 'x9');
+  visa = (await ok<{ card: { id: string } }>('manage_accounts', {
+    action: 'add_card', account_id: savings, name: 'Visa', identifier: 'x1',
+  })).card.id;
+  for (const name of ['Food', 'Work']) await ok('manage_categories', { action: 'add_category', name });
+  for (const name of ['Trip', 'AI']) await ok('manage_categories', { action: 'add_tag', name });
+  await ok('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['lunch', 'cashback'], categories: ['Food'] });
+
+  const { transactions } = await ok<Listed>('list_transactions');
+  const ids = (...shops: string[]): string[] => shops.map((shop) => transactions.find((row) => row.merchant_code === shop)!.id);
+  (store as unknown as { db: Database }).db.prepare('UPDATE ledger_transactions SET reversal = 1 WHERE id = ?').run(ids('cancelled')[0]);
+  const answer = (shop: string, category: string, refunded?: boolean): Args => ({ transaction_id: ids(shop)[0], category, refunded });
+  await ok('classify_transactions', {
+    answers: [
+      answer('dinner', 'Food'), answer('salary', 'Work'), answer('card-bill', 'internal transfer'), answer('returned', 'Food', true),
+    ],
+    tags: [
+      { add: ['Trip'], transaction_ids: ids('lunch', 'dinner', 'card-bill') },
+      { add: ['AI'], transaction_ids: ids('lunch', 'book', 'returned') },
+    ],
+  });
+}
+
+const WEEK = { period: 'this_week' };
+const TOTAL = figures('1030.00', '170.00', '860.00', 6);
+const LEFT_OUT = [
+  { reason: 'reversal', ...figures('40.00', '0.00', '40.00', 1) },
+  { reason: 'refunded', ...figures('0.00', '70.00', '-70.00', 1) },
+  { reason: 'internal_transfer', ...figures('0.00', '500.00', '-500.00', 1) },
+];
+
+describe('analyze_transactions totals', () => {
+  beforeEach(fill);
+
+  it('totals what the filter matches, like the summary of the list', async () => {
+    const answer = await analyze({ filter: WEEK });
+    const caughtUp = { last_caught_up_at: NOW };
+    expect(answer).toEqual({
+      base_currency: 'THB',
+      unvalued: { count: 1, totals: [{ currency: 'USD', count: 1, in: '0.00', out: '10.00' }] },
+      period: { from: '2026-05-30', to: '2026-06-05', timezone: 'Asia/Bangkok' },
+      filter: { date_from: '2026-05-30', date_to: '2026-06-05', counts_in_totals: true },
+      total: TOTAL,
+      left_out: LEFT_OUT,
+      sources: [{ provider: 'line', source_id: CARD, ...caughtUp }, { provider: 'line', source_id: BANK, ...caughtUp }],
+    });
+    const { summary, unvalued, period, sources } = await ok<Listed>('list_transactions', { filter: WEEK, include_summary: true });
+    expect(answer).toMatchObject({ total: summary.total, left_out: summary.left_out, unvalued, period, sources });
+  });
+
+  it('takes no filter, an empty breakdown, and a filter with names', async () => {
+    const all = await analyze();
+    expect(all).toMatchObject({ period: null, filter: { counts_in_totals: true }, total: figures('1030.00', '177.00', '853.00', 7) });
+    expect(await analyze({ filter: {}, group_by: [] })).toEqual(all);
+    expect(await analyze({ filter: { ...WEEK, categories: ['food'], direction: 'out' } })).toMatchObject({
+      filter: { date_from: '2026-05-30', date_to: '2026-06-05', categories: ['food'], direction: 'out', counts_in_totals: true },
+      total: figures('0.00', '150.00', '-150.00', 2), left_out: [LEFT_OUT[1]],
+    });
+    expect((await analyze({ filter: { date_from: '2026-06-04' } })).filter).toEqual({ date_from: '2026-06-04', counts_in_totals: true });
+  });
+
+  it('has nothing to total when only what does not count is asked for', async () => {
+    const args = { filter: { ...WEEK, counts_in_totals: false } };
+    const answer = await analyze(args);
+    expect(answer).toMatchObject({ filter: null, total: NOTHING, left_out: LEFT_OUT });
+    expect(answer).not.toHaveProperty('groups');
+    expect(await analyze({ ...args, group_by: ['tag'] })).toEqual({ ...answer, groups: [], other: null });
+  });
+});
+
+describe('analyze_transactions breakdowns', () => {
+  beforeEach(fill);
+
+  const NO_CARD = ['book', 'fee', 'salary'];
+  /** Per breakdown the groups in their order: the value, the figures summed by hand, and the transactions behind them. */
+  const EXPECTED: Record<string, () => Array<[unknown, Shared, string[]]>> = {
+    category: () => [
+      ['Work', shared(figures('1000.00', '0.00', '1000.00', 1), '97.1', '0.0'), ['salary']],
+      ['Food', shared(figures('30.00', '150.00', '-120.00', 3), '2.9', '88.2'), ['cashback', 'dinner', 'lunch']],
+      ['uncategorised', shared(figures('0.00', '20.00', '-20.00', 2), '0.0', '11.8'), ['book', 'fee']],
+    ],
+    source: () => [
+      [{ source_id: BANK, label: null }, shared(figures('1000.00', '0.00', '1000.00', 1), '97.1', '0.0'), ['salary']],
+      [
+        { source_id: CARD, label: 'Cards' }, shared(figures('30.00', '170.00', '-140.00', 5), '2.9', '100.0'),
+        ['book', 'cashback', 'dinner', 'fee', 'lunch'],
+      ],
+    ],
+    account: () => [
+      [{ id: daily, name: 'Daily' }, shared(figures('1000.00', '0.00', '1000.00', 1), '97.1', '0.0'), ['salary']],
+      [
+        { id: savings, name: 'Savings' }, shared(figures('30.00', '170.00', '-140.00', 4), '2.9', '100.0'),
+        ['cashback', 'dinner', 'fee', 'lunch'],
+      ],
+      [null, shared(figures('0.00', '0.00', '0.00', 1), '0.0', '0.0'), ['book']],
+    ],
+    card: () => [
+      [{ id: visa, name: 'Visa' }, shared(figures('30.00', '150.00', '-120.00', 3), '2.9', '88.2'), ['cashback', 'dinner', 'lunch']],
+      [null, shared(figures('1000.00', '20.00', '980.00', 3), '97.1', '11.8'), NO_CARD],
+    ],
+    merchant: () => [
+      ['Cafe', shared(figures('30.00', '100.00', '-70.00', 2), '2.9', '58.8'), ['cashback', 'lunch']],
+      [null, shared(figures('1000.00', '70.00', '930.00', 4), '97.1', '41.2'), ['book', 'dinner', 'fee', 'salary']],
+    ],
+    currency: () => [
+      ['THB', shared(figures('1030.00', '170.00', '860.00', 5), '100.0', '100.0'), ['cashback', 'dinner', 'fee', 'lunch', 'salary']],
+      ['USD', shared(figures('0.00', '0.00', '0.00', 1), '0.0', '0.0'), ['book']],
+    ],
+    // lunch carries both tags.
+    tag: () => [
+      ['Trip', shared(figures('0.00', '150.00', '-150.00', 2), '0.0', '88.2'), ['dinner', 'lunch']],
+      ['AI', shared(figures('0.00', '100.00', '-100.00', 2), '0.0', '58.8'), ['book', 'lunch']],
+      [null, shared(figures('1030.00', '20.00', '1010.00', 3), '100.0', '11.8'), ['cashback', 'fee', 'salary']],
+    ],
+  };
+
+  it.each(Object.keys(EXPECTED))('gives the figures by %s, and the rows behind each by its filter', async (breakdown) => {
+    const answer = await analyze({ filter: WEEK, group_by: [breakdown] });
+    expect(answer).toMatchObject({ total: TOTAL, other: null, left_out: LEFT_OUT });
+    const expected = EXPECTED[breakdown]();
+    expect(answer.groups!.map(({ filter: _filter, ...group }) => group)).toEqual(
+      expected.map(([value, sums]) => ({ [breakdown]: value, ...sums })),
+    );
+    // After midnight, in the next week, the filters still select the same rows.
+    now += 2 * 3_600_000;
+    const behind = await Promise.all(answer.groups!.map(({ filter }) => codes({ ...answer.filter, ...filter })));
+    expect(behind.map((shops) => shops.sort())).toEqual(expected.map(([, , shops]) => shops));
+  });
+
+  it('has groups only for the tags that the filter names', async () => {
+    const answer = await analyze({ filter: { ...WEEK, tags: ['ai'] }, group_by: ['tag'] });
+    expect(answer.total).toEqual(figures('0.00', '100.00', '-100.00', 2));
+    expect(answer.groups).toMatchObject([{ tag: 'AI', count: 2, filter: { tags: ['AI'] } }]);
+    expect((await codes({ ...answer.filter, ...answer.groups![0].filter })).sort()).toEqual(['book', 'lunch']);
+  });
+
+  it('replaces the names of the request in the filter of a group and keeps its other fields', async () => {
+    const answer = await analyze({ filter: { ...WEEK, accounts: [daily, savings], cards: [visa] }, group_by: ['account'] });
+    expect(answer.groups).toMatchObject([{ account: { id: savings, name: 'Savings' }, count: 3, filter: { accounts: [savings] } }]);
+    expect((await codes({ ...answer.filter, ...answer.groups![0].filter })).sort()).toEqual(['cashback', 'dinner', 'lunch']);
+    const without = await analyze({ filter: { ...WEEK, accounts: [savings] }, group_by: ['card'] });
+    expect(without.groups!.map(({ card, count }) => [card, count])).toEqual([[{ id: visa, name: 'Visa' }, 3], [null, 1]]);
+    expect(await codes({ ...without.filter, ...without.groups![1].filter })).toEqual(['fee']);
+  });
+
+  it('selects the transactions with and without an account, a card, a merchant or a tag', async () => {
+    for (const [field, without] of Object.entries({
+      has_account: ['book'], has_card: NO_CARD, has_merchant: ['book', 'dinner', 'fee', 'salary'], has_tag: ['cashback', 'fee', 'salary'],
+    })) {
+      const counted = { ...WEEK, counts_in_totals: true };
+      expect((await codes({ ...counted, [field]: false })).sort(), field).toEqual(without);
+      expect((await codes({ ...counted, [field]: true })).sort(), field).toEqual(
+        ['book', 'cashback', 'dinner', 'fee', 'lunch', 'salary'].filter((shop) => !without.includes(shop)),
+      );
+    }
+  });
+
+  it('has no share of a total of zero', async () => {
+    const answer = await analyze({ filter: { ...WEEK, direction: 'out', currency: 'THB' }, group_by: ['currency'] });
+    expect(answer.groups).toMatchObject([{ currency: 'THB', share: { income: null, outcome: '100.0' } }]);
+  });
+});
+
+describe('analyze_transactions limit', () => {
+  it('names the largest groups and the one without a value, and sums the rest once', async () => {
+    for (const [amount, shop] of [['-8.00', 'a'], ['-4.00', 'b'], ['-2.00', 'c'], ['-1.00', 'd'], ['-0.50', 'none']]) {
+      pay(CARD, `${amount} THB 2026-06-05 ${shop}`);
+    }
+    const { transactions } = await ok<Listed>('list_transactions');
+    for (const name of ['A', 'B', 'C']) await ok('manage_categories', { action: 'add_tag', name });
+    // a: A; b: A and B; c: B and C; d: C
+    await ok('classify_transactions', {
+      tags: [['A', 0, 1], ['B', 1, 2], ['C', 2, 3]].map(([tag, ...rows]) => (
+        { add: [tag], transaction_ids: rows.map((index) => transactions[index as number].id) }
+      )),
+    });
+    const total = figures('0.00', '15.50', '-15.50', 5);
+    const all = await analyze({ group_by: ['tag'] });
+    expect(all).toMatchObject({ total, other: null });
+    expect(all.groups!.map(({ tag, outcome }) => [tag, outcome])).toEqual([['A', '12.00'], ['B', '6.00'], ['C', '3.00'], [null, '0.50']]);
+    const capped = await analyze({ group_by: ['tag'], limit: 1 });
+    expect(capped.total).toEqual(total);
+    expect(capped.groups).toEqual([all.groups![0], all.groups![3]]);
+    // b, c and d, although c has two of the tags; 7 of 15.50 is 45.16 %.
+    expect(capped.other).toEqual({ group_count: 2, ...shared(figures('0.00', '7.00', '-7.00', 3), null, '45.2') });
+    expect((await analyze({ group_by: ['tag'], limit: 3 })).other).toBeNull();
+  });
+
+  it('names 20 groups by default and up to 100', async () => {
+    // Codes without a merchant are one group, so 21 currencies are the many values here.
+    const currencies = 'THB USD EUR GBP JPY CHF AUD CAD NZD SEK NOK DKK PLN CZK HUF SGD HKD KRW INR IDR MYR'.split(' ');
+    for (const currency of currencies) pay(CARD, `-1.00 ${currency} 2026-06-05 shop`);
+    const answer = await analyze({ group_by: ['currency'] });
+    expect([answer.groups!.length, answer.other!.group_count, answer.total.count]).toEqual([20, 1, 21]);
+    const whole = await analyze({ group_by: ['currency'], limit: 100 });
+    expect([whole.groups!.length, whole.other, whole.total]).toEqual([21, null, answer.total]);
+  });
+});
+
+describe('analyze_transactions answers', () => {
+  it('answers from the stored ledger when LINE cannot be read, and says so like the list', async () => {
+    pay(CARD, '-1.00 THB 2026-06-05 lunch');
+    const before = await analyze();
+    expect(before).not.toHaveProperty('incomplete');
+    offline = true;
+    const during = await analyze();
+    expect(during).toMatchObject({ total: before.total, sources: before.sources });
+    expect(during.incomplete).toMatchObject([
+      { source_id: CARD, last_caught_up_at: NOW, error: { code: 'unavailable' } }, { source_id: BANK },
+    ]);
+    expect(during.incomplete).toEqual((await ok<Listed>('list_transactions')).incomplete);
+    expect((await analyze({ filter: { sources: [BANK] } })).incomplete).toHaveLength(1);
+  });
+
+  it('gives each owner of a chat their own figures, and knows no name of another', async () => {
+    await fill();
+    owner = 'u-bob';
+    addSource(CARD, 'JPY');
+    messages[CARD] = [{ ...messages[CARD][0], text: 'PAY -5 JPY 2026-06-05 lunch FROM x1' }];
+    for (const breakdown of ['category', 'account', 'card', 'merchant', 'tag']) {
+      const { base_currency: base, total, groups } = await analyze({ group_by: [breakdown] });
+      expect([base, total], breakdown).toEqual(['JPY', figures('0', '5', '-5', 1)]);
+      expect(groups, breakdown).toMatchObject([{ [breakdown]: breakdown === 'category' ? 'uncategorised' : null, count: 1 }]);
+    }
+    fetches = 0;
+    for (const [field, value] of Object.entries({
+      sources: BANK, accounts: savings, cards: visa, categories: 'Food', merchants: 'Cafe', tags: 'Trip',
+    })) {
+      expect(await refused({ filter: { [field]: [value] } }), field).toMatchObject({ code: 'not_found' });
+    }
+    expect(fetches).toBe(0);
+  });
+
+  it('answers setup_required before setup, without a fetch', async () => {
+    owner = 'u-fresh';
+    expect(await refused({ group_by: ['tag'] })).toMatchObject({ code: 'setup_required' });
+    expect(fetches).toBe(0);
+  });
+
+  it.each([
+    ['group_by', { group_by: 'category' }],
+    ['group_by', { group_by: ['category', 'tag'] }],
+    ['group_by', { group_by: ['month'] }],
+    ['group_by', { group_by: [null] }],
+    ['group_by', { group_by: null }],
+    ['limit', { limit: 0 }],
+    ['limit', { limit: 101 }],
+    ['limit', { limit: '5' }],
+    ['filter', { filter: 'today' }],
+    ['filter.shops', { filter: { shops: ['Cafe'] } }],
+    ['transaction_ids', { transaction_ids: ['any'] }],
+    ['cursor', { cursor: 'x' }],
+    ['idempotency_key', { idempotency_key: 'x' }],
+  ])('refuses %s: %j, also before setup', async (field, args) => {
+    owner = 'u-fresh';
+    expect(await refused(args)).toMatchObject({ code: 'invalid_argument', details: { field } });
+  });
+
+  it('tells where a filter field belongs, and that another argument does not exist', async () => {
+    expect((await refused({ period: 'today' }))!.message).toBe('period belongs inside filter');
+    expect((await refused({ page: 2 }))!.message).toBe('analyze_transactions has no argument "page"');
+  });
+
+  it('tells the agent which tool answers what', async () => {
+    const { tools } = await client.listTools();
+    const description = (name: string): string => tools.find((tool) => tool.name === name)!.description!;
+    expect(description('analyze_transactions')).toContain('list_transactions shows the rows');
+    expect(description('list_transactions')).toContain('analyze_transactions answers every question about how much');
+    for (const name of ['analyze_transactions', 'list_transactions']) expect(description(name)).toContain('Never add amounts up');
+  });
+});
--- a/packages/server/src/composition.test.ts
+++ b/packages/server/src/composition.test.ts
@@ -69,3 +69,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('lists exactly thirteen tools, with no duplicates', async () => {
+  it('lists exactly fourteen tools, with no duplicates', async () => {
     const result = await client.listTools();
@@ -78,3 +78,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
         'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
-        'manage_merchants', 'classify_transactions',
+        'manage_merchants', 'analyze_transactions', 'classify_transactions',
       ].sort(),
@@ -92,3 +92,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('lists exactly fourteen resources: one composed overview + thirteen tool guides, with no duplicates', async () => {
+  it('lists exactly fifteen resources: one composed overview + fourteen tool guides, with no duplicates', async () => {
     const result = await client.listResources();
@@ -111,2 +111,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
         'line://guide/tools/manage_merchants',
+        'line://guide/tools/analyze_transactions',
         'line://guide/tools/classify_transactions',
@@ -116,3 +117,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('reads the composed (thirteen-tool) overview at line://guide — not either package-relative one', async () => {
+  it('reads the composed (fourteen-tool) overview at line://guide — not either package-relative one', async () => {
     const result = await client.readResource({ uri: 'line://guide' });
@@ -144,3 +145,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
     for (const name of ['bank-mcp', 'line-mcp']) texts.push(fs.readFileSync(`${__dirname}/../../${name}/docs/guide/overview.md`, 'utf8'));
-    expect(texts).toHaveLength(17);
+    expect(texts).toHaveLength(18);
     for (const name of REMOVED) expect(texts.filter((text) => text.includes(name))).toEqual([]);
--- a/packages/server/src/ledger-isolation.test.ts
+++ b/packages/server/src/ledger-isolation.test.ts
@@ -201,2 +201,15 @@ describe('composed server — ledger owner isolation', () => {
 
+  it('totals only the caller\u2019s transactions and answers another owner\u2019s source with not_found', async () => {
+    interface FiguresBody { base_currency: string; total: { count: number }; groups: unknown[]; error?: { code: string } }
+    const analyze = async (client: Client, source: string): Promise<FiguresBody> => (await client.callTool({
+      name: 'analyze_transactions', arguments: { filter: { sources: [source] }, group_by: ['source'] },
+    })).structuredContent as unknown as FiguresBody;
+    for (const [client, base, label, count] of [[aliceClient, 'THB', 'A', 2], [bobClient, 'USD', 'B', 1]] as const) {
+      expect(await analyze(client, SHARED_CHAT)).toMatchObject({
+        base_currency: base, total: { count }, groups: [{ source: { source_id: SHARED_CHAT, label }, count }],
+      });
+    }
+    expect((await analyze(bobClient, ALICE_CHAT)).error?.code).toBe('not_found');
+  });
+
   it('filters by the caller\u2019s own categories and answers another owner\u2019s name with not_found', async () => {
--- a/packages/server/src/legacy-categories.test.ts
+++ b/packages/server/src/legacy-categories.test.ts
@@ -144,2 +144,3 @@ describe('composed server — legacy categories table', () => {
     expect(await ok('list_transactions', { filter: { tags: ['Trip'] } })).toContain('"tags":["Trip"]');
+    expect(await ok('analyze_transactions', { group_by: ['category'] })).toContain('"reason":"internal_transfer"');
 
--- a/tests/docker/docker-smoke.test.ts
+++ b/tests/docker/docker-smoke.test.ts
@@ -15,3 +15,3 @@ import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/
  * proves — over a REAL MCP `tools/list` roundtrip, not a byte grep — that the
- * composed `server` target exposes all thirteen tool registrations and the
+ * composed `server` target exposes all fourteen tool registrations and the
  * standalone `line-mcp` target exposes only the five messenger registrations.
@@ -150,3 +150,3 @@ const COMPOSED_TOOLS = [
   'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
-  'manage_merchants', 'classify_transactions',
+  'manage_merchants', 'analyze_transactions', 'classify_transactions',
 ].sort();
@@ -159,3 +159,3 @@ describe.skipIf(!dockerAvailable())('Docker runtime targets — real MCP tools/l
 
-  it('composed `server` target exposes exactly the thirteen composed tools', async () => {
+  it('composed `server` target exposes exactly the fourteen composed tools', async () => {
     const c = startContainer(SERVER_IMAGE);
--- a/tests/e2e.test.ts
+++ b/tests/e2e.test.ts
@@ -186,3 +186,3 @@ describe('LINE MCP server e2e (real account)', () => {
 
-  it('resources/list returns all 14 guide URIs', async () => {
+  it('resources/list returns all 15 guide URIs', async () => {
     const result = await mcpClient.listResources();
@@ -203,2 +203,3 @@ describe('LINE MCP server e2e (real account)', () => {
       'line://guide/tools/list_transactions',
+      'line://guide/tools/analyze_transactions',
       'line://guide/tools/classify_transactions',
--- a/tests/support/smoke-helpers.ts
+++ b/tests/support/smoke-helpers.ts
@@ -21,3 +21,3 @@ const BANK_TOOLS = [
   'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
-  'manage_merchants', 'classify_transactions',
+  'manage_merchants', 'analyze_transactions', 'classify_transactions',
 ];
````

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/analyze-transactions.test.ts packages/bank-mcp/src/contracts.test.ts packages/bank-mcp/src/register-tools.test.ts`
Expected: the tests that call or describe the tool and those that count tools and guides fail, with "Tool analyze_transactions not found" where the message is shown. "selects the transactions with and without an account, a card, a merchant or a tag" passes already after 1.2.

- [ ] **Step 3: Write the code and the guide**

````diff
--- /dev/null
+++ b/packages/bank-mcp/docs/guide/tools/analyze_transactions.md
@@ -0,0 +1,74 @@
+# analyze_transactions
+
+**When to use:** For every question about how much: what was spent this month, on what, with which card, at which merchant, on a trip. It totals the stored transactions that a filter matches and breaks them down by one thing. It fetches new messages of the queried sources from LINE first, and returns figures only. Never add amounts up yourself.
+
+**Prerequisites:** The same as `list_transactions`: a source and templates for its chat. Before the first source it answers `setup_required`.
+
+**Next steps:** Report the figures together with `unvalued`, and with `incomplete` when it is there. To check a figure, list the rows behind it with `list_transactions`, see [Rows behind a figure](#rows-behind-a-figure).
+
+## Arguments
+
+All are optional. Without any, the answer totals every transaction but the marked duplicates.
+
+| Argument | Meaning |
+|---|---|
+| `filter` | The filter of `list_transactions`, whose guide describes every field, such as `{ "period": "this_month" }`. All filter fields go inside it. |
+| `group_by` | A list with one breakdown: `["category"]`, `["source"]`, `["account"]`, `["card"]`, `["merchant"]`, `["currency"]` or `["tag"]`. Without it, or with an empty list, only the totals are returned. |
+| `limit` | The most groups to name, 1 to 100, default 20. |
+
+## Result
+
+`analyze_transactions` with `{ "filter": { "period": "this_month" }, "group_by": ["merchant"], "limit": 1 }`:
+
+```json
+{
+  "base_currency": "THB",
+  "unvalued": { "count": 1, "totals": [{ "currency": "VND", "count": 1, "in": "0", "out": "1200000" }] },
+  "period": { "from": "2026-06-01", "to": "2026-06-30", "timezone": "Asia/Bangkok" },
+  "filter": { "date_from": "2026-06-01", "date_to": "2026-06-30", "counts_in_totals": true },
+  "total": { "income": "52000.00", "outcome": "8000.00", "net": "44000.00", "count": 40 },
+  "groups": [
+    {
+      "merchant": "7-Eleven", "income": "0.00", "outcome": "5000.00", "net": "-5000.00", "count": 25,
+      "share": { "income": "0.0", "outcome": "62.5" }, "filter": { "merchants": ["7-Eleven"] }
+    },
+    {
+      "merchant": null, "income": "52000.00", "outcome": "1000.00", "net": "51000.00", "count": 5,
+      "share": { "income": "100.0", "outcome": "12.5" }, "filter": { "has_merchant": false }
+    }
+  ],
+  "other": {
+    "group_count": 3, "income": "0.00", "outcome": "2000.00", "net": "-2000.00", "count": 10,
+    "share": { "income": "0.0", "outcome": "25.0" }
+  },
+  "left_out": [{ "reason": "internal_transfer", "income": "0.00", "outcome": "15000.00", "net": "-15000.00", "count": 2 }],
+  "sources": [{ "provider": "line", "source_id": "C0123456789abcdef", "last_caught_up_at": 1780643160000 }]
+}
+```
+
+- All amounts are exact decimals in `base_currency`. `net` is `income` minus `outcome` and has a `-` when more went out.
+- `total` covers every transaction that the filter matches and that is income or spending, each once. It does not depend on `group_by` or `limit`.
+- `groups` has one entry per value, the ones with the most money moved in and out first. The value is under the name of the breakdown: a name for `category`, `merchant` and `tag`, a code for `currency`, `{ id, name }` for `account` and `card`, `{ source_id, label }` for `source`. An account includes its cards.
+- The transactions without a value come last and are always named, on top of `limit`: `uncategorised` for a category, `null` for an account, a card, a merchant or a tag.
+- `share` is the part of the `income` and of the `outcome` of `total`, in percent with one digit after the point, `null` when that total is zero. Rounded shares need not add up to 100.
+- `other` sums the groups beyond `limit` and says how many they are in `group_count`; it is `null` when all are named. Raise `limit` or narrow the filter to see them.
+- With `tag`, a transaction is in the group of each of its tags. The groups may overlap and add up to more than `total`; `other` holds each transaction of the unnamed tags once, also one that a named tag has too. When the filter has `tags`, only these tags have a group.
+- `left_out` holds what is no income or spending and in no other figure, by reason: `duplicate`, `reversal`, `refunded`, `internal_transfer`.
+- A transaction without a base amount is in its `count` and in no amount. `unvalued` has those amounts, the left-out ones included.
+- `period`, `sources` and `incomplete` are those of `list_transactions`.
+
+## Rows behind a figure
+
+`filter` of the answer selects exactly the transactions of `total`: the filter of the call with the days of the period, so it still means the same days tomorrow, and `counts_in_totals: true`. The `filter` of a group holds the fields that differ: replace these fields and keep the others. For the first group above:
+
+```json
+{ "filter": { "date_from": "2026-06-01", "date_to": "2026-06-30", "counts_in_totals": true, "merchants": ["7-Eleven"] } }
+```
+
+`list_transactions` with it returns the 25 rows. `other` has no filter: raise `limit` first. For the rows of `left_out`, use `counts_in_totals: false`.
+
+When the call itself has `counts_in_totals: false`, nothing it matches is income or spending: `total` is zero, there are no groups, `filter` is `null`, and the figures are in `left_out`.
+
+## When LINE cannot be read
+
+As with `list_transactions`: a call waits at most 15 seconds for LINE, then answers from the stored ledger and names each source that could not be caught up in `incomplete`. The figures may not be full: tell the owner.
--- a/packages/bank-mcp/src/resources.ts
+++ b/packages/bank-mcp/src/resources.ts
@@ -37,2 +37,3 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
   { name: 'list_transactions', description: 'When to use list_transactions, the filter fields, periods, the summary by category, ack_token, paging with next_cursor, raw text' },
+  { name: 'analyze_transactions', description: 'When to use analyze_transactions, the breakdowns, shares, the group limit, overlapping tags, what is left out, the rows behind a figure' },
   { name: 'classify_transactions', description: 'When to use classify_transactions, the daily report, the owner answers, category and refunded mark, acknowledging shown pages, changing an answer, tags by id or by filter, write keys' },
@@ -40,3 +41,3 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
 
-/** Registers the bank overview (optional) plus the eight bank tool guides. */
+/** Registers the bank overview (optional) plus the nine bank tool guides. */
 export function registerBankResources(server: McpServer, options: RegisterBankResourcesOptions = {}): void {
--- /dev/null
+++ b/packages/bank-mcp/src/tools/analyze-transactions.ts
@@ -0,0 +1,149 @@
+import { z } from 'zod';
+import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
+import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
+import { invalidArgument } from '../ledger/errors';
+import {
+  BREAKDOWNS, GROUPS_DEFAULT, GROUPS_MAX, shareTenths, summarise,
+  type Breakdown, type FigureGroup, type FigureSummary, type Figures, type GroupValue,
+} from '../ledger/figures';
+import { FILTER_SCHEMA, UNCATEGORISED, parseFilter, type TransactionFilter } from '../ledger/filter';
+import type { LedgerStore, ResolvedFilter } from '../ledger/ledger-store';
+import { formatAmount } from '../ledger/money';
+import type { SourceRefresh } from '../ledger/refresh';
+import { optionalChoice, parseLimit } from '../ledger/validation';
+import type { BankToolDeps } from './deps';
+import { runTool, transactionsResult } from './envelope';
+import { fetchFields, refuseUnknownArguments, toFigures, toLeftOut, toPeriod } from './query';
+
+const DESCRIPTION =
+  'Total the stored transactions of the signed-in owner, after fetching new messages from LINE: income, outcome, net and count in base_currency ' +
+  'over everything that `filter` matches. Use it for every question about how much, for a period or any other filter; ' +
+  'list_transactions shows the rows. Never add amounts up. ' +
+  '`filter` is the filter of list_transactions, and all filter fields go inside it. ' +
+  '`group_by` names one breakdown, such as ["category"]: groups then has the figures of each value, largest first, and share, its percentage of the ' +
+  'income and of the outcome of total, null when that is zero. ' +
+  'The transactions without a value are the last group (category "uncategorised", otherwise null). ' +
+  'other sums the groups beyond `limit`: raise limit or narrow the filter to see them. ' +
+  'With "tag" a transaction is in the group of each of its tags, so groups may overlap and need not add up to total. ' +
+  'left_out gives what is no income or spending, by reason: duplicate, reversal, refunded and internal_transfer; it is in no other figure. ' +
+  'Transactions without a base amount are in each count and in no amount: report unvalued beside the figures. ' +
+  'To see the rows behind a figure, call list_transactions with the filter of the answer; for a group, first replace in it the fields of the filter of the group. ' +
+  'sources gives the last successful catch-up of every source in the query. It waits at most 15 seconds for LINE. ' +
+  'When a source could not be caught up, incomplete names it with the error: the figures may not be full, so tell the owner.';
+
+const INPUT = {
+  filter: z.unknown().optional().meta({ ...FILTER_SCHEMA, description: 'What to total. Without it, everything but marked duplicates.' }),
+  group_by: z.unknown().optional().meta({
+    type: 'array', items: { type: 'string', enum: [...BREAKDOWNS] }, maxItems: 1,
+    description: 'The breakdown, at most one. Without it, only the totals.',
+  }),
+  limit: z.unknown().optional().meta({
+    type: 'integer', description: `The most groups to name, 1 to ${GROUPS_MAX}. Default ${GROUPS_DEFAULT}. The group without a value comes on top.`,
+  }),
+};
+
+/** The checked arguments of one call. */
+interface AnalyzeRequest {
+  filter: TransactionFilter;
+  breakdown: Breakdown | null;
+  limit: number;
+}
+
+function parseGroupBy(value: unknown): Breakdown | null {
+  if (value === undefined) return null;
+  if (!Array.isArray(value) || value.length > 1) {
+    throw invalidArgument('group_by', `group_by must be a list of at most one of ${BREAKDOWNS.join(', ')}`);
+  }
+  return value.length === 0 ? null : optionalChoice(value[0] ?? null, 'group_by', BREAKDOWNS)!;
+}
+
+function parseRequest(input: Record<string, unknown>): AnalyzeRequest {
+  refuseUnknownArguments('analyze_transactions', INPUT, input);
+  return {
+    filter: parseFilter(input.filter),
+    breakdown: parseGroupBy(input.group_by),
+    limit: parseLimit(input.limit, 'limit', GROUPS_DEFAULT, GROUPS_MAX),
+  };
+}
+
+/** For each breakdown, the filter fields that select the transactions with a value and those without one. */
+const SELECT: Record<Breakdown, { value: (id: string) => TransactionFilter; none?: TransactionFilter }> = {
+  category: { value: (id) => ({ categories: [id] }), none: { categories: [UNCATEGORISED] } },
+  source: { value: (id) => ({ sources: [id] }) },
+  account: { value: (id) => ({ accounts: [id] }), none: { has_account: false } },
+  card: { value: (id) => ({ cards: [id] }), none: { has_card: false } },
+  merchant: { value: (id) => ({ merchants: [id] }), none: { has_merchant: false } },
+  currency: { value: (id) => ({ currency: id }) },
+  tag: { value: (id) => ({ tags: [id] }), none: { has_tag: false } },
+};
+
+/** The value as the rows of a list show it; a source comes with its label. */
+function toValue(breakdown: Breakdown, value: GroupValue | null): unknown {
+  if (value === null) return breakdown === 'category' ? UNCATEGORISED : null;
+  if (breakdown === 'source') return { source_id: value.id, label: value.name };
+  return breakdown === 'account' || breakdown === 'card' ? value : value.id;
+}
+
+/** The figures with their share of the totals, each a percentage with one digit after the point. */
+function toShared(figures: Figures, total: Figures, base: string): Record<string, unknown> {
+  const share = (of: 'income' | 'outcome'): string | null => {
+    const tenths = shareTenths(figures[of], total[of]);
+    return tenths === null ? null : formatAmount(tenths, 1);
+  };
+  return { ...toFigures(figures, base), share: { income: share('income'), outcome: share('outcome') } };
+}
+
+function toGroups(breakdown: Breakdown, { total, groups, other }: FigureSummary, base: string): Record<string, unknown> {
+  const toGroup = ({ value, ...figures }: FigureGroup): Record<string, unknown> => {
+    const filter = value === null ? SELECT[breakdown].none : SELECT[breakdown].value(value.id);
+    return { [breakdown]: toValue(breakdown, value), ...toShared(figures, total, base), filter };
+  };
+  return {
+    groups: groups.map(toGroup),
+    other: other && { group_count: other.groups, ...toShared(other, total, base) },
+  };
+}
+
+/** The filter that lists what was totalled, with the days of a preset; `null` when nothing the query matches counts. */
+function countedFilter({ filter, period }: ResolvedFilter): TransactionFilter | null {
+  if (filter.counts_in_totals === false) return null;
+  return {
+    ...filter, period: undefined, date_from: period.from ?? undefined, date_to: period.to ?? undefined, counts_in_totals: true,
+  };
+}
+
+/** Reads every figure with no await in between, so all show one state. */
+function readAnswer(
+  store: LedgerStore, owner: string, { breakdown, limit }: AnalyzeRequest, resolved: ResolvedFilter, refreshed: readonly SourceRefresh[],
+): Record<string, unknown> {
+  const unvalued = store.unvalued(owner, { resolved });
+  const summary = summarise(store.figures(owner, { resolved }, breakdown), limit);
+  const base = store.getSettings(owner).base_currency;
+  return transactionsResult(base, unvalued, {
+    period: toPeriod(resolved),
+    filter: countedFilter(resolved),
+    total: toFigures(summary.total, base),
+    ...(breakdown === null ? {} : toGroups(breakdown, summary, base)),
+    left_out: toLeftOut(summary.left_out, base),
+    ...fetchFields(refreshed),
+  });
+}
+
+export function registerAnalyzeTransactions<P extends Principal>(
+  server: McpServer,
+  context: RequestContext<P>,
+  deps: BankToolDeps<P>,
+): void {
+  // Loose, so that a filter field given outside `filter` is refused and not dropped.
+  server.registerTool('analyze_transactions', { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
+    const input = args as Record<string, unknown>;
+    const owner = context.principal.subject;
+    const store = deps.ledger;
+    return runTool(async () => {
+      const request = parseRequest(input);
+      const resolved = store.resolveFilter(owner, request.filter);
+      const refreshed = await deps.refresher.refresh(owner, resolved.sources);
+      return readAnswer(store, owner, request, resolved, refreshed);
+    });
+  });
+}
--- a/packages/bank-mcp/src/tools/deps.ts
+++ b/packages/bank-mcp/src/tools/deps.ts
@@ -9,3 +9,3 @@ import type { LedgerRefresher } from '../ledger/refresh';
 /**
- * Everything the eight bank tools need, injected explicitly rather than
+ * Everything the nine bank tools need, injected explicitly rather than
  * reached for through module globals.
--- a/packages/bank-mcp/src/tools/index.ts
+++ b/packages/bank-mcp/src/tools/index.ts
@@ -10,2 +10,3 @@ import { registerManageMerchants } from './manage-merchants';
 import { registerListTransactions } from './list-transactions';
+import { registerAnalyzeTransactions } from './analyze-transactions';
 import { registerClassifyTransactions } from './classify-transactions';
@@ -15,5 +16,5 @@ export type { BankToolDeps } from './deps';
 /**
- * Registers all eight bank tools (manage_templates, sample_messages,
+ * Registers all nine bank tools (manage_templates, sample_messages,
  * ledger_status, manage_accounts, manage_categories, manage_merchants,
- * list_transactions, classify_transactions) against `server`.
+ * list_transactions, analyze_transactions, classify_transactions) against `server`.
  *
@@ -37,2 +38,3 @@ export function registerBankTools<P extends Principal>(
   registerListTransactions(server, context, deps);
+  registerAnalyzeTransactions(server, context, deps);
   registerClassifyTransactions(server, context, deps);
--- a/packages/bank-mcp/src/tools/list-transactions.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.ts
@@ -28,3 +28,4 @@ const DESCRIPTION =
   'balance_mismatch marks a converted amount that disagrees widely with the change of the account balance. ' +
-  'Never add amounts up: include_summary adds summary, with income, outcome, net and count per category in base_currency over everything ' +
+  'Never add amounts up: analyze_transactions answers every question about how much, with the same filter. ' +
+  'For the report of a list, include_summary adds summary, with income, outcome, net and count per category in base_currency over everything ' +
   'the query matches, not only the page. summary.other sums the categories beyond the largest, and summary.left_out gives what is in no ' +
--- a/packages/server/src/data-layout.ts
+++ b/packages/server/src/data-layout.ts
@@ -41,3 +41,3 @@ export const pointerPath = (root: string = dataDir()): string => path.join(root,
  * The packaged `docs/guide` directory shipped inside `@raidenyn/server`, holding
- * the composed thirteen-tool `overview.md`. Sits alongside `dist/` as a sibling of
+ * the composed fourteen-tool `overview.md`. Sits alongside `dist/` as a sibling of
  * `package.json`, so `__dirname` resolves it identically under ts-node (from
--- a/packages/server/src/registrations.ts
+++ b/packages/server/src/registrations.ts
@@ -22,3 +22,3 @@ async function readGuideFile(guideDir: string, relPath: string, uri: string) {
 /**
- * Registers ONLY the composed, thirteen-tool overview at `line://guide`. Both
+ * Registers ONLY the composed, fourteen-tool overview at `line://guide`. Both
  * registerLineResources() and registerBankResources() are called with
@@ -28,3 +28,3 @@ async function readGuideFile(guideDir: string, relPath: string, uri: string) {
  * `packages/server/docs/guide/overview.md` (the real combined workflow map
- * covering all thirteen tools).
+ * covering all fourteen tools).
  */
@@ -47,4 +47,4 @@ export interface ComposedDeps {
  * Builds the composed server's full registration list: five messenger tools,
- * eight bank tools, and fourteen resources total (one composed overview + five
- * messenger guides + eight bank guides). Exported separately from `server.ts`
+ * nine bank tools, and fifteen resources total (one composed overview + five
+ * messenger guides + nine bank guides). Exported separately from `server.ts`
  * so tests can drive the EXACT same production wiring against test-double
````

- [ ] **Step 4: Run the Verify command of 2.1**, then `./verify`

Expected: all pass. The Docker test and the live e2e test do not run here.

- [ ] **Step 5: Tick 2.1 and commit** the files above with `tasks.md`: `feat(bank-mcp): break figures down with analyze_transactions`

## Task 3.1: Compiled server and documents

**Files:**
- Modify: `overview.md` in `packages/bank-mcp/docs/guide/`, `packages/line-mcp/docs/guide/` and `packages/server/docs/guide/`, `packages/bank-mcp/docs/guide/tools/list_transactions.md`, `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml` (comments only in the last three)
- Test: `tests/smoke/mock-line-smoke.test.ts`

- [ ] **Step 1: Extend the smoke test**

The tool exists since 2.1, so this test passes at once. It proves the compiled server, and the two more LINE requests are those of the added calls.

````diff
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -142,2 +142,2 @@ const FLOW_ROUTE_COUNTS = {
-// The daily report: one page for each of nine lists and for the first call of four template writes, and
-// one for the messenger sync that a start runs over a chat with cached messages. The first catch-up, the
+// The daily report: one page for each of ten lists, for the figures and for the first call of four template
+// writes, and one for the messenger sync that a start runs over a chat with cached messages. The first catch-up, the
@@ -148 +148 @@ const REPORT_ROUTE_COUNTS = {
-  recent: 14,
+  recent: 16,
@@ -810,0 +811,8 @@ describe.sequential('mock-backed LINE smoke', () => {
+      const figures = await call<{ filter: Record<string, unknown>; total: Figure; groups: Array<{ category: string; count: number; filter: Record<string, unknown> }> }>(
+        'analyze_transactions', { filter: span, group_by: ['category'] },
+      );
+      expect(figures.total).toEqual(last.summary.total);
+      expect(figures.groups).toMatchObject(last.summary.groups);
+      const food = figures.groups.find(({ category }) => category === 'Food')!;
+      expect((await list({ ...figures.filter, ...food.filter })).transactions.map(({ id }) => id).sort())
+        .toEqual(kept.filter((name) => said[name].group === 'Food').map((name) => ids[name]).sort());
````

- [ ] **Step 2: Update the documents**

````diff
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -192 +192 @@ jobs:
-  # over a real MCP tools/list roundtrip (composed = thirteen tools, standalone =
+  # over a real MCP tools/list roundtrip (composed = fourteen tools, standalone =
@@ -224 +224 @@ jobs:
-  # reuse/token refresh) scenarios for both targets, asserting the composed thirteen
+  # reuse/token refresh) scenarios for both targets, asserting the composed fourteen
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -8 +8 @@ packages (`packages/*`, `tsc -b`, CommonJS output) building two runnable
-servers: the composed server (`@raidenyn/server`, thirteen tools) and the
+servers: the composed server (`@raidenyn/server`, fourteen tools) and the
--- a/Dockerfile
+++ b/Dockerfile
@@ -6 +6 @@
-#   * server   — the fully composed server (thirteen tools, fourteen resources).
+#   * server   — the fully composed server (fourteen tools, fifteen resources).
@@ -89 +89 @@ USER node
-# ─── Target: composed server (thirteen tools) ─────────────────────────────────
+# ─── Target: composed server (fourteen tools) ─────────────────────────────────
--- a/README.md
+++ b/README.md
@@ -7 +7 @@ It ships as a **modular pnpm-workspace monorepo** that builds into two runnable
-- **Composed server** (`@raidenyn/server`, the default) — all **thirteen** tools: five messenger tools plus eight bank/ledger tools.
+- **Composed server** (`@raidenyn/server`, the default) — all **fourteen** tools: five messenger tools plus nine bank/ledger tools.
@@ -20 +20 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
-| `@raidenyn/bank-mcp` | Bank product: the eight bank/ledger tools + guides, owner-scoped ledger on `bank/bank.db`, template/preset stores, parser, FX. Imports no `line-mcp`; nothing under `src/ledger/` imports `line-client`. | `line-client`, `mcp-runtime`, `better-sqlite3` |
+| `@raidenyn/bank-mcp` | Bank product: the nine bank/ledger tools + guides, owner-scoped ledger on `bank/bank.db`, template/preset stores, parser, FX. Imports no `line-mcp`; nothing under `src/ledger/` imports `line-client`. | `line-client`, `mcp-runtime`, `better-sqlite3` |
@@ -45,0 +46 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
+| `analyze_transactions` | Total the ledger's transactions by the same filter: income, outcome, net and count in the base currency, with one breakdown by category, source, account, card, merchant, currency or tag, the share of each group, and the filter that lists the rows behind it |
@@ -48 +49 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
-> **Removed:** `get_transactions` and `summarize_transactions` are gone without an alias; use the expense ledger (`list_transactions`). Figures by category come from `list_transactions` with `include_summary`. `manage_categories` keeps its name but has a new contract: categories belong to one LINE account and hold no regex. Categories saved with the old one stay in `bank/bank.db`, unread.
+> **Removed:** `get_transactions` and `summarize_transactions` are gone without an alias; use the expense ledger (`list_transactions`). Figures come from `analyze_transactions`. `manage_categories` keeps its name but has a new contract: categories belong to one LINE account and hold no regex. Categories saved with the old one stay in `bank/bank.db`, unread.
@@ -66,0 +68 @@ ledger feature:
+   `analyze_transactions` takes the same `filter` and answers how much: totals and one breakdown, without rows.
@@ -141 +143 @@ Never run two servers against the same data root on one host. The composed serve
-Both runtime targets are published to the **public** GitHub Container Registry as `ghcr.io/raidenyn/line-mcp-full` (composed, thirteen tools) and `ghcr.io/raidenyn/line-mcp` (standalone, five tools). Both packages are public **once the owner has completed the one-time visibility flip** described in [docs/RELEASING.md](docs/RELEASING.md#first-publication-the-one-way-visibility-flip); until then each package is created private by its first publication and an anonymous pull fails. After the flip, pulling needs no authentication and no access grant.
+Both runtime targets are published to the **public** GitHub Container Registry as `ghcr.io/raidenyn/line-mcp-full` (composed, fourteen tools) and `ghcr.io/raidenyn/line-mcp` (standalone, five tools). Both packages are public **once the owner has completed the one-time visibility flip** described in [docs/RELEASING.md](docs/RELEASING.md#first-publication-the-one-way-visibility-flip); until then each package is created private by its first publication and an anonymous pull fails. After the flip, pulling needs no authentication and no access grant.
@@ -164 +166 @@ Run each image against **its own** data root:
-# Composed server (thirteen tools) on host port 3000
+# Composed server (fourteen tools) on host port 3000
@@ -203 +205 @@ Two build targets share one multi-stage `Dockerfile`:
-# Composed server (thirteen tools) — the docker-compose default
+# Composed server (fourteen tools) — the docker-compose default
@@ -323 +325 @@ The repository ships four distinct test surfaces:
-- **`test:smoke`** — strict local LINE mock plus the **compiled** composed (`packages/server/dist/cli.js`) and standalone (`packages/line-mcp/dist/cli.js`) CLIs, run as real child processes against a deterministic in-process mock gateway. Four scenarios: composed seeded credentials, standalone seeded credentials, composed full OAuth (PKCE → PIN → certificate reuse → MCP token issuance → MCP token refresh), and standalone full OAuth. The composed scenario exercises all thirteen MCP tools; the standalone scenario exercises all five messenger tools and asserts the bank surfaces are absent. Requires no `.line-auth.json`, no LINE credentials, and no Docker.
+- **`test:smoke`** — strict local LINE mock plus the **compiled** composed (`packages/server/dist/cli.js`) and standalone (`packages/line-mcp/dist/cli.js`) CLIs, run as real child processes against a deterministic in-process mock gateway. Four scenarios: composed seeded credentials, standalone seeded credentials, composed full OAuth (PKCE → PIN → certificate reuse → MCP token issuance → MCP token refresh), and standalone full OAuth. The composed scenario exercises all fourteen MCP tools; the standalone scenario exercises all five messenger tools and asserts the bank surfaces are absent. Requires no `.line-auth.json`, no LINE credentials, and no Docker.
@@ -325 +327 @@ The repository ships four distinct test surfaces:
-- **Docker smoke** — runtime-image startup and the exact tool surface per container (composed = thirteen tools, standalone = five) over a real MCP `tools/list`. Run via `tests/docker/docker-smoke.test.ts`.
+- **Docker smoke** — runtime-image startup and the exact tool surface per container (composed = fourteen tools, standalone = five) over a real MCP `tools/list`. Run via `tests/docker/docker-smoke.test.ts`.
--- a/docker-compose.yml
+++ b/docker-compose.yml
@@ -1 +1 @@
-# Default service is the COMPOSED server (thirteen tools: five messenger + eight
+# Default service is the COMPOSED server (fourteen tools: five messenger + nine
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -23 +23 @@ The dependency graph is strictly one-directional and enforced at test time by `t
-| `@raidenyn/bank-mcp` | Bank product: eight bank/ledger tools + guides, owner-scoped ledger on `bank/bank.db`, template/preset stores, parser, FX. Imports **no** `line-mcp`; nothing reachable from `src/ledger/` imports `line-client`. | `line-client`, `mcp-runtime`, `better-sqlite3` |
+| `@raidenyn/bank-mcp` | Bank product: nine bank/ledger tools + guides, owner-scoped ledger on `bank/bank.db`, template/preset stores, parser, FX. Imports **no** `line-mcp`; nothing reachable from `src/ledger/` imports `line-client`. | `line-client`, `mcp-runtime`, `better-sqlite3` |
@@ -64 +64 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-- **`tools/`** — `registerBankTools(server, context, deps)`: `sample_messages`, `manage_templates`, `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions`, `classify_transactions`.
+- **`tools/`** — `registerBankTools(server, context, deps)`: `sample_messages`, `manage_templates`, `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions`, `analyze_transactions`, `classify_transactions`.
@@ -72,0 +73 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
+  - `analyze_transactions` — refreshes the sources the query covers, then returns figures only: totals and one breakdown over everything the shared filter set matches, each group with its share and the filter fields that list its rows. It has the loose input schema of `list_transactions` and shares its answer parts (`tools/query.ts`).
@@ -89,2 +90,2 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - **Filter set and lists** — `filter.ts` declares the filter set and checks a filter argument, `period.ts` cuts the presets in the owner's timezone (weeks run Saturday to Friday), `filter-sql.ts` holds the SQL conditions, among them the one definition of "open", "needs review" (which includes what a re-request found and every pending correction) and `counts_in_totals`. `filterConditions` hides marked duplicates unless the filter has `marked_duplicate`, the query names ids, or `needs_review: true` finds one with a pending correction; the counts of `ledger_status` use the same conditions (`OPEN_UNMARKED`), so each equals its list. `LedgerStore.resolveFilter` answers every unknown name with `not_found`. `cursor.ts` makes the opaque cursor of every list: the position after the last row plus a fingerprint of the query, nothing stored. Tagging and figures reuse the same filter set.
-  - **Figures** — `LedgerStore.figures` is the one calculation of income, outcome and count over the rows that a resolved filter matches, per category for the rows that count in totals and per reason (`LEFT_OUT_REASON` in `filter-sql.ts`) for the others; `summarise` in `figures.ts` orders the groups, names 20 categories and sums the rest. Sums are exact integers in minor units of the base currency. `list_transactions` reads the figures in the same synchronous step as the page. A later analytics tool extends this code.
+  - **Filter set and lists** — `filter.ts` declares the filter set and checks a filter argument, `period.ts` cuts the presets in the owner's timezone (weeks run Saturday to Friday), `filter-sql.ts` holds the SQL conditions, among them the one definition of "open", "needs review" (which includes what a re-request found and every pending correction) and `counts_in_totals`. `filterConditions` hides marked duplicates unless the filter has `marked_duplicate`, the query names ids, or `needs_review: true` finds one with a pending correction; the counts of `ledger_status` use the same conditions (`OPEN_UNMARKED`), so each equals its list. `LedgerStore.resolveFilter` answers every unknown name with `not_found`. `cursor.ts` makes the opaque cursor of every list: the position after the last row plus a fingerprint of the query, nothing stored. Tagging and figures reuse the same filter set. `has_account`, `has_card`, `has_merchant` and `has_tag` select what has no name to filter by, so that every group of a breakdown can be listed.
+  - **Figures** — `LedgerStore.figures` is the one calculation of income, outcome and count over the rows that a resolved filter matches, for the rows that count in totals per set of values of a breakdown (`BREAKDOWN_VALUES` and `tagValues` in `filter-sql.ts`), and per reason (`LEFT_OUT_REASON`) for the others. A row is in one set, also with several tags, so `summarise` in `figures.ts` can put it in the group of each tag and still count it once in `other` and `total`; it also orders the groups and names as many as the limit allows. Sums are exact integers in minor units of the base currency. `list_transactions` (`include_summary`, by category) reads the figures in the same synchronous step as the page; `analyze_transactions` is the other caller.
@@ -91,0 +93 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
+- **`tools/query.ts`** — what `list_transactions` and `analyze_transactions` share: the check of argument names, the figures as text, the period, `sources` and `incomplete`.
@@ -94 +96 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-- **`resources.ts`** — `registerBankResources(server, { includeOverview? })`: the bank `overview.md` (optional) plus the eight bank tool guides.
+- **`resources.ts`** — `registerBankResources(server, { includeOverview? })`: the bank `overview.md` (optional) plus the nine bank tool guides.
@@ -108 +110 @@ The composition root and the default executable.
-- **`registrations.ts`** — `buildRegistrations({ line, bank, guideDir })`: five messenger + eight bank tools, plus resources = the five messenger guides + eight bank guides (both registered with `includeOverview:false`) + exactly one composed overview at `line://guide` via `registerComposedOverview`, read from this package's own `docs/guide/overview.md`.
+- **`registrations.ts`** — `buildRegistrations({ line, bank, guideDir })`: five messenger + nine bank tools, plus resources = the five messenger guides + nine bank guides (both registered with `includeOverview:false`) + exactly one composed overview at `line://guide` via `registerComposedOverview`, read from this package's own `docs/guide/overview.md`.
@@ -121 +123 @@ Guides are read from disk at request time (`fs.promises.readFile`); a missing fi
-| `line://guide/tools/{sample_messages,manage_templates,ledger_status,manage_accounts,manage_categories,manage_merchants,list_transactions,classify_transactions}` | `packages/bank-mcp/docs/guide/tools/<name>.md` |
+| `line://guide/tools/{sample_messages,manage_templates,ledger_status,manage_accounts,manage_categories,manage_merchants,list_transactions,analyze_transactions,classify_transactions}` | `packages/bank-mcp/docs/guide/tools/<name>.md` |
@@ -155 +157 @@ One multi-stage `Dockerfile`, two runtime targets. The `builder` stage (`node:24
-- `--target server` → `packages/server/dist/cli.js`, whole `packages/` tree (thirteen tools).
+- `--target server` → `packages/server/dist/cli.js`, whole `packages/` tree (fourteen tools).
@@ -172 +174 @@ Both run as the non-root `node` user, expose `/data` as a volume, and healthchec
-- **Images** — `linux/amd64` in **GHCR only** — `ghcr.io/raidenyn/line-mcp-full` (target `server`, thirteen tools) and `ghcr.io/raidenyn/line-mcp` (target `line-mcp`, five tools). Both packages are **public once the owner completes the one-time visibility flip** (the first publication creates them private; the owner's 2026-11-16 acceptance of the LINE LTSM redistribution risk covers the public images), an anonymous `docker pull` then succeeds, and there is no Docker Hub or other registry push. `v0.1.0` has no images.
+- **Images** — `linux/amd64` in **GHCR only** — `ghcr.io/raidenyn/line-mcp-full` (target `server`, fourteen tools) and `ghcr.io/raidenyn/line-mcp` (target `line-mcp`, five tools). Both packages are **public once the owner completes the one-time visibility flip** (the first publication creates them private; the owner's 2026-11-16 acceptance of the LINE LTSM redistribution risk covers the public images), an anonymous `docker pull` then succeeds, and there is no Docker Hub or other registry push. `v0.1.0` has no images.
@@ -198,2 +200,2 @@ Both run as the non-root `node` user, expose `/data` as a volume, and healthchec
-- `tests/docker/docker-smoke.test.ts` — builds both Docker targets, runs each container against a throwaway data root, waits for `/healthz`, and asserts the tool surface over a real MCP `tools/list` (composed = thirteen, standalone = five). (CI `docker` job.)
-- `tests/smoke/*` — strict local LINE mock + compiled composed and standalone CLIs, run as real child processes against a deterministic in-process mock gateway. `pnpm run test:smoke` builds the workspace once, then runs composed seeded credentials, standalone seeded credentials, the ledger ingest (on a data root with legacy categories, beside which `manage_categories` keeps its own, with a merchant of `manage_merchants` and two answers of `classify_transactions`), a ledger through a LINE outage (a TCP gate resets the connections while LINE is down), the whole M1 flow on one data root (import, catch-up, outage, a range requested again, a template repaired by the two-call write), the daily report of M2 (on-boarding with merchants, the review list with its summary, one write with answers, tokens, duplicates and tags, a proposed correction, a restart, and the list of the next day, whose bank messages `/__mock/deliver` adds to the mock while it runs), composed full OAuth (PKCE → PIN → certificate reuse → MCP token issuance → MCP token refresh), and standalone full OAuth. Composed exercises all thirteen tools; standalone exercises the five messenger tools and asserts the bank surfaces are absent. The ledger scenarios preload `tests/support/offline-rates.cjs`, so no smoke test reaches the rate service. Requires no `.line-auth.json`, no LINE credentials, and no Docker — the process-level compiled-CLI boundary is what distinguishes it from `test:unit` (in-process) and Docker smoke (runtime-image startup). (CI `smoke` job.) A fifth in-process scenario, `tests/smoke/auth-cross-root-isolation.test.ts`, constructs two `createServer` instances directly in the test process (no CLI subprocess, no mock gateway — its HTTP stubs are inline) to reproduce issue #79's cross-root credential bleed through the same-process, multi-instance construction path that the CLI-subprocess scenarios cannot exercise.
+- `tests/docker/docker-smoke.test.ts` — builds both Docker targets, runs each container against a throwaway data root, waits for `/healthz`, and asserts the tool surface over a real MCP `tools/list` (composed = fourteen, standalone = five). (CI `docker` job.)
+- `tests/smoke/*` — strict local LINE mock + compiled composed and standalone CLIs, run as real child processes against a deterministic in-process mock gateway. `pnpm run test:smoke` builds the workspace once, then runs composed seeded credentials, standalone seeded credentials, the ledger ingest (on a data root with legacy categories, beside which `manage_categories` keeps its own, with a merchant of `manage_merchants` and two answers of `classify_transactions`), a ledger through a LINE outage (a TCP gate resets the connections while LINE is down), the whole M1 flow on one data root (import, catch-up, outage, a range requested again, a template repaired by the two-call write), the daily report of M2 (on-boarding with merchants, the review list with its summary, one write with answers, tokens, duplicates and tags, a proposed correction, a restart, and the list of the next day, whose bank messages `/__mock/deliver` adds to the mock while it runs), composed full OAuth (PKCE → PIN → certificate reuse → MCP token issuance → MCP token refresh), and standalone full OAuth. Composed exercises all fourteen tools; standalone exercises the five messenger tools and asserts the bank surfaces are absent. The ledger scenarios preload `tests/support/offline-rates.cjs`, so no smoke test reaches the rate service. Requires no `.line-auth.json`, no LINE credentials, and no Docker — the process-level compiled-CLI boundary is what distinguishes it from `test:unit` (in-process) and Docker smoke (runtime-image startup). (CI `smoke` job.) A fifth in-process scenario, `tests/smoke/auth-cross-root-isolation.test.ts`, constructs two `createServer` instances directly in the test process (no CLI subprocess, no mock gateway — its HTTP stubs are inline) to reproduce issue #79's cross-root credential bleed through the same-process, multi-instance construction path that the CLI-subprocess scenarios cannot exercise.
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -11 +11 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-| Report figures by category | `list_transactions` with `include_summary` and a `filter`, such as `needs_review` or a `period` → report `summary` with `unvalued` |
+| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one breakdown → report `groups` and `total` with `unvalued` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
@@ -24 +24 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions` and `classify_transactions` work on one owner's settings, sources, categories, tags and merchants; another account on the same server never sees them. The base currency is set once with the first source.
+- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions`, `analyze_transactions` and `classify_transactions` work on one owner's settings, sources, categories, tags and merchants; another account on the same server never sees them. The base currency is set once with the first source.
@@ -31,2 +31,3 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-- **`ledger_status` and `list_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Add the chat as a source before its templates: without the source the effect of a template write checks no message. After a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
-- **Templates persist per chat:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and used by `ledger_status` and `list_transactions` in all future sessions. No need to re-derive patterns each session.
+- **Two tools for transactions:** `analyze_transactions` answers how much: totals and one breakdown for any filter. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
+- **`ledger_status`, `list_transactions` and `analyze_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Add the chat as a source before its templates: without the source the effect of a template write checks no message. After a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` or `analyze_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
+- **Templates persist per chat:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and used by `ledger_status`, `list_transactions` and `analyze_transactions` in all future sessions. No need to re-derive patterns each session.
@@ -47,0 +49 @@ Read these resources for workflow context on each tool:
+- `line://guide/tools/analyze_transactions`
--- a/packages/bank-mcp/docs/guide/tools/list_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/list_transactions.md
@@ -3 +3 @@
-**When to use:** To see the stored transactions of the signed-in owner: a period, one chat, everything that needs review, or the rows behind a question. It fetches new messages of the queried sources from LINE first, then answers from the stored ledger. It returns rows, and with `include_summary` the figures by category. Never add amounts up yourself.
+**When to use:** To see the stored transactions of the signed-in owner: a period, one chat, everything that needs review, or the rows behind a question. It fetches new messages of the queried sources from LINE first, then answers from the stored ledger. It returns rows, and with `include_summary` the figures by category beside them. For a question about how much, use `analyze_transactions`. Never add amounts up yourself.
@@ -43,0 +44,4 @@ All are optional. Without any, the answer is the first page of every transaction
+| `has_account` | `false`: only rows with `account: null`. `true`: only the others. |
+| `has_card` | `false`: only rows with `card: null`, those of an account itself included. `true`: only the others. |
+| `has_merchant` | `false`: only rows with `merchant: null`. `true`: only the others. |
+| `has_tag` | `false`: only rows without a tag. `true`: only the others. |
@@ -163 +167 @@ With `include_summary`, the answer has `summary`, computed over everything that
-To see the rows behind a figure, repeat the call with the category in `categories` and `counts_in_totals: true`.
+To see the rows behind a figure, repeat the call with the category in `categories` and `counts_in_totals: true`. Other breakdowns, shares and more than 20 groups come from `analyze_transactions`.
--- a/packages/line-mcp/docs/guide/overview.md
+++ b/packages/line-mcp/docs/guide/overview.md
@@ -5 +5 @@ This MCP server connects to LINE messenger and exposes tools for reading chats a
-This is the standalone messenger server. It exposes only the five messenger tools below. Bank transaction and expense ledger tools (`ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions`, `classify_transactions`, `manage_templates`, `sample_messages`) live in a separate package and are only present in the composed server.
+This is the standalone messenger server. It exposes only the five messenger tools below. Bank transaction and expense ledger tools (`ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions`, `analyze_transactions`, `classify_transactions`, `manage_templates`, `sample_messages`) live in a separate package and are only present in the composed server.
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -12 +12 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-| Report figures by category | `list_transactions` with `include_summary` and a `filter`, such as `needs_review` or a `period` → report `summary` with `unvalued` |
+| Report the figures of a period | `analyze_transactions` with a `period` or other `filter`, and `group_by` for one breakdown → report `groups` and `total` with `unvalued` → `list_transactions` with the `filter` of the answer and of a group for the rows behind it |
@@ -26 +26 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions` and `classify_transactions` work on one owner's base currency, timezone, sources, categories, tags and merchants; another account on the same server never sees them. The base currency is set once with the first source.
+- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions`, `analyze_transactions` and `classify_transactions` work on one owner's base currency, timezone, sources, categories, tags and merchants; another account on the same server never sees them. The base currency is set once with the first source.
@@ -33 +33,2 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-- **`ledger_status` and `list_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Add the chat as a source before its templates: without the source the effect of a template write checks no message. After a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
+- **Two tools for transactions:** `analyze_transactions` answers how much: totals and one breakdown for any filter. `list_transactions` answers which: the rows. Both take the same `filter`. `include_summary` of `list_transactions` is for the daily report, which shows rows and figures together.
+- **`ledger_status`, `list_transactions` and `analyze_transactions` fetch:** they read new messages of the sources from LINE and store each one that a saved template reads as one transaction. Add the chat as a source before its templates: without the source the effect of a template write checks no message. After a change of templates or aliases the next call reads the recorded messages of the chat again. The server also refreshes every source each hour. When `list_transactions` or `analyze_transactions` could not catch a source up, it adds `incomplete`: tell the owner.
@@ -35 +36 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-- **Templates persist:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and used by `ledger_status` and `list_transactions` in all future sessions. No need to re-derive patterns each session.
+- **Templates persist:** Regex templates saved with `manage_templates` (every write is two calls: the effect, then the confirmation) are stored per-chat in `data/templates/<chatMid>.json` and used by `ledger_status`, `list_transactions` and `analyze_transactions` in all future sessions. No need to re-derive patterns each session.
@@ -53,0 +55 @@ Read these resources for workflow context on each tool:
+- `line://guide/tools/analyze_transactions`
````

- [ ] **Step 3: Run the Verify command of 3.1**, then `./verify`

Expected: all pass.

- [ ] **Step 4: Tick 3.1 and commit** the files above with `tasks.md`: `docs: describe analyze_transactions`

## Task 3.2: Gate

**Files:**
- Modify: `openspec/changes/break-figures-down/handoff.md`

- [ ] **Step 1:** With everything committed, run `./verify task-end` (shell timeout at least 320 s) and then `pnpm run verify:all` (it builds both images). Expected: both pass. Without a Docker daemon `verify:all` fails: say so in `handoff.md` and in the pull request, and let the CI job `docker` prove it; do not report it as passed.
- [ ] **Step 2:** Bring `handoff.md` up to date with these results, the change size outside `openspec/changes/` (the prototype had 1,043 added and 149 removed lines in 36 files, the estimate was about 1,200 lines in 28) and the changed existing assertions: the number of filter fields, tools, guides and LINE requests, and `figures.test.ts`, which follows the new signature of `summarise`.
- [ ] **Step 3:** Tick 3.2, commit `docs(openspec): record the gate of break-figures-down`, and run `./verify task-end` again before the push.
