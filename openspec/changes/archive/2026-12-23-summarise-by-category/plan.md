Planning: detailed

# Summarise by Category Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** `list_transactions` returns, on request, income, outcome, net and count by category over everything its query matches.

**Architecture:** `LedgerStore.figures` reads one grouped query over the conditions of the list (`matching`): per category for the rows that count, per reason for the others. `summarise` in `ledger/figures.ts`, a pure function, orders and caps the groups. The tool formats them.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (answer and store), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- `COUNTS_IN_TOTALS` alone decides what counts; `LEFT_OUT_REASON` starts with it.
- Sums are `bigint` in minor units of the base currency; no floating-point arithmetic.
- `figures` is called with no `await` between it, `listTransactions` and `unvalued`.
- `include_summary` is checked in the handler (`invalid_argument`) and is not part of the cursor's query.
- Without `include_summary` the answer is exactly as before; no existing assertion changes.
- No schema step, nothing stored.
- No SQL statement of the ledger holds the word `categories` alone (`packages/server/src/legacy-categories.test.ts`).
- `get_transactions` and `summarize_transactions` stay out of every guide and tool description.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test in 1.1:

1. More goes out than comes in by less than one unit: `-0.05`, not `0.-5` ("writes -5 THB as -0.05").
2. A transaction with two marks, or a mark and the category "internal transfer": there once ("leaves out what does not count in totals, each row once with its reason").
3. A category whose large amounts cancel out: still first, not in `other` ("names the 20 largest categories and uncategorised, and sums the rest as other").
4. A small `uncategorised` beside more than 20 categories: still named (the same test).
5. The summary asked for on a later page only: the cursor is accepted, and the summary covers all pages ("follows the filter and transaction_ids, and is not there unless asked for").

## Dependencies and intermediate states

