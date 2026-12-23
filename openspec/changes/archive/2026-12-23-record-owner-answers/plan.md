Planning: detailed

# Owner's Answers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** `classify_transactions` stores the owner's answers, a category or the refunded mark for each transaction, and an answered transaction is checked for good.

**Architecture:** `LedgerStore.classify` plans every answer on the stored state and then writes all of them, with a trace, in the store's one write transaction. The totals rule tests the built-in category on the transaction alone, so the list and the unvalued remainder share it. The tool only checks arguments and calls the store.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (request, result, order of the refusals, step 9), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Schema steps 1 to 8 are not edited; step 9 is appended.
- No SQL of the ledger holds the word `categories` alone: the table is `ledger_categories` (`legacy-categories.test.ts` asserts it).
- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`.
- Every argument rule is checked in the handler, inside `runTool`; `details.field` names the argument, an entry's field as `answers[<index>].<field>`. Zod fields stay `z.unknown()`; their `.meta()` is what `tools/list` shows.
- Another owner's transaction or category is answered exactly like an unknown one: `not_found`. No answer shows an id of a category.
- Only `LedgerStore.classify` writes the state `checked`, and nothing is written to `ledger_changes` by it.
- `contracts.test.ts`: add to its lists, remove nothing.
- Legacy names in repository text: `get_transactions` and `summarize_transactions` stay out of every guide and tool description.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test below:

1. The last entry of a long call is bad: the entries before it must not stay stored (task 1.3, "stores nothing of a call with one bad entry").
2. The agent retries after a lost answer, and the owner changed the answer in between: the stored result comes back and the later answer stays (task 1.3, "applies a repeated call once, also after a later change").
3. The bank edits a message or the template is repaired after the owner answered: the facts and the answer stay, while an open transaction follows (task 1.1, the refresh test).
4. The agent sends a whole page back with one answer changed: the repeated ones must not count as changes (task 1.3, "changes one answer per call, beside new ones and repeated ones").
5. An internal transfer without a base amount: it must leave the unvalued remainder of `counts_in_totals: true`, where the category is not joined (task 1.2).

## Dependencies and intermediate states

1.1 → 1.2 → 1.3 → 2.1 → 2.2 → 2.3. The code and tests below ran in a throwaway prototype on `1bb0b38`, and the diffs come from it: lint, build and the tests of the affected packages pass after each of 1.1, 1.2 and 1.3, the smoke test after 2.1, and all unit tests after 2.2. All diffs together also apply to `6b6e2b4`, the base of this branch, and lint, build, all unit tests and the smoke test pass there. After 1.1 the store can keep answers and no tool uses it. After 1.2 the list shows `refunded: false` on every row and the revision 1, which is true, since nothing can be answered yet. After 1.3 the tool works. Each state can be merged.

#202 (`6b6e2b4`) fixed the tests the task names as failing on a busy machine. If a timing test fails all the same, run its file alone before looking for a cause in the change, and do not weaken it.

The diffs show existing files with one line of context; line numbers are those of `1bb0b38` plus the tasks before, so those of `list-transactions.test.ts` are off since #202. A hunk that no longer fits is applied by its meaning.

---

## Task 1.1: Schema step 9 and the store

**Files:**
- Create: `packages/bank-mcp/src/ledger/answers.ts`
- Modify: `packages/bank-mcp/src/ledger/schema.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts`
- Test: `packages/bank-mcp/src/ledger/ledger-store.test.ts`, `packages/bank-mcp/src/ledger/refresh.test.ts`, `packages/bank-mcp/src/contracts.test.ts`

**Interfaces**

- Consumes: `LedgerStore.write`, `checkExpectedRevision`, `findCategory`, `requireSettings`, `prepared`; `CATEGORY_JOIN` and `OPEN` as `ledger-store.ts` already uses them; `labelKey`, `parseText`, `optionalBoolean` of `ledger/validation.ts`.
- Produces: `Answer`, `ClassifyResult`, `ANSWERS_SCHEMA`, `parseAnswers(value: unknown): Answer[]`; `LedgerStore.classify(owner: string, answers: readonly Answer[], keys: WriteKeys): ClassifyResult`; `LedgerStore.classificationRevision(owner: string): number`; the private `traceClassification(id, setBy: 'auto' | 'owner', now)`.

- [ ] **Step 1: Write the tests**

```diff
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -441,2 +441,6 @@ describe('contract: Ledger data model', () => {
     ],
+    ledger_owners: ['base_currency', 'timezone', 'revision', 'classification_revision'],
+    ledger_classification_trace: [
+      'transaction_id', 'set_by', 'at', 'state', 'merchant', 'category', 'reversal', 'refunded', 'duplicate_of',
+    ],
     ledger_changes: ['transaction_id', 'kind', 'at', 'old_values', 'new_values'],
--- a/packages/bank-mcp/src/ledger/ledger-store.test.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.test.ts
@@ -33,3 +33,3 @@ describe('LedgerStore lifecycle', () => {
         expect.arrayContaining([
-          'ledger_accounts', 'ledger_categories', 'ledger_changes', 'ledger_idempotency', 'ledger_messages', 'ledger_owners',
+          'ledger_accounts', 'ledger_categories', 'ledger_changes', 'ledger_classification_trace', 'ledger_idempotency', 'ledger_messages', 'ledger_owners',
           'ledger_schema_steps', 'ledger_sources', 'ledger_transactions',
@@ -39,3 +39,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }]);
       } finally {
@@ -93,3 +93,3 @@ describe('LedgerStore lifecycle', () => {
         ]);
-        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }]);
+        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }]);
       } finally {
@@ -128,3 +128,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }]);
       } finally {
@@ -181,5 +181,5 @@ describe('LedgerStore lifecycle', () => {
       const applied = applySchemaSteps(db, undefined, 1500);
-      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8]);
-      const [owners, [source]] = before as object[][];
-      expect(rows()).toEqual([owners, [{ ...source, template_revision: null }]]);
+      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
+      const [[owner], [source]] = before as object[][];
+      expect(rows()).toEqual([[{ ...owner, classification_revision: 1 }], [{ ...source, template_revision: null }]]);
       const again = applySchemaSteps(db, undefined, 2000);
@@ -195,2 +195,3 @@ describe('LedgerStore lifecycle', () => {
         { step: 8, applied_at: 1500 },
+        { step: 9, applied_at: 1500 },
       ]);
@@ -202,3 +203,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 5 to 8 and values what is in the base currency', () => {
+  it('adds steps 5 to 9 and values what is in the base currency', () => {
     const db = new Database(':memory:');
@@ -216,3 +217,3 @@ describe('LedgerStore lifecycle', () => {
       const [thb, usd] = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8, 9]);
       const added = { fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null };
@@ -225,3 +226,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 3 to 8 to a ledger that has messages', () => {
+  it('adds steps 3 to 9 to a ledger that has messages', () => {
     const db = new Database(':memory:');
@@ -237,3 +238,3 @@ describe('LedgerStore lifecycle', () => {
       const [before] = db.prepare('SELECT * FROM ledger_messages').all() as object[];
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8, 9]);
       expect(db.prepare('SELECT * FROM ledger_messages').all())
@@ -245,3 +246,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 4 to 8 to a ledger at step 3 and keeps its rows', () => {
+  it('adds steps 4 to 9 to a ledger at step 3 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -258,3 +259,3 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8, 9]);
       const [[source], [transaction]] = before as object[][];
@@ -267,3 +268,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 7 and 8 and marks the messages whose last read found no template', () => {
+  it('adds steps 7 to 9 and marks the messages whose last read found no template', () => {
     const db = new Database(':memory:');
@@ -290,3 +291,3 @@ describe('LedgerStore lifecycle', () => {
       add('read-again', 'new', 'unreadable', 'revised');
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8, 9]);
       expect(db.prepare('SELECT message_id, unreadable, reread_due FROM ledger_messages ORDER BY id').all()).toEqual([
@@ -301,3 +302,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 6 to 8 to a ledger at step 5 and keeps its rows', () => {
+  it('adds steps 6 to 9 to a ledger at step 5 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -314,3 +315,3 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8, 9]);
       const [[source], transactions] = before as object[][];
@@ -339,3 +340,4 @@ describe('LedgerStore lifecycle', () => {
     try {
-      expect(rows()).toEqual(before);
+      const [owners, ...others] = before as object[][];
+      expect(rows()).toEqual([owners.map((row) => ({ ...row, classification_revision: 1 })), ...others]);
       for (const [owner, at] of [[ALICE, 5], [BOB, 7]] as const) {
@@ -353,2 +355,28 @@ describe('LedgerStore lifecycle', () => {
 
+describe('LedgerStore classification step', () => {
+  it('adds step 9 to a ledger at step 8: revision 1 for each owner, an empty trace and unchanged rows', () => {
+    const db = new Database(':memory:');
+    try {
+      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 8), 1000);
+      db.exec(`
+        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6), ('u-bob', 'USD', 'UTC', 3, 7, 8);
+        INSERT INTO ledger_categories (owner, name, name_key, built_in, revision, created_at, updated_at)
+          VALUES ('u-alice', 'internal transfer', 'internal transfer', 1, 1, 5, 5);
+        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
+          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
+        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state)
+          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified');
+      `);
+      const rows = (): object[][] => ['ledger_owners', 'ledger_categories', 'ledger_sources', 'ledger_transactions']
+        .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
+      const [owners, ...others] = rows();
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([9]);
+      expect(rows()).toEqual([owners.map((row) => ({ ...row, classification_revision: 1 })), ...others]);
+      expect(db.prepare('SELECT * FROM ledger_classification_trace').all()).toEqual([]);
+    } finally {
+      db.close();
+    }
+  });
+});
+
 const NOW = Date.parse('2026-05-31T12:00:00Z');
--- a/packages/bank-mcp/src/ledger/refresh.test.ts
+++ b/packages/bank-mcp/src/ledger/refresh.test.ts
@@ -1248,2 +1248,37 @@ describe('refresh: changed templates', () => {
 
+describe('refresh: the answers of the owner', () => {
+  it('keeps category, mark and state through a changed message, a changed template and a restart', async () => {
+    store.addCategory(OWNER, 'Food', {});
+    stored.set('c-1', [message('m1', 'PAY 1 THB'), message('m2', 'PAY 2 THB'), message('m3', 'PAY 3 THB')]);
+    await refresh();
+    const [first, second, open] = transactions().map(({ id }) => id);
+    store.classify(OWNER, [{ transaction_id: first, category: 'Food' }, { transaction_id: second, refunded: true }], {});
+    store.classify(OWNER, [{ transaction_id: first, category: 'internal transfer' }], {});
+    const checked = (): unknown[] => transactions().filter(({ id }) => id !== open);
+    const trace = (): unknown[] => db.prepare(
+      'SELECT transaction_id, set_by, state, category, refunded FROM ledger_classification_trace ORDER BY id',
+    ).all();
+    const before = checked();
+    expect(before).toMatchObject([{ state: 'checked', refunded: 0 }, { state: 'checked', category_id: null, refunded: 1 }]);
+    const entries = [[first, 'Food', 0], [second, null, 1], [first, 'internal transfer', 0]]
+      .map(([id, category, refunded]) => ({ transaction_id: id, set_by: 'owner', state: 'checked', category, refunded }));
+    expect(trace()).toEqual(entries);
+
+    stored.set('c-1', [message('m1', 'PAY 10 THB'), message('m2', 'PAY 20 THB'), message('m3', 'PAY 30 THB')]);
+    await refresh();
+    templates.upsert('c-1', { ...TEMPLATE, amount_sign: 'credit' });
+    await refresh();
+    store.close();
+    store = new LedgerStore(dbPath, { now: () => now });
+    refresher = makeRefresher();
+    await refresh();
+
+    expect(checked()).toEqual(before);
+    expect(trace()).toEqual(entries);
+    expect(store.classificationRevision(OWNER)).toBe(3);
+    // The open one followed both changes.
+    expect(transactions().find(({ id }) => id === open)).toMatchObject({ state: 'unidentified', amount: 3000, direction: 'in' });
+  });
+});
+
 describe('requestRange: marks', () => {
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts packages/bank-mcp/src/ledger/refresh.test.ts packages/bank-mcp/src/contracts.test.ts`
Expected: the step lists end at 8, the table is missing, and `store.classify` is not a function.

- [ ] **Step 3: Add step 9 and the store methods**

`packages/bank-mcp/src/ledger/answers.ts`, complete:

```ts
import { invalidArgument } from './errors';
import { UNCATEGORISED } from './filter';
import { labelKey, optionalBoolean, parseText } from './validation';

/** The owner's answer for one transaction; what is not given stays as it is. */
export interface Answer {
  transaction_id: string;
  /** The name of one of the owner's categories. */
  category?: string;
  refunded?: boolean;
}

export interface ClassifyResult {
  /** Transactions that were open and are checked now. */
  checked: number;
  /** Checked transactions whose answer is another one now: 0 or 1. */
  changed: number;
  /** The owner's transactions that are still open, over all sources, without marked duplicates. */
  open: number;
  classification_revision: number;
}

/** The JSON Schema of the `answers` argument, for `tools/list`. The checks are in `parseAnswers`. */
export const ANSWERS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['transaction_id'],
    properties: {
      transaction_id: { type: 'string', description: 'The id of a row of list_transactions.' },
      category: { type: 'string', description: 'The name of a category of manage_categories, in any case.' },
      refunded: { type: 'boolean', description: 'true: refunded in full. false takes the mark off again.' },
    },
  },
};

/** Checks the `answers` argument: at least one entry, and no transaction twice. */
export function parseAnswers(value: unknown): Answer[] {
  if (!Array.isArray(value) || value.length === 0) throw invalidArgument('answers', 'answers must be a list of at least one answer');
  const seen = new Set<string>();
  return value.map((entry: unknown, index) => {
    const field = `answers[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw invalidArgument(field, `${field} must be an object`);
    const input = entry as Record<string, unknown>;
    for (const name of Object.keys(input)) {
      if (!Object.hasOwn(ANSWERS_SCHEMA.items.properties, name)) {
        throw invalidArgument(`${field}.${name}`, `an answer has no field ${JSON.stringify(name)}`);
      }
    }
    const id = parseText(input.transaction_id, `${field}.transaction_id`);
    if (seen.has(id)) throw invalidArgument(`${field}.transaction_id`, `${field} names a transaction that an entry before it names`);
    seen.add(id);
    const category = input.category === undefined ? undefined : parseText(input.category, `${field}.category`);
    if (category !== undefined && labelKey(category) === UNCATEGORISED) {
      throw invalidArgument(`${field}.category`, `"${UNCATEGORISED}" is no category: an answer names one of the owner's categories`);
    }
    const refunded = optionalBoolean(input.refunded, `${field}.refunded`);
    if (category === undefined && refunded === undefined) throw invalidArgument(field, `${field} needs a category or refunded`);
    return { transaction_id: id, category, refunded };
  });
}
```

```diff
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -7,2 +7,3 @@ import {
 } from './accounts';
+import type { Answer, ClassifyResult } from './answers';
 import { CATEGORY_ROWS, INTERNAL_TRANSFER, toCategory, type CategoryRow, type LedgerCategory } from './categories';
@@ -268,2 +269,6 @@ function toSource(row: SourceRow): LedgerSource {
 
+function unknownTransaction(id: string): LedgerError {
+  return new LedgerError('not_found', 'No such transaction.', { details: { transaction_id: id } });
+}
+
 function sameTimezone(a: string, b: string): boolean {
@@ -783,2 +788,83 @@ export class LedgerStore {
 
+  /** Rises with each `classify` that changed something. */
+  classificationRevision(owner: string): number {
+    this.requireSettings(owner);
+    return this.database.prepare('SELECT classification_revision FROM ledger_owners WHERE owner = ?').pluck().get(owner) as number;
+  }
+
+  /**
+   * Stores the owner's answers, all or none: each answered transaction becomes
+   * `checked`. This is the only way into that state, and nothing leads out of it.
+   */
+  classify(owner: string, answers: readonly Answer[], keys: WriteKeys): ClassifyResult {
+    return this.write(owner, keys, () => {
+      this.checkExpectedRevision(keys.expectedRevision, this.classificationRevision(owner));
+      // Every entry is checked on the state before the call, and only then is one written.
+      const changes = answers.flatMap((answer, index) => this.planAnswer(owner, answer, `answers[${index}]`) ?? []);
+      const again = changes.filter(({ wasChecked }) => wasChecked);
+      if (again.length > 1) {
+        throw new LedgerError('invalid_argument', 'One call can change the answer of one checked transaction; send the others in calls of their own.', {
+          details: { field: 'answers', transaction_ids: again.map(({ id }) => id) },
+        });
+      }
+      const now = this.now();
+      for (const { id, categoryId, refunded } of changes) {
+        this.prepared(`
+          UPDATE ledger_transactions SET state = 'checked', category_id = ?, refunded = ? WHERE id = ?
+        `).run(categoryId, refunded, id);
+        this.traceClassification(id, 'owner', now);
+      }
+      if (changes.length > 0) {
+        this.database.prepare('UPDATE ledger_owners SET classification_revision = classification_revision + 1 WHERE owner = ?').run(owner);
+      }
+      return {
+        checked: changes.length - again.length,
+        changed: again.length,
+        open: this.database.prepare(`
+          SELECT COUNT(*) FROM ledger_transactions t WHERE t.owner = ? AND ${OPEN} AND t.duplicate_of IS NULL
+        `).pluck().get(owner) as number,
+        classification_revision: this.classificationRevision(owner),
+      };
+    });
+  }
+
+  /** What an answer changes, `null` when it repeats the stored one. `field` names its entry in a refusal. */
+  private planAnswer(owner: string, answer: Answer, field: string): {
+    id: string; wasChecked: boolean; categoryId: number | null; refunded: 0 | 1;
+  } | null {
+    const id = answer.transaction_id;
+    const before = this.prepared('SELECT state, category_id, refunded FROM ledger_transactions WHERE owner = ? AND id = ?')
+      .get(owner, id) as { state: LedgerTransaction['state']; category_id: number | null; refunded: 0 | 1 } | undefined;
+    if (!before) throw unknownTransaction(id);
+    let categoryId = before.category_id;
+    if (answer.category !== undefined) {
+      const category = this.findCategory(owner, answer.category);
+      if (!category) {
+        throw new LedgerError('not_found', 'No such category.', { details: { field: `${field}.category`, value: answer.category } });
+      }
+      categoryId = category.id;
+    }
+    const refunded = answer.refunded === undefined ? before.refunded : answer.refunded ? 1 : 0;
+    const wasChecked = before.state === 'checked';
+    if (!wasChecked && answer.category === undefined && answer.refunded !== true) {
+      throw invalidArgument(`${field}.category`, `${field} needs a category or refunded: true, because the transaction is still open`);
+    }
+    if (categoryId === null && refunded === 0) {
+      throw invalidArgument(`${field}.category`, `${field} needs a category: without the refunded mark the transaction would have no answer`);
+    }
+    if (wasChecked && categoryId === before.category_id && refunded === before.refunded) return null;
+    return { id, wasChecked, categoryId, refunded };
+  }
+
+  /** Records the classification a transaction has now. Call it in the transaction that set or changed it. */
+  private traceClassification(id: string, setBy: 'auto' | 'owner', now: number): void {
+    this.prepared(`
+      INSERT INTO ledger_classification_trace
+        (owner, transaction_id, set_by, at, state, category, reversal, refunded, duplicate_of)
+      SELECT t.owner, t.id, @setBy, @now, t.state, g.name, t.reversal, t.refunded, t.duplicate_of
+      FROM ledger_transactions t ${CATEGORY_JOIN}
+      WHERE t.id = @id
+    `).run({ id, setBy, now });
+  }
+
   /** The stored answer of an idempotency key, `undefined` when there is none. */
@@ -936,5 +1022,3 @@ export class LedgerStore {
     for (const id of ids) {
-      if (!find.get(owner, id)) {
-        throw new LedgerError('not_found', 'No such transaction.', { details: { transaction_id: id } });
-      }
+      if (!find.get(owner, id)) throw unknownTransaction(id);
     }
--- a/packages/bank-mcp/src/ledger/schema.ts
+++ b/packages/bank-mcp/src/ledger/schema.ts
@@ -245,2 +245,27 @@ export const LEDGER_SCHEMA_STEPS: readonly SchemaStep[] = [
   },
+  {
+    // Step 9: the owner's answers. The revision of an owner rises with each
+    // call that changed a classification. The trace has one entry each time one
+    // is set or changed, with what resulted; it keeps the names of that moment,
+    // since a category can be renamed or deleted. Nothing is decided by it.
+    step: 9,
+    sql: `
+      ALTER TABLE ledger_owners ADD COLUMN classification_revision INTEGER NOT NULL DEFAULT 1;
+
+      CREATE TABLE ledger_classification_trace (
+        id INTEGER PRIMARY KEY AUTOINCREMENT,
+        owner TEXT NOT NULL,
+        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
+        set_by TEXT NOT NULL CHECK (set_by IN ('auto', 'owner')),
+        at INTEGER NOT NULL,
+        state TEXT NOT NULL CHECK (state IN ('auto', 'suggested', 'unidentified', 'checked')),
+        merchant TEXT NULL,
+        category TEXT NULL,
+        reversal INTEGER NOT NULL CHECK (reversal IN (0, 1)),
+        refunded INTEGER NOT NULL CHECK (refunded IN (0, 1)),
+        duplicate_of TEXT NULL
+      );
+      CREATE INDEX ledger_classification_trace_transaction ON ledger_classification_trace (transaction_id);
+    `,
+  },
 ];
```

- [ ] **Step 4: Run them to see them pass**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts packages/bank-mcp/src/ledger/refresh.test.ts packages/bank-mcp/src/contracts.test.ts`
Expected: lint has no output, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add packages/bank-mcp/src openspec/changes/record-owner-answers
git commit -m "feat(bank-mcp): keep the owner's answers and their trace in the ledger" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 1.2: Totals and the list

**Files:**
- Modify: `packages/bank-mcp/src/ledger/filter-sql.ts`, `packages/bank-mcp/src/ledger/filter.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts`, `packages/bank-mcp/src/tools/list-transactions.ts`
- Test: `packages/bank-mcp/src/tools/list-transactions.test.ts`

**Interfaces**

- Consumes: `classificationRevision(owner)` of 1.1.
- Produces: `refunded: boolean` on every row and `classification_revision: number` in every answer of `list_transactions`; `COUNTS_IN_TOTALS`, false for an internal transfer.

- [ ] **Step 1: Write the tests**

```diff
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -71,3 +71,3 @@ function pay(chat: string, text: string): void {
 
-/** No tool sets states and marks yet, so the test writes them. */
+/** Writes a state or a mark past the tools. */
 function mark(shop: string, column: string, value: unknown): void {
@@ -351,2 +351,10 @@ describe('list_transactions filters', () => {
 
+  it('does not count an internal transfer in the totals, also in the remainder without a base amount', async () => {
+    for (const shop of ['lunch', 'book']) mark(shop, 'category_id', categoryId('internal transfer'));
+    // The rent is refunded already.
+    expect(await shops({ counts_in_totals: false })).toEqual(['lunch', 'book', 'rent']);
+    expect((await list({ filter: { counts_in_totals: false } })).unvalued.totals).toMatchObject([{ currency: 'USD', count: 1 }]);
+    expect((await list({ filter: { counts_in_totals: true } })).unvalued.totals).not.toContainEqual(expect.objectContaining({ currency: 'USD' }));
+  });
+
   it.each(['accounts', 'cards', 'categories', 'merchants', 'tags'])('answers a name in %s with not_found, without a fetch', async (field) => {
@@ -484,5 +492,6 @@ describe('list_transactions answer', () => {
         occurred_at: Date.parse('2026-06-05T07:05:00Z'), first_seen_at: NOW, amount: '1234.50', currency: 'THB',
-        direction: 'out', base_amount: '1234.50', rate: null, converted: false, balance_mismatch: false, merchant_code: 'lunch', account_identifier: null, account: null, card: null, state: 'unidentified', category: null,
+        direction: 'out', base_amount: '1234.50', rate: null, converted: false, balance_mismatch: false, merchant_code: 'lunch', account_identifier: null, account: null, card: null, state: 'unidentified', category: null, refunded: false,
         needs_review: true, counts_in_totals: true, possible_duplicates: [],
       }],
+      classification_revision: 1,
       next_cursor: null,
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools/list-transactions.test.ts`
Expected: the rows have no `refunded`, the answer has no `classification_revision`, and the internal transfer still counts in the totals.

- [ ] **Step 3: Implement**

```diff
--- a/packages/bank-mcp/src/ledger/filter-sql.ts
+++ b/packages/bank-mcp/src/ledger/filter-sql.ts
@@ -15,3 +15,5 @@ const FOUND = `EXISTS (
 export const NEEDS_REVIEW = `(${OPEN} AND (t.date >= s.review_from OR ${FOUND}) AND t.duplicate_of IS NULL)`;
-export const COUNTS_IN_TOTALS = '(t.reversal = 0 AND t.refunded = 0 AND t.duplicate_of IS NULL)';
+/** False for each mark and for the built-in category, internal transfer, whatever the state. */
+export const COUNTS_IN_TOTALS = `(t.reversal = 0 AND t.refunded = 0 AND t.duplicate_of IS NULL AND NOT EXISTS (
+  SELECT 1 FROM ledger_categories b WHERE b.id = t.category_id AND b.owner = t.owner AND b.built_in = 1))`;
 
--- a/packages/bank-mcp/src/ledger/filter.ts
+++ b/packages/bank-mcp/src/ledger/filter.ts
@@ -64,3 +64,3 @@ export const FILTER_SCHEMA = {
     amount_max: decimal('Largest amount, included, in the currency of each transaction.'),
-    counts_in_totals: { type: 'boolean', description: 'false selects transactions left out of income and spending.' },
+    counts_in_totals: { type: 'boolean', description: 'false selects transactions left out of income and spending, such as internal transfers and refunded ones.' },
   },
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -197,2 +197,4 @@ export interface LedgerTransaction extends TransactionFacts {
   category: string | null;
+  /** The owner marked it as refunded in full. */
+  refunded: boolean;
   /** Ids of the transactions that may be the same payment; nothing is decided about them. */
@@ -1034,3 +1036,4 @@ export class LedgerStore {
       SELECT t.id, s.provider, s.source_id, t.seq, t.first_seen_at, t.amount, t.currency, t.direction, t.date,
-             t.occurred_at, t.account_identifier, t.merchant_code, t.state, t.base_amount, t.fx_rate, t.balance_mismatch,
+             t.occurred_at, t.account_identifier, t.merchant_code, t.state, t.refunded, t.base_amount, t.fx_rate,
+             t.balance_mismatch,
              ${NEEDS_REVIEW} AS needs_review, ${COUNTS_IN_TOTALS} AS counts_in_totals,
@@ -1053,5 +1056,5 @@ export class LedgerStore {
       LedgerTransaction,
-      'needs_review' | 'counts_in_totals' | 'possible_duplicates' | 'balance_mismatch' | 'account' | 'card' | 'changes'
+      'needs_review' | 'counts_in_totals' | 'refunded' | 'possible_duplicates' | 'balance_mismatch' | 'account' | 'card' | 'changes'
     > & {
-      seq: number; needs_review: number; counts_in_totals: number; possible_duplicates: string; balance_mismatch: number;
+      seq: number; needs_review: number; counts_in_totals: number; refunded: number; possible_duplicates: string; balance_mismatch: number;
       account_id: string | null; account_name: string; card_id: string | null; own_name: string;
@@ -1070,2 +1073,3 @@ export class LedgerStore {
         counts_in_totals: row.counts_in_totals === 1,
+        refunded: row.refunded === 1,
         balance_mismatch: row.balance_mismatch === 1,
--- a/packages/bank-mcp/src/tools/list-transactions.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.ts
@@ -31,3 +31,5 @@ const DESCRIPTION =
   'account and card name the records of manage_accounts that hold the account_identifier of the row, null without one. ' +
-  'category is the name of the transaction\'s category of manage_categories, null without one. ' +
+  'category is the name of the transaction\'s category of manage_categories, null without one; classify_transactions stores the owner\'s answer. ' +
+  'refunded marks a purchase refunded in full. counts_in_totals is false for an internal transfer and a refunded transaction: they are no income or spending. ' +
+  'classification_revision is the expected_revision of classify_transactions. ' +
   'possible_duplicates names other transactions that may be the same payment; ask the owner, nothing is decided. ' +
@@ -89,2 +91,3 @@ function toRow(
     category: row.category,
+    refunded: row.refunded,
     needs_review: row.needs_review,
@@ -153,2 +156,3 @@ export function registerListTransactions<P extends Principal>(
       const unvalued = store.unvalued(owner, { resolved, ids });
+      const classificationRevision = store.classificationRevision(owner);
       const { from, to } = resolved.period;
@@ -159,2 +163,3 @@ export function registerListTransactions<P extends Principal>(
         transactions: rows.map((row) => toRow(row, base, withText, withChanges)),
+        classification_revision: classificationRevision,
         next_cursor: last === null ? null : encodeCursor('transactions', query, [from, to, ...last]),
```

- [ ] **Step 4: Run them to see them pass**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server`
Expected: all tests pass, `legacy-categories.test.ts` among them, which guards the words of the new SQL.

- [ ] **Step 5: Commit**

```bash
git add packages/bank-mcp/src openspec/changes/record-owner-answers
git commit -m "feat(bank-mcp): leave internal transfers out of the totals and show the refunded mark" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 1.3: The tool `classify_transactions`

**Files:**
- Create: `packages/bank-mcp/src/tools/classify-transactions.ts`, `packages/bank-mcp/docs/guide/tools/classify_transactions.md`
- Modify: `packages/bank-mcp/src/tools/index.ts`, `packages/bank-mcp/src/tools/deps.ts`, `packages/bank-mcp/src/resources.ts`, `packages/server/src/registrations.ts`, `packages/server/src/data-layout.ts` (comments: twelve tools, seven bank tools)
- Test: `packages/bank-mcp/src/tools/classify-transactions.test.ts` (new), `packages/bank-mcp/src/contracts.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`, `packages/server/src/composition.test.ts`, `packages/server/src/legacy-categories.test.ts`, `packages/server/src/ledger-isolation.test.ts`, `tests/support/smoke-helpers.ts`, `tests/docker/docker-smoke.test.ts`, `tests/e2e.test.ts`

**Interfaces**

- Consumes: `parseAnswers`, `ANSWERS_SCHEMA` and `classify` of 1.1; `field` of `tools/actions.ts`; `runTool`; `requestHash`.
- Produces: `registerClassifyTransactions(server, context, deps)`; the resource `line://guide/tools/classify_transactions`.

- [ ] **Step 1: Write the tests of the tool**

`packages/bank-mcp/src/tools/classify-transactions.test.ts`, complete:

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
const classify = (answers: unknown, keys: Args = {}): Promise<Body> => call('classify_transactions', { answers, ...keys });
const rows = async (filter: Args = {}): Promise<Row[]> => (await call('list_transactions', { filter })).transactions;
const shops = async (filter: Args): Promise<string[]> => (await rows(filter)).map((row) => row.merchant_code);
const row = async (shop: string): Promise<Row> => (await rows()).find((entry) => entry.merchant_code === shop)!;
const addCategory = (name: string): Promise<Body> => call('manage_categories', { action: 'add_category', name });

/** Everything an answer may change, over all owners. */
const written = (): unknown[] => [
  database().prepare('SELECT * FROM ledger_transactions ORDER BY id').all(),
  database().prepare('SELECT * FROM ledger_classification_trace ORDER BY id').all(),
  database().prepare('SELECT owner, revision, classification_revision FROM ledger_owners ORDER BY owner').all(),
  database().prepare('SELECT * FROM ledger_changes ORDER BY id').all(),
];
const trace = (shop: string): unknown[] => database().prepare(`
  SELECT set_by, at, state, merchant, category, reversal, refunded, duplicate_of
  FROM ledger_classification_trace WHERE transaction_id = ? ORDER BY id
`).all(ids[shop]);
const entry = (category: string | null, refunded: 0 | 1, at = NOW): unknown =>
  ({ set_by: 'owner', at, state: 'checked', merchant: null, category, reversal: 0, refunded, duplicate_of: null });

async function refused(answers: unknown, error: Args, keys: Args = {}): Promise<void> {
  const before = written();
  expect((await classify(answers, keys)).error, JSON.stringify(answers)).toMatchObject(error);
  expect(written(), JSON.stringify(answers)).toEqual(before);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'classify-transactions-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  store = new LedgerStore(':memory:', { now: () => now });
  // These tests do not test the time limit, so load must not reach it.
  regex = new RegexExecutor({ timeoutMs: 1000 });
  const templates = new TemplateStore(join(root, 'templates'));
  const messages: SourceMessage[] = ['lunch', 'card-bill', 'shoes', 'taxi'].map((shop, index) => (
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
  await addCategory('Food');
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

describe('classify_transactions answers', () => {
  it('checks a category, an internal transfer and a refund in one call, and leaves the last two out of the totals', async () => {
    const before = await rows();
    expect((await call('list_transactions')).classification_revision).toBe(1);
    fetches = 0;
    expect(await classify([
      { transaction_id: ids.lunch, category: 'food' },
      { transaction_id: ids['card-bill'], category: 'Internal Transfer' },
      { transaction_id: ids.shoes, refunded: true },
    ])).toEqual({ checked: 3, changed: 0, open: 1, classification_revision: 2 });
    expect(fetches).toBe(0);

    const checked = { state: 'checked', needs_review: false };
    expect(await rows()).toEqual([
      { ...before[0], ...checked, category: 'Food', refunded: false, counts_in_totals: true },
      { ...before[1], ...checked, category: 'internal transfer', refunded: false, counts_in_totals: false },
      { ...before[2], ...checked, category: null, refunded: true, counts_in_totals: false },
      { ...before[3], state: 'unidentified', needs_review: true, category: null, refunded: false, counts_in_totals: true },
    ]);
    expect(await shops({ needs_review: true })).toEqual(['taxi']);
    expect(await shops({ state: 'open' })).toEqual(['taxi']);
    expect(await shops({ counts_in_totals: false })).toEqual(['card-bill', 'shoes']);
    expect(await shops({ counts_in_totals: true })).toEqual(['lunch', 'taxi']);
    expect((await call('list_transactions', { limit: 1 })).classification_revision).toBe(2);
    expect(await call('ledger_status')).toMatchObject({ sources: [{ transactions: { open: 1, needs_review: 1 } }] });
    expect([trace('lunch'), trace('card-bill'), trace('shoes'), trace('taxi')])
      .toEqual([[entry('Food', 0)], [entry('internal transfer', 0)], [entry(null, 1)], []]);
    // An answer is no change of the facts: the change log keeps its one entry.
    expect((await call('list_transactions', { include_changes: true })).transactions.map(({ changes }) => (changes as Args[]).length))
      .toEqual([1, 1, 1, 1]);
  });

  it('takes a category together with the refunded mark, and a category that is used cannot be deleted', async () => {
    expect(await classify([{ transaction_id: ids.shoes, category: 'Food', refunded: true }])).toMatchObject({ checked: 1, open: 3 });
    expect(await row('shoes')).toMatchObject({ state: 'checked', category: 'Food', refunded: true, counts_in_totals: false });
    expect(await call('manage_categories', { action: 'delete_category', name: 'Food' }))
      .toMatchObject({ error: { code: 'conflict', details: { uses: { transactions: 1 } } } });
  });

  it('takes more answers than any list argument of the other tools', async () => {
    const add = database().prepare(`
      INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount)
      VALUES (?, ?, 1, ?, 1, 100, 'THB', 'out', '2026-06-05', 'unidentified', 100)`);
    const many = Array.from({ length: 1000 }, (_value, index) => `t-${index}`);
    many.forEach((id, index) => add.run(id, ALICE, 100 + index));
    expect(await classify(many.map((id) => ({ transaction_id: id, category: 'Food' }))))
      .toEqual({ checked: 1000, changed: 0, open: 4, classification_revision: 2 });
  });

  it('does not count a marked duplicate as open', async () => {
    database().prepare('UPDATE ledger_transactions SET duplicate_of = ? WHERE id = ?').run(ids.lunch, ids.taxi);
    expect(await classify([{ transaction_id: ids.lunch, category: 'Food' }])).toMatchObject({ checked: 1, open: 2 });
  });
});

describe('classify_transactions refusals', () => {
  it('stores nothing of a call with one bad entry', async () => {
    const good = { transaction_id: ids.lunch, category: 'Food' };
    owner = BOB;
    const [bobs] = await rows();
    await addCategory('Travel');
    owner = ALICE;
    // What Bob has is answered like what nobody has.
    for (const id of [bobs.id, 'nope']) {
      await refused([good, { transaction_id: id, category: 'Food' }], { code: 'not_found', details: { transaction_id: id } });
    }
    for (const category of ['Travel', 'Nothing']) {
      await refused([good, { transaction_id: ids.taxi, category }], {
        code: 'not_found', message: 'No such category.', details: { field: 'answers[1].category', value: category },
      });
    }
    for (const [answer, field] of [
      [{ transaction_id: ids.lunch, refunded: true }, 'answers[1].transaction_id'],
      [{ transaction_id: ` ${ids.lunch} `, refunded: true }, 'answers[1].transaction_id'],
      [{ transaction_id: ids.taxi }, 'answers[1]'],
      [{ transaction_id: ids.taxi, refunded: false }, 'answers[1].category'],
      [{ transaction_id: ids.taxi, category: 'Uncategorised' }, 'answers[1].category'],
      [{ transaction_id: ids.taxi, category: null }, 'answers[1].category'],
      [{ transaction_id: ids.taxi, category: ' ' }, 'answers[1].category'],
      [{ transaction_id: ids.taxi, refunded: 'yes' }, 'answers[1].refunded'],
      [{ transaction_id: ids.taxi, category: 'Food', tags: ['x'] }, 'answers[1].tags'],
      [{ category: 'Food' }, 'answers[1].transaction_id'],
      ['nope', 'answers[1]'],
    ] as const) {
      await refused([good, answer], { code: 'invalid_argument', details: { field } });
    }
    expect(await classify([good])).toMatchObject({ checked: 1 });
  });

  it('refuses a missing list, an empty one and arguments it does not have, also before setup', async () => {
    const good = [{ transaction_id: ids.lunch, category: 'Food' }];
    for (const subject of [ALICE, 'u-fresh']) {
      owner = subject;
      for (const answers of [undefined, [], {}, null]) await refused(answers, { code: 'invalid_argument', details: { field: 'answers' } });
      for (const name of ['tags', 'acknowledge', 'corrections', 'duplicates', 'filter']) {
        await refused(good, { code: 'invalid_argument', details: { field: name } }, { [name]: [] });
      }
      await refused(good, { code: 'invalid_argument', details: { field: 'expected_revision' } }, { expected_revision: '1' });
      await refused(good, { code: 'invalid_argument', details: { field: 'idempotency_key' } }, { idempotency_key: '' });
    }
    await refused(good, { code: 'setup_required' });
  });

  it('shows the shape of an answer in tools/list', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'classify_transactions')!;
    expect(tool.inputSchema.properties).toMatchObject({
      answers: {
        type: 'array',
        items: { properties: { transaction_id: { type: 'string' }, category: { type: 'string' }, refunded: { type: 'boolean' } } },
      },
      idempotency_key: { type: 'string' },
      expected_revision: { type: 'integer' },
    });
  });
});

describe('classify_transactions on a checked transaction', () => {
  beforeEach(async () => {
    await addCategory('Travel');
    await classify([
      { transaction_id: ids.lunch, category: 'Food' },
      { transaction_id: ids.taxi, category: 'Food' },
      { transaction_id: ids.shoes, refunded: true },
    ]);
    now += 1000;
  });

  it('changes one answer per call, beside new ones and repeated ones', async () => {
    const lunch = { transaction_id: ids.lunch, category: 'Travel' };
    await refused([lunch, { transaction_id: ids.taxi, refunded: true }], {
      code: 'invalid_argument', details: { field: 'answers', transaction_ids: [ids.lunch, ids.taxi] },
    });
    expect(await classify([
      lunch, { transaction_id: ids.taxi, category: 'FOOD', refunded: false }, { transaction_id: ids['card-bill'], category: 'internal transfer' },
    ])).toEqual({ checked: 1, changed: 1, open: 0, classification_revision: 3 });
    expect(await row('lunch')).toMatchObject({ state: 'checked', category: 'Travel', refunded: false });
    expect(trace('lunch')).toEqual([entry('Food', 0), entry('Travel', 0, now)]);
    expect(trace('taxi')).toEqual([entry('Food', 0)]);
  });

  it('writes nothing when every answer is the stored one', async () => {
    const before = written();
    expect(await classify([{ transaction_id: ids.lunch, category: 'food' }, { transaction_id: ids.shoes, refunded: true }]))
      .toEqual({ checked: 0, changed: 0, open: 1, classification_revision: 2 });
    expect(written()).toEqual(before);
  });

  it('takes the refunded mark off only when a category is left', async () => {
    await refused([{ transaction_id: ids.shoes, refunded: false }], { code: 'invalid_argument', details: { field: 'answers[0].category' } });
    expect(await classify([{ transaction_id: ids.shoes, refunded: false, category: 'Travel' }])).toMatchObject({ checked: 0, changed: 1 });
    expect(await row('shoes')).toMatchObject({ state: 'checked', category: 'Travel', refunded: false, counts_in_totals: true });
    // Each half of an answer is kept while the other changes.
    expect(await classify([{ transaction_id: ids.shoes, refunded: true }])).toMatchObject({ changed: 1 });
    expect(await classify([{ transaction_id: ids.shoes, category: 'Food' }])).toMatchObject({ changed: 1 });
    expect(await row('shoes')).toMatchObject({ category: 'Food', refunded: true });
    expect(await classify([{ transaction_id: ids.shoes, refunded: false }])).toMatchObject({ changed: 1 });
    expect(trace('shoes')).toEqual([
      entry(null, 1), entry('Travel', 0, now), entry('Travel', 1, now), entry('Food', 1, now), entry('Food', 0, now),
    ]);
  });
});

describe('classify_transactions write keys', () => {
  it('applies a repeated call once, also after a later change', async () => {
    const answers = [{ transaction_id: ids.lunch, category: 'Food' }];
    const keys = { idempotency_key: 'k1', expected_revision: 1 };
    const first = await classify(answers, keys);
    expect(first).toEqual({ checked: 1, changed: 0, open: 3, classification_revision: 2 });
    await classify([{ transaction_id: ids.lunch, category: 'internal transfer' }]);
    const before = written();
    expect(await classify(answers, keys)).toEqual(first);
    expect(written()).toEqual(before);
    await refused([{ transaction_id: ids.taxi, category: 'Food' }], { code: 'conflict' }, keys);
  });

  it('refuses a stale expected_revision, which is one per owner', async () => {
    await classify([{ transaction_id: ids.lunch, category: 'Food' }], { expected_revision: 1 });
    await refused([{ transaction_id: ids.taxi, category: 'Food' }], { code: 'conflict', details: { current_revision: 2 } }, { expected_revision: 1 });
    owner = BOB;
    const listed = await call('list_transactions');
    expect(listed.classification_revision).toBe(1);
    expect(listed.transactions.map(({ state }) => state)).toEqual(Array(4).fill('unidentified'));
    expect(await classify([{ transaction_id: listed.transactions[0].id, refunded: true }], { expected_revision: 1 }))
      .toEqual({ checked: 1, changed: 0, open: 3, classification_revision: 2 });
  });
});
```

- [ ] **Step 2: Add the tool to the lists of the existing tests**

`ledger-isolation.test.ts` wrote the category with SQL; it answers through the tool now.

```diff
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -201,2 +201,4 @@ describe('contract: Tool envelope', () => {
   const TOOLS: Record<string, Args> = {
+    // Its arguments name a stored transaction, so the test fills them in.
+    classify_transactions: {},
     ledger_status: {},
@@ -212,2 +214,4 @@ describe('contract: Tool envelope', () => {
     expect((await client.listTools()).tools.map(({ name }) => name).sort()).toEqual(Object.keys(TOOLS));
+    const [{ id }] = (await ok('list_transactions')).transactions;
+    TOOLS.classify_transactions = { answers: [{ transaction_id: id, refunded: true }] };
     for (const [name, args] of Object.entries(TOOLS)) {
@@ -362,2 +366,4 @@ describe('contract: Tool envelope', () => {
     for (const args of categoryWrites) await check('manage_categories', args, 999);
+    const [{ id }] = (await ok('list_transactions')).transactions;
+    await check('classify_transactions', { answers: [{ transaction_id: id, category: 'internal transfer' }] }, 999);
     for (const args of templateWrites) {
@@ -367,2 +373,3 @@ describe('contract: Tool envelope', () => {
     // Each repeated write was applied once.
+    expect((await ok('list_transactions')).classification_revision).toBe(2);
     expect((await accounts({ action: 'list_accounts' })).accounts).toMatchObject([{ revision: 2 }, { revision: 1 }]);
--- a/packages/bank-mcp/src/register-tools.test.ts
+++ b/packages/bank-mcp/src/register-tools.test.ts
@@ -131,3 +131,3 @@ afterEach(async () => {
 describe('registerBankTools', () => {
-  it('registers exactly the six bank tools', () => {
+  it('registers exactly the seven bank tools', () => {
     const server = new FakeServer();
@@ -137,2 +137,3 @@ describe('registerBankTools', () => {
         'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
+        'classify_transactions',
       ].sort(),
@@ -342,6 +343,6 @@ describe('registerBankTools', () => {
 describe('registerBankResources', () => {
-  it('registers the shared overview plus six tool guides by default', () => {
+  it('registers the shared overview plus seven tool guides by default', () => {
     const server = new FakeServer();
     registerBankResources(server as unknown as McpServer);
-    expect(server.resources.size).toBe(7);
+    expect(server.resources.size).toBe(8);
     expect([...server.resources.keys()]).toContain('line://guide');
@@ -353,3 +354,3 @@ describe('registerBankResources', () => {
     const uris = [...server.resources.keys()];
-    expect(uris).toHaveLength(6);
+    expect(uris).toHaveLength(7);
     expect(uris).not.toContain('line://guide');
--- a/packages/server/src/composition.test.ts
+++ b/packages/server/src/composition.test.ts
@@ -69,3 +69,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('lists exactly eleven tools, with no duplicates', async () => {
+  it('lists exactly twelve tools, with no duplicates', async () => {
     const result = await client.listTools();
@@ -78,2 +78,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
         'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
+        'classify_transactions',
       ].sort(),
@@ -91,3 +92,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('lists exactly twelve resources: one composed overview + eleven tool guides, with no duplicates', async () => {
+  it('lists exactly thirteen resources: one composed overview + twelve tool guides, with no duplicates', async () => {
     const result = await client.listResources();
@@ -109,2 +110,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
         'line://guide/tools/list_transactions',
+        'line://guide/tools/classify_transactions',
       ].sort(),
@@ -113,3 +115,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('reads the composed (eleven-tool) overview at line://guide — not either package-relative one', async () => {
+  it('reads the composed (twelve-tool) overview at line://guide — not either package-relative one', async () => {
     const result = await client.readResource({ uri: 'line://guide' });
@@ -141,3 +143,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
     for (const name of ['bank-mcp', 'line-mcp']) texts.push(fs.readFileSync(`${__dirname}/../../${name}/docs/guide/overview.md`, 'utf8'));
-    expect(texts).toHaveLength(15);
+    expect(texts).toHaveLength(16);
     for (const name of REMOVED) expect(texts.filter((text) => text.includes(name))).toEqual([]);
--- a/packages/server/src/ledger-isolation.test.ts
+++ b/packages/server/src/ledger-isolation.test.ts
@@ -214,14 +214,8 @@ describe('composed server — ledger owner isolation', () => {
 
-    // No tool gives a transaction a category yet, so the test writes it.
-    const db = new Database(path.join(fixture.dataRoot, 'bank', 'bank.db'));
-    try {
-      const put = db.prepare(`
-        UPDATE ledger_transactions SET category_id =
-          (SELECT id FROM ledger_categories c WHERE c.owner = ledger_transactions.owner AND c.name = ?)
-        WHERE id = ?`);
-      put.run('Groceries', first);
-      put.run('groceries', bobs);
-    } finally {
-      db.close();
-    }
+    const answer = async (client: Client, id: string): Promise<unknown> => (await client.callTool({
+      name: 'classify_transactions', arguments: { answers: [{ transaction_id: id, category: 'Groceries' }] },
+    })).structuredContent;
+    expect(await answer(bobClient, first)).toMatchObject({ error: { code: 'not_found', details: { transaction_id: first } } });
+    expect(await answer(aliceClient, first)).toMatchObject({ checked: 1, classification_revision: 2 });
+    expect(await answer(bobClient, bobs)).toMatchObject({ checked: 1, classification_revision: 2 });
 
--- a/packages/server/src/legacy-categories.test.ts
+++ b/packages/server/src/legacy-categories.test.ts
@@ -133,2 +133,3 @@ describe('composed server — legacy categories table', () => {
     await ok('manage_categories', { action: 'delete_category', name: 'Rent' });
+    await ok('classify_transactions', { answers: [{ transaction_id: listed.transactions[0].id, category: 'internal transfer' }] });
 
--- a/tests/docker/docker-smoke.test.ts
+++ b/tests/docker/docker-smoke.test.ts
@@ -15,3 +15,3 @@ import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/
  * proves — over a REAL MCP `tools/list` roundtrip, not a byte grep — that the
- * composed `server` target exposes all eleven tool registrations and the
+ * composed `server` target exposes all twelve tool registrations and the
  * standalone `line-mcp` target exposes only the five messenger registrations.
@@ -150,2 +150,3 @@ const COMPOSED_TOOLS = [
   'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
+  'classify_transactions',
 ].sort();
@@ -158,3 +159,3 @@ describe.skipIf(!dockerAvailable())('Docker runtime targets — real MCP tools/l
 
-  it('composed `server` target exposes exactly the eleven composed tools', async () => {
+  it('composed `server` target exposes exactly the twelve composed tools', async () => {
     const c = startContainer(SERVER_IMAGE);
--- a/tests/e2e.test.ts
+++ b/tests/e2e.test.ts
@@ -186,3 +186,3 @@ describe('LINE MCP server e2e (real account)', () => {
 
-  it('resources/list returns all 12 guide URIs', async () => {
+  it('resources/list returns all 13 guide URIs', async () => {
     const result = await mcpClient.listResources();
@@ -202,2 +202,3 @@ describe('LINE MCP server e2e (real account)', () => {
       'line://guide/tools/list_transactions',
+      'line://guide/tools/classify_transactions',
     ];
--- a/tests/support/smoke-helpers.ts
+++ b/tests/support/smoke-helpers.ts
@@ -21,2 +21,3 @@ const BANK_TOOLS = [
   'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
+  'classify_transactions',
 ];
```

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server tests/smoke/mock-line-smoke.test.ts`
Expected: the tool is unknown, and the numbers of tools and resources are one too small.

- [ ] **Step 4: Add the tool and register it**

`packages/bank-mcp/src/tools/classify-transactions.ts`, complete:

```ts
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { ANSWERS_SCHEMA, parseAnswers } from '../ledger/answers';
import { invalidArgument } from '../ledger/errors';
import { requestHash } from '../ledger/request-hash';
import { optionalIdempotencyKey, optionalRevision } from '../ledger/validation';
import { field } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';

const TOOL = 'classify_transactions';

const DESCRIPTION =
  'Store the owner\'s answers for transactions of the expense ledger. ' +
  '`answers` has one entry per transaction, with its category of manage_categories, refunded: true for a purchase that was refunded in full, or both; ' +
  'what an entry leaves out stays as it is. Any number of transactions fits in one call, and either all answers are stored or none. ' +
  'Send only what the owner decided: an answered transaction becomes checked, no longer needs review, and never becomes open again. ' +
  'The category "internal transfer" and the refunded mark leave a transaction out of income and spending; its amount stays. ' +
  'A later answer replaces an earlier one, for one checked transaction per call. ' +
  'The mark can be taken off with refunded: false; a transaction without a category then needs one in the same entry. ' +
  'The answer gives checked, the number of open transactions that became checked; changed, the number of checked ones with another answer; ' +
  'open, how many transactions of the owner are still open; and classification_revision. ' +
  'It works on the stored ledger and fetches nothing. ' +
  'Accepts idempotency_key and expected_revision, the classification_revision of list_transactions. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const INPUT = {
  answers: z.unknown().optional().meta({ ...ANSWERS_SCHEMA, description: 'Required. The answers, each transaction at most once.' }),
  idempotency_key: field('A write key of 1-200 characters. A repeat with the same arguments returns the stored answer.', 'string'),
  expected_revision: field('Refuse the call with conflict when this is not the current classification_revision.', 'integer'),
};

export function registerClassifyTransactions<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  // Loose, so that an argument the tool does not have is refused and not dropped.
  server.registerTool(TOOL, { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
    const input = args as Record<string, unknown>;
    const owner = context.principal.subject;
    return runTool(() => {
      for (const name of Object.keys(input)) {
        if (!Object.hasOwn(INPUT, name)) throw invalidArgument(name, `${TOOL} has no argument ${JSON.stringify(name)}`);
      }
      const answers = parseAnswers(input.answers);
      const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
      return { ...deps.ledger.classify(owner, answers, {
        tool: TOOL,
        idempotencyKey,
        requestHash: idempotencyKey === undefined ? undefined : requestHash(input),
        expectedRevision: optionalRevision(input.expected_revision),
      }) };
    });
  });
}
```

```diff
--- a/packages/bank-mcp/src/resources.ts
+++ b/packages/bank-mcp/src/resources.ts
@@ -36,5 +36,6 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
   { name: 'list_transactions', description: 'When to use list_transactions, the filter fields, periods, paging with next_cursor, raw text' },
+  { name: 'classify_transactions', description: 'When to use classify_transactions, the owner answers, category and refunded mark, changing an answer, write keys' },
 ];
 
-/** Registers the bank overview (optional) plus the six bank tool guides. */
+/** Registers the bank overview (optional) plus the seven bank tool guides. */
 export function registerBankResources(server: McpServer, options: RegisterBankResourcesOptions = {}): void {
--- a/packages/bank-mcp/src/tools/deps.ts
+++ b/packages/bank-mcp/src/tools/deps.ts
@@ -9,3 +9,3 @@ import type { LedgerRefresher } from '../ledger/refresh';
 /**
- * Everything the six bank tools need, injected explicitly rather than
+ * Everything the seven bank tools need, injected explicitly rather than
  * reached for through module globals.
--- a/packages/bank-mcp/src/tools/index.ts
+++ b/packages/bank-mcp/src/tools/index.ts
@@ -9,2 +9,3 @@ import { registerManageCategories } from './manage-categories';
 import { registerListTransactions } from './list-transactions';
+import { registerClassifyTransactions } from './classify-transactions';
 
@@ -13,4 +14,4 @@ export type { BankToolDeps } from './deps';
 /**
- * Registers all six bank tools (manage_templates, sample_messages,
- * ledger_status, manage_accounts, manage_categories, list_transactions) against `server`.
+ * Registers all seven bank tools (manage_templates, sample_messages,
+ * ledger_status, manage_accounts, manage_categories, list_transactions, classify_transactions) against `server`.
  *
@@ -33,2 +34,3 @@ export function registerBankTools<P extends Principal>(
   registerListTransactions(server, context, deps);
+  registerClassifyTransactions(server, context, deps);
 }
--- a/packages/server/src/data-layout.ts
+++ b/packages/server/src/data-layout.ts
@@ -41,3 +41,3 @@ export const pointerPath = (root: string = dataDir()): string => path.join(root,
  * The packaged `docs/guide` directory shipped inside `@raidenyn/server`, holding
- * the composed eleven-tool `overview.md`. Sits alongside `dist/` as a sibling of
+ * the composed twelve-tool `overview.md`. Sits alongside `dist/` as a sibling of
  * `package.json`, so `__dirname` resolves it identically under ts-node (from
--- a/packages/server/src/registrations.ts
+++ b/packages/server/src/registrations.ts
@@ -22,3 +22,3 @@ async function readGuideFile(guideDir: string, relPath: string, uri: string) {
 /**
- * Registers ONLY the composed, eleven-tool overview at `line://guide`. Both
+ * Registers ONLY the composed, twelve-tool overview at `line://guide`. Both
  * registerLineResources() and registerBankResources() are called with
@@ -28,3 +28,3 @@ async function readGuideFile(guideDir: string, relPath: string, uri: string) {
  * `packages/server/docs/guide/overview.md` (the real combined workflow map
- * covering all eleven tools).
+ * covering all twelve tools).
  */
@@ -47,4 +47,4 @@ export interface ComposedDeps {
  * Builds the composed server's full registration list: five messenger tools,
- * six bank tools, and twelve resources total (one composed overview + five
- * messenger guides + six bank guides). Exported separately from `server.ts`
+ * seven bank tools, and thirteen resources total (one composed overview + five
+ * messenger guides + seven bank guides). Exported separately from `server.ts`
  * so tests can drive the EXACT same production wiring against test-double
```

- [ ] **Step 5: Write the guide**

`packages/bank-mcp/docs/guide/tools/classify_transactions.md`, complete:

````markdown
# classify_transactions

**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. Send only answers the owner gave, never a guess.

Every answer is structured: a success carries the result as `structuredContent` (also as text JSON); a failure is `isError` with `structuredContent.error = { code, message, action?, details? }`.

**Prerequisites:** Stored transactions (`list_transactions` with `needs_review: true` in `filter` gives the ones to ask about) and the owner's categories (`manage_categories`).

**Next steps:** `list_transactions` with `needs_review: true` for what is left.

## Arguments

| Argument | Meaning |
|---|---|
| `answers` | **Required.** A list with one entry per transaction, which may be named only once. Their number has no limit of its own, but the server refuses a request over 100 kB: send at most about 700 answers in one call, fewer when the category names are long. |
| `idempotency_key` | 1–200 characters. Makes the call safe to retry: a repeat with the same arguments within 24 hours returns the stored answer without writing again; the same key with other arguments is `conflict`. |
| `expected_revision` | The `classification_revision` you worked from. When it is no longer the current one, the call is refused with `conflict` and `details.current_revision`. |

An entry of `answers`:

| Field | Meaning |
|---|---|
| `transaction_id` | **Required.** The `id` of a row of `list_transactions`. |
| `category` | The name of one of the owner's categories, in any case. `internal transfer` is for money moved between the owner's own accounts, such as the bank debit that pays the card bill. |
| `refunded` | `true` for a purchase that was refunded in full. `false` takes the mark off again. |

```json
{ "answers": [
  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "category": "Groceries" },
  { "transaction_id": "a7f0de0e-52f7-4b53-93c5-5e0a3f1b2c22", "category": "internal transfer" },
  { "transaction_id": "0b9c4c52-6a53-4c0e-8a8e-3a1f4f0f7a11", "refunded": true }
] }
```

## Rules

- An open transaction needs a category, `refunded: true` or both. With the mark alone it is checked without a category.
- What an entry leaves out stays as it is: a new category keeps the refunded mark, and the mark keeps the category.
- All or nothing: when one entry is refused, none is stored.
- An internal transfer and a refunded transaction have `counts_in_totals: false`: they are no income or spending. Their amounts stay as the bank reported them.
- **Changing an answer:** send another one for the same transaction. One call changes at most one transaction that was already checked, beside any number of open ones. An entry that repeats the stored answer changes nothing and does not count.
- No transaction becomes open again. Taking the refunded mark off a transaction without a category needs a category in the same entry.
- Partial refunds and one transaction in several categories are not supported.

## Result

```json
{ "checked": 3, "changed": 0, "open": 12, "classification_revision": 5 }
```

- `checked`: open transactions that this call checked.
- `changed`: transactions that were checked before and have another answer now, 0 or 1.
- `open`: the owner's transactions that are still open, over all sources and dates. Those from before the `review_from` of their source count here and do not need review.
- `classification_revision`: rises by one with each call that changed something. `list_transactions` returns it too.

The call works on the stored ledger and does not read LINE. Answers are not in the change log of `list_transactions`, which is about the facts of a transaction.

## Errors

| Code | Typical cause |
|---|---|
| `setup_required` | No source exists yet. The `action` field says how to set up. |
| `invalid_argument` | An empty list, a transaction named twice, an entry without a category or mark, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
| `not_found` | This account has no such transaction (`details.transaction_id`) or category (`details.value`). |
| `conflict` | A stale `expected_revision`, or an idempotency key reused with other arguments. |
| `internal_error` | An unexpected failure; the message is fixed and carries no internals. |
````

- [ ] **Step 6: Run them to see them pass**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server tests/smoke/mock-line-smoke.test.ts`
Expected: all tests pass.

- [ ] **Step 7: Commit**

```bash
git add packages/bank-mcp packages/server tests openspec/changes/record-owner-answers
git commit -m "feat(bank-mcp): record the owner's answers with classify_transactions" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 2.1: Smoke test

**Files:**
- Test: `tests/smoke/mock-line-smoke.test.ts`

- [ ] **Step 1: Answer on the compiled server.** Two more list calls refresh the chat, so the expected number of its recent-message requests rises from 5 to 7.

```diff
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -99,3 +99,3 @@ const LEDGER_ROUTE_COUNTS = {
   contacts: 1,
-  recent: 5,
+  recent: 7,
 } as const;
@@ -349,2 +349,11 @@ describe.sequential('mock-backed LINE smoke', () => {
       expect(await categories({ action: 'delete_category', name: 'Food' })).toEqual({ deleted: 'Food' });
+
+      const answered = await client.callTool({
+        name: 'classify_transactions',
+        arguments: { answers: [{ transaction_id: stored[0].id, category: 'internal transfer' }, { transaction_id: stored[1].id, refunded: true }] },
+      });
+      expect(answered.structuredContent).toEqual({ checked: 2, changed: 0, open: 1, classification_revision: 2 });
+      expect((await list({ filter: { counts_in_totals: false } })).transactions)
+        .toMatchObject(stored.slice(0, 2).map(({ id }) => ({ id, state: 'checked', needs_review: false })));
+      expect(await counts()).toEqual({ open: 1, needs_review: 1 });
       const db = new Database(bankDb, { readonly: true });
```

- [ ] **Step 2: Run it**

Run: `pnpm run build && pnpm exec vitest run tests/smoke/mock-line-smoke.test.ts`
Expected: 7 tests pass. The behaviour exists since 1.3, so the test passes at once; to see that it can fail, change one expected value and run it again, then undo that.

- [ ] **Step 3: Commit**

```bash
git add tests/smoke openspec/changes/record-owner-answers
git commit -m "test: store answers of the owner on the compiled server" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 2.2: Documentation

**Files:** `packages/{bank-mcp,server,line-mcp}/docs/guide/overview.md`, `packages/bank-mcp/docs/guide/tools/{list_transactions,manage_categories}.md`, `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, `openspec/specs/expense-ledger/spec.md` (Purpose only)

- [ ] **Step 1: Numbers.** Eleven tools become twelve, six bank tools seven, twelve resources of the composed server thirteen, in `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md` and the comments of `Dockerfile`, `docker-compose.yml` and `ci.yml`. The standalone server keeps its five. Easy to miss: "composed = eleven" in `docs/ARCHITECTURE.md`, and "five messenger + six / bank/ledger" over two lines of `docker-compose.yml`.
- [ ] **Step 2: Guides and Purpose.** The deltas do not carry a Purpose, so it is edited here.

```diff
--- a/openspec/specs/expense-ledger/spec.md
+++ b/openspec/specs/expense-ledger/spec.md
@@ -5 +5 @@
-The owner-scoped expense ledger behind the bank tools: the owner's base currency and timezone, the LINE chats that feed the ledger, the accounts of a chat with the cards under them, the owner's categories, each source's review start and freshness, the ingest of their bank messages as stored transactions through a source port, structured tool results with typed errors, idempotent writes with optimistic revisions, ordered ledger schema steps in `bank/bank.db`, and the rule that the ledger module never imports `@raidenyn/line-client`.
+The owner-scoped expense ledger behind the bank tools: the owner's base currency and timezone, the LINE chats that feed the ledger, the accounts of a chat with the cards under them, the owner's categories and answers, each source's review start and freshness, the ingest of their bank messages as stored transactions through a source port, structured tool results with typed errors, idempotent writes with optimistic revisions, ordered ledger schema steps in `bank/bank.db`, and the rule that the ledger module never imports `@raidenyn/line-client`.
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -13,0 +14 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
+| Record the owner's answers | `list_transactions` with `needs_review` in `filter` → ask the owner → `classify_transactions` (`answers` with a `category`, `refunded` or both) |
@@ -18 +19 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories` and `list_transactions` work on one owner's settings, sources and categories; another account on the same server never sees them. The base currency is set once with the first source.
+- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `list_transactions` and `classify_transactions` work on one owner's settings, sources and categories; another account on the same server never sees them. The base currency is set once with the first source.
@@ -19,0 +21 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
+- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark and makes the transaction `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer` and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
@@ -35,0 +38 @@ Read these resources for workflow context on each tool:
+- `line://guide/tools/classify_transactions`
--- a/packages/bank-mcp/docs/guide/tools/list_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/list_transactions.md
@@ -7 +7 @@
-**Next steps:** Follow `next_cursor` for more rows. When the answer has `incomplete`, tell the owner that the list may not be full.
+**Next steps:** Follow `next_cursor` for more rows. Store what the owner says about a row with `classify_transactions`. When the answer has `incomplete`, tell the owner that the list may not be full.
@@ -39 +39 @@ All are optional. Without any, the answer is the first page of every transaction
-| `counts_in_totals` | `false`: rows left out of income and spending. |
+| `counts_in_totals` | `false`: rows left out of income and spending: internal transfers, refunded ones, reversals and marked duplicates. |
@@ -71,0 +72 @@ A transaction with a known time belongs to the day of that time in the owner tim
+      "refunded": false,
@@ -76,0 +78 @@ A transaction with a known time belongs to the day of that time in the owner tim
+  "classification_revision": 4,
@@ -92,0 +95,2 @@ A transaction with a known time belongs to the day of that time in the owner tim
+- `refunded` is `true` when the owner marked the transaction as refunded in full. Such a row and one in `internal transfer` have `counts_in_totals: false`.
+- `classification_revision` rises with each `classify_transactions` call that changed something; pass it there as `expected_revision`.
--- a/packages/bank-mcp/docs/guide/tools/manage_categories.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_categories.md
@@ -9 +9 @@ Every answer is structured: a success carries the result as `structuredContent`
-**Next steps:** `list_transactions` with `categories` in `filter`.
+**Next steps:** `classify_transactions` to put a transaction in a category, `list_transactions` with `categories` in `filter`.
@@ -33 +33 @@ A category is `{ name, built_in, revision, created_at, updated_at }`, with the t
-Every owner has `internal transfer` from the start (`built_in: true`), for money moved between their own accounts, such as the bank debit that pays the card bill. It cannot be renamed or deleted: `conflict`.
+Every owner has `internal transfer` from the start (`built_in: true`), for money moved between their own accounts, such as the bank debit that pays the card bill. Its transactions are left out of income and spending. It cannot be renamed or deleted: `conflict`.
--- a/packages/line-mcp/docs/guide/overview.md
+++ b/packages/line-mcp/docs/guide/overview.md
@@ -5 +5 @@ This MCP server connects to LINE messenger and exposes tools for reading chats a
-This is the standalone messenger server. It exposes only the five messenger tools below. Bank transaction and expense ledger tools (`ledger_status`, `manage_accounts`, `manage_categories`, `list_transactions`, `manage_templates`, `sample_messages`) live in a separate package and are only present in the composed server.
+This is the standalone messenger server. It exposes only the five messenger tools below. Bank transaction and expense ledger tools (`ledger_status`, `manage_accounts`, `manage_categories`, `list_transactions`, `classify_transactions`, `manage_templates`, `sample_messages`) live in a separate package and are only present in the composed server.
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -14,0 +15 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
+| Record the owner's answers | `list_transactions` with `needs_review` in `filter` → ask the owner → `classify_transactions` (`answers` with a `category`, `refunded` or both) |
@@ -20 +21 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories` and `list_transactions` work on one owner's base currency, timezone, sources and categories; another account on the same server never sees them. The base currency is set once with the first source.
+- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `list_transactions` and `classify_transactions` work on one owner's base currency, timezone, sources and categories; another account on the same server never sees them. The base currency is set once with the first source.
@@ -21,0 +23 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
+- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark and makes the transaction `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer` and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
@@ -41,0 +44 @@ Read these resources for workflow context on each tool:
+- `line://guide/tools/classify_transactions`
```

- [ ] **Step 3: `README.md`:** the tool in the table after `manage_categories`, and step 8 of the ledger walkthrough; `request_range` becomes step 9.

```markdown
| `classify_transactions` | Store the owner's answers: the category of each transaction, `internal transfer` included, or a full refund. An answered transaction is `checked`, and only another answer changes its category or mark |
8. `classify_transactions` — store the owner's answer for each transaction: a category, `refunded: true` or both. It is
   then `checked` and off the review list, and no later message or template changes it. Internal transfers and refunded
   transactions are left out of income and spending (`counts_in_totals: false`).
9. `manage_accounts` (`request_range`) — optional: fetch a range of days of a chat again, to close a gap in history.
```

- [ ] **Step 4: `docs/ARCHITECTURE.md`:** the tool in the list of `tools/` and in the row of guide URIs, `ledger_classification_trace` among the tables with an owner, "account, card, category or transaction" in the same sentence, "with two answers of `classify_transactions`" in the smoke scenario with the legacy categories, and these two entries, after those of `manage_categories` and of the categories:

```markdown
  - `classify_transactions` — stores the owner's `answers` (a category, the refunded mark or both per transaction), all or none, and answers with the numbers checked, changed and still open and the classification revision. It fetches nothing.
  - **Answers** — `answers.ts` (the shape and checks of `answers`) and `LedgerStore.classify`, the only code that sets the state `checked`; a re-read skips a checked transaction, and nothing leads out of the state. The revision `ledger_owners.classification_revision` (schema step 9) rises with each call that changed something. `ledger_classification_trace` gets one entry per classification set or changed (`traceClassification`), with the names of that moment and in the same transaction; no code reads it, and an answer writes nothing to `ledger_changes`.
```

- [ ] **Step 5: Check** with the Verify command of task 2.2 in `tasks.md`; it must pass.
- [ ] **Step 6: Commit**

```bash
git add README.md AGENTS.md Dockerfile docker-compose.yml .github/workflows/ci.yml docs packages/*/docs openspec/specs/expense-ledger/spec.md openspec/changes/record-owner-answers
git commit -m "docs: describe the owner's answers" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 2.3: Gate

- [ ] **Step 1:** Commit everything; `git status --short` prints nothing.
- [ ] **Step 2:** Run `./verify task-end` (timeout at least 320 s). Expected: it ends with a pass.
- [ ] **Step 3:** Run `pnpm run verify:all`, in the background when the shell limits the time: it builds both images. Expected: the Docker smoke finds the twelve tools in the composed image and five in the standalone one, and the pack check passes.
- [ ] **Step 4:** Record in `handoff.md` the results, the size from `git diff --stat origin/main...HEAD`, and the changed existing assertions, which the pull request reports: the numbers and lists of tools and resources, the step lists of `ledger-store.test.ts` with the new column of `ledger_owners`, `ledger-isolation.test.ts` answering through the tool, and the request count of the smoke test. Commit it as `docs(openspec): record the gate`.
- [ ] **Step 5:** Run `./verify task-end` again on that commit before any push for the pull request: the gate counts for the committed head only.
