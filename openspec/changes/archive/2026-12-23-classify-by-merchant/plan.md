Planning: detailed

# Classify by Merchant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The owner's merchants, kept with `manage_merchants`, give every open transaction its state, category or suggested categories, when it is stored and after every merchant write.

**Architecture:** `MerchantRules.classify` is a pure rule from a merchant code to a classification. `LedgerStore` loads the rules once per operation and writes their result through one guarded `UPDATE` that never touches a checked row and traces what it changed. The tool only checks arguments and calls the store.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (requests, results, order of the refusals, the rule and its places, step 10), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Schema steps 1 to 9 are not edited; step 10 is appended. Table names start with `ledger_`, every row has its owner.
- The rule from a code to a classification is written once, in `ledger/merchants.ts`.
- No automatic write may change a checked transaction: every one goes through `applyClassification`, whose `UPDATE` has the condition `OPEN`.
- No SQL of the ledger holds the word `categories` alone (`legacy-categories.test.ts` asserts it).
- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`.
- Every argument rule is checked in the handler, inside `runTool`; `details.field` names the argument. Zod fields stay `z.unknown()`; their `.meta()` is what `tools/list` shows.
- Another owner's merchant or category is answered exactly like an unknown one: `not_found`. No answer shows an id of either.
- Merchant writes raise no classification revision and write nothing to `ledger_changes`.
- `contracts.test.ts`: add to its lists, remove nothing.
- Legacy names in repository text: `get_transactions` and `summarize_transactions` stay out of every guide and tool description.
- Commit messages are Conventional Commits, lines of at most 100 characters, no apostrophe in the subject, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test below:

1. The owner answered a transaction and later edits or deletes merchants: nothing of it may move (task 1.1, "touches no checked transaction, whatever the write").
2. A write fails halfway through many transactions: merchant, rows, trace and stored key must all be as before (task 1.1, "writes all of a merchant write or nothing").
3. Two merchants match one code and one is deleted: the rows take the other one and do not stay `unidentified` (task 1.1, "unidentified to auto: the other match deleted").
4. A pattern with characters of a regular expression, or with many `*`: it is matched as text and in time (task 1.1, "MerchantRules").
5. The agent retries `add_merchant` after a lost answer: the stored numbers come back, not `conflict` or zeros (task 1.3, "applies a repeated write once and refuses a stale revision").

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 2.1 → 2.2 → 2.3. The code and tests below ran in a throwaway prototype on `cf95108`, the base of this branch, and the diffs come from it: build, lint and the tests of `packages/bank-mcp` and `packages/server` pass after each of 1.1, 1.2 and 1.3, the smoke test after 1.3 and 2.1, and all unit, architecture, release and smoke tests after 2.2. The Docker and pack checks did not run there.

- After 1.1 the store can keep merchants and classifies by them, but no tool can add one, so every transaction is still `unidentified`; new ones get their first trace entry.
- After 1.2 the rows show `merchant: null` and `suggested_categories: []`, which is true. The guide of `list_transactions` follows in 2.2.
- After 1.3 the tool works. Each state can be merged.

The task names three tests that can fail on a busy machine; `contracts.test.ts` and `manage-templates.test.ts` did so too when three suites ran side by side (a regex reached its 100 ms). Run such a file alone before looking for a cause in the change, and do not weaken it.

The diffs show existing files with one line of context, those of documents with none; line numbers are those of `cf95108` plus the tasks before. A hunk that no longer fits is applied by its meaning.

---

## Task 1.1: Schema step 10, the rule and the store

**Files:**
- Create: `packages/bank-mcp/src/ledger/merchants.ts`
- Modify: `packages/bank-mcp/src/ledger/schema.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts`, `packages/bank-mcp/src/ledger/filter-sql.ts`, `packages/bank-mcp/src/tools/manage-categories.ts` (description)
- Test: `packages/bank-mcp/src/ledger/merchants.test.ts` (new), `packages/bank-mcp/src/ledger/ledger-store.test.ts`, `packages/bank-mcp/src/ledger/refresh.test.ts`, `packages/bank-mcp/src/contracts.test.ts`, `packages/bank-mcp/src/tools/classify-transactions.test.ts`

**Interfaces**

- Consumes: `LedgerStore.write`, `checkExpectedRevision`, `requireSettings`, `findCategory`, `prepared`, `traceClassification`; `OPEN` and `CATEGORY_JOIN` of `ledger/filter-sql.ts`; `labelKey` of `ledger/validation.ts`.
- Produces: `MerchantRules` with `merchants` and `classify(merchantCode: string | null): Classification`; `codeKey(text: string): string`; the types `LedgerMerchant`, `MerchantInput`, `Reclassified`, `LabelRef`; `LedgerStore.addMerchant(owner, input: MerchantInput, keys)` and `updateMerchant(owner, name, patch: Partial<MerchantInput>, keys)`, both `{ merchant: LedgerMerchant; transactions: Reclassified }`; `deleteMerchant(owner, name, keys): { deleted: string; transactions: Reclassified }`; `merchantPage(owner, limit, after?): { merchants: LedgerMerchant[]; last: number | null }`; `merchantRules(owner): MerchantRules`; `newValues` and `rereadValues` with a last argument `rules`; the private `findMerchant(owner, name)`; `MERCHANT_JOIN` with the alias `h`.

- [ ] **Step 1: Write the tests**

The changed expectations are the step lists, which end at 10 now, and the trace, which starts with the entry of the ingest.

`packages/bank-mcp/src/ledger/merchants.test.ts`, complete:

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from 'better-sqlite3';
import { LedgerStore } from './ledger-store';
import { MerchantRules, type MerchantInput, type Reclassified } from './merchants';

const NOW = Date.parse('2026-06-05T16:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';

const TAXI = { id: 1, name: 'Taxi' };
const FOOD = { id: 2, name: 'Food' };

describe('MerchantRules', () => {
  const matches = (pattern: string, code: string): boolean =>
    new MerchantRules([{ id: 7, name: 'Shop', patterns: [pattern], categories: [FOOD] }]).classify(code).state === 'auto';

  it.each([
    ['Grab', 'GRAB'], ['  7-11   bangkok ', '7-11 Bangkok'], ['ПРОДУКТЫ*', 'Продукты 24'], ['Cafe\u0301', 'CAF\u00c9'],
    ['grab*', 'Grab'], ['grab*', 'GRAB_1234'], ['*bangkok', '7-11 BANGKOK'], ['7*bang*', '7-11 BANGKOK'], ['a**b', 'ab'],
    ['*ab*ab*', 'xabab'], ['sq *coffee', 'SQ *COFFEE'], ['a.c', 'A.C'], ['50% [off]', '50% [OFF]'],
  ])('%j matches %j', (pattern, code) => {
    expect(matches(pattern, code)).toBe(true);
  });

  it.each([
    ['Grab', 'Grab_1234'], ['Grab', 'My Grab'], ['grab *', 'grab'], ['*bangkok', 'bangkok 7-11'], ['ab*ba', 'aba'], ['*ab*ab*', 'xabb'],
    ['a*b*c', 'acb'], ['a.c', 'abc'], ['a_c', 'abc'], ['a?c', 'abc'],
  ])('%j does not match %j', (pattern, code) => {
    expect(matches(pattern, code)).toBe(false);
  });

  it('decides a pattern with many wildcards without trying every split', () => {
    const started = performance.now();
    expect(matches(`${'a*'.repeat(99)}b`, 'a'.repeat(100_000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('gives the three outcomes', () => {
    const rules = new MerchantRules([
      { id: 1, name: 'Cafe', patterns: ['cafe*', '*cafe'], categories: [FOOD] },
      { id: 2, name: 'Grab', patterns: ['grab*'], categories: [TAXI, FOOD] },
      { id: 3, name: 'Grab food', patterns: ['grabfood*'], categories: [FOOD] },
    ]);
    const unidentified = { state: 'unidentified', merchant: null, category: null, suggested: [] };
    // Two patterns of one merchant are one match.
    expect(rules.classify('Cafe cafe')).toEqual({ state: 'auto', merchant: { id: 1, name: 'Cafe' }, category: FOOD, suggested: [] });
    expect(rules.classify('GRAB_1')).toEqual({ state: 'suggested', merchant: { id: 2, name: 'Grab' }, category: null, suggested: [TAXI, FOOD] });
    for (const code of ['GRABFOOD_1', 'Elsewhere', null]) expect(rules.classify(code)).toEqual(unidentified);
  });
});

describe('LedgerStore merchants', () => {
  let store: LedgerStore;
  let now: number;
  let stored: number;
  const database = (): Database => (store as unknown as { db: Database }).db;

  /** Stores one transaction with a merchant code and returns its id. */
  function pay(code: string | null, owner = ALICE): string {
    const [source] = store.listSources(owner).sources;
    stored += 1;
    const at = NOW + stored;
    store.publishRefresh(owner, [], [{
      source, record: null, possibleDuplicates: [], message: { id: `m${stored}`, createdAtMs: at, text: `PAY ${stored}`, imported: false },
      result: {
        facts: {
          amount: 100, currency: 'THB', direction: 'out', date: '2026-06-05', occurred_at: at, account_identifier: null, merchant_code: code,
        },
        account: { amount: null, currency: null, balance: null },
      },
    }]);
    return database().prepare('SELECT id FROM ledger_transactions WHERE owner = ? ORDER BY seq DESC LIMIT 1').pluck().get(owner) as string;
  }
  const add = (name: string, patterns: string[], categories: string[], owner = ALICE): Reclassified =>
    store.addMerchant(owner, { name, patterns, categories }, {}).transactions;
  const update = (name: string, patch: Partial<MerchantInput>): Reclassified => store.updateMerchant(ALICE, name, patch, {}).transactions;
  const remove = (name: string): Reclassified => store.deleteMerchant(ALICE, name, {}).transactions;
  const counts = (state?: 'auto' | 'suggested' | 'unidentified', changed = 1): Reclassified =>
    ({ changed: state ? changed : 0, auto: 0, suggested: 0, unidentified: 0, ...(state ? { [state]: changed } : {}) });

  const row = (id: string): unknown => database().prepare(`
    SELECT t.state, m.name AS merchant, c.name AS category FROM ledger_transactions t
    LEFT JOIN ledger_merchants m ON m.id = t.merchant_id LEFT JOIN ledger_categories c ON c.id = t.category_id WHERE t.id = ?
  `).get(id);
  const trace = (id: string): unknown[] => database().prepare(`
    SELECT set_by, at, state, merchant, category FROM ledger_classification_trace WHERE transaction_id = ? ORDER BY id
  `).all(id);
  const everything = (): unknown[] => [
    'ledger_owners', 'ledger_merchants', 'ledger_merchant_patterns', 'ledger_merchant_categories', 'ledger_transactions',
    'ledger_classification_trace', 'ledger_changes', 'ledger_idempotency',
  ].map((table) => database().prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());

  const AUTO = { state: 'auto', merchant: 'Grab', category: 'Taxi' };
  const SUGGESTED = { state: 'suggested', merchant: 'Grab', category: null };
  const UNIDENTIFIED = { state: 'unidentified', merchant: null, category: null };

  beforeEach(() => {
    now = NOW;
    stored = 0;
    store = new LedgerStore(':memory:', { now: () => now });
    for (const owner of [ALICE, BOB]) {
      store.addSource(owner, { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC' }, {});
      for (const name of ['Taxi', 'Food']) store.addCategory(owner, name, {});
    }
  });

  afterEach(() => store.close());

  /** Every arrow between two open states in Appendix A of the RFC, and what else moves a transaction. */
  const ARROWS: Array<[string, () => void, () => Reclassified, Record<string, unknown>]> = [
    ['unidentified to suggested: merchant created', () => {}, () => add('Grab', ['grab*'], ['Taxi', 'Food']), SUGGESTED],
    ['unidentified to auto: merchant created with one category', () => {}, () => add('Grab', ['grab*'], ['Taxi']), AUTO],
    ['unidentified to suggested: pattern added', () => add('Grab', ['other'], ['Taxi', 'Food']),
      () => update('Grab', { patterns: ['other', 'grab*'] }), SUGGESTED],
    ['suggested to auto: merchant edited to one category', () => add('Grab', ['grab*'], ['Taxi', 'Food']),
      () => update('Grab', { categories: ['Taxi'] }), AUTO],
    ['auto to suggested: second category', () => add('Grab', ['grab*'], ['Taxi']), () => update('Grab', { categories: ['Taxi', 'Food'] }), SUGGESTED],
    ['auto to unidentified: pattern removed', () => add('Grab', ['grab*', 'x'], ['Taxi']), () => update('Grab', { patterns: ['x'] }), UNIDENTIFIED],
    ['auto to unidentified: ambiguous', () => add('Grab', ['grab*'], ['Taxi']), () => add('Rides', ['*1234'], ['Taxi']), UNIDENTIFIED],
    ['suggested to unidentified: pattern removed', () => add('Grab', ['grab*', 'x'], ['Taxi', 'Food']),
      () => update('Grab', { patterns: ['x'] }), UNIDENTIFIED],
    ['suggested to unidentified: ambiguous', () => add('Grab', ['grab*'], ['Taxi', 'Food']), () => add('Rides', ['*1234'], ['Taxi']), UNIDENTIFIED],
    ['auto to unidentified: merchant deleted', () => add('Grab', ['grab*'], ['Taxi']), () => remove('Grab'), UNIDENTIFIED],
    ['suggested to unidentified: merchant deleted', () => add('Grab', ['grab*'], ['Taxi', 'Food']), () => remove('Grab'), UNIDENTIFIED],
    ['unidentified to auto: the other match deleted', () => { add('Grab', ['grab*'], ['Taxi']); add('Rides', ['*1234'], ['Taxi']); },
      () => remove('Rides'), AUTO],
    ['auto to auto: another category', () => add('Grab', ['grab*'], ['Food']), () => update('Grab', { categories: ['Taxi'] }), AUTO],
  ];

  it.each(ARROWS)('%s', (_arrow, before, write, expected) => {
    const id = pay('GRAB_1234');
    const other = pay('Elsewhere');
    before();
    const earlier = trace(id);
    now += 1000;
    expect(write()).toEqual(counts(expected.state as 'auto'));
    expect(row(id)).toEqual(expected);
    expect(trace(id)).toEqual([...earlier, { set_by: 'auto', at: now, ...expected }]);
    expect(row(other)).toEqual(UNIDENTIFIED);
    expect(trace(other)).toHaveLength(1);
    // The change log is for facts only.
    expect(database().prepare('SELECT COUNT(*) FROM ledger_changes').pluck().get()).toBe(2);
  });

  it('counts what one write changed by the resulting state', () => {
    add('Grab', ['grab*'], ['Taxi']);
    pay('GRAB_1');
    pay('GRAB_2');
    pay('CAFE');
    pay(null);
    expect(update('Grab', { patterns: ['grab_2', 'cafe'] })).toEqual({ changed: 2, auto: 1, suggested: 0, unidentified: 1 });
  });

  it('changes no transaction with another name, other suggestions or the same values', () => {
    const id = pay('GRAB_1');
    add('Grab', ['grab*'], ['Taxi', 'Food']);
    const before = trace(id);
    expect(update('Grab', { categories: ['Food', 'internal transfer', 'Taxi'] })).toEqual(counts());
    expect(update('Grab', { name: 'GRAB' })).toEqual(counts());
    expect(row(id)).toEqual({ ...SUGGESTED, merchant: 'GRAB' });
    expect(trace(id)).toEqual(before);
    const [merchant] = store.merchantPage(ALICE, 10).merchants;
    expect(merchant).toMatchObject({ revision: 3, categories: ['Food', 'internal transfer', 'Taxi'] });
    now += 1000;
    expect(store.updateMerchant(ALICE, 'grab', { name: 'GRAB', patterns: ['grab*'], categories: ['food', 'Internal Transfer', 'taxi'] }, {}))
      .toEqual({ merchant, transactions: counts() });
    expect(store.merchantPage(ALICE, 10).merchants).toEqual([merchant]);
    // An answer after the rename is traced with the new name.
    store.classify(ALICE, [{ transaction_id: id, category: 'Food' }], {});
    expect(trace(id)).toEqual([...before, { set_by: 'owner', at: now, state: 'checked', merchant: 'GRAB', category: 'Food' }]);
  });

  it('touches no checked transaction, whatever the write', () => {
    add('Grab', ['grab*'], ['Taxi']);
    add('Cafe', ['cafe*'], ['Food', 'Taxi']);
    const ids = ['GRAB_1', 'CAFE', 'BOTH', null].map((code) => pay(code));
    store.classify(ALICE, [
      { transaction_id: ids[0], refunded: true }, { transaction_id: ids[1], category: 'internal transfer' },
      { transaction_id: ids[2], category: 'Food' }, { transaction_id: ids[3], category: 'Food' },
    ], {});
    expect(ids.map(row)).toEqual([
      { ...AUTO, state: 'checked' }, { state: 'checked', merchant: 'Cafe', category: 'internal transfer' },
      { state: 'checked', merchant: null, category: 'Food' }, { state: 'checked', merchant: null, category: 'Food' },
    ]);
    const checked = (): unknown[] => [
      database().prepare('SELECT * FROM ledger_transactions ORDER BY seq').all(),
      database().prepare('SELECT * FROM ledger_classification_trace ORDER BY id').all(),
    ];
    const before = checked();
    for (const write of [
      () => update('Grab', { categories: ['Food'] }), () => update('Grab', { categories: ['Food', 'Taxi'] }),
      () => update('Grab', { patterns: ['nothing'] }), () => update('Cafe', { patterns: ['*b', 'both', 'grab*'] }),
      () => add('Both', ['both'], ['Taxi']), () => add('Again', ['*o*'], ['Taxi']), () => remove('Again'), () => remove('Both'),
    ]) {
      expect(write()).toEqual(counts());
      expect(checked()).toEqual(before);
    }
    for (const name of ['Grab', 'Cafe']) {
      expect(() => remove(name)).toThrow(expect.objectContaining({ code: 'conflict', details: { uses: { transactions: 1 } } }));
    }
    expect(checked()).toEqual(before);
  });

  it('writes all of a merchant write or nothing', () => {
    add('Grab', ['grab*'], ['Taxi']);
    pay('GRAB_1');
    pay('GRAB_2');
    const before = everything();
    // The second transaction of the write fails.
    database().exec(`
      CREATE TEMP TRIGGER fail_second BEFORE INSERT ON ledger_classification_trace
      WHEN (SELECT merchant_code FROM ledger_transactions WHERE id = NEW.transaction_id) = 'GRAB_2'
      BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    const keys = { idempotencyKey: 'k', requestHash: 'h', tool: 'manage_merchants' };
    for (const write of [
      () => store.updateMerchant(ALICE, 'Grab', { name: 'Cab', patterns: ['grab_*'], categories: ['Food'] }, keys),
      () => store.addMerchant(ALICE, { name: 'Rides', patterns: ['*_1', '*_2'], categories: ['Food'] }, keys),
      () => store.deleteMerchant(ALICE, 'Grab', keys),
    ]) {
      expect(write).toThrow('injected');
      expect(everything()).toEqual(before);
    }
    database().exec('DROP TRIGGER fail_second');
    expect(store.deleteMerchant(ALICE, 'Grab', keys)).toEqual({ deleted: 'Grab', transactions: counts('unidentified', 2) });
  });

  it('keeps a category that a merchant has', () => {
    add('Grab', ['grab*'], ['Taxi', 'Food']);
    const drop = (name: string): unknown => store.deleteCategory(ALICE, name, {});
    expect(() => drop('Taxi')).toThrow(expect.objectContaining({ code: 'conflict', details: { uses: { merchants: 1 } } }));
    update('Grab', { categories: ['Food'] });
    expect(drop('Taxi')).toEqual({ deleted: 'Taxi' });
    pay('GRAB_1');
    expect(() => drop('Food')).toThrow(expect.objectContaining({ code: 'conflict', details: { uses: { transactions: 1, merchants: 1 } } }));
  });

  it('applies a merchant to its own owner only', () => {
    const [mine, theirs] = [pay('GRAB_1'), pay('GRAB_1', BOB)];
    expect(add('Grab', ['grab*'], ['Taxi'])).toEqual(counts('auto'));
    expect([row(mine), row(theirs)]).toEqual([AUTO, UNIDENTIFIED]);
    expect(add('Grab', ['grab*'], ['Food', 'Taxi'], BOB)).toEqual(counts('suggested'));
    expect([row(mine), row(theirs)]).toEqual([AUTO, SUGGESTED]);
  });
});
```

```diff
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -444,5 +444,8 @@ describe('contract: Ledger data model', () => {
     ledger_categories: ['name', 'built_in', 'revision'],
+    ledger_merchants: ['name', 'revision'],
+    ledger_merchant_patterns: ['merchant_id', 'pattern'],
+    ledger_merchant_categories: ['merchant_id', 'category_id'],
     ledger_transactions: [
       'id', 'source', 'seq', 'first_seen_at', 'amount', 'currency', 'direction', 'date', 'account_identifier', 'merchant_code',
-      'base_amount', 'fx_rate', 'state', 'category_id', 'reversal', 'refunded', 'duplicate_of',
+      'base_amount', 'fx_rate', 'state', 'merchant_id', 'category_id', 'reversal', 'refunded', 'duplicate_of',
     ],
--- a/packages/bank-mcp/src/ledger/ledger-store.test.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.test.ts
@@ -33,3 +33,4 @@ describe('LedgerStore lifecycle', () => {
         expect.arrayContaining([
-          'ledger_accounts', 'ledger_categories', 'ledger_changes', 'ledger_classification_trace', 'ledger_idempotency', 'ledger_messages', 'ledger_owners',
+          'ledger_accounts', 'ledger_categories', 'ledger_changes', 'ledger_classification_trace', 'ledger_idempotency', 'ledger_merchant_categories',
+          'ledger_merchant_patterns', 'ledger_merchants', 'ledger_messages', 'ledger_owners',
           'ledger_schema_steps', 'ledger_sources', 'ledger_transactions',
@@ -39,3 +40,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }]);
       } finally {
@@ -93,3 +94,3 @@ describe('LedgerStore lifecycle', () => {
         ]);
-        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }]);
+        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }]);
       } finally {
@@ -128,3 +129,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }]);
       } finally {
@@ -181,3 +182,3 @@ describe('LedgerStore lifecycle', () => {
       const applied = applySchemaSteps(db, undefined, 1500);
-      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
+      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
       const [[owner], [source]] = before as object[][];
@@ -196,2 +197,3 @@ describe('LedgerStore lifecycle', () => {
         { step: 9, applied_at: 1500 },
+        { step: 10, applied_at: 1500 },
       ]);
@@ -203,3 +205,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 5 to 9 and values what is in the base currency', () => {
+  it('adds steps 5 to 10 and values what is in the base currency', () => {
     const db = new Database(':memory:');
@@ -217,4 +219,4 @@ describe('LedgerStore lifecycle', () => {
       const [thb, usd] = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8, 9]);
-      const added = { fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null };
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8, 9, 10]);
+      const added = { fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null, merchant_id: null };
       expect(rows()).toEqual([{ ...thb, ...added, base_amount: 100 }, { ...usd, ...added, base_amount: null }]);
@@ -226,3 +228,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 3 to 9 to a ledger that has messages', () => {
+  it('adds steps 3 to 10 to a ledger that has messages', () => {
     const db = new Database(':memory:');
@@ -238,3 +240,3 @@ describe('LedgerStore lifecycle', () => {
       const [before] = db.prepare('SELECT * FROM ledger_messages').all() as object[];
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8, 9]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
       expect(db.prepare('SELECT * FROM ledger_messages').all())
@@ -246,3 +248,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 4 to 9 to a ledger at step 3 and keeps its rows', () => {
+  it('adds steps 4 to 10 to a ledger at step 3 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -259,5 +261,5 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8, 9]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8, 9, 10]);
       const [[source], [transaction]] = before as object[][];
-      const added = { base_amount: 100, fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null };
+      const added = { base_amount: 100, fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null, merchant_id: null };
       expect(rows()).toEqual([[{ ...source, template_revision: null }], [{ ...transaction, ...added }]]);
@@ -268,3 +270,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 7 to 9 and marks the messages whose last read found no template', () => {
+  it('adds steps 7 to 10 and marks the messages whose last read found no template', () => {
     const db = new Database(':memory:');
@@ -291,3 +293,3 @@ describe('LedgerStore lifecycle', () => {
       add('read-again', 'new', 'unreadable', 'revised');
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8, 9]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8, 9, 10]);
       expect(db.prepare('SELECT message_id, unreadable, reread_due FROM ledger_messages ORDER BY id').all()).toEqual([
@@ -302,3 +304,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 6 to 9 to a ledger at step 5 and keeps its rows', () => {
+  it('adds steps 6 to 10 to a ledger at step 5 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -315,5 +317,5 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8, 9]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8, 9, 10]);
       const [[source], transactions] = before as object[][];
-      expect(rows()).toEqual([[{ ...source, template_revision: null }], transactions]);
+      expect(rows()).toEqual([[{ ...source, template_revision: null }], transactions.map((row) => ({ ...row, merchant_id: null }))]);
     } finally {
@@ -340,4 +342,6 @@ describe('LedgerStore lifecycle', () => {
     try {
-      const [owners, ...others] = before as object[][];
-      expect(rows()).toEqual([owners.map((row) => ({ ...row, classification_revision: 1 })), ...others]);
+      const [owners, sources, transactions] = before as object[][];
+      expect(rows()).toEqual([
+        owners.map((row) => ({ ...row, classification_revision: 1 })), sources, transactions.map((row) => ({ ...row, merchant_id: null })),
+      ]);
       for (const [owner, at] of [[ALICE, 5], [BOB, 7]] as const) {
@@ -356,3 +360,3 @@ describe('LedgerStore lifecycle', () => {
 describe('LedgerStore classification step', () => {
-  it('adds step 9 to a ledger at step 8: revision 1 for each owner, an empty trace and unchanged rows', () => {
+  it('adds steps 9 and 10 to a ledger at step 8: revision 1 for each owner, an empty trace and unchanged rows', () => {
     const db = new Database(':memory:');
@@ -371,5 +375,8 @@ describe('LedgerStore classification step', () => {
         .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
-      const [owners, ...others] = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([9]);
-      expect(rows()).toEqual([owners.map((row) => ({ ...row, classification_revision: 1 })), ...others]);
+      const [owners, categories, sources, transactions] = rows();
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([9, 10]);
+      expect(rows()).toEqual([
+        owners.map((row) => ({ ...row, classification_revision: 1 })), categories, sources,
+        transactions.map((row) => ({ ...row, merchant_id: null })),
+      ]);
       expect(db.prepare('SELECT * FROM ledger_classification_trace').all()).toEqual([]);
@@ -379,2 +386,30 @@ describe('LedgerStore classification step', () => {
   });
+
+  it('adds step 10 to a ledger at step 9: no merchant, and the answers and the trace unchanged', () => {
+    const db = new Database(':memory:');
+    try {
+      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 9), 1000);
+      db.exec(`
+        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
+        INSERT INTO ledger_categories (owner, name, name_key, built_in, revision, created_at, updated_at)
+          VALUES ('u-alice', 'Food', 'food', 0, 1, 5, 5);
+        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
+          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
+        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, merchant_code, state, category_id)
+          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'SHOP', 'checked', 1),
+                 ('t2', 'u-alice', 1, 2, 6, 100, 'THB', 'out', '2026-01-02', 'SHOP', 'unidentified', NULL);
+        INSERT INTO ledger_classification_trace (owner, transaction_id, set_by, at, state, category, reversal, refunded)
+          VALUES ('u-alice', 't1', 'owner', 7, 'checked', 'Food', 0, 0);
+      `);
+      const rows = (): object[][] => ['ledger_owners', 'ledger_categories', 'ledger_sources', 'ledger_classification_trace', 'ledger_transactions']
+        .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
+      const before = rows();
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([10]);
+      const transactions = before.pop()!.map((row) => ({ ...row, merchant_id: null }));
+      expect(rows()).toEqual([...before, transactions]);
+      expect(db.prepare('SELECT COUNT(*) FROM ledger_merchants').pluck().get()).toBe(0);
+    } finally {
+      db.close();
+    }
+  });
 });
--- a/packages/bank-mcp/src/ledger/refresh.test.ts
+++ b/packages/bank-mcp/src/ledger/refresh.test.ts
@@ -124,3 +124,3 @@ describe('refresh: ingest', () => {
     expect(first).toEqual([expect.objectContaining({
-      ...facts, owner: OWNER, seq: 1, first_seen_at: START, state: 'unidentified', category_id: null,
+      ...facts, owner: OWNER, seq: 1, first_seen_at: START, state: 'unidentified', merchant_id: null, category_id: null,
       reversal: 0, refunded: 0, duplicate_of: null,
@@ -1264,3 +1264,5 @@ describe('refresh: the answers of the owner', () => {
       .map(([id, category, refunded]) => ({ transaction_id: id, set_by: 'owner', state: 'checked', category, refunded }));
-    expect(trace()).toEqual(entries);
+    const ingested = [first, second, open]
+      .map((id) => ({ transaction_id: id, set_by: 'auto', state: 'unidentified', category: null, refunded: 0 }));
+    expect(trace()).toEqual([...ingested, ...entries]);
 
@@ -1276,3 +1278,3 @@ describe('refresh: the answers of the owner', () => {
     expect(checked()).toEqual(before);
-    expect(trace()).toEqual(entries);
+    expect(trace()).toEqual([...ingested, ...entries]);
     expect(store.classificationRevision(OWNER)).toBe(3);
@@ -1283,2 +1285,87 @@ describe('refresh: the answers of the owner', () => {
 
+describe('refresh: merchants', () => {
+  const classified = (): unknown[] => db.prepare(`
+    SELECT t.merchant_code AS code, t.state, m.name AS merchant, c.name AS category
+    FROM ledger_transactions t LEFT JOIN ledger_merchants m ON m.id = t.merchant_id LEFT JOIN ledger_categories c ON c.id = t.category_id
+    ORDER BY t.seq
+  `).all();
+  const trace = (): unknown[] =>
+    db.prepare('SELECT set_by, state, merchant, category FROM ledger_classification_trace ORDER BY id').all();
+  const row = (code: string | null, state: string, merchant: string | null = null, category: string | null = null): unknown =>
+    ({ code, state, merchant, category });
+  const entry = (state: string, merchant: string | null = null, category: string | null = null): unknown =>
+    ({ set_by: 'auto', state, merchant, category });
+
+  beforeEach(() => {
+    for (const name of ['Food', 'Taxi']) store.addCategory(OWNER, name, {});
+    store.addMerchant(OWNER, { name: 'Cafe', patterns: ['cafe*'], categories: ['Food'] }, {});
+    store.addMerchant(OWNER, { name: 'Grab', patterns: ['grab*'], categories: ['Taxi', 'Food'] }, {});
+    store.addMerchant(OWNER, { name: 'Card bill', patterns: ['card payment'], categories: ['internal transfer'] }, {});
+    for (const name of ['One', 'Two']) store.addMerchant(OWNER, { name, patterns: ['both'], categories: ['Food'] }, {});
+  });
+
+  it('classifies what arrives by its merchant code, with one trace entry each', async () => {
+    stored.set('c-1', ['Cafe 12', 'GRAB_1234', 'Card  Payment', 'BOTH', 'Elsewhere', null]
+      .map((code, index) => message(`m${index}`, `PAY ${index + 1} THB${code === null ? '' : ` at ${code}`}`, START - 1000 + index)));
+    await refresh();
+    const expected: Array<[string | null, string, (string | null)?, (string | null)?]> = [
+      ['Cafe 12', 'auto', 'Cafe', 'Food'], ['GRAB_1234', 'suggested', 'Grab'], ['Card Payment', 'auto', 'Card bill', 'internal transfer'],
+      ['BOTH', 'unidentified'], ['Elsewhere', 'unidentified'], [null, 'unidentified'],
+    ];
+    expect(classified()).toEqual(expected.map((values) => row(...values)));
+    expect(trace()).toEqual(expected.map(([, ...values]) => entry(...values)));
+    const states = db.prepare("SELECT new_values ->> 'state' FROM ledger_changes ORDER BY id").pluck().all();
+    expect(states).toEqual(expected.map(([, state]) => state));
+
+    await refresh();
+    expect(trace()).toHaveLength(6);
+  });
+
+  it('follows another merchant code of a changed message and of a changed template', async () => {
+    stored.set('c-1', [message('m1', 'PAY 1 THB at Cafe | GRAB_1')]);
+    await refresh();
+    stored.set('c-1', [message('m1', 'PAY 1 THB at Nowhere | GRAB_1')]);
+    await refresh();
+    expect(classified()).toEqual([row('Nowhere', 'unidentified')]);
+    templates.upsert('c-1', { ...TEMPLATE, pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) at [^|]+\\| (?<merchant>\\S+)' });
+    await refresh();
+    expect(classified()).toEqual([row('GRAB_1', 'suggested', 'Grab')]);
+    expect(trace()).toEqual([entry('auto', 'Cafe', 'Food'), entry('unidentified'), entry('suggested', 'Grab')]);
+    const log = db.prepare("SELECT kind, old_values ->> 'state' AS before, new_values ->> 'state' AS after FROM ledger_changes ORDER BY id").all();
+    expect(log).toEqual([
+      { kind: 'new', before: null, after: 'auto' },
+      { kind: 'revised', before: 'auto', after: 'unidentified' },
+      { kind: 'revised', before: 'unidentified', after: 'suggested' },
+    ]);
+  });
+
+  it('writes no trace entry when other facts leave the classification as it is', async () => {
+    stored.set('c-1', [message('m1', 'PAY 1 THB at Cafe 1')]);
+    await refresh();
+    stored.set('c-1', [message('m1', 'PAY 2 THB at Cafe 2')]);
+    await refresh();
+    expect(transactions()).toMatchObject([{ amount: 200, state: 'auto' }]);
+    expect(trace()).toEqual([entry('auto', 'Cafe', 'Food')]);
+  });
+
+  it('leaves a checked transaction alone when its merchant code changes', async () => {
+    stored.set('c-1', [message('m1', 'PAY 1 THB at GRAB_1')]);
+    await refresh();
+    store.classify(OWNER, [{ transaction_id: transactions()[0].id, category: 'Taxi' }], {});
+    const before = [transactions(), trace()];
+    stored.set('c-1', [message('m1', 'PAY 1 THB at Cafe')]);
+    await refresh();
+    expect([transactions(), trace()]).toEqual(before);
+    expect(classified()).toEqual([row('GRAB_1', 'checked', 'Grab', 'Taxi')]);
+  });
+
+  it('uses only the merchants of the owner who follows the chat', async () => {
+    addSource('c-1', 'u-other');
+    stored.set('c-1', [message('m1', 'PAY 1 THB at Cafe')]);
+    await refresh();
+    await refresh('u-other');
+    expect(transactions().map(({ owner, state }) => [owner, state])).toEqual([['u-other', 'unidentified'], [OWNER, 'auto']]);
+  });
+});
+
 describe('requestRange: marks', () => {
--- a/packages/bank-mcp/src/tools/classify-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/classify-transactions.test.ts
@@ -68,2 +68,6 @@ const trace = (shop: string): unknown[] => database().prepare(`
 `).all(ids[shop]);
+/** What the ingest wrote: these shops have no merchant. */
+const INGESTED = {
+  set_by: 'auto', at: NOW, state: 'unidentified', merchant: null, category: null, reversal: 0, refunded: 0, duplicate_of: null,
+};
 const entry = (category: string | null, refunded: 0 | 1, at = NOW): unknown =>
@@ -166,3 +170,5 @@ describe('classify_transactions answers', () => {
     expect([trace('lunch'), trace('card-bill'), trace('shoes'), trace('taxi')])
-      .toEqual([[entry('Food', 0)], [entry('internal transfer', 0)], [entry(null, 1)], []]);
+      .toEqual([
+        [INGESTED, entry('Food', 0)], [INGESTED, entry('internal transfer', 0)], [INGESTED, entry(null, 1)], [INGESTED],
+      ]);
     // An answer is no change of the facts: the change log keeps its one entry.
@@ -276,4 +282,4 @@ describe('classify_transactions on a checked transaction', () => {
     expect(await row('lunch')).toMatchObject({ state: 'checked', category: 'Travel', refunded: false });
-    expect(trace('lunch')).toEqual([entry('Food', 0), entry('Travel', 0, now)]);
-    expect(trace('taxi')).toEqual([entry('Food', 0)]);
+    expect(trace('lunch')).toEqual([INGESTED, entry('Food', 0), entry('Travel', 0, now)]);
+    expect(trace('taxi')).toEqual([INGESTED, entry('Food', 0)]);
   });
@@ -297,3 +303,3 @@ describe('classify_transactions on a checked transaction', () => {
     expect(trace('shoes')).toEqual([
-      entry(null, 1), entry('Travel', 0, now), entry('Travel', 1, now), entry('Food', 1, now), entry('Food', 0, now),
+      INGESTED, entry(null, 1), entry('Travel', 0, now), entry('Travel', 1, now), entry('Food', 1, now), entry('Food', 0, now),
     ]);
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/contracts.test.ts packages/bank-mcp/src/tools/classify-transactions.test.ts`
Expected: `merchants.test.ts` finds no `./merchants`; the step lists end at 9, the new tables are missing, and the trace has no `auto` entry.

- [ ] **Step 3: Write the rule, the schema step and the store**

`packages/bank-mcp/src/ledger/merchants.ts`, complete:

```ts
import type { LedgerTransaction } from './ledger-store';
import { labelKey } from './validation';

/** A merchant as the tools show it. It is named by its name, never by an id. */
export interface LedgerMerchant {
  name: string;
  /** What recognises its merchant codes, in the order and spelling of the owner. */
  patterns: string[];
  /** The names of its possible categories, in the order of the owner. */
  categories: string[];
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface MerchantRow {
  /** What `merchant_id` of a transaction holds, and the order in which the owner added them. */
  id: number;
  name: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface MerchantInput {
  name: string;
  patterns: readonly string[];
  categories: readonly string[];
}

/** What a merchant write did to the open transactions; the three states add up to `changed`. */
export interface Reclassified {
  changed: number;
  auto: number;
  suggested: number;
  unidentified: number;
}

export const MERCHANT_ROWS = `
  SELECT id, name, revision, created_at, updated_at
  FROM ledger_merchants`;

/** A label with the id that stands for it in the store. */
export interface LabelRef {
  id: number;
  name: string;
}

export interface MerchantRule extends LabelRef {
  patterns: readonly string[];
  categories: readonly LabelRef[];
}

/** The classification a merchant code gives to an open transaction. */
export interface Classification {
  state: Exclude<LedgerTransaction['state'], 'checked'>;
  merchant: LabelRef | null;
  category: LabelRef | null;
  /** The categories to choose from, only in the state `suggested`. */
  suggested: readonly LabelRef[];
}

const UNIDENTIFIED: Classification = { state: 'unidentified', merchant: null, category: null, suggested: [] };

/** A pattern or merchant code as they are compared: like a name, and with one blank for each run of white space. */
export function codeKey(text: string): string {
  return labelKey(text.replace(/\s+/g, ' '));
}

/** Whether the parts of a pattern, cut at each `*`, stand in the code in their order and from end to end. */
function matches(parts: readonly string[], code: string): boolean {
  const [first] = parts;
  if (parts.length === 1) return code === first;
  const last = parts[parts.length - 1];
  if (!code.startsWith(first)) return false;
  let from = first.length;
  // The first place of each part leaves the most room for the rest, so nothing is tried twice.
  for (const part of parts.slice(1, -1)) {
    const at = code.indexOf(part, from);
    if (at < 0) return false;
    from = at + part.length;
  }
  return code.length - last.length >= from && code.endsWith(last);
}

/**
 * The merchants of one owner as the one rule that classifies open transactions:
 * a code that one merchant matches takes its only category or gets its
 * categories as suggestions; any other code, and none, leaves it unidentified.
 */
export class MerchantRules {
  private readonly compiled: ReadonlyArray<{ merchant: MerchantRule; patterns: string[][] }>;
  private readonly known = new Map<string, Classification>();

  constructor(readonly merchants: readonly MerchantRule[]) {
    this.compiled = merchants.map((merchant) => ({
      merchant, patterns: merchant.patterns.map((pattern) => codeKey(pattern).split('*')),
    }));
  }

  classify(merchantCode: string | null): Classification {
    if (merchantCode === null) return UNIDENTIFIED;
    const code = codeKey(merchantCode);
    let classification = this.known.get(code);
    if (!classification) {
      classification = this.evaluate(code);
      this.known.set(code, classification);
    }
    return classification;
  }

  private evaluate(code: string): Classification {
    const found = this.compiled.filter(({ patterns }) => patterns.some((parts) => matches(parts, code)));
    if (found.length !== 1) return UNIDENTIFIED;
    const [{ merchant: { id, name, categories } }] = found;
    const merchant = { id, name };
    return categories.length === 1
      ? { state: 'auto', merchant, category: categories[0], suggested: [] }
      : { state: 'suggested', merchant, category: null, suggested: categories };
  }
}
```

```diff
--- a/packages/bank-mcp/src/ledger/filter-sql.ts
+++ b/packages/bank-mcp/src/ledger/filter-sql.ts
@@ -31,2 +31,5 @@ export const CATEGORY_JOIN = 'LEFT JOIN ledger_categories g ON g.id = t.category
 
+/** Ties a transaction `t` to its merchant `h`; one without a merchant has none. */
+export const MERCHANT_JOIN = 'LEFT JOIN ledger_merchants h ON h.id = t.merchant_id AND h.owner = t.owner';
+
 /** The other transactions of a transaction's possible-duplicate group, as a JSON list of ids. */
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -9,2 +9,6 @@ import type { Answer, ClassifyResult } from './answers';
 import { CATEGORY_ROWS, INTERNAL_TRANSFER, toCategory, type CategoryRow, type LedgerCategory } from './categories';
+import {
+  MERCHANT_ROWS, MerchantRules, type Classification, type LabelRef, type LedgerMerchant, type MerchantInput, type MerchantRow,
+  type Reclassified,
+} from './merchants';
 import { LEDGER_SCHEMA_STEPS, applySchemaSteps, type SchemaStep } from './schema';
@@ -15,4 +19,4 @@ import { UNCATEGORISED, type TransactionFilter } from './filter';
 import {
-  ACCOUNT_JOIN, CATEGORY_JOIN, COUNTS_IN_TOTALS, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN, POSSIBLE_DUPLICATES, filterConditions,
-  type CategoryChoice,
+  ACCOUNT_JOIN, CATEGORY_JOIN, COUNTS_IN_TOTALS, MERCHANT_JOIN, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN, POSSIBLE_DUPLICATES,
+  filterConditions, type CategoryChoice,
 } from './filter-sql';
@@ -728,3 +732,3 @@ export class LedgerStore {
 
-  /** Deletes a category that no transaction is in. Returns its name as the owner wrote it. */
+  /** Deletes a category that no transaction and no merchant uses. Returns its name as the owner wrote it. */
   deleteCategory(owner: string, name: string, keys: WriteKeys): { deleted: string } {
@@ -732,9 +736,11 @@ export class LedgerStore {
       const current = this.requireOwnCategory(owner, name, keys);
-      const transactions = this.database
-        .prepare('SELECT COUNT(*) FROM ledger_transactions WHERE owner = ? AND category_id = ?')
-        .pluck().get(owner, current.id) as number;
-      if (transactions > 0) {
-        throw new LedgerError('conflict', 'This category is in use and cannot be deleted. It can be renamed.', {
-          details: { uses: { transactions } },
-        });
+      const uses = Object.fromEntries(
+        [['transactions', 'ledger_transactions'], ['merchants', 'ledger_merchant_categories']]
+          .map(([kind, table]) => [kind, this.database
+            .prepare(`SELECT COUNT(*) FROM ${table} WHERE owner = ? AND category_id = ?`)
+            .pluck().get(owner, current.id) as number] as const)
+          .filter(([, count]) => count > 0),
+      );
+      if (Object.keys(uses).length > 0) {
+        throw new LedgerError('conflict', 'This category is in use and cannot be deleted. It can be renamed.', { details: { uses } });
       }
@@ -790,2 +796,182 @@ export class LedgerStore {
 
+  /** Adds a merchant and applies it to every open transaction of the owner. */
+  addMerchant(owner: string, input: MerchantInput, keys: WriteKeys): { merchant: LedgerMerchant; transactions: Reclassified } {
+    return this.write(owner, keys, () => {
+      this.checkExpectedRevision(keys.expectedRevision, this.requireSettings(owner).revision);
+      this.requireFreeMerchantName(owner, input.name);
+      const categories = this.merchantCategories(owner, input.categories);
+      const now = this.now();
+      const id = Number(this.database.prepare(`
+        INSERT INTO ledger_merchants (owner, name, name_key, revision, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)
+      `).run(owner, input.name, labelKey(input.name), now, now).lastInsertRowid);
+      this.setPatterns(owner, id, input.patterns);
+      this.setMerchantCategories(owner, id, categories);
+      return { merchant: this.merchantNamed(owner, input.name), transactions: this.reclassify(owner, now) };
+    });
+  }
+
+  /** Changes what `patch` gives and applies the result to every open transaction of the owner. */
+  updateMerchant(
+    owner: string, name: string, patch: Partial<MerchantInput>, keys: WriteKeys,
+  ): { merchant: LedgerMerchant; transactions: Reclassified } {
+    return this.write(owner, keys, () => {
+      const row = this.requireMerchant(owner, name, keys);
+      const current = this.toMerchants([row])[0];
+      const next = { name: patch.name ?? row.name, patterns: patch.patterns ?? current.patterns };
+      if (next.name !== row.name) this.requireFreeMerchantName(owner, next.name, row.id);
+      const categories = this.merchantCategories(owner, patch.categories ?? current.categories);
+      const same = (a: readonly string[], b: readonly string[]): boolean => JSON.stringify(a) === JSON.stringify(b);
+      if (next.name === row.name && same(next.patterns, current.patterns)
+        && same(categories.map((category) => category.name), current.categories)) {
+        return { merchant: current, transactions: { changed: 0, auto: 0, suggested: 0, unidentified: 0 } };
+      }
+      const now = this.now();
+      this.database.prepare(`
+        UPDATE ledger_merchants SET name = ?, name_key = ?, revision = revision + 1, updated_at = ? WHERE id = ?
+      `).run(next.name, labelKey(next.name), now, row.id);
+      this.setPatterns(owner, row.id, next.patterns);
+      this.setMerchantCategories(owner, row.id, categories);
+      return { merchant: this.merchantNamed(owner, next.name), transactions: this.reclassify(owner, now) };
+    });
+  }
+
+  /** Deletes a merchant that no checked transaction has; the open ones are classified again without it. */
+  deleteMerchant(owner: string, name: string, keys: WriteKeys): { deleted: string; transactions: Reclassified } {
+    return this.write(owner, keys, () => {
+      const row = this.requireMerchant(owner, name, keys);
+      const checked = this.database
+        .prepare(`SELECT COUNT(*) FROM ledger_transactions t WHERE t.merchant_id = ? AND NOT ${OPEN}`)
+        .pluck().get(row.id) as number;
+      if (checked > 0) {
+        throw new LedgerError('conflict', 'A checked transaction has this merchant, so it cannot be deleted. It can be renamed.', {
+          details: { uses: { transactions: checked } },
+        });
+      }
+      // Without a pattern it matches nothing, so no transaction refers to it when its row goes.
+      this.setPatterns(owner, row.id, []);
+      this.setMerchantCategories(owner, row.id, []);
+      const transactions = this.reclassify(owner, this.now());
+      this.database.prepare('DELETE FROM ledger_merchants WHERE id = ?').run(row.id);
+      return { deleted: row.name, transactions };
+    });
+  }
+
+  /** One page of the owner's merchants, in the order they were added. */
+  merchantPage(owner: string, limit: number, after = 0): { merchants: LedgerMerchant[]; last: number | null } {
+    this.requireSettings(owner);
+    const found = this.database.prepare(`${MERCHANT_ROWS} WHERE owner = ? AND id > ? ORDER BY id LIMIT ?`)
+      .all(owner, after, limit + 1) as MerchantRow[];
+    const rows = found.slice(0, limit);
+    return { merchants: this.toMerchants(rows), last: found.length > limit ? rows[rows.length - 1].id : null };
+  }
+
+  /** The owner's merchants as they are now, as the rule for open transactions. */
+  merchantRules(owner: string): MerchantRules {
+    const rows = this.prepared(`${MERCHANT_ROWS} WHERE owner = ? ORDER BY id`).all(owner) as MerchantRow[];
+    const { patterns, categories } = this.merchantParts(rows);
+    return new MerchantRules(rows.map(({ id, name }) => (
+      { id, name, patterns: patterns.get(id) ?? [], categories: categories.get(id) ?? [] }
+    )));
+  }
+
+  private toMerchants(rows: readonly MerchantRow[]): LedgerMerchant[] {
+    const { patterns, categories } = this.merchantParts(rows);
+    return rows.map(({ id, name, ...times }) => (
+      { name, patterns: patterns.get(id) ?? [], categories: (categories.get(id) ?? []).map((category) => category.name), ...times }
+    ));
+  }
+
+  /** The patterns and categories of merchants, each in the order of the owner. */
+  private merchantParts(rows: readonly MerchantRow[]): { patterns: Map<number, string[]>; categories: Map<number, LabelRef[]> } {
+    const ids = JSON.stringify(rows.map(({ id }) => id));
+    const patterns = new Map<number, string[]>();
+    const categories = new Map<number, LabelRef[]>();
+    const add = <T>(map: Map<number, T[]>, id: number, value: T): void => { map.set(id, [...map.get(id) ?? [], value]); };
+    for (const { merchant_id: id, pattern } of this.prepared(`
+      SELECT merchant_id, pattern FROM ledger_merchant_patterns
+      WHERE merchant_id IN (SELECT value FROM json_each(?)) ORDER BY id
+    `).all(ids) as Array<{ merchant_id: number; pattern: string }>) add(patterns, id, pattern);
+    for (const { merchant_id: id, ...category } of this.prepared(`
+      SELECT mc.merchant_id, g.id, g.name FROM ledger_merchant_categories mc
+      JOIN ledger_categories g ON g.id = mc.category_id
+      WHERE mc.merchant_id IN (SELECT value FROM json_each(?)) ORDER BY mc.id
+    `).all(ids) as Array<LabelRef & { merchant_id: number }>) add(categories, id, category);
+    return { patterns, categories };
+  }
+
+  private setPatterns(owner: string, merchant: number, patterns: readonly string[]): void {
+    this.database.prepare('DELETE FROM ledger_merchant_patterns WHERE merchant_id = ?').run(merchant);
+    const insert = this.database.prepare('INSERT INTO ledger_merchant_patterns (owner, merchant_id, pattern) VALUES (?, ?, ?)');
+    for (const pattern of patterns) insert.run(owner, merchant, pattern);
+  }
+
+  private setMerchantCategories(owner: string, merchant: number, categories: readonly LabelRef[]): void {
+    this.database.prepare('DELETE FROM ledger_merchant_categories WHERE merchant_id = ?').run(merchant);
+    const insert = this.database.prepare('INSERT INTO ledger_merchant_categories (owner, merchant_id, category_id) VALUES (?, ?, ?)');
+    for (const { id } of categories) insert.run(owner, merchant, id);
+  }
+
+  private merchantCategories(owner: string, names: readonly string[]): LabelRef[] {
+    return names.map((name) => {
+      const category = this.findCategory(owner, name);
+      if (!category) throw new LedgerError('not_found', 'No such category.', { details: { field: 'categories', value: name } });
+      return { id: category.id, name: category.name };
+    });
+  }
+
+  private findMerchant(owner: string, name: string): MerchantRow | undefined {
+    return this.database.prepare(`${MERCHANT_ROWS} WHERE owner = ? AND name_key = ?`)
+      .get(owner, labelKey(name)) as MerchantRow | undefined;
+  }
+
+  private merchantNamed(owner: string, name: string): LedgerMerchant {
+    return this.toMerchants([this.findMerchant(owner, name)!])[0];
+  }
+
+  /** The merchant an update or deletion is for. */
+  private requireMerchant(owner: string, name: string, keys: WriteKeys): MerchantRow {
+    this.requireSettings(owner);
+    const row = this.findMerchant(owner, name);
+    if (!row) throw new LedgerError('not_found', 'No such merchant.', { details: { field: 'name', value: name } });
+    this.checkExpectedRevision(keys.expectedRevision, row.revision);
+    return row;
+  }
+
+  /** `except` is the merchant being renamed, which may change the case of its own name. */
+  private requireFreeMerchantName(owner: string, name: string, except?: number): void {
+    const taken = this.findMerchant(owner, name);
+    if (taken && taken.id !== except) {
+      throw new LedgerError('conflict', 'A merchant with this name already exists.', {
+        details: { merchant: this.toMerchants([taken])[0] },
+      });
+    }
+  }
+
+  /** Applies the owner's merchants to every open transaction. Call it in the transaction that changed one. */
+  private reclassify(owner: string, now: number): Reclassified {
+    const rules = this.merchantRules(owner);
+    const open = this.database
+      .prepare(`SELECT t.id, t.merchant_code FROM ledger_transactions t WHERE t.owner = ? AND ${OPEN} ORDER BY t.seq`)
+      .all(owner) as Array<{ id: string; merchant_code: string | null }>;
+    const counts: Reclassified = { changed: 0, auto: 0, suggested: 0, unidentified: 0 };
+    for (const { id, merchant_code: code } of open) {
+      const classification = rules.classify(code);
+      if (!this.applyClassification(id, classification, now)) continue;
+      counts.changed += 1;
+      counts[classification.state] += 1;
+    }
+    return counts;
+  }
+
+  /** Gives an open transaction its classification, with a trace entry when it is another one. A checked one is left alone. */
+  private applyClassification(id: string, { state, merchant, category }: Classification, now: number): boolean {
+    const { changes } = this.prepared(`
+      UPDATE ledger_transactions AS t SET state = @state, merchant_id = @merchant, category_id = @category
+      WHERE t.id = @id AND ${OPEN}
+        AND (t.state <> @state OR t.merchant_id IS NOT @merchant OR t.category_id IS NOT @category)
+    `).run({ id, state, merchant: merchant?.id ?? null, category: category?.id ?? null });
+    if (changes > 0) this.traceClassification(id, 'auto', now);
+    return changes > 0;
+  }
+
   /** Rises with each `classify` that changed something. */
@@ -864,5 +1050,5 @@ export class LedgerStore {
       INSERT INTO ledger_classification_trace
-        (owner, transaction_id, set_by, at, state, category, reversal, refunded, duplicate_of)
-      SELECT t.owner, t.id, @setBy, @now, t.state, g.name, t.reversal, t.refunded, t.duplicate_of
-      FROM ledger_transactions t ${CATEGORY_JOIN}
+        (owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of)
+      SELECT t.owner, t.id, @setBy, @now, t.state, h.name, g.name, t.reversal, t.refunded, t.duplicate_of
+      FROM ledger_transactions t ${CATEGORY_JOIN} ${MERCHANT_JOIN}
       WHERE t.id = @id
@@ -927,5 +1113,7 @@ export class LedgerStore {
    */
-  rereadValues(owner: string, before: LoggedValues, read: MessageRead, base: string): LoggedValues | null {
+  rereadValues(
+    owner: string, before: LoggedValues, read: MessageRead, base: string, rules = this.merchantRules(owner),
+  ): LoggedValues | null {
     if (before.state === 'checked') return null;
-    const after: LoggedValues = { ...read.facts, state: before.state, ...this.value(owner, read, base) };
+    const after: LoggedValues = this.newValues(owner, read, base, rules);
     const changed = (Object.keys(before) as Array<keyof LoggedValues>).some((name) => before[name] !== after[name]);
@@ -934,5 +1122,5 @@ export class LedgerStore {
 
-  /** What a new transaction of a read holds. Until merchants exist, it starts `unidentified`. */
-  newValues(owner: string, read: MessageRead, base: string): LoggedValues & Valuation {
-    return { ...read.facts, state: 'unidentified', ...this.value(owner, read, base) };
+  /** What a new transaction of a read holds, with the state that the owner's merchants give it. */
+  newValues(owner: string, read: MessageRead, base: string, rules = this.merchantRules(owner)): LoggedValues & Valuation {
+    return { ...read.facts, state: rules.classify(read.facts.merchant_code).state, ...this.value(owner, read, base) };
   }
@@ -1206,3 +1394,4 @@ export class LedgerStore {
       for (const source of sources) this.valueLate(owner, this.sourceNumber(owner, source), base, now);
-      for (const outcome of outcomes) this.writeOutcome(owner, outcome, base, now);
+      const rules = this.merchantRules(owner);
+      for (const outcome of outcomes) this.writeOutcome(owner, outcome, base, rules, now);
       return found ? this.markFound(owner, found) : 0;
@@ -1267,3 +1456,3 @@ export class LedgerStore {
 
-  private writeOutcome(owner: string, outcome: IngestOutcome, base: string, now: number): void {
+  private writeOutcome(owner: string, outcome: IngestOutcome, base: string, rules: MerchantRules, now: number): void {
     const { source, message, record, possibleDuplicates, result } = outcome;
@@ -1300,5 +1489,5 @@ export class LedgerStore {
       if (transactionId === null) {
-        if (result !== null) transactionId = this.insertTransaction(owner, sourceNumber, result, recordId, base, now);
+        if (result !== null) transactionId = this.insertTransaction(owner, sourceNumber, result, recordId, base, rules, now);
       } else if (result !== null) {
-        this.applyReread(owner, transactionId, result, base, now);
+        this.applyReread(owner, transactionId, result, base, rules, now);
         unreadable = 0;
@@ -1336,5 +1525,5 @@ export class LedgerStore {
    * the base amount are replaced only by others, and never on a checked
-   * transaction.
+   * transaction; the classification follows the merchant code.
    */
-  private applyReread(owner: string, id: string, read: MessageRead, base: string, now: number): void {
+  private applyReread(owner: string, id: string, read: MessageRead, base: string, rules: MerchantRules, now: number): void {
     const before = this.prepared(`
@@ -1349,3 +1538,3 @@ export class LedgerStore {
       .run(read.account.balance, read.account.currency, id);
-    const after = this.rereadValues(owner, before, read, base);
+    const after = this.rereadValues(owner, before, read, base, rules);
     if (after === null) return;
@@ -1358,2 +1547,3 @@ export class LedgerStore {
     `).run({ ...after, id });
+    this.applyClassification(id, rules.classify(after.merchant_code), now);
     this.logChange(owner, id, 'revised', now, before, after);
@@ -1377,6 +1567,7 @@ export class LedgerStore {
   private insertTransaction(
-    owner: string, sourceNumber: number, read: MessageRead, recordId: number, base: string, now: number,
+    owner: string, sourceNumber: number, read: MessageRead, recordId: number, base: string, rules: MerchantRules, now: number,
   ): string {
     const id = randomUUID();
-    const values = this.newValues(owner, read, base);
+    const values = this.newValues(owner, read, base, rules);
+    const { merchant, category } = rules.classify(values.merchant_code);
     this.prepared(`
@@ -1384,3 +1575,4 @@ export class LedgerStore {
         (id, owner, source, seq, first_seen_at, amount, currency, direction, date, occurred_at,
-         account_identifier, merchant_code, state, base_amount, fx_rate, balance, balance_currency, balance_mismatch)
+         account_identifier, merchant_code, state, merchant_id, category_id, base_amount, fx_rate, balance, balance_currency,
+         balance_mismatch)
       VALUES
@@ -1389,5 +1581,7 @@ export class LedgerStore {
          @now, @amount, @currency, @direction, @date, @occurred_at, @account_identifier, @merchant_code, @state,
-         @base_amount, @fx_rate, @balance, @balance_currency, @balance_mismatch)
+         @merchant_id, @category_id, @base_amount, @fx_rate, @balance, @balance_currency, @balance_mismatch)
     `).run({
       ...values, id, owner, source: sourceNumber, now,
+      merchant_id: merchant?.id ?? null,
+      category_id: category?.id ?? null,
       balance: read.account.balance,
@@ -1397,2 +1591,3 @@ export class LedgerStore {
     this.logChange(owner, id, 'new', now, null, values);
+    this.traceClassification(id, 'auto', now);
     return id;
--- a/packages/bank-mcp/src/ledger/schema.ts
+++ b/packages/bank-mcp/src/ledger/schema.ts
@@ -270,2 +270,40 @@ export const LEDGER_SCHEMA_STEPS: readonly SchemaStep[] = [
   },
+  {
+    // Step 10: the owner's merchants. The ids of patterns and categories keep
+    // the order in which the owner gave them. `merchant_id` is the merchant
+    // that classified an open transaction, or did when it was checked.
+    step: 10,
+    sql: `
+      CREATE TABLE ledger_merchants (
+        id INTEGER PRIMARY KEY AUTOINCREMENT,      -- list order
+        owner TEXT NOT NULL,
+        name TEXT NOT NULL,
+        name_key TEXT NOT NULL,
+        revision INTEGER NOT NULL,
+        created_at INTEGER NOT NULL,
+        updated_at INTEGER NOT NULL,
+        UNIQUE (owner, name_key)
+      );
+
+      CREATE TABLE ledger_merchant_patterns (
+        id INTEGER PRIMARY KEY AUTOINCREMENT,
+        owner TEXT NOT NULL,
+        merchant_id INTEGER NOT NULL REFERENCES ledger_merchants(id),
+        pattern TEXT NOT NULL
+      );
+      CREATE INDEX ledger_merchant_patterns_merchant ON ledger_merchant_patterns (merchant_id);
+
+      CREATE TABLE ledger_merchant_categories (
+        id INTEGER PRIMARY KEY AUTOINCREMENT,
+        owner TEXT NOT NULL,
+        merchant_id INTEGER NOT NULL REFERENCES ledger_merchants(id),
+        category_id INTEGER NOT NULL REFERENCES ledger_categories(id),
+        UNIQUE (merchant_id, category_id)
+      );
+      CREATE INDEX ledger_merchant_categories_category ON ledger_merchant_categories (category_id);
+
+      ALTER TABLE ledger_transactions ADD COLUMN merchant_id INTEGER NULL REFERENCES ledger_merchants(id);
+      CREATE INDEX ledger_transactions_merchant ON ledger_transactions (merchant_id);
+    `,
+  },
 ];
--- a/packages/bank-mcp/src/tools/manage-categories.ts
+++ b/packages/bank-mcp/src/tools/manage-categories.ts
@@ -35,3 +35,3 @@ const DESCRIPTION =
   `"${UNCATEGORISED}" is reserved: in a filter it means the transactions without a category. ` +
-  'A rename shows on every transaction of the category at once. A category that a transaction is in cannot be deleted: conflict, with the number of uses. ' +
+  'A rename shows on every transaction of the category at once. A category that a transaction is in or that a merchant has cannot be deleted: conflict, with the numbers of uses. ' +
   'list_categories comes in pages: follow next_cursor until it is null. ' +
```

- [ ] **Step 4: Run the Verify command**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/contracts.test.ts packages/bank-mcp/src/tools/classify-transactions.test.ts`
Expected: lint has no output, all tests pass.

- [ ] **Commit**

```bash
git add packages/bank-mcp/src openspec/changes/classify-by-merchant
git commit -m "feat(bank-mcp): classify open transactions by the merchants of the owner" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

## Task 1.2: Rows, filter and the effect of a template write

**Files:**
- Modify: `packages/bank-mcp/src/ledger/ledger-store.ts`, `packages/bank-mcp/src/ledger/filter-sql.ts`, `packages/bank-mcp/src/ledger/filter.ts`, `packages/bank-mcp/src/ledger/template-check.ts`, `packages/bank-mcp/src/tools/list-transactions.ts`, `packages/bank-mcp/src/tools/manage-templates.ts` (message)
- Test: `packages/bank-mcp/src/tools/list-transactions.test.ts`, `packages/bank-mcp/src/ledger/template-check.test.ts`

**Interfaces**

- Consumes: `merchantRules`, `findMerchant`, `MERCHANT_JOIN`, `newValues` and `rereadValues` with `rules` (1.1).
- Produces: `LedgerTransaction.merchant: string | null` and `suggested_categories: string[]`; `ResolvedFilter.merchants: number[] | null`; `filterConditions(filter, categories, merchants, period, timezone)`; `WriteSnapshot.rules`.

- [ ] **Step 1: Write the tests**

```diff
--- a/packages/bank-mcp/src/ledger/template-check.test.ts
+++ b/packages/bank-mcp/src/ledger/template-check.test.ts
@@ -302 +302,35 @@ describe('template check: token and cache', () => {
 });
+
+describe('template check: merchants', () => {
+  const AT = named('at', 'AT (?<merchant>\\S+) (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
+  const FIRST = named('at', 'AT (?<merchant>\\S)\\S* (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
+  const addCafe = (categories = ['internal transfer']): void => {
+    store.addMerchant(OWNER, { name: 'Cafe', patterns: ['cafe'], categories }, {});
+  };
+
+  it('shows the state that the merchants give', async () => {
+    addCafe();
+    messages('AT cafe 1 THB');
+    expect((await check(set(), set(AT), ['at'])).newlyRead.examples[0].values).toMatchObject({ merchant_code: 'cafe', state: 'auto' });
+    const { changed } = await check(set(AT), set(FIRST), ['at']);
+    expect(changed).toMatchObject([{ before: { state: 'auto' }, after: { merchant_code: 'c', state: 'unidentified' } }]);
+  });
+
+  it('is outdated by a merchant that would change it', async () => {
+    store.addCategory(OWNER, 'Food', {});
+    messages('AT cafe 1 THB');
+    await ingest(set());
+    const write = { before: set(), after: set(AT), written: ['at'] };
+    const { token } = snapshot(write);
+    expect(snapshot(write).token).toBe(token);
+    addCafe();
+    const outdated = snapshot(write).token;
+    expect(outdated).not.toBe(token);
+    store.updateMerchant(OWNER, 'Cafe', { categories: ['Food'] }, {});
+    const another = snapshot(write).token;
+    expect(another).not.toBe(outdated);
+    // The name of a category is not in the effect.
+    store.renameCategory(OWNER, 'Food', 'Meals', {});
+    expect(snapshot(write).token).toBe(another);
+  });
+});
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -509,3 +509,4 @@ describe('list_transactions answer', () => {
         occurred_at: Date.parse('2026-06-05T07:05:00Z'), first_seen_at: NOW, amount: '1234.50', currency: 'THB',
-        direction: 'out', base_amount: '1234.50', rate: null, converted: false, balance_mismatch: false, merchant_code: 'lunch', account_identifier: null, account: null, card: null, state: 'unidentified', category: null, refunded: false,
+        direction: 'out', base_amount: '1234.50', rate: null, converted: false, balance_mismatch: false, merchant_code: 'lunch', account_identifier: null, account: null, card: null, state: 'unidentified',
+        merchant: null, category: null, suggested_categories: [], refunded: false,
         needs_review: true, counts_in_totals: true, possible_duplicates: [],
@@ -519,2 +520,17 @@ describe('list_transactions answer', () => {
 
+  it('shows the merchant and its categories to choose from, and filters by merchant', async () => {
+    for (const name of ['Food', 'Taxi']) store.addCategory(owner, name, {});
+    store.addMerchant(owner, { name: 'Cafe', patterns: ['cafe*'], categories: ['Food'] }, {});
+    store.addMerchant(owner, { name: 'Grab', patterns: ['grab*'], categories: ['Taxi', 'Food'] }, {});
+    for (const shop of ['cafe_1', 'grab_1', 'other']) pay(CARD, `-1.00 THB 2026-06-01 ${shop}`);
+    expect((await list()).transactions).toMatchObject([
+      { state: 'auto', merchant: 'Cafe', category: 'Food', suggested_categories: [] },
+      { state: 'suggested', merchant: 'Grab', category: null, suggested_categories: ['Taxi', 'Food'] },
+      { state: 'unidentified', merchant: null, category: null, suggested_categories: [] },
+    ]);
+    expect(await shops({ merchants: ['GRAB'] })).toEqual(['grab_1']);
+    const first = await list({ limit: 1, filter: { merchants: ['Cafe', 'Grab'] } });
+    expect(names(await list({ limit: 1, cursor: first.next_cursor, filter: { merchants: ['grab', 'CAFE'] } }))).toEqual(['grab_1']);
+  });
+
   it('returns message text only on request, shortened', async () => {
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools/list-transactions.test.ts packages/bank-mcp/src/ledger/template-check.test.ts`
Expected: the rows have no `merchant`, the filter answers `not_found`, and the token is the same with another merchant. The state in the effect is right already, because `newValues` loads the rules by itself since 1.1.

- [ ] **Step 3: Write the code**

```diff
--- a/packages/bank-mcp/src/ledger/filter-sql.ts
+++ b/packages/bank-mcp/src/ledger/filter-sql.ts
@@ -64,3 +64,4 @@ export interface SqlConditions {
 export function filterConditions(
-  filter: TransactionFilter, categories: CategoryChoice | null, period: Period, timezone: string,
+  filter: TransactionFilter, categories: CategoryChoice | null, merchants: readonly number[] | null,
+  period: Period, timezone: string,
 ): SqlConditions {
@@ -96,2 +97,6 @@ export function filterConditions(
   }
+  if (merchants) {
+    where.push('t.merchant_id IN (SELECT value FROM json_each(@merchant_ids))');
+    params.merchant_ids = JSON.stringify(merchants);
+  }
   if (filter.state === 'open') {
--- a/packages/bank-mcp/src/ledger/filter.ts
+++ b/packages/bank-mcp/src/ledger/filter.ts
@@ -58,3 +58,3 @@ export const FILTER_SCHEMA = {
     changed_since: { type: 'string', description: 'YYYY-MM-DD in the owner timezone: rows stored or changed on or after this day, whatever their transaction date.' },
-    merchants: texts('Merchants. None exists yet, so any value is not_found.'),
+    merchants: texts('Merchant names of manage_merchants, in any case. Checked transactions are included.'),
     tags: texts('Tags. None exists yet, so any value is not_found.'),
@@ -119,6 +119,6 @@ export function parseFilter(value: unknown): TransactionFilter {
 
-/** The filter as two are compared: category names that count as the same are the same. */
+/** The filter as two are compared: names that count as the same are the same. */
 export function comparedFilter(filter: TransactionFilter): TransactionFilter {
-  if (!filter.categories) return filter;
-  return { ...filter, categories: [...new Set(filter.categories.map(labelKey))].sort() };
+  const keys = (names: string[] | undefined): string[] | undefined => names && [...new Set(names.map(labelKey))].sort();
+  return { ...filter, categories: keys(filter.categories), merchants: keys(filter.merchants) };
 }
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -148,2 +148,4 @@ export interface ResolvedFilter {
   categories: CategoryChoice | null;
+  /** The ids of the merchants the filter names, `null` when it names none. */
+  merchants: number[] | null;
   period: Period;
@@ -199,4 +201,8 @@ export interface LedgerTransaction extends TransactionFacts {
   card: { id: string; name: string } | null;
+  /** The name of the merchant its code gave it, `null` without one. */
+  merchant: string | null;
   /** The name of its category, `null` without one. */
   category: string | null;
+  /** The names of the merchant's categories to choose from, only in the state `suggested`. */
+  suggested_categories: string[];
   /** The owner marked it as refunded in full. */
@@ -1178,7 +1184,5 @@ export class LedgerStore {
     for (const id of filter.cards ?? []) this.requireAccount(owner, 'card', id, 'filter.cards');
-    // The tables of these names come with later tasks, so no name can match yet.
-    for (const field of ['merchants', 'tags'] as const) {
-      const unknown = filter[field]?.[0];
-      if (unknown !== undefined) throw this.unknownName(field, unknown);
-    }
+    // Tags come with a later task, so no name can match yet.
+    const [tag] = filter.tags ?? [];
+    if (tag !== undefined) throw this.unknownName('tags', tag);
     return {
@@ -1187,2 +1191,7 @@ export class LedgerStore {
       categories: filter.categories ? this.resolveCategories(owner, filter.categories) : null,
+      merchants: filter.merchants?.map((name) => {
+        const row = this.findMerchant(owner, name);
+        if (!row) throw this.unknownName('merchants', name);
+        return row.id;
+      }) ?? null,
       period: period ?? (filter.period
@@ -1228,3 +1237,3 @@ export class LedgerStore {
              COALESCE(p.id, a.id) AS account_id, COALESCE(p.name, a.name) AS account_name,
-             CASE WHEN p.id IS NOT NULL THEN a.id END AS card_id, a.name AS own_name, g.name AS category,
+             CASE WHEN p.id IS NOT NULL THEN a.id END AS card_id, a.name AS own_name, h.name AS merchant, g.name AS category,
              ${POSSIBLE_DUPLICATES} AS possible_duplicates,
@@ -1235,2 +1244,3 @@ export class LedgerStore {
       ${CATEGORY_JOIN}
+      ${MERCHANT_JOIN}
       WHERE ${conditions.join(' AND ')}
@@ -1245,2 +1255,3 @@ export class LedgerStore {
       'needs_review' | 'counts_in_totals' | 'refunded' | 'possible_duplicates' | 'balance_mismatch' | 'account' | 'card' | 'changes'
+      | 'suggested_categories'
     > & {
@@ -1253,2 +1264,3 @@ export class LedgerStore {
     if (found.length > limit) last = order === 'ingest' ? [end.seq] : [end.date, end.occurred_at ?? 0, end.seq];
+    const rules = page.some(({ state }) => state === 'suggested') ? this.merchantRules(owner) : undefined;
     const log = changes ? this.changesOf(page.map((row) => row.id)) : undefined;
@@ -1259,2 +1271,3 @@ export class LedgerStore {
         card: cardId === null ? null : { id: cardId, name: ownName },
+        suggested_categories: row.state === 'suggested' ? rules!.classify(row.merchant_code).suggested.map(({ name }) => name) : [],
         needs_review: row.needs_review === 1,
@@ -1297,3 +1310,5 @@ export class LedgerStore {
   } {
-    const { where, params } = filterConditions(resolved.filter, resolved.categories, resolved.period, resolved.timezone);
+    const { where, params } = filterConditions(
+      resolved.filter, resolved.categories, resolved.merchants, resolved.period, resolved.timezone,
+    );
     const conditions = ['t.owner = @owner', where];
--- a/packages/bank-mcp/src/ledger/template-check.ts
+++ b/packages/bank-mcp/src/ledger/template-check.ts
@@ -6,2 +6,3 @@ import { readFacts, type MessageRead } from './facts';
 import type { CheckedRecord, LedgerSource, LedgerStore, LoggedValues } from './ledger-store';
+import type { MerchantRules } from './merchants';
 import { canonicalJson } from './request-hash';
@@ -33,2 +34,4 @@ export interface WriteSnapshot {
   records: CheckedRecord[];
+  /** The owner's merchants, which give the state of what is read. */
+  rules: MerchantRules;
 }
@@ -57,2 +60,3 @@ export function snapshotWrite(
   const records = source ? store.checkedRecords(owner, source) : [];
+  const rules = store.merchantRules(owner);
   const recorded = source && sha256([
@@ -60,2 +64,3 @@ export function snapshotWrite(
     base,
+    rules.merchants.map(({ id, name, patterns, categories }) => [id, name, patterns, categories.map((category) => category.id)]),
     records.map((r) => [
@@ -68,3 +73,3 @@ export function snapshotWrite(
   ]);
-  return { token, write, source, base, records };
+  return { token, write, source, base, records, rules };
 }
@@ -95,3 +100,3 @@ export async function checkWrite(
 ): Promise<TemplateEffect> {
-  const { write: { after, written }, source, base, records } = snapshot;
+  const { write: { after, written }, source, base, records, rules } = snapshot;
   const tallies = new Map<NamedTemplate, Tally>(
@@ -171,3 +176,3 @@ export async function checkWrite(
       // Records come oldest first, so the newest are at the front.
-      examples.unshift({ message, values: store.newValues(owner, read, base) });
+      examples.unshift({ message, values: store.newValues(owner, read, base, rules) });
       newly.set(first.template, examples.slice(0, EXAMPLES_PER_TEMPLATE));
@@ -176,3 +181,3 @@ export async function checkWrite(
     } else {
-      const values = store.rereadValues(owner, transaction.values, read, base);
+      const values = store.rereadValues(owner, transaction.values, read, base, rules);
       if (values) changed.push({ seq: transaction.seq, id: transaction.id, before: transaction.values, after: values });
--- a/packages/bank-mcp/src/tools/list-transactions.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.ts
@@ -31,2 +31,5 @@ const DESCRIPTION =
   'account and card name the records of manage_accounts that hold the account_identifier of the row, null without one. ' +
+  'state is auto when the merchant of the row gave it its category, suggested when the merchant has several, listed in suggested_categories, ' +
+  'unidentified when no merchant or more than one matches merchant_code, and checked when the owner answered. ' +
+  'merchant is the name of a merchant of manage_merchants, null without one. ' +
   'category is the name of the transaction\'s category of manage_categories, null without one; classify_transactions stores the owner\'s answer. ' +
@@ -90,3 +93,5 @@ function toRow(
     state: row.state,
+    merchant: row.merchant,
     category: row.category,
+    suggested_categories: row.suggested_categories,
     refunded: row.refunded,
--- a/packages/bank-mcp/src/tools/manage-templates.ts
+++ b/packages/bank-mcp/src/tools/manage-templates.ts
@@ -300,3 +300,3 @@ async function saveWrite<P extends Principal>(write: Write<P>, keys: WriteKeys):
 function outdated(revision: string): LedgerError {
-  return new LedgerError('conflict', 'The templates, the messages or the arguments are not those of this effect.', {
+  return new LedgerError('conflict', 'The templates, the messages, the owner\'s merchants or the arguments are not those of this effect.', {
     action: 'Ask for the effect again, without confirm_token.',
```

- [ ] **Step 4: Run the Verify command**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server`
Expected: all tests pass, `legacy-categories.test.ts` among them.

- [ ] **Commit**

```bash
git add packages/bank-mcp/src openspec/changes/classify-by-merchant
git commit -m "feat(bank-mcp): show merchants and suggested categories and filter by merchant" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

## Task 1.3: The tool `manage_merchants`

**Files:**
- Create: `packages/bank-mcp/src/tools/manage-merchants.ts`, `packages/bank-mcp/docs/guide/tools/manage_merchants.md`
- Modify: `packages/bank-mcp/src/tools/index.ts`, `packages/bank-mcp/src/tools/deps.ts` and `packages/bank-mcp/src/tools/paging.ts`, `packages/bank-mcp/src/resources.ts`, `packages/server/src/registrations.ts` and `data-layout.ts` (comments)
- Test: `packages/bank-mcp/src/tools/manage-merchants.test.ts` (new), `packages/bank-mcp/src/contracts.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`, `packages/server/src/composition.test.ts`, `packages/server/src/legacy-categories.test.ts`, `tests/support/smoke-helpers.ts`, `tests/docker/docker-smoke.test.ts`, `tests/e2e.test.ts`

**Interfaces**

- Consumes: the merchant methods of `LedgerStore` and `codeKey` (1.1); `parseAction`, `refuseUnusedFields`, `field` of `tools/actions.ts`; `planListPage`, `PAGING_FIELDS` of `tools/paging.ts`; `runTool`; `LIST_MAX`, `labelKey`, `parseText`, `optionalIdempotencyKey`, `optionalRevision` of `ledger/validation.ts`; `UNCATEGORISED` of `ledger/filter.ts`.
- Produces: `registerManageMerchants(server, context, deps)` and the tool as `design.md` describes it.

- [ ] **Step 1: Write the tests**

`packages/bank-mcp/src/tools/manage-merchants.test.ts`, complete:

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Database } from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { registerBankTools } from './index';
import { LedgerRefresher } from '../ledger/refresh';
import { LedgerStore } from '../ledger/ledger-store';
import type { SourceMessage } from '../ledger/source-port';
import { PresetStore } from '../preset-store';
import { RegexExecutor } from '../regex-executor';
import { TemplateStore } from '../template-store';

type Args = Record<string, unknown>;
interface Row extends Args {
  id: string;
  merchant_code: string;
}
interface Body extends Args {
  transactions: Row[];
  classification_revision: number;
  error?: { code: string; message: string; details?: Args };
}

const NOW = Date.parse('2026-06-05T16:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';
const CHAT = 'c-bank';

let root: string;
let now: number;
let owner: string;
let fetches: number;
let store: LedgerStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
/** The transactions of the caller by their shop, as first listed. */
let ids: Record<string, string>;

const database = (): Database => (store as unknown as { db: Database }).db;

async function call(tool: string, args: Args = {}): Promise<Body> {
  const result = await client.callTool({ name: tool, arguments: args });
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent as Body;
}
const classify = (answers: unknown): Promise<Body> => call('classify_transactions', { answers });
const rows = async (filter: Args = {}): Promise<Row[]> => (await call('list_transactions', { filter })).transactions;
const shops = async (filter: Args): Promise<string[]> => (await rows(filter)).map((row) => row.merchant_code);
const row = async (shop: string): Promise<Row> => (await rows()).find((entry) => entry.merchant_code === shop)!;
const addCategory = (name: string): Promise<Body> => call('manage_categories', { action: 'add_category', name });

const manage = (action: string, args: Args = {}): Promise<Body> => call('manage_merchants', { action, ...args });
const GRAB = { name: 'Grab', patterns: ['grab*'], categories: ['Taxi', 'Food'] };
const CAFE = { name: 'Cafe', patterns: ['cafe'], categories: ['Food'] };
const none = { changed: 0, auto: 0, suggested: 0, unidentified: 0 };

/** Everything a merchant write may change, over all owners. */
const written = (): unknown[] => [
  'ledger_merchants', 'ledger_merchant_patterns', 'ledger_merchant_categories', 'ledger_transactions', 'ledger_classification_trace',
].map((table) => database().prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());

async function refused(action: string, args: Args, error: Args): Promise<void> {
  const before = written();
  expect((await manage(action, args)).error, JSON.stringify([action, args])).toMatchObject(error);
  expect(written(), JSON.stringify([action, args])).toEqual(before);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'manage-merchants-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  store = new LedgerStore(':memory:', { now: () => now });
  // These tests do not test the time limit, so load must not reach it.
  regex = new RegexExecutor({ timeoutMs: 1000 });
  const templates = new TemplateStore(join(root, 'templates'));
  const messages: SourceMessage[] = ['cafe', 'card-bill', 'grab_1', 'grab_2'].map((shop, index) => (
    { id: `m${index}`, createdAtMs: NOW - 1000 + index, text: `PAY ${index + 1}00.00 THB 2026-06-05 ${shop}`, imported: false }
  ));
  const context = {
    get principal(): Principal { return { subject: owner, scopes: [] }; },
    request: {},
  } as unknown as RequestContext<Principal>;
  server = new McpServer({ name: 'test', version: '0.0.0' });
  registerBankTools(server, context, {
    createMessageReader: async () => ({ getMessages: async () => [], getMessagesInRange: async () => [] }),
    refresher: new LedgerRefresher({
      store,
      openPort: () => ({
        catchUp: async () => {
          fetches += 1;
          return { ok: true, messages: [], caughtUpAt: now };
        },
        fetchRange: async () => ({ ok: true, messages: [], reachedStart: true }),
        read: () => messages,
      }),
      templates,
      regex,
      rates: async () => null,
    }),
    templates,
    presets: new PresetStore(join(root, 'presets')),
    regex,
    ledger: store,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);

  templates.upsert(CHAT, {
    name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)', amount_sign: 'debit',
  });
  for (const subject of [ALICE, BOB]) {
    store.addSource(subject, {
      provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
    }, {});
  }
  ids = Object.fromEntries((await rows()).map(({ id, merchant_code: shop }) => [shop, id]));
  for (const name of ['Food', 'Taxi']) await addCategory(name);
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

describe('manage_merchants', () => {
  it('classifies the stored transactions at once and shows it on the rows', async () => {
    fetches = 0;
    expect(await manage('add_merchant', { name: ' Grab ', patterns: ['GRAB*', 'grab*', ' my  grab '], categories: ['taxi', 'FOOD', 'Taxi'] })).toEqual({
      merchant: { name: 'Grab', patterns: ['GRAB*', 'my  grab'], categories: ['Taxi', 'Food'], revision: 1, created_at: NOW, updated_at: NOW },
      transactions: { changed: 2, auto: 0, suggested: 2, unidentified: 0 },
    });
    expect(await manage('add_merchant', CAFE)).toMatchObject({ transactions: { ...none, changed: 1, auto: 1 } });
    expect(await manage('add_merchant', { name: 'Card bill', patterns: ['card-*'], categories: ['Internal Transfer'] }))
      .toMatchObject({ merchant: { categories: ['internal transfer'] }, transactions: { changed: 1, auto: 1 } });
    expect(fetches).toBe(0);

    const suggested = { state: 'suggested', merchant: 'Grab', category: null, suggested_categories: ['Taxi', 'Food'], counts_in_totals: true };
    expect(await rows()).toMatchObject([
      { state: 'auto', merchant: 'Cafe', category: 'Food', suggested_categories: [], counts_in_totals: true, needs_review: true },
      { state: 'auto', merchant: 'Card bill', category: 'internal transfer', suggested_categories: [], counts_in_totals: false },
      suggested, suggested,
    ]);
    expect(await shops({ state: 'auto' })).toEqual(['cafe', 'card-bill']);
    expect(await shops({ categories: ['uncategorised'] })).toEqual(['grab_1', 'grab_2']);
    // The classification revision belongs to the owner's answers.
    expect((await call('list_transactions')).classification_revision).toBe(1);
  });

  it('keeps the merchant of an answered transaction and shows no suggestion on it', async () => {
    await manage('add_merchant', GRAB);
    await classify([{ transaction_id: ids.grab_1, category: 'internal transfer' }, { transaction_id: ids.grab_2, refunded: true }]);
    const answered = [
      { state: 'checked', merchant: 'Grab', category: 'internal transfer', suggested_categories: [] },
      { state: 'checked', merchant: 'Grab', category: null, refunded: true, suggested_categories: [] },
    ];
    expect(await rows({ merchants: ['Grab'] })).toMatchObject(answered);
    expect(await manage('update_merchant', { name: 'Grab', categories: ['Food'] })).toMatchObject({ transactions: none });
    await manage('update_merchant', { name: 'Grab', new_name: 'Grab TH' });
    expect(await rows({ merchants: ['grab th'] })).toMatchObject(answered.map((row) => ({ ...row, merchant: 'Grab TH' })));
    await refused('delete_merchant', { name: 'Grab TH' }, { code: 'conflict', details: { uses: { transactions: 2 } } });
    expect(database().prepare("SELECT merchant FROM ledger_classification_trace WHERE set_by = 'owner'").pluck().all()).toEqual(['Grab', 'Grab']);
  });

  it('filters by one or several merchants, in any case, checked transactions included', async () => {
    await manage('add_merchant', GRAB);
    await manage('add_merchant', CAFE);
    await classify([{ transaction_id: ids.grab_1, category: 'Taxi' }]);
    expect(await shops({ merchants: ['GRAB'] })).toEqual(['grab_1', 'grab_2']);
    expect(await shops({ merchants: ['cafe'] })).toEqual(['cafe']);
    expect(await shops({ merchants: ['Cafe', 'Grab'] })).toEqual(['cafe', 'grab_1', 'grab_2']);
    expect(await shops({ merchants: ['Grab'], state: 'open' })).toEqual(['grab_2']);
    const first = await call('list_transactions', { limit: 2, filter: { merchants: ['Cafe', 'Grab'] } });
    const second = await call('list_transactions', { limit: 2, cursor: first.next_cursor, filter: { merchants: ['grab', 'CAFE', 'Grab'] } });
    expect(second.transactions.map(({ id }) => id)).toEqual([ids.grab_2]);
    fetches = 0;
    expect((await call('list_transactions', { filter: { merchants: ['Cafe', 'Nobody'] } })).error)
      .toMatchObject({ code: 'not_found', details: { field: 'filter.merchants', value: 'Nobody' } });
    expect(fetches).toBe(0);
  });

  it('keeps a category that a merchant uses', async () => {
    await manage('add_merchant', GRAB);
    const drop = (name: string): Promise<Body> => call('manage_categories', { action: 'delete_category', name });
    expect((await drop('Taxi')).error).toMatchObject({ code: 'conflict', details: { uses: { merchants: 1 } } });
    await manage('add_merchant', CAFE);
    expect((await drop('Food')).error).toMatchObject({ code: 'conflict', details: { uses: { merchants: 2, transactions: 1 } } });
    await call('manage_categories', { action: 'rename_category', name: 'Food', new_name: 'Meals' });
    expect((await row('grab_1')).suggested_categories).toEqual(['Taxi', 'Meals']);
    expect((await row('cafe')).category).toBe('Meals');
    await manage('update_merchant', { name: 'Grab', categories: ['Meals'] });
    expect(await drop('Taxi')).toEqual({ deleted: 'Taxi' });
  });

  it('lists the merchants in pages, in the order they were added', async () => {
    const added = Array.from({ length: 51 }, (_, index) => `m${index}`);
    for (const name of added) await manage('add_merchant', { ...CAFE, name, patterns: [name, 'x'] });
    const first = await manage('list_merchants');
    const second = await manage('list_merchants', { cursor: first.next_cursor });
    const merchants = [...first.merchants as Args[], ...second.merchants as Args[]];
    expect(merchants.map(({ name, patterns, categories }) => [name, patterns, categories])).toEqual(added.map((name) => [name, [name, 'x'], ['Food']]));
    expect(first.merchants).toHaveLength(50);
    expect(second.next_cursor).toBeNull();
    expect((await call('manage_categories', { action: 'list_categories', cursor: first.next_cursor })).error)
      .toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
  });

  it('applies a repeated write once and refuses a stale revision', async () => {
    const writes: Array<[string, Args]> = [
      ['add_merchant', { ...GRAB, idempotency_key: 'a', expected_revision: 1 }],
      ['update_merchant', { name: 'Grab', categories: ['Taxi'], idempotency_key: 'b', expected_revision: 1 }],
      ['delete_merchant', { name: 'Grab', idempotency_key: 'c', expected_revision: 2 }],
    ];
    for (const [action, args] of writes) {
      await refused(action, { ...args, idempotency_key: undefined, expected_revision: 9 }, {
        code: 'conflict', details: { current_revision: args.expected_revision },
      });
      const answer = await manage(action, args);
      expect(answer).toMatchObject({ transactions: { changed: 2 } });
      const before = written();
      expect(await manage(action, args)).toEqual(answer);
      expect(written()).toEqual(before);
    }
    await refused('add_merchant', { ...CAFE, idempotency_key: 'a' }, { code: 'conflict', details: { reason: 'idempotency_key_reused' } });
  });

  it('refuses names that are taken or reserved, and names the merchant that has one', async () => {
    await manage('add_merchant', GRAB);
    await manage('add_merchant', CAFE);
    const taken = { code: 'conflict', details: { merchant: { name: 'Grab', patterns: ['grab*'], categories: ['Taxi', 'Food'] } } };
    await refused('add_merchant', { ...CAFE, name: ' GRAB ' }, taken);
    await refused('update_merchant', { name: 'Cafe', new_name: 'grab' }, taken);
    await refused('add_merchant', { ...CAFE, name: 'Uncategorised' }, { code: 'invalid_argument', details: { field: 'name' } });
    await refused('update_merchant', { name: 'Cafe', new_name: 'uncategorised' }, { code: 'invalid_argument', details: { field: 'new_name' } });
  });

  it('answers another owner\'s merchant and category like unknown ones', async () => {
    await manage('add_merchant', GRAB);
    owner = BOB;
    for (const name of ['Grab', 'Nobody']) {
      const missing = { code: 'not_found', details: { field: 'name', value: name } };
      await refused('update_merchant', { name, new_name: 'Mine' }, missing);
      await refused('delete_merchant', { name }, missing);
      expect((await call('list_transactions', { filter: { merchants: [name] } })).error)
        .toMatchObject({ code: 'not_found', details: { field: 'filter.merchants', value: name } });
    }
    await addCategory('Own');
    for (const name of ['Taxi', 'Nowhere']) {
      const missing = { code: 'not_found', details: { field: 'categories', value: name } };
      await refused('add_merchant', { ...GRAB, categories: ['Own', name] }, missing);
    }
    expect(await manage('list_merchants')).toEqual({ merchants: [], next_cursor: null });
    expect((await rows()).map(({ state }) => state)).toEqual(Array(4).fill('unidentified'));
    expect(await manage('add_merchant', { ...GRAB, categories: ['Own'] })).toMatchObject({ transactions: { changed: 2, auto: 2 } });
    await refused('update_merchant', { name: 'Grab', categories: ['Food'] }, { code: 'not_found', details: { field: 'categories', value: 'Food' } });
    owner = ALICE;
    expect(await rows({ merchants: ['Grab'] })).toMatchObject([{ state: 'suggested' }, { state: 'suggested' }]);
  });

  it('checks every argument first, also before the setup', async () => {
    const bad: Array<[string, string, Args]> = [
      ['name', 'add_merchant', { ...GRAB, name: undefined }], ['name', 'add_merchant', { ...GRAB, name: ' ' }],
      ['patterns', 'add_merchant', { ...GRAB, patterns: undefined }], ['patterns', 'add_merchant', { ...GRAB, patterns: [] }],
      ['patterns', 'add_merchant', { ...GRAB, patterns: 'grab*' }], ['patterns', 'add_merchant', { ...GRAB, patterns: ['grab', ' * *'] }],
      ['patterns', 'add_merchant', { ...GRAB, patterns: ['x'.repeat(201)] }],
      ['patterns', 'update_merchant', { name: 'Grab', patterns: Array.from({ length: 101 }, (_, index) => `p${index}`) }],
      ['categories', 'add_merchant', { ...GRAB, categories: [] }], ['categories', 'add_merchant', { ...GRAB, categories: [5] }],
      ['categories', 'update_merchant', { name: 'Grab', categories: ['Food', 'Uncategorised'] }],
      ['action', 'update_merchant', { name: 'Grab' }], ['action', 'add', {}], ['new_name', 'add_merchant', { ...GRAB, new_name: 'x' }],
      ['name', 'list_merchants', { name: 'Grab' }], ['patterns', 'delete_merchant', { name: 'Grab', patterns: ['x'] }],
      ['idempotency_key', 'list_merchants', { idempotency_key: 'k' }], ['category', 'add_merchant', { ...GRAB, category: 'Food' }],
      ['expected_revision', 'delete_merchant', { name: 'Grab', expected_revision: 0 }],
    ];
    for (const subject of [ALICE, 'u-nobody']) {
      owner = subject;
      for (const [field, action, args] of bad) await refused(action, args, { code: 'invalid_argument', details: { field } });
    }
    for (const [action, args] of [
      ['add_merchant', GRAB], ['list_merchants', {}], ['update_merchant', { name: 'a', new_name: 'b' }], ['delete_merchant', { name: 'a' }],
    ] as const) await refused(action, args, { code: 'setup_required' });
  });
});
```

```diff
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -207,2 +207,3 @@ describe('contract: Tool envelope', () => {
     manage_categories: { action: 'list_categories' },
+    manage_merchants: { action: 'list_merchants' },
     manage_templates: { chatMid: BANK, action: 'list' },
@@ -243,3 +244,3 @@ describe('contract: Tool envelope', () => {
 
-  /** Every action of the three tools that have them, by what the contract asks of it. */
+  /** Every action of the four tools that have them, by what the contract asks of it. */
   const ACTIONS = {
@@ -255,2 +256,7 @@ describe('contract: Tool envelope', () => {
     },
+    manage_merchants: {
+      reads: [],
+      lists: ['list_merchants'],
+      writes: ['add_merchant', 'update_merchant', 'delete_merchant'],
+    },
     manage_templates: {
@@ -280,2 +286,5 @@ describe('contract: Tool envelope', () => {
     await ok('manage_categories', { action: 'add_category', name: 'Food' });
+    for (const name of ['Cafe', 'Grab']) {
+      await ok('manage_merchants', { action: 'add_merchant', name, patterns: [`${name}*`], categories: ['Food'] });
+    }
     const effect = { chatMid: BANK, action: 'upsert', template: { ...PAY, amount_sign: 'credit', pattern: PAY.pattern.replace('PAY ', 'PAY -') } };
@@ -290,2 +299,3 @@ describe('contract: Tool envelope', () => {
       ['manage_categories', { action: 'list_categories' }, (body) => body, 'categories'],
+      ['manage_merchants', { action: 'list_merchants' }, (body) => body, 'merchants'],
       ['manage_templates', { action: 'list', chatMid: BANK }, (body) => body, 'templates'],
@@ -343,2 +353,7 @@ describe('contract: Tool envelope', () => {
     ];
+    const merchantWrites: Args[] = [
+      { action: 'add_merchant', name: 'Cafe', patterns: ['cafe*'], categories: ['internal transfer'] },
+      { action: 'update_merchant', name: 'Cafe', new_name: 'Bistro' },
+      { action: 'delete_merchant', name: 'Bistro' },
+    ];
     const templateWrites: Args[] = [
@@ -354,2 +369,3 @@ describe('contract: Tool envelope', () => {
     expect(categoryWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_categories.writes);
+    expect(merchantWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_merchants.writes);
     expect(templateWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_templates.writes);
@@ -366,2 +382,3 @@ describe('contract: Tool envelope', () => {
     for (const args of categoryWrites) await check('manage_categories', args, 999);
+    for (const args of merchantWrites) await check('manage_merchants', args, 999);
     const [{ id }] = (await ok('list_transactions')).transactions;
--- a/packages/bank-mcp/src/register-tools.test.ts
+++ b/packages/bank-mcp/src/register-tools.test.ts
@@ -131,3 +131,3 @@ afterEach(async () => {
 describe('registerBankTools', () => {
-  it('registers exactly the seven bank tools', () => {
+  it('registers exactly the eight bank tools', () => {
     const server = new FakeServer();
@@ -137,3 +137,3 @@ describe('registerBankTools', () => {
         'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
-        'classify_transactions',
+        'manage_merchants', 'classify_transactions',
       ].sort(),
@@ -343,6 +343,6 @@ describe('registerBankTools', () => {
 describe('registerBankResources', () => {
-  it('registers the shared overview plus seven tool guides by default', () => {
+  it('registers the shared overview plus eight tool guides by default', () => {
     const server = new FakeServer();
     registerBankResources(server as unknown as McpServer);
-    expect(server.resources.size).toBe(8);
+    expect(server.resources.size).toBe(9);
     expect([...server.resources.keys()]).toContain('line://guide');
@@ -354,3 +354,3 @@ describe('registerBankResources', () => {
     const uris = [...server.resources.keys()];
-    expect(uris).toHaveLength(7);
+    expect(uris).toHaveLength(8);
     expect(uris).not.toContain('line://guide');
@@ -361,3 +361,3 @@ describe('registerBankResources', () => {
     registerBankResources(server as unknown as McpServer);
-    for (const uri of ['ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions'].map((name) => `line://guide/tools/${name}`)) {
+    for (const uri of ['ledger_status', 'manage_accounts', 'manage_categories', 'manage_merchants', 'list_transactions'].map((name) => `line://guide/tools/${name}`)) {
       const reader = server.readers.get(uri);
--- a/packages/server/src/composition.test.ts
+++ b/packages/server/src/composition.test.ts
@@ -69,3 +69,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('lists exactly twelve tools, with no duplicates', async () => {
+  it('lists exactly thirteen tools, with no duplicates', async () => {
     const result = await client.listTools();
@@ -78,3 +78,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
         'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
-        'classify_transactions',
+        'manage_merchants', 'classify_transactions',
       ].sort(),
@@ -92,3 +92,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('lists exactly thirteen resources: one composed overview + twelve tool guides, with no duplicates', async () => {
+  it('lists exactly fourteen resources: one composed overview + thirteen tool guides, with no duplicates', async () => {
     const result = await client.listResources();
@@ -110,2 +110,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
         'line://guide/tools/list_transactions',
+        'line://guide/tools/manage_merchants',
         'line://guide/tools/classify_transactions',
@@ -115,3 +116,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('reads the composed (twelve-tool) overview at line://guide — not either package-relative one', async () => {
+  it('reads the composed (thirteen-tool) overview at line://guide — not either package-relative one', async () => {
     const result = await client.readResource({ uri: 'line://guide' });
@@ -143,3 +144,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
     for (const name of ['bank-mcp', 'line-mcp']) texts.push(fs.readFileSync(`${__dirname}/../../${name}/docs/guide/overview.md`, 'utf8'));
-    expect(texts).toHaveLength(16);
+    expect(texts).toHaveLength(17);
     for (const name of REMOVED) expect(texts.filter((text) => text.includes(name))).toEqual([]);
--- a/packages/server/src/legacy-categories.test.ts
+++ b/packages/server/src/legacy-categories.test.ts
@@ -132,2 +132,7 @@ describe('composed server — legacy categories table', () => {
     expect(await categories()).toEqual(['internal transfer', 'Rent']);
+    const merchant = { name: 'Cafe', patterns: ['cafe*'], categories: ['Rent', 'internal transfer'] };
+    await ok('manage_merchants', { action: 'add_merchant', ...merchant });
+    await ok('manage_merchants', { action: 'update_merchant', name: 'Cafe', categories: ['internal transfer'] });
+    expect(await ok('list_transactions', { filter: { merchants: ['Cafe'] } })).toContain('"state":"auto"');
+    await ok('manage_merchants', { action: 'delete_merchant', name: 'Cafe' });
     await ok('manage_categories', { action: 'delete_category', name: 'Rent' });
--- a/tests/docker/docker-smoke.test.ts
+++ b/tests/docker/docker-smoke.test.ts
@@ -15,3 +15,3 @@ import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/
  * proves — over a REAL MCP `tools/list` roundtrip, not a byte grep — that the
- * composed `server` target exposes all twelve tool registrations and the
+ * composed `server` target exposes all thirteen tool registrations and the
  * standalone `line-mcp` target exposes only the five messenger registrations.
@@ -150,3 +150,3 @@ const COMPOSED_TOOLS = [
   'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
-  'classify_transactions',
+  'manage_merchants', 'classify_transactions',
 ].sort();
@@ -159,3 +159,3 @@ describe.skipIf(!dockerAvailable())('Docker runtime targets — real MCP tools/l
 
-  it('composed `server` target exposes exactly the twelve composed tools', async () => {
+  it('composed `server` target exposes exactly the thirteen composed tools', async () => {
     const c = startContainer(SERVER_IMAGE);
--- a/tests/e2e.test.ts
+++ b/tests/e2e.test.ts
@@ -186,3 +186,3 @@ describe('LINE MCP server e2e (real account)', () => {
 
-  it('resources/list returns all 13 guide URIs', async () => {
+  it('resources/list returns all 14 guide URIs', async () => {
     const result = await mcpClient.listResources();
@@ -201,2 +201,3 @@ describe('LINE MCP server e2e (real account)', () => {
       'line://guide/tools/manage_categories',
+      'line://guide/tools/manage_merchants',
       'line://guide/tools/list_transactions',
--- a/tests/support/smoke-helpers.ts
+++ b/tests/support/smoke-helpers.ts
@@ -21,3 +21,3 @@ const BANK_TOOLS = [
   'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
-  'classify_transactions',
+  'manage_merchants', 'classify_transactions',
 ];
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server tests/smoke/mock-line-smoke.test.ts`
Expected: the tool is unknown, and the numbers of tools and resources are one too small.

- [ ] **Step 3: Write the tool and register it**

`packages/bank-mcp/src/tools/manage-merchants.ts`, complete:

```ts
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { invalidArgument } from '../ledger/errors';
import { UNCATEGORISED } from '../ledger/filter';
import type { WriteKeys } from '../ledger/ledger-store';
import { codeKey } from '../ledger/merchants';
import { requestHash } from '../ledger/request-hash';
import { LIST_MAX, labelKey, optionalIdempotencyKey, optionalRevision, parseText } from '../ledger/validation';
import { field, parseAction, refuseUnusedFields } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { PAGING_FIELDS, planListPage } from './paging';

const TOOL = 'manage_merchants';
const ACTIONS = ['add_merchant', 'list_merchants', 'update_merchant', 'delete_merchant'] as const;
type Action = (typeof ACTIONS)[number];

const WRITE_KEYS = ['idempotency_key', 'expected_revision'] as const;

/** The fields each action may use besides `action`; anything else is `invalid_argument`. */
const ALLOWED_FIELDS: Record<Action, readonly string[]> = {
  add_merchant: ['name', 'patterns', 'categories', ...WRITE_KEYS],
  list_merchants: ['limit', 'cursor'],
  update_merchant: ['name', 'new_name', 'patterns', 'categories', ...WRITE_KEYS],
  delete_merchant: ['name', ...WRITE_KEYS],
};

const DESCRIPTION =
  'Keep the merchants of the signed-in owner, which give the transactions of the expense ledger their categories. ' +
  `\`action\` is required and is one of ${ACTIONS.join(', ')}. ` +
  'add_merchant needs name, patterns and categories; update_merchant needs name and what changes: new_name, patterns or categories; delete_merchant needs name. ' +
  'A pattern is compared with the whole merchant_code of a transaction, without regard to case; * stands for any text, also none, so "Grab*" matches "GRAB_1234". ' +
  'A transaction whose code one merchant matches gets its category when the merchant has one (state auto), or its categories as suggestions when it has several (state suggested). ' +
  'When no merchant matches, or more than one, it is unidentified. ' +
  'The category "internal transfer" keeps the transactions of a merchant, such as a card bill payment, out of income and spending. ' +
  'Every write is applied at once to all open transactions and to none that is checked; transactions in the answer gives how many changed and to which state. ' +
  'Give a merchant only the categories the owner named. ' +
  'A merchant is always named by its name. Names are compared without regard to case and returned as the owner wrote them. ' +
  'A merchant of a checked transaction cannot be deleted: conflict, with the number of uses. ' +
  'list_merchants comes in pages: follow next_cursor until it is null. ' +
  'Every write accepts idempotency_key and expected_revision; list_merchants does not. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const texts = (description: string): z.ZodOptional<z.ZodUnknown> =>
  z.unknown().optional().meta({ type: 'array', items: { type: 'string' }, description });

export function registerManageMerchants<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  server.registerTool(
    TOOL,
    {
      description: DESCRIPTION,
      // Loose, so that an argument the tool does not have is refused and not dropped.
      inputSchema: z.looseObject({
        action: field(`Required. One of ${ACTIONS.join(', ')}.`, 'string'),
        name: field('The name of the merchant, 1-200 characters. On update_merchant, its name now.', 'string'),
        new_name: field('For update_merchant: the new name, 1-200 characters.', 'string'),
        patterns: texts(`1 to ${LIST_MAX} texts for its merchant codes; * stands for any text. On update_merchant they replace all patterns.`),
        categories: texts(`1 to ${LIST_MAX} names of manage_categories, the likeliest first. On update_merchant they replace all categories.`),
        idempotency_key: field('A write key of 1-200 characters. A repeat with the same arguments returns the stored answer.', 'string'),
        expected_revision: field(
          'Refuse the write with conflict when this does not match the current revision: of the merchant, or of the owner settings for add_merchant.',
          'integer',
        ),
        ...PAGING_FIELDS,
      }),
    },
    async (args) => {
      const input = args as Record<string, unknown>;
      const owner = context.principal.subject;
      return runTool(() => {
        const action = parseAction(input.action, ACTIONS);
        refuseUnusedFields(input, action, Object.keys(input), ['action', ...ALLOWED_FIELDS[action]]);
        // Every argument is checked before the store is asked, so a bad one is invalid_argument also before setup.
        const perform = planAction(action, input, deps, owner);
        const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
        return perform({
          tool: TOOL,
          idempotencyKey,
          requestHash: idempotencyKey === undefined ? undefined : requestHash(input),
          expectedRevision: optionalRevision(input.expected_revision),
        });
      });
    },
  );
}

function planAction<P extends Principal>(
  action: Action, input: Record<string, unknown>, deps: BankToolDeps<P>, owner: string,
): (keys: WriteKeys) => Record<string, unknown> {
  switch (action) {
    case 'add_merchant': {
      const merchant = {
        name: parseNewName(input.name, 'name'), patterns: parsePatterns(input.patterns), categories: parseCategories(input.categories),
      };
      return (keys) => ({ ...deps.ledger.addMerchant(owner, merchant, keys) });
    }
    case 'list_merchants':
      return planListPage(input, 'merchants', undefined, (limit, after) => deps.ledger.merchantPage(owner, limit, after));
    case 'update_merchant': {
      const name = parseText(input.name, 'name');
      if (input.new_name === undefined && input.patterns === undefined && input.categories === undefined) {
        throw invalidArgument('action', 'update_merchant needs a new_name, patterns or categories');
      }
      const patch = {
        name: input.new_name === undefined ? undefined : parseNewName(input.new_name, 'new_name'),
        patterns: input.patterns === undefined ? undefined : parsePatterns(input.patterns),
        categories: input.categories === undefined ? undefined : parseCategories(input.categories),
      };
      return (keys) => ({ ...deps.ledger.updateMerchant(owner, name, patch, keys) });
    }
    case 'delete_merchant': {
      const name = parseText(input.name, 'name');
      return (keys) => ({ ...deps.ledger.deleteMerchant(owner, name, keys) });
    }
  }
}

function parseNewName(value: unknown, name: string): string {
  const text = parseText(value, name);
  if (labelKey(text) === UNCATEGORISED) throw invalidArgument(name, `"${UNCATEGORISED}" is a reserved name`);
  return text;
}

/** A list of 1 to 100 texts in the order given; of those with one key, the first. */
function parseList(value: unknown, name: string, keyOf: (text: string) => string): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > LIST_MAX) {
    throw invalidArgument(name, `${name} must be a list of 1 to ${LIST_MAX} texts`);
  }
  const found = new Map<string, string>();
  for (const entry of value as unknown[]) {
    const text = parseText(entry, name);
    if (!found.has(keyOf(text))) found.set(keyOf(text), text);
  }
  return [...found.values()];
}

function parsePatterns(value: unknown): string[] {
  const patterns = parseList(value, 'patterns', codeKey);
  if (patterns.some((pattern) => /^[*\s]*$/.test(pattern))) {
    throw invalidArgument('patterns', 'a pattern needs text besides *, or it would match every merchant code');
  }
  return patterns;
}

function parseCategories(value: unknown): string[] {
  const categories = parseList(value, 'categories', labelKey);
  if (categories.some((name) => labelKey(name) === UNCATEGORISED)) {
    throw invalidArgument('categories', `"${UNCATEGORISED}" is no category: name the owner's categories`);
  }
  return categories;
}
```

```diff
--- a/packages/bank-mcp/src/resources.ts
+++ b/packages/bank-mcp/src/resources.ts
@@ -35,2 +35,3 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
   { name: 'manage_categories', description: 'When to use manage_categories, category names, the built-in internal transfer, categories in use, write keys' },
+  { name: 'manage_merchants', description: 'When to use manage_merchants, patterns for merchant codes, automatic and suggested categories, merchants in use, write keys' },
   { name: 'list_transactions', description: 'When to use list_transactions, the filter fields, periods, paging with next_cursor, raw text' },
@@ -39,3 +40,3 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
 
-/** Registers the bank overview (optional) plus the seven bank tool guides. */
+/** Registers the bank overview (optional) plus the eight bank tool guides. */
 export function registerBankResources(server: McpServer, options: RegisterBankResourcesOptions = {}): void {
--- a/packages/bank-mcp/src/tools/deps.ts
+++ b/packages/bank-mcp/src/tools/deps.ts
@@ -9,3 +9,3 @@ import type { LedgerRefresher } from '../ledger/refresh';
 /**
- * Everything the seven bank tools need, injected explicitly rather than
+ * Everything the eight bank tools need, injected explicitly rather than
  * reached for through module globals.
--- a/packages/bank-mcp/src/tools/index.ts
+++ b/packages/bank-mcp/src/tools/index.ts
@@ -8,2 +8,3 @@ import { registerManageAccounts } from './manage-accounts';
 import { registerManageCategories } from './manage-categories';
+import { registerManageMerchants } from './manage-merchants';
 import { registerListTransactions } from './list-transactions';
@@ -14,4 +15,5 @@ export type { BankToolDeps } from './deps';
 /**
- * Registers all seven bank tools (manage_templates, sample_messages,
- * ledger_status, manage_accounts, manage_categories, list_transactions, classify_transactions) against `server`.
+ * Registers all eight bank tools (manage_templates, sample_messages,
+ * ledger_status, manage_accounts, manage_categories, manage_merchants,
+ * list_transactions, classify_transactions) against `server`.
  *
@@ -33,2 +35,3 @@ export function registerBankTools<P extends Principal>(
   registerManageCategories(server, context, deps);
+  registerManageMerchants(server, context, deps);
   registerListTransactions(server, context, deps);
--- a/packages/bank-mcp/src/tools/paging.ts
+++ b/packages/bank-mcp/src/tools/paging.ts
@@ -37,3 +37,3 @@ export function planListPage<T extends object>(
   input: Record<string, unknown>,
-  list: 'accounts' | 'cards' | 'categories',
+  list: 'accounts' | 'cards' | 'categories' | 'merchants',
   within: string | undefined,
--- a/packages/server/src/data-layout.ts
+++ b/packages/server/src/data-layout.ts
@@ -41,3 +41,3 @@ export const pointerPath = (root: string = dataDir()): string => path.join(root,
  * The packaged `docs/guide` directory shipped inside `@raidenyn/server`, holding
- * the composed twelve-tool `overview.md`. Sits alongside `dist/` as a sibling of
+ * the composed thirteen-tool `overview.md`. Sits alongside `dist/` as a sibling of
  * `package.json`, so `__dirname` resolves it identically under ts-node (from
--- a/packages/server/src/registrations.ts
+++ b/packages/server/src/registrations.ts
@@ -22,3 +22,3 @@ async function readGuideFile(guideDir: string, relPath: string, uri: string) {
 /**
- * Registers ONLY the composed, twelve-tool overview at `line://guide`. Both
+ * Registers ONLY the composed, thirteen-tool overview at `line://guide`. Both
  * registerLineResources() and registerBankResources() are called with
@@ -28,3 +28,3 @@ async function readGuideFile(guideDir: string, relPath: string, uri: string) {
  * `packages/server/docs/guide/overview.md` (the real combined workflow map
- * covering all twelve tools).
+ * covering all thirteen tools).
  */
@@ -47,4 +47,4 @@ export interface ComposedDeps {
  * Builds the composed server's full registration list: five messenger tools,
- * seven bank tools, and thirteen resources total (one composed overview + five
- * messenger guides + seven bank guides). Exported separately from `server.ts`
+ * eight bank tools, and fourteen resources total (one composed overview + five
+ * messenger guides + eight bank guides). Exported separately from `server.ts`
  * so tests can drive the EXACT same production wiring against test-double
```

- [ ] **Step 4: Write the guide**

`packages/bank-mcp/docs/guide/tools/manage_merchants.md`, complete:

````markdown
# manage_merchants

**When to use:** To let the ledger categorise transactions by itself. A merchant holds patterns for the merchant codes of bank messages and the categories its transactions can have. Use it after the owner said what a merchant is for, so that nobody has to answer for the same shop again.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** A source (`manage_accounts`, `add_source`); before the first one every action answers `setup_required`. The categories (`manage_categories`): a merchant takes only categories that exist.

**Next steps:** `list_transactions` with `merchants` in `filter` to see what a merchant matched, and with `needs_review: true` for what is left to ask.

## Actions

`action` is **required**.

| Action | Required fields | Optional fields | Result |
|---|---|---|---|
| `add_merchant` | `name`, `patterns`, `categories` | `idempotency_key`, `expected_revision` | `{ merchant, transactions }` |
| `list_merchants` | — | `limit`, `cursor` | `{ merchants, next_cursor }` |
| `update_merchant` | `name` and at least one of `new_name`, `patterns`, `categories` | `idempotency_key`, `expected_revision` | `{ merchant, transactions }` |
| `delete_merchant` | `name` | `idempotency_key`, `expected_revision` | `{ deleted, transactions }`, with the name of the deleted merchant |

```json
{ "action": "add_merchant", "name": "Grab", "patterns": ["Grab*", "WWW.GRAB.COM*"], "categories": ["Taxi", "Food delivery"] }
```

A merchant is `{ name, patterns, categories, revision, created_at, updated_at }`, with the times in epoch milliseconds. `patterns` and `categories` hold 1 to 100 texts each, of 1 to 200 characters, and come back in the order given; a repeated one is kept once. On `update_merchant` a list replaces the whole old list, so send every entry that should stay. `list_merchants` returns up to `limit` rows (1 to 200, default 50) in the order they were added; repeat the call with `cursor` set to `next_cursor` until that is `null`.

## Names

- A merchant has no id: use its name in every argument and filter. Names are compared without regard to case, and a second one is refused with `conflict` and the existing merchant in `details.merchant`. Answers show the name as the owner wrote it.
- Merchants belong to one LINE account. Another account's merchant is `not_found`, like one that does not exist.

## Patterns

- A pattern is compared with the whole `merchant_code` of a transaction, without regard to case; a run of white space counts as one blank.
- `*` stands for any text, also for none: `Grab*` matches `GRAB` and `Grab_1234`, `*coffee*` matches every code with "coffee" in it. A pattern without `*` matches only that exact code.
- There are no other special characters. A pattern of `*` alone is refused.

## What a merchant does

| Merchants that match the code | Categories of the merchant | Transaction |
|---|---|---|
| exactly one | one | `auto`: it has the category |
| exactly one | two or more | `suggested`: no category yet; `suggested_categories` of the row lists them for the owner's choice |
| none, or more than one | — | `unidentified`: no merchant and no category |

- A transaction without a merchant code is always `unidentified`.
- A merchant whose only category is `internal transfer` keeps its transactions out of income and spending (`counts_in_totals: false`), for example the code of the monthly card bill payment.
- `auto`, `suggested` and `unidentified` transactions are all open: they need review until the owner answers with `classify_transactions`.

## Applying a write

Every write is applied at once to all open transactions, whatever their date, and new ones are classified when they are stored. A `checked` transaction never changes. `transactions` in the answer counts the open transactions whose classification changed, and the state they have now:

```json
{ "changed": 14, "auto": 12, "suggested": 0, "unidentified": 2 }
```

After `add_merchant` or a new pattern, a number above 0 under `unidentified` means that codes now match two merchants: make one of the patterns narrower. A rename changes no classification and shows on every row at once.

A merchant that a checked transaction has cannot be deleted. The answer is `conflict`, with the number of those transactions in `details.uses.transactions`. Otherwise the open transactions of a deleted merchant are classified again without it.

## Write keys

- `idempotency_key` (1–200 characters) makes a write safe to retry: a repeat with the same arguments within 24 hours returns the stored answer without writing again; the same key with other arguments is `conflict`.
- `expected_revision` refuses the write with `conflict` and `details.current_revision` when it does not match: the merchant's `revision` for `update_merchant` and `delete_merchant`, the revision of the owner settings (`manage_accounts`, `get_settings`) for `add_merchant`.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. The `action` field says how to set up. |
| `invalid_argument` | A wrong JSON type, a missing or unknown `action`, an empty or too long list or text, a pattern without text besides `*`, the reserved name `uncategorised`, or a field the action does not use. `details.field` names the argument. |
| `not_found` | This account has no merchant, or no category (`details.field` is `categories`), with that name. |
| `conflict` | A name that is taken, a merchant of a checked transaction, a stale `expected_revision`, or an idempotency key reused with other arguments. |
| `internal_error` | An unexpected failure; the message is fixed and carries no internals. |
````

- [ ] **Step 5: Run the Verify command**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server tests/smoke/mock-line-smoke.test.ts`
Expected: all tests pass.

- [ ] **Commit**

```bash
git add packages/bank-mcp packages/server tests openspec/changes/classify-by-merchant
git commit -m "feat(bank-mcp): keep merchants with manage_merchants" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

## Task 2.1: Smoke test

**Files:** Modify: `tests/smoke/mock-line-smoke.test.ts`

- [ ] **Step 1: Extend the scenario of the ledger ingest**

The two further lists read LINE twice more, so the expected number of recent-message requests rises from 7 to 9.

```diff
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -99,3 +99,3 @@ const LEDGER_ROUTE_COUNTS = {
   contacts: 1,
-  recent: 7,
+  recent: 9,
 } as const;
@@ -350,2 +350,18 @@ describe.sequential('mock-backed LINE smoke', () => {
 
+      // One merchant for every stored code: all open transactions get its category, and lose it with it.
+      const merchants = async (args: Record<string, unknown>): Promise<unknown> =>
+        (await client.callTool({ name: 'manage_merchants', arguments: args })).structuredContent;
+      const codes = (await list({})).transactions.map((row) => (row as unknown as { merchant_code: string | null }).merchant_code);
+      const known = codes.filter((code) => code !== null);
+      expect(known.length).toBeGreaterThan(0);
+      expect(await merchants({ action: 'add_merchant', name: 'Shops', patterns: known, categories: ['internal transfer'] })).toMatchObject({
+        merchant: { name: 'Shops', revision: 1 }, transactions: { changed: known.length, auto: known.length, suggested: 0, unidentified: 0 },
+      });
+      expect((await list({ filter: { merchants: ['shops'] } })).transactions).toMatchObject(
+        known.map(() => ({ state: 'auto', merchant: 'Shops', category: 'internal transfer', counts_in_totals: false })),
+      );
+      expect(await merchants({ action: 'delete_merchant', name: 'Shops' })).toMatchObject({
+        deleted: 'Shops', transactions: { changed: known.length, unidentified: known.length },
+      });
+
       const answered = await client.callTool({
```

- [ ] **Step 2: Run the Verify command**

Run: `pnpm run build && pnpm exec vitest run tests/smoke/mock-line-smoke.test.ts`
Expected: 7 tests pass. The behaviour exists since 1.3, so the test passes at once; to see that it can fail, change one expected value and run it again, then undo that.

- [ ] **Commit**

```bash
git add tests/smoke openspec/changes/classify-by-merchant
git commit -m "test: classify by a merchant on the compiled server" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

## Task 2.2: Documentation

**Files:** `packages/{bank-mcp,server,line-mcp}/docs/guide/overview.md`, `packages/bank-mcp/docs/guide/tools/{list_transactions,classify_transactions,manage_categories,manage_templates}.md`, `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, `openspec/specs/expense-ledger/spec.md` (Purpose only)

- [ ] **Step 1: Guides**

```diff
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -13,0 +14 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
+| Categorise by merchant | `list_transactions` (read `merchant_code`) → `manage_categories` (`add_category`) → `manage_merchants` (`add_merchant` with `patterns` + `categories`) → `list_transactions` with `merchants` in `filter` |
@@ -19 +20 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `list_transactions` and `classify_transactions` work on one owner's settings, sources and categories; another account on the same server never sees them. The base currency is set once with the first source.
+- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions` and `classify_transactions` work on one owner's settings, sources, categories and merchants; another account on the same server never sees them. The base currency is set once with the first source.
@@ -20,0 +22 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
+- **Merchants categorise open transactions:** `manage_merchants` ties patterns for `merchant_code` to categories. One matching merchant with one category sets it (`auto`), with several it suggests them (`suggested`); no match, or two matching merchants, leaves the transaction `unidentified`. Every write is applied at once to all open transactions and to none that is checked.
@@ -36,0 +39 @@ Read these resources for workflow context on each tool:
+- `line://guide/tools/manage_merchants`
--- a/packages/bank-mcp/docs/guide/tools/classify_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/classify_transactions.md
@@ -9 +9 @@ Every answer is structured: a success carries the result as `structuredContent`
-**Next steps:** `list_transactions` with `needs_review: true` for what is left.
+**Next steps:** `list_transactions` with `needs_review: true` for what is left. When the answer holds for every transaction of a merchant, `manage_merchants` applies it to the other open ones and to new ones.
@@ -37 +37 @@ An entry of `answers`:
-- An open transaction needs a category, `refunded: true` or both. With the mark alone it is checked without a category.
+- An open transaction needs a category, `refunded: true` or both. With the mark alone it is checked with the category it has: that of its merchant when the state was `auto`, else none.
@@ -40,0 +41 @@ An entry of `answers`:
+- A `suggested` transaction lists its likely categories in `suggested_categories`; the owner may choose any other.
--- a/packages/bank-mcp/docs/guide/tools/list_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/list_transactions.md
@@ -7 +7 @@
-**Next steps:** Follow `next_cursor` for more rows. Store what the owner says about a row with `classify_transactions`. When the answer has `incomplete`, tell the owner that the list may not be full.
+**Next steps:** Follow `next_cursor` for more rows. Store what the owner says about a row with `classify_transactions`, and what holds for every transaction of a merchant with `manage_merchants`. When the answer has `incomplete`, tell the owner that the list may not be full.
@@ -34,0 +35 @@ All are optional. Without any, the answer is the first page of every transaction
+| `merchants` | Merchant names of `manage_merchants`, in any case. |
@@ -40 +41 @@ All are optional. Without any, the answer is the first page of every transaction
-| `merchants`, `tags` | Declared, but none can exist yet: any name is answered with `not_found`. |
+| `tags` | Declared, but none can exist yet: any name is answered with `not_found`. |
@@ -70 +71,2 @@ A transaction with a known time belongs to the day of that time in the owner tim
-      "state": "unidentified",
+      "state": "suggested",
+      "merchant": "7-Eleven",
@@ -71,0 +74 @@ A transaction with a known time belongs to the day of that time in the owner tim
+      "suggested_categories": ["Groceries", "Snacks"],
@@ -94 +97,4 @@ A transaction with a known time belongs to the day of that time in the owner tim
-- `category` is the name of the transaction's category, `null` without one. A category renamed with `manage_categories` shows its new name on every row.
+- `state` says how the transaction got its category: `auto` from its merchant, `suggested` when its merchant has several, `unidentified` when no merchant or more than one matches its `merchant_code`, `checked` by the owner.
+- `merchant` is the name of the merchant that matches, `null` without one. A checked transaction keeps the merchant it had.
+- `suggested_categories` lists the categories to choose from, in the owner's order. It is empty unless the state is `suggested`.
+- `category` is the name of the transaction's category, `null` without one. A category or merchant that was renamed shows its new name on every row.
@@ -127 +133 @@ The example is shortened: the values are `amount`, `currency`, `direction`, `dat
-| `revised` | The bank message or the chat's templates changed, and with it the facts or the base amount of the transaction. | old and new |
+| `revised` | The bank message or the chat's templates changed, and with it the facts or the base amount of the transaction. A change of `state` alone, by a merchant or an answer, is not logged. | old and new |
--- a/packages/bank-mcp/docs/guide/tools/manage_categories.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_categories.md
@@ -9 +9 @@ Every answer is structured: a success carries the result as `structuredContent`
-**Next steps:** `classify_transactions` to put a transaction in a category, `list_transactions` with `categories` in `filter`.
+**Next steps:** `classify_transactions` to put a transaction in a category, `manage_merchants` to categorise by merchant, `list_transactions` with `categories` in `filter`.
@@ -39 +39 @@ A rename shows on every transaction of the category at once and changes nothing
-A category that a transaction is in cannot be deleted. The answer is `conflict`, with the number of its transactions in `details.uses.transactions`. Rename it instead, or keep it.
+A category that a transaction is in, or that a merchant has, cannot be deleted. The answer is `conflict`, with the numbers in `details.uses.transactions` and `details.uses.merchants`; one that is 0 is left out. Rename it instead, or take it off the merchants first (`manage_merchants`, `update_merchant`).
--- a/packages/bank-mcp/docs/guide/tools/manage_templates.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_templates.md
@@ -61 +61 @@ The effect is worked out from every message your own expense ledger has recorded
-- `changed_transactions`: open transactions whose facts, base amount or rate would change, with old and new values, in ingest order. Follow `next_cursor` by repeating the first call with `cursor`; those pages carry no token. `base_amount: null` can mean that the ledger has not fetched the rate yet. Checked transactions are not changed.
+- `changed_transactions`: open transactions whose facts, base amount or rate would change, with old and new values, in ingest order; `state` is the one the merchants give. Follow `next_cursor` by repeating the first call with `cursor`; those pages carry no token. `base_amount: null` can mean that the ledger has not fetched the rate yet. Checked transactions are not changed.
@@ -71 +71 @@ The answer is `conflict`, nothing is saved, and `details.current_revision` names
-- `effect_outdated`: the templates, the recorded messages, the transactions or the arguments are not those of the effect. Ask for the effect again.
+- `effect_outdated`: the templates, the recorded messages, the transactions, the merchants or the arguments are not those of the effect. Ask for the effect again.
--- a/packages/line-mcp/docs/guide/overview.md
+++ b/packages/line-mcp/docs/guide/overview.md
@@ -5 +5 @@ This MCP server connects to LINE messenger and exposes tools for reading chats a
-This is the standalone messenger server. It exposes only the five messenger tools below. Bank transaction and expense ledger tools (`ledger_status`, `manage_accounts`, `manage_categories`, `list_transactions`, `classify_transactions`, `manage_templates`, `sample_messages`) live in a separate package and are only present in the composed server.
+This is the standalone messenger server. It exposes only the five messenger tools below. Bank transaction and expense ledger tools (`ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions`, `classify_transactions`, `manage_templates`, `sample_messages`) live in a separate package and are only present in the composed server.
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -14,0 +15 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
+| Categorise by merchant | `list_transactions` (read `merchant_code`) → `manage_categories` (`add_category`) → `manage_merchants` (`add_merchant` with `patterns` + `categories`) → `list_transactions` with `merchants` in `filter` |
@@ -21 +22 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `list_transactions` and `classify_transactions` work on one owner's base currency, timezone, sources and categories; another account on the same server never sees them. The base currency is set once with the first source.
+- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions` and `classify_transactions` work on one owner's base currency, timezone, sources, categories and merchants; another account on the same server never sees them. The base currency is set once with the first source.
@@ -22,0 +24 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
+- **Merchants categorise open transactions:** `manage_merchants` ties patterns for `merchant_code` to categories. One matching merchant with one category sets it (`auto`), with several it suggests them (`suggested`); no match, or two matching merchants, leaves the transaction `unidentified`. Every write is applied at once to all open transactions and to none that is checked.
@@ -42,0 +45 @@ Read these resources for workflow context on each tool:
+- `line://guide/tools/manage_merchants`
```

- [ ] **Step 2: `README.md`**

Every "twelve" that counts the tools of the composed server becomes "thirteen", every "seven" that counts the bank tools "eight". In the table of the bank tools, the row of `manage_merchants` goes before `list_transactions`, whose row names "merchant" before "category". In the list under "Expense ledger", the new step 8 goes before `classify_transactions`, and the two steps after it become 9 and 10, the last with its continuation lines indented by four blanks:

```markdown
| `manage_merchants` | Add, list, update and delete the owner's merchants: patterns for the merchant codes of bank messages and the categories they stand for. Every write is applied at once to all open transactions |
8. `manage_merchants` (`add_merchant`) — optional: let the ledger categorise by itself. A pattern such as `Grab*` is
   compared with the merchant code of each open and new transaction: a merchant with one category sets it (`auto`), one
   with several suggests them (`suggested`). A code that no merchant, or more than one, matches stays `unidentified`.
```

- [ ] **Step 3: `docs/ARCHITECTURE.md`**

The counts change as in `README.md`; `manage_merchants` joins the list of `registerBankTools` and the row of guide URIs before `list_transactions`; "the three tools with an `action` argument" are four; the pages of `planListPage` are those of accounts, cards, categories and merchants; the owner-scoped tables get the three new ones after `ledger_categories`, and "another owner's source, account, card, category, merchant or transaction"; the ledger smoke scenario runs "with a merchant of `manage_merchants` and two answers of `classify_transactions`". Two new entries, the first before `list_transactions`, the second after **Categories**:

```markdown
  - `manage_merchants` — `add_merchant` / `list_merchants` / `update_merchant` / `delete_merchant` over the owner's merchants, named by their names. Each write classifies the owner's open transactions again in the same transaction and answers with the numbers changed, per new state.
  - **Merchants** — `merchants.ts` and `LedgerStore`: the tables `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` (schema step 10); `ledger_transactions.merchant_id` holds the matched merchant. `MerchantRules.classify` is the one rule from a merchant code to state, merchant and category, used when a transaction is stored or re-read, by every merchant write (`reclassify`), by the effect of a template write and for the `suggested_categories` of a row, which are derived and not stored. A pattern is cut at each `*` and matched in one pass over the code, without a regex, so no pattern can run long. An operation loads the rules once and remembers the result per code. With 5,000 patterns, 20,000 open transactions and 5,000 different codes a merchant write takes 3 to 5 s; no owner is expected near that. Only open transactions are written, and `ledger_changes` gets nothing from a merchant write.
```

- [ ] **Step 4: Counts elsewhere and the Purpose sentence**

```diff
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -192 +192 @@ jobs:
-  # over a real MCP tools/list roundtrip (composed = twelve tools, standalone =
+  # over a real MCP tools/list roundtrip (composed = thirteen tools, standalone =
@@ -224 +224 @@ jobs:
-  # reuse/token refresh) scenarios for both targets, asserting the composed twelve
+  # reuse/token refresh) scenarios for both targets, asserting the composed thirteen
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -8 +8 @@ packages (`packages/*`, `tsc -b`, CommonJS output) building two runnable
-servers: the composed server (`@raidenyn/server`, twelve tools) and the
+servers: the composed server (`@raidenyn/server`, thirteen tools) and the
--- a/Dockerfile
+++ b/Dockerfile
@@ -6 +6 @@
-#   * server   — the fully composed server (twelve tools, thirteen resources).
+#   * server   — the fully composed server (thirteen tools, fourteen resources).
@@ -89 +89 @@ USER node
-# ─── Target: composed server (twelve tools) ──────────────────────────────────
+# ─── Target: composed server (thirteen tools) ─────────────────────────────────
--- a/docker-compose.yml
+++ b/docker-compose.yml
@@ -1 +1 @@
-# Default service is the COMPOSED server (twelve tools: five messenger + seven
+# Default service is the COMPOSED server (thirteen tools: five messenger + eight
--- a/openspec/specs/expense-ledger/spec.md
+++ b/openspec/specs/expense-ledger/spec.md
@@ -5 +5 @@
-The owner-scoped expense ledger behind the bank tools: the owner's base currency and timezone, the LINE chats that feed the ledger, the accounts of a chat with the cards under them, the owner's categories and answers, each source's review start and freshness, the ingest of their bank messages as stored transactions through a source port, structured tool results with typed errors, idempotent writes with optimistic revisions, ordered ledger schema steps in `bank/bank.db`, and the rule that the ledger module never imports `@raidenyn/line-client`.
+The owner-scoped expense ledger behind the bank tools: the owner's base currency and timezone, the LINE chats that feed the ledger, the accounts of a chat with the cards under them, the owner's categories, merchants and answers, each source's review start and freshness, the ingest of their bank messages as stored transactions through a source port, structured tool results with typed errors, idempotent writes with optimistic revisions, ordered ledger schema steps in `bank/bank.db`, and the rule that the ledger module never imports `@raidenyn/line-client`.
```

- [ ] **Step 5: Run the Verify command of task 2.2 in `tasks.md`**

Expected: exit code 0. It looks for old counts in the changed files, so a forgotten one fails it.

- [ ] **Commit**

```bash
git add README.md AGENTS.md Dockerfile docker-compose.yml .github/workflows/ci.yml docs packages/*/docs openspec/specs/expense-ledger/spec.md openspec/changes/classify-by-merchant
git commit -m "docs: describe the merchants of the owner" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

## Task 2.3: Gate

- [ ] **Step 1:** Check that the checkout is clean, then run `./verify task-end` with a shell timeout of at least 320 s. Expected: lint, build, OpenSpec validation and all tests pass.
- [ ] **Step 2:** Run the parts that `pnpm run verify:all` adds: both `docker build` targets, `tests/docker/docker-smoke.test.ts` and `tests/artifacts/line-client-pack.test.ts`. Expected: all pass. They need a Docker daemon, which this machine has; if it does not answer, the task stays open until it does.
- [ ] **Step 3:** Record in `handoff.md` the results with the commit, the change size outside `openspec/changes/`, and the changed existing assertions: step lists end at 10; the trace starts with the entry of the ingest; rows have `merchant` and `suggested_categories`; the lists and numbers of tools and guides; the smoke request count 7 to 9; `contracts.test.ts` additions only.
- [ ] **Step 4:** Commit it and run `./verify task-end` again before the push.

```bash
git add openspec/changes/classify-by-merchant
git commit -m "docs(openspec): record the gate" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```