1.1 → 2.1 → 2.2. The code and tests below ran in a throwaway prototype on `285ef44`, the base of this branch, and the diffs come from it. With all of it, lint, build and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke/mock-line-smoke.test.ts` passed.

- After 1.1 the behaviour is complete and the guides still say that no tool returns totals; 2.1 changes that. Each state can be merged.

The task names three tests that can fail on a busy machine: two in `tests/smoke/process-harness.test.ts`, and "refuses a cursor of another list, filter or order" in `list-transactions.test.ts`. Run such a file alone before looking for a cause in the change, and do not weaken it.

The diffs show one line of context, those of documents none (`git apply --unidiff-zero`). A hunk that no longer fits is applied by its meaning.

---

## Task 1.1: Figures by category in `list_transactions`

**Files:**
- Create: `packages/bank-mcp/src/ledger/figures.ts`
- Modify: `filter-sql.ts`, `money.ts` and `ledger-store.ts` in `packages/bank-mcp/src/ledger/`, `packages/bank-mcp/src/tools/list-transactions.ts`
- Test: `packages/bank-mcp/src/tools/list-transactions.test.ts`, `packages/bank-mcp/src/ledger/money.test.ts`, new `packages/bank-mcp/src/ledger/figures.test.ts`

**Interfaces**

- Consumes: `LedgerStore.matching`, `COUNTS_IN_TOTALS`, `ACCOUNT_JOIN`, `CATEGORY_JOIN`, `UNCATEGORISED`, `optionalBoolean`, `minorDigits`.
- Produces: `LEFT_OUT_REASONS`, `CATEGORY_GROUPS_MAX = 20`, `Figures`, `FigureGroup`, `CategorySummary`, `summarise(found: readonly FigureGroup[]): CategorySummary`; `LEFT_OUT_REASON` (SQL); `LedgerStore.figures(owner, { resolved, ids }): FigureGroup[]`; `formatAmount` for negative amounts.

- [ ] **Step 1: Write the tests**

````diff
--- /dev/null
+++ b/packages/bank-mcp/src/ledger/figures.test.ts
@@ -0,0 +1,11 @@
+import { describe, expect, it } from 'vitest';
+import { summarise, type FigureGroup } from './figures';
+
+describe('summarise', () => {
+  it('orders categories of the same size and count by name, however they were read', () => {
+    const group = (category: string | null): FigureGroup => ({ category, left_out: null, income: 0n, outcome: 5n, count: 1 });
+    for (const read of [[null, 'C', 'B', 'A'], ['A', null, 'B', 'C']]) {
+      expect(summarise(read.map(group)).groups.map(({ category }) => category)).toEqual(['A', 'B', 'C', null]);
+    }
+  });
+});
--- a/packages/bank-mcp/src/ledger/money.test.ts
+++ b/packages/bank-mcp/src/ledger/money.test.ts
@@ -44,2 +44,5 @@ describe('formatAmount', () => {
     [123450n, 'THB', '1234.50'],
+    [-5, 'THB', '-0.05'],
+    [-123450n, 'THB', '-1234.50'],
+    [-7n, 'JPY', '-7'],
   ])('writes %i %s as %s', (amount, currency, text) => {
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -23,3 +23,16 @@ interface Row extends Record<string, unknown> {
 }
+interface Figures {
+  income: string;
+  outcome: string;
+  net: string;
+  count: number;
+}
+interface Summary {
+  total: Figures;
+  groups: Array<Figures & { category: string }>;
+  other: (Figures & { categories: number }) | null;
+  left_out: Array<Figures & { reason: string }>;
+}
 interface Body {
+  summary?: Summary;
   unvalued: { count: number; totals: Array<Record<string, unknown>> };
@@ -671,2 +684,162 @@ describe('list_transactions base amounts', () => {
 
+describe('list_transactions summary', () => {
+  const figures = (income: string, outcome: string, net: string, count: number): Figures => ({ income, outcome, net, count });
+  const NOTHING = figures('0.00', '0.00', '0.00', 0);
+
+  const summary = async (args: Record<string, unknown> = {}): Promise<Summary> => {
+    const body = await list({ ...args, include_summary: true });
+    expect(body.summary).toBeDefined();
+    return body.summary!;
+  };
+
+  /** Puts stored transactions into a category, which is created when the owner does not have it. */
+  function categorise(category: string, ...shopNames: string[]): void {
+    if (categoryId(category) === undefined) store.addCategory(owner, category, {});
+    for (const shop of shopNames) mark(shop, 'category_id', categoryId(category));
+  }
+
+  it('gives the figures by category over every page, open and checked, in and out', async () => {
+    pay(CARD, '-100.10 THB 2026-06-01 lunch');
+    pay(CARD, '-50.05 THB 2026-06-02 dinner');
+    pay(BANK, '+20.00 THB 2026-06-03 cashback');
+    pay(BANK, '+1000.00 THB 2026-06-03 salary');
+    pay(BANK, '-3.00 THB 2026-06-04 fee');
+    pay(CARD, '-7.00 THB 2026-06-05 kiosk');
+    pay(CARD, '+0.50 THB 2026-06-05 found');
+    await list();
+    categorise('Food', 'lunch', 'dinner', 'cashback');
+    categorise('Work', 'salary', 'fee');
+    mark('lunch', 'state', 'checked');
+    mark('salary', 'state', 'checked');
+    mark('dinner', 'state', 'auto');
+
+    const expected: Summary = {
+      total: figures('1020.50', '160.15', '860.35', 7),
+      groups: [
+        { category: 'Work', ...figures('1000.00', '3.00', '997.00', 2) },
+        { category: 'Food', ...figures('20.00', '150.15', '-130.15', 3) },
+        { category: 'uncategorised', ...figures('0.50', '7.00', '-6.50', 2) },
+      ],
+      other: null,
+      left_out: [],
+    };
+    const pages: Body[] = [];
+    let cursor: string | null | undefined;
+    do {
+      pages.push(await list({ limit: 3, include_summary: true, cursor: cursor ?? undefined }));
+      cursor = pages[pages.length - 1].next_cursor;
+    } while (cursor !== null);
+    expect(pages.map((page) => page.transactions.length)).toEqual([3, 3, 1]);
+    for (const page of pages) expect(page.summary).toEqual(expected);
+  });
+
+  it('follows the filter and transaction_ids, and is not there unless asked for', async () => {
+    pay(CARD, '-1.00 THB 2026-06-05 lunch');
+    pay(CARD, '-2.00 THB 2026-06-05 book');
+    pay(BANK, '-4.00 THB 2026-05-05 rent');
+    const body = await list({ limit: 1 });
+    expect(body).not.toHaveProperty('summary');
+    expect((await summary({ filter: { sources: [CARD] } })).total).toEqual(figures('0.00', '3.00', '-3.00', 2));
+    expect((await summary({ transaction_ids: [body.transactions[0].id] })).total).toEqual(figures('0.00', '1.00', '-1.00', 1));
+    expect(await summary({ filter: { period: 'today', direction: 'in' } })).toEqual({ total: NOTHING, groups: [], other: null, left_out: [] });
+    // It may be asked for on a later page only.
+    expect((await summary({ limit: 1, cursor: body.next_cursor })).total.count).toBe(3);
+  });
+
+  it('leaves out what does not count in totals, each row once with its reason', async () => {
+    for (const [amount, shop] of [['-1.00', 'lunch'], ['-2.00', 'card-bill'], ['+4.00', 'cancelled'], ['-8.00', 'returned'], ['-16.00', 'copy']]) {
+      pay(CARD, `${amount} THB 2026-06-05 ${shop}`);
+    }
+    for (const shop of ['all', 'no-copy', 'refunded-transfer']) pay(CARD, `-32.00 THB 2026-06-05 ${shop}`);
+    const { transactions } = await list();
+    categorise('Food', 'lunch', 'returned', 'copy', 'cancelled');
+    categorise('internal transfer', 'card-bill', 'all', 'no-copy', 'refunded-transfer');
+    for (const shop of ['cancelled', 'all', 'no-copy']) mark(shop, 'reversal', 1);
+    for (const shop of ['returned', 'all', 'no-copy', 'refunded-transfer']) mark(shop, 'refunded', 1);
+    for (const shop of ['copy', 'all']) mark(shop, 'duplicate_of', transactions[0].id);
+
+    const all = await summary();
+    expect(all).toEqual({
+      total: figures('0.00', '1.00', '-1.00', 1),
+      groups: [{ category: 'Food', ...figures('0.00', '1.00', '-1.00', 1) }],
+      other: null,
+      left_out: [
+        { reason: 'duplicate', ...figures('0.00', '48.00', '-48.00', 2) },
+        { reason: 'reversal', ...figures('4.00', '32.00', '-28.00', 2) },
+        { reason: 'refunded', ...figures('0.00', '40.00', '-40.00', 2) },
+        { reason: 'internal_transfer', ...figures('0.00', '2.00', '-2.00', 1) },
+      ],
+    });
+    expect([all.total, ...all.left_out].reduce((sum, { count }) => sum + count, 0)).toBe(transactions.length);
+    expect(await summary({ filter: { counts_in_totals: true } })).toEqual({ ...all, left_out: [] });
+    expect(await summary({ filter: { counts_in_totals: false } })).toEqual({ ...all, total: NOTHING, groups: [] });
+  });
+
+  it('counts an unvalued transaction without its amount until its rate arrives', async () => {
+    pay(CARD, '-1.00 THB 2026-06-05 one');
+    pay(CARD, '-2.00 THB 2026-06-05 two');
+    pay(CARD, '-10.00 USD 2026-06-05 book');
+    await list();
+    categorise('Food', 'one', 'two', 'book');
+    const before = await list({ limit: 1, include_summary: true });
+    expect(names(before)).toEqual(['one']);
+    expect(before.unvalued).toEqual({ count: 1, totals: [{ currency: 'USD', count: 1, in: '0.00', out: '10.00' }] });
+    expect(before.summary!.groups).toEqual([{ category: 'Food', ...figures('0.00', '3.00', '-3.00', 3) }]);
+
+    rate = 33.835;
+    now += 30 * 60_000;
+    const after = await list({ limit: 1, include_summary: true });
+    expect(after.unvalued.count).toBe(0);
+    expect(after.summary!.groups).toEqual([{ category: 'Food', ...figures('0.00', '341.35', '-341.35', 3) }]);
+  });
+
+  it('names the 20 largest categories and uncategorised, and sums the rest as other', async () => {
+    // cat01 is the smallest; the size of cat00 is money moved both ways, its net is 0.
+    for (let index = 1; index <= 22; index += 1) pay(CARD, `-${index}.00 THB 2026-06-05 shop${index}`);
+    pay(CARD, '-50.00 THB 2026-06-05 paid');
+    pay(CARD, '+50.00 THB 2026-06-05 returned');
+    pay(CARD, '-0.01 THB 2026-06-05 unknown');
+    await list();
+    for (let index = 1; index <= 22; index += 1) categorise(`cat${String(index).padStart(2, '0')}`, `shop${index}`);
+    categorise('cat00', 'paid', 'returned');
+
+    const { total, groups, other } = await summary();
+    expect(groups.map(({ category }) => category)).toEqual([
+      'cat00', ...Array.from({ length: 19 }, (_, index) => `cat${String(22 - index).padStart(2, '0')}`), 'uncategorised',
+    ]);
+    // cat01, cat02 and cat03
+    expect(other).toEqual({ categories: 3, ...figures('0.00', '6.00', '-6.00', 3) });
+    // 1 + 2 + ... + 22 = 253
+    expect(total).toEqual(figures('50.00', '303.01', '-253.01', 25));
+
+    // cat00 and cat04 to cat22: exactly as many as are named.
+    const within = await summary({ filter: { amount_min: '4.00' } });
+    expect(within.groups).toHaveLength(20);
+    expect(within.other).toBeNull();
+  });
+
+  it('orders categories of the same size by count, then by name', async () => {
+    for (const [amount, shop] of [['-2.00', 'b'], ['-2.00', 'a'], ['-1.00', 'c'], ['+1.00', 'd']]) pay(CARD, `${amount} THB 2026-06-05 ${shop}`);
+    await list();
+    categorise('B', 'b');
+    categorise('A', 'a');
+    categorise('C', 'c', 'd');
+    expect((await summary()).groups.map(({ category }) => category)).toEqual(['C', 'A', 'B']);
+  });
+
+  it('sums only the rows of the owner', async () => {
+    pay(CARD, '-1.00 THB 2026-06-05 lunch');
+    await list();
+    categorise('Food', 'lunch');
+    owner = 'u-bob';
+    store.addSource(owner, {
+      provider: 'line', source_id: CARD, base_currency: 'JPY', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
+    }, {});
+    messages[CARD] = [{ ...messages[CARD][0], text: 'PAY -5 JPY 2026-06-05 lunch' }];
+    expect(await summary()).toEqual({
+      total: figures('0', '5', '-5', 1), groups: [{ category: 'uncategorised', ...figures('0', '5', '-5', 1) }], other: null, left_out: [],
+    });
+  });
+});
+
 describe('list_transactions changes', () => {
@@ -796,2 +969,3 @@ describe('list_transactions arguments', () => {
     ['include_changes', { include_changes: 'yes' }],
+    ['include_summary', { include_summary: 'category' }],
     ['transaction_ids', { transaction_ids: [] }],
````

- [ ] **Step 2: See them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/list-transactions.test.ts packages/bank-mcp/src/ledger/money.test.ts packages/bank-mcp/src/ledger/figures.test.ts`
Expected: 8 failures: "writes -5 THB as -0.05" and the seven tests of "list_transactions summary"; `figures.test.ts` does not load, because `figures.ts` is missing. The refused argument `include_summary: "category"` passes already, as an unknown argument.

- [ ] **Step 3: Write the code**

````diff
--- /dev/null
+++ b/packages/bank-mcp/src/ledger/figures.ts
@@ -0,0 +1,60 @@
+/** Why a transaction is in no figure, in the order in which a reason wins when several hold. */
+export const LEFT_OUT_REASONS = ['duplicate', 'reversal', 'refunded', 'internal_transfer'] as const;
+export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number];
+
+/** The most categories an answer names; `other` sums the rest. */
+export const CATEGORY_GROUPS_MAX = 20;
+
+/** Sums in minor units of the base currency. An unvalued transaction adds to the count only. */
+export interface Figures {
+  income: bigint;
+  outcome: bigint;
+  count: number;
+}
+
+/** The transactions of one category (`null` without one) that count, or those left out for one reason. */
+export interface FigureGroup extends Figures {
+  category: string | null;
+  left_out: LeftOutReason | null;
+}
+
+export interface CategorySummary {
+  total: Figures;
+  /** The categories by size, largest first; `null`, the transactions without one, comes last. */
+  groups: Array<Figures & { category: string | null }>;
+  /** The categories beyond the limit, `null` when all are named. */
+  other: (Figures & { categories: number }) | null;
+  left_out: Array<Figures & { reason: LeftOutReason }>;
+}
+
+function sum(figures: readonly Figures[]): Figures {
+  const total: Figures = { income: 0n, outcome: 0n, count: 0 };
+  for (const { income, outcome, count } of figures) {
+    total.income += income;
+    total.outcome += outcome;
+    total.count += count;
+  }
+  return total;
+}
+
+/** By the money moved in and out, then by the count; the name makes the order repeatable. */
+function largestFirst(a: FigureGroup, b: FigureGroup): number {
+  const [sizeA, sizeB] = [a.income + a.outcome, b.income + b.outcome];
+  if (sizeA !== sizeB) return sizeA > sizeB ? -1 : 1;
+  return b.count - a.count || (a.category! < b.category! ? -1 : 1);
+}
+
+/** Orders and caps the groups that `LedgerStore.figures` read. */
+export function summarise(found: readonly FigureGroup[]): CategorySummary {
+  const counted = found.filter((group) => group.left_out === null);
+  const named = counted.filter((group) => group.category !== null).sort(largestFirst);
+  const rest = named.slice(CATEGORY_GROUPS_MAX);
+  return {
+    total: sum(counted),
+    groups: [...named.slice(0, CATEGORY_GROUPS_MAX), ...counted.filter((group) => group.category === null)],
+    other: rest.length > 0 ? { categories: rest.length, ...sum(rest) } : null,
+    left_out: LEFT_OUT_REASONS.flatMap((reason) => (
+      found.filter((group) => group.left_out === reason).map((group) => ({ reason, ...sum([group]) }))
+    )),
+  };
+}
--- a/packages/bank-mcp/src/ledger/filter-sql.ts
+++ b/packages/bank-mcp/src/ledger/filter-sql.ts
@@ -18,2 +18,9 @@ export const COUNTS_IN_TOTALS = `(t.reversal = 0 AND t.refunded = 0 AND t.duplic
   SELECT 1 FROM ledger_categories b WHERE b.id = t.category_id AND b.owner = t.owner AND b.built_in = 1))`;
+/** Why a transaction is in no total, as one of `LEFT_OUT_REASONS`; null exactly when it counts. */
+export const LEFT_OUT_REASON = `CASE
+  WHEN ${COUNTS_IN_TOTALS} THEN NULL
+  WHEN t.duplicate_of IS NOT NULL THEN 'duplicate'
+  WHEN t.reversal = 1 THEN 'reversal'
+  WHEN t.refunded = 1 THEN 'refunded'
+  ELSE 'internal_transfer' END`;
 
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -17,6 +17,7 @@ import { LedgerError, atField, fetchError, invalidArgument } from './errors';
 import type { MessageRead, TransactionFacts } from './facts';
+import type { FigureGroup } from './figures';
 import { UNCATEGORISED, type TransactionFilter } from './filter';
 import {
-  ACCOUNT_JOIN, CATEGORY_JOIN, COUNTS_IN_TOTALS, MERCHANT_JOIN, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN, POSSIBLE_DUPLICATES,
-  TAG_NAMES,
+  ACCOUNT_JOIN, CATEGORY_JOIN, COUNTS_IN_TOTALS, LEFT_OUT_REASON, MERCHANT_JOIN, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN,
+  POSSIBLE_DUPLICATES, TAG_NAMES,
   filterConditions, type CategoryChoice,
@@ -1459,2 +1460,26 @@ export class LedgerStore {
 
+  /**
+   * The one calculation of figures: income, outcome and count of all that a
+   * query matches, whatever its page, per category for the transactions that
+   * count in totals and per reason for the others.
+   */
+  figures(owner: string, { resolved, ids }: Pick<TransactionQuery, 'resolved' | 'ids'>): FigureGroup[] {
+    const { conditions, params } = this.matching(owner, resolved, ids);
+    const rows = this.database.prepare(`
+      SELECT found.left_out, CASE WHEN found.left_out IS NULL THEN found.category END AS category, COUNT(*) AS count,
+             CAST(SUM(CASE found.direction WHEN 'in' THEN found.base_amount ELSE 0 END) AS TEXT) AS income,
+             CAST(SUM(CASE found.direction WHEN 'out' THEN found.base_amount ELSE 0 END) AS TEXT) AS outcome
+      FROM (
+        SELECT ${LEFT_OUT_REASON} AS left_out, g.name AS category, t.direction, COALESCE(t.base_amount, 0) AS base_amount
+        FROM ledger_transactions t
+        JOIN ledger_sources s ON s.id = t.source
+        ${ACCOUNT_JOIN}
+        ${CATEGORY_JOIN}
+        WHERE ${conditions.join(' AND ')}
+      ) found
+      GROUP BY 1, 2
+    `).all(params) as Array<Pick<FigureGroup, 'left_out' | 'category' | 'count'> & { income: string; outcome: string }>;
+    return rows.map(({ income, outcome, ...group }) => ({ ...group, income: BigInt(income), outcome: BigInt(outcome) }));
+  }
+
   /** The ids of every transaction that a filter matches, whatever the pages of its list. */
--- a/packages/bank-mcp/src/ledger/money.ts
+++ b/packages/bank-mcp/src/ledger/money.ts
@@ -41,4 +41,5 @@ export function parseAmount(captured: string, digits: number): ParsedAmount | nu
 
-/** The exact decimal text of a stored amount: 123450 THB is `1234.50`. */
+/** The exact decimal text of a stored amount or a sum: 123450 THB is `1234.50`, and -5 is `-0.05`. */
 export function formatAmount(amount: number | bigint, digits: number): string {
+  if (amount < 0) return `-${formatAmount(-amount, digits)}`;
   if (digits === 0) return String(amount);
--- a/packages/bank-mcp/src/tools/list-transactions.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.ts
@@ -5,3 +5,4 @@ import { decodeCursor, encodeCursor, isPosition, queryHash } from '../ledger/cur
 import { fetchError, invalidArgument } from '../ledger/errors';
-import { FILTER_SCHEMA, comparedFilter, parseFilter } from '../ledger/filter';
+import { summarise, type CategorySummary, type Figures } from '../ledger/figures';
+import { FILTER_SCHEMA, UNCATEGORISED, comparedFilter, parseFilter } from '../ledger/filter';
 import type { LedgerTransaction, ListPosition } from '../ledger/ledger-store';
@@ -26,3 +27,5 @@ const DESCRIPTION =
   'balance_mismatch marks a converted amount that disagrees widely with the change of the account balance. ' +
-  'The answer has rows and no totals of the valued ones: do not add amounts up. ' +
+  'Never add amounts up: include_summary adds summary, with income, outcome, net and count per category in base_currency over everything ' +
+  'the query matches, not only the page. summary.other sums the categories beyond the largest, and summary.left_out gives what is in no ' +
+  'category figure, by reason. Transactions without a base amount are in each count and in no amount: report unvalued beside the figures. ' +
   'sources gives the last successful catch-up of every source in the query. It waits at most 15 seconds for LINE. ' +
@@ -51,2 +54,5 @@ const INPUT = {
   }),
+  include_summary: z.unknown().optional().meta({
+    type: 'boolean', description: 'Add summary: figures by category over everything the query matches. One page is enough: it is the same on each.',
+  }),
   include_changes: z.unknown().optional().meta({ type: 'boolean', description: 'Add the change log of each row, oldest entry first.' }),
@@ -113,2 +119,18 @@ function toRow(
 
+function toFigures({ income, outcome, count }: Figures, base: string): Record<string, unknown> {
+  const digits = minorDigits(base);
+  return {
+    income: formatAmount(income, digits), outcome: formatAmount(outcome, digits), net: formatAmount(income - outcome, digits), count,
+  };
+}
+
+function toSummary({ total, groups, other, left_out: leftOut }: CategorySummary, base: string): Record<string, unknown> {
+  return {
+    total: toFigures(total, base),
+    groups: groups.map((group) => ({ category: group.category ?? UNCATEGORISED, ...toFigures(group, base) })),
+    other: other && { categories: other.categories, ...toFigures(other, base) },
+    left_out: leftOut.map((group) => ({ reason: group.reason, ...toFigures(group, base) })),
+  };
+}
+
 /** Says, for each source whose catch-up failed, that the list may not be full. */
@@ -152,2 +174,3 @@ export function registerListTransactions<P extends Principal>(
       const withChanges = optionalBoolean(input.include_changes, 'include_changes') ?? false;
+      const withSummary = optionalBoolean(input.include_summary, 'include_summary') ?? false;
       const limit = parseLimit(input.limit);
@@ -163,4 +186,5 @@ export function registerListTransactions<P extends Principal>(
       });
-      // Read with no await after the page, so both show one state.
+      // Read with no await after the page, so all show one state.
       const unvalued = store.unvalued(owner, { resolved, ids });
+      const summary = withSummary ? summarise(store.figures(owner, { resolved, ids })) : undefined;
       const classificationRevision = store.classificationRevision(owner);
@@ -171,2 +195,3 @@ export function registerListTransactions<P extends Principal>(
         period: from === null && to === null ? null : { from, to, timezone: resolved.timezone },
+        ...(summary ? { summary: toSummary(summary, base) } : {}),
         transactions: rows.map((row) => toRow(row, base, withText, withChanges)),
````

- [ ] **Step 4: Run the Verify command of 1.1**, then `./verify`

Expected: all pass.

- [ ] **Step 5: Tick 1.1 and commit** the files above with `tasks.md`: `feat(bank-mcp): summarise the transaction list by category`

## Task 2.1: Compiled server and documents

**Files:**
- Test: `tests/smoke/mock-line-smoke.test.ts`
- Modify: `packages/bank-mcp/docs/guide/tools/list_transactions.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/bank-mcp/src/resources.ts`, `README.md`, `docs/ARCHITECTURE.md`

**Interfaces**

- Consumes: the answer of 1.1. The smoke test extends its last list call: another call would change the pinned route count `recent`.

- [ ] **Step 1: Extend the smoke test**

````diff
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -521,2 +521,3 @@ describe.sequential('mock-backed LINE smoke', () => {
         incomplete?: unknown[];
+        summary?: unknown;
       }
@@ -601,3 +602,6 @@ describe.sequential('mock-backed LINE smoke', () => {
 
-      const after = await list({ include_changes: true });
+      const after = await list({ include_changes: true, include_summary: true });
+      // 55.00 + 100.00 + 1234.50 + 1.51, the 7 JPY at the served rate
+      const all = { income: '0.00', outcome: '1391.01', net: '-1391.01', count: 4 };
+      expect(after.summary).toEqual({ total: all, groups: [{ category: 'uncategorised', ...all }], other: null, left_out: [] });
       expect(after.transactions.map((row) => row.id)).toEqual(before.transactions.map((row) => row.id));
````

- [ ] **Step 2: Update the documents**

````diff
--- a/README.md
+++ b/README.md
@@ -45 +45 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
-| `list_transactions` | List the ledger's stored transactions by period, source, account, card, merchant, category, tag, state, currency, direction, amount, change date and more, in pages; change log and bank message text only on request |
+| `list_transactions` | List the ledger's stored transactions by period, source, account, card, merchant, category, tag, state, currency, direction, amount, change date and more, in pages; a summary by category over everything the query matches, the change log and the bank message text only on request |
@@ -48 +48 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
-> **Removed:** `get_transactions` and `summarize_transactions` are gone without an alias; use the expense ledger (`list_transactions`). No tool returns totals yet. `manage_categories` keeps its name but has a new contract: categories belong to one LINE account and hold no regex. Categories saved with the old one stay in `bank/bank.db`, unread.
+> **Removed:** `get_transactions` and `summarize_transactions` are gone without an alias; use the expense ledger (`list_transactions`). Figures by category come from `list_transactions` with `include_summary`. `manage_categories` keeps its name but has a new contract: categories belong to one LINE account and hold no regex. Categories saved with the old one stay in `bank/bank.db`, unread.
@@ -65,0 +66 @@ ledger feature:
+   `include_summary` adds income, outcome, net and count by category over the whole filter, and names what was left out.
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -72 +72 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - `list_transactions` — refreshes the sources the query covers, then returns one page of stored rows by the shared filter set, with no totals but the unvalued remainder. Its input schema is loose, so an argument outside `filter` is refused instead of dropped.
+  - `list_transactions` — refreshes the sources the query covers, then returns one page of stored rows by the shared filter set, with the unvalued remainder and, on request, a summary by category over everything the query matches. Its input schema is loose, so an argument outside `filter` is refused instead of dropped.
@@ -86,0 +87 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
+  - **Figures** — `LedgerStore.figures` is the one calculation of income, outcome and count over the rows that a resolved filter matches, per category for the rows that count in totals and per reason (`LEFT_OUT_REASON` in `filter-sql.ts`) for the others; `summarise` in `figures.ts` orders the groups, names 20 categories and sums the rest. Sums are exact integers in minor units of the base currency. `list_transactions` reads the figures in the same synchronous step as the page. A later analytics tool extends this code.
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -10,0 +11 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
+| Report figures by category | `list_transactions` with `include_summary` and a `filter`, such as `needs_review` or a `period` → report `summary` with `unvalued` |
--- a/packages/bank-mcp/docs/guide/tools/list_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/list_transactions.md
@@ -3 +3 @@
-**When to use:** To see the stored transactions of the signed-in owner: a period, one chat, everything that needs review, or the rows behind a question. It fetches new messages of the queried sources from LINE first, then answers from the stored ledger. It returns rows and never totals: do not add the amounts up.
+**When to use:** To see the stored transactions of the signed-in owner: a period, one chat, everything that needs review, or the rows behind a question. It fetches new messages of the queried sources from LINE first, then answers from the stored ledger. It returns rows, and with `include_summary` the figures by category. Never add amounts up yourself.
@@ -19,0 +20 @@ All are optional. Without any, the answer is the first page of every transaction
+| `include_summary` | `true` adds `summary`: income, outcome, net and count by category over everything the query matches. See [Summary](#summary). |
@@ -107,0 +109,30 @@ A transaction with a known time belongs to the day of that time in the owner tim
+## Summary
+
+With `include_summary`, the answer has `summary`, computed over everything that `filter` and `transaction_ids` match and not only over the page. It is the same on every page as long as nothing changes, so ask for it once:
+
+```json
+"summary": {
+  "total": { "income": "52120.00", "outcome": "9120.50", "net": "42999.50", "count": 61 },
+  "groups": [
+    { "category": "Salary", "income": "52000.00", "outcome": "0.00", "net": "52000.00", "count": 1 },
+    { "category": "Groceries", "income": "120.00", "outcome": "7240.50", "net": "-7120.50", "count": 38 },
+    { "category": "uncategorised", "income": "0.00", "outcome": "1880.00", "net": "-1880.00", "count": 22 }
+  ],
+  "other": null,
+  "left_out": [
+    { "reason": "refunded", "income": "0.00", "outcome": "890.00", "net": "-890.00", "count": 1 },
+    { "reason": "internal_transfer", "income": "0.00", "outcome": "15000.00", "net": "-15000.00", "count": 2 }
+  ]
+}
+```
+
+- All amounts are exact decimals in `base_currency`. `net` is `income` minus `outcome` and has a `-` when more went out.
+- `groups` names at most 20 categories, the ones with the most money moved in and out first. `uncategorised`, the transactions without a category, comes last and is always named when there are any. Open transactions count with the category they have now.
+- `other` sums the categories beyond those 20 and says how many they are in `categories`; it is `null` when all are named. Narrow the filter with `categories` to see one of them.
+- `total` sums all groups, `other` included.
+- `left_out` holds what is no income or spending (`counts_in_totals: false`) and in no other figure. Each transaction is there once, under the first reason that holds: `duplicate` (marked as the copy of another transaction), `reversal`, `refunded`, `internal_transfer`.
+- The `count` of `total` and those of `left_out` together are the number of transactions that the query matches.
+- A transaction without a base amount is in its `count` and in no amount. `unvalued` has those amounts, the left-out ones included: report it next to the figures. When a rate arrives, the figures include the transaction.
+
+To see the rows behind a figure, repeat the call with the category in `categories` and `counts_in_totals: true`.
+
@@ -143 +174 @@ The example is shortened: the values are `amount`, `currency`, `direction`, `dat
-Repeat the call with `cursor` set to `next_cursor` and the same `filter`, `transaction_ids` and `order`, until `next_cursor` is `null`; `limit`, `include_changes` and `include_raw_text` may change. In `ingest` order no row is repeated or skipped, and a transaction that arrives meanwhile comes last. In `date` order one that arrives meanwhile can be missed: the next pass shows it, and a row whose date is revised between two pages can appear twice or be missed, while `ingest` order is not affected. The days of a `period` stay those of the first page.
+Repeat the call with `cursor` set to `next_cursor` and the same `filter`, `transaction_ids` and `order`, until `next_cursor` is `null`; `limit`, `include_summary`, `include_changes` and `include_raw_text` may change. In `ingest` order no row is repeated or skipped, and a transaction that arrives meanwhile comes last. In `date` order one that arrives meanwhile can be missed: the next pass shows it, and a row whose date is revised between two pages can appear twice or be missed, while `ingest` order is not affected. The days of a `period` stay those of the first page.
--- a/packages/bank-mcp/src/resources.ts
+++ b/packages/bank-mcp/src/resources.ts
@@ -37 +37 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
-  { name: 'list_transactions', description: 'When to use list_transactions, the filter fields, periods, paging with next_cursor, raw text' },
+  { name: 'list_transactions', description: 'When to use list_transactions, the filter fields, periods, the summary by category, paging with next_cursor, raw text' },
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -11,0 +12 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
+| Report figures by category | `list_transactions` with `include_summary` and a `filter`, such as `needs_review` or a `period` → report `summary` with `unvalued` |
````

- [ ] **Step 3: Run the Verify command of 2.1**, then `./verify`

Expected: all pass.

- [ ] **Step 4: Tick 2.1 and commit** the files above with `tasks.md`: `docs(bank-mcp): describe the summary by category`

## Task 2.2: Gate

**Files:**
- Create: `openspec/changes/summarise-by-category/handoff.md`

- [ ] **Step 1:** With everything committed, run `./verify task-end` (shell timeout at least 320 s). Expected: pass.
- [ ] **Step 2:** Write `handoff.md` from `openspec/templates/handoff.md` with that result, the change size outside `openspec/changes/` (the prototype had about 360 added lines in 15 files, the estimate was 750 in 12) and the changed existing assertions (none expected).
- [ ] **Step 3:** Tick 2.2, commit `docs(openspec): record the gate of summarise-by-category`, and run `./verify task-end` again before the push.
