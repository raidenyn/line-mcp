Planning: detailed

# Categories per Owner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The owner keeps categories through `manage_categories`, and `list_transactions` shows and filters transactions by their names.

**Architecture:** One table, `ledger_categories`, holds each owner's categories, the built-in one included; a transaction holds the id. `LedgerStore` writes it with the existing idempotency and revision rules. Names are compared by a stored key and become ids once, before a list is fetched.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (answers, refusals, order of the checks), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Schema steps 1 to 7 are not edited; step 8 is appended.
- No SQL of the ledger holds the word `categories` alone: the table is `ledger_categories`, the parameter `@category_ids` (`legacy-categories.test.ts` asserts it).
- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`.
- Every argument rule is checked in the handler, inside `runTool`; `details.field` names the argument, a filter field as `filter.<field>`. Zod fields stay `z.unknown()`; their `.meta()` is what `tools/list` shows.
- Another owner's name is answered exactly like an unknown one: `not_found`. No answer shows an id of a category.
- Texts have 1 to 200 characters after `trim()` (`LABEL_MAX`); pages hold 50 rows by default, at most 200.
- `contracts.test.ts`: add to its lists, remove nothing.
- Legacy names in repository text: `get_transactions` and `summarize_transactions` stay out of every guide and tool description.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test below:

1. The agent writes a category in another case than the owner, in a filter, on a later page, or in a script SQLite's `NOCASE` does not fold (tasks 1.1, 2.1).
2. The agent retries a rename or a deletion after a lost answer: by then the old name is gone, and the stored answer must come before `not_found` (task 1.2).
3. An owner set up in M1 has no built-in category unless the step inserts it (tasks 1.1, 1.2).
4. A client still sends the arguments of the old tool, such as `pattern`: refused, not dropped (task 1.2).
5. A category of one owner is on no row and in no filter of another, also with an equal name (task 2.1).

## Dependencies and intermediate states

1.1 → 1.2 → 2.1 → 3.1 → 3.2 → 3.3. The code and tests below ran in a throwaway prototype on `eb52aab`: lint and build pass after 1.1, 1.2 and 3.2, and so do the tests of the affected packages. After 1.1 the table and the store methods exist and no tool uses them. After 1.2 the owner can keep categories, while `list_transactions` still shows `category: null` and answers a name with `not_found`. 2.1 changes both. Each state can be merged. In a parallel run one timing test of the untouched `regex-executor.test.ts` failed twice and passed alone; run that file alone before looking for a cause in the change.

The diffs show existing tests with one line of context; line numbers are those of `eb52aab` plus the tasks before.

---

## Task 1.1: Schema step 8 and the store

**Files:**
- Create: `packages/bank-mcp/src/ledger/categories.ts`
- Modify: `packages/bank-mcp/src/ledger/schema.ts`, `packages/bank-mcp/src/ledger/validation.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts`
- Test: `packages/bank-mcp/src/ledger/ledger-store.test.ts`

**Interfaces produced**

`ledger/categories.ts`, complete:

```ts
/** A category as the tools show it. It is named by its name, never by an id. */
export interface LedgerCategory {
  name: string;
  /** Every owner has it from the start; it cannot be renamed or deleted. */
  built_in: boolean;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface CategoryRow extends Omit<LedgerCategory, 'built_in'> {
  /** What `category_id` of a transaction holds, and the order in which the owner added them. */
  id: number;
  built_in: number;
}

/** The built-in category for money moved between the owner's own accounts. */
export const INTERNAL_TRANSFER = 'internal transfer';

export const CATEGORY_ROWS = `
  SELECT id, name, built_in, revision, created_at, updated_at
  FROM ledger_categories`;

export function toCategory({ id: _id, built_in: builtIn, name, ...times }: CategoryRow): LedgerCategory {
  return { name, built_in: builtIn === 1, ...times };
}
```

`ledger/validation.ts`: `labelKey(name: string): string`, which is `name.trim().toLowerCase().normalize('NFC')`, in this order.

`LedgerStore`:

```ts
addCategory(owner: string, name: string, keys: WriteKeys): { category: LedgerCategory }
renameCategory(owner: string, name: string, newName: string, keys: WriteKeys): { category: LedgerCategory }
/** `deleted` is the name as the owner wrote it. */
deleteCategory(owner: string, name: string, keys: WriteKeys): { deleted: string }
/** By id, `after` exclusive; `last` is the id of the last row when more exist, else null. */
categoryPage(owner: string, limit: number, after?: number): { categories: LedgerCategory[]; last: number | null }
/** By `labelKey`; used by 2.1 too. */
private findCategory(owner: string, name: string): CategoryRow | undefined
```

- [ ] **Step 1: Write the failing tests**

```diff
diff --git a/packages/bank-mcp/src/ledger/ledger-store.test.ts b/packages/bank-mcp/src/ledger/ledger-store.test.ts
index d7317eb..d77261e 100644
--- a/packages/bank-mcp/src/ledger/ledger-store.test.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.test.ts
@@ -33,3 +33,3 @@ describe('LedgerStore lifecycle', () => {
         expect.arrayContaining([
-          'ledger_accounts', 'ledger_changes', 'ledger_idempotency', 'ledger_messages', 'ledger_owners',
+          'ledger_accounts', 'ledger_categories', 'ledger_changes', 'ledger_idempotency', 'ledger_messages', 'ledger_owners',
           'ledger_schema_steps', 'ledger_sources', 'ledger_transactions',
@@ -39,3 +39,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }]);
       } finally {
@@ -93,3 +93,3 @@ describe('LedgerStore lifecycle', () => {
         ]);
-        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }]);
+        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }]);
       } finally {
@@ -128,3 +128,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }]);
       } finally {
@@ -181,3 +181,3 @@ describe('LedgerStore lifecycle', () => {
       const applied = applySchemaSteps(db, undefined, 1500);
-      expect(applied).toEqual([2, 3, 4, 5, 6, 7]);
+      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8]);
       const [owners, [source]] = before as object[][];
@@ -194,2 +194,3 @@ describe('LedgerStore lifecycle', () => {
         { step: 7, applied_at: 1500 },
+        { step: 8, applied_at: 1500 },
       ]);
@@ -201,3 +202,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 5 to 7 and values what is in the base currency', () => {
+  it('adds steps 5 to 8 and values what is in the base currency', () => {
     const db = new Database(':memory:');
@@ -215,3 +216,3 @@ describe('LedgerStore lifecycle', () => {
       const [thb, usd] = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8]);
       const added = { fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null };
@@ -224,3 +225,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 3 to 7 to a ledger that has messages', () => {
+  it('adds steps 3 to 8 to a ledger that has messages', () => {
     const db = new Database(':memory:');
@@ -236,3 +237,3 @@ describe('LedgerStore lifecycle', () => {
       const [before] = db.prepare('SELECT * FROM ledger_messages').all() as object[];
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8]);
       expect(db.prepare('SELECT * FROM ledger_messages').all())
@@ -244,3 +245,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 4 to 7 to a ledger at step 3 and keeps its rows', () => {
+  it('adds steps 4 to 8 to a ledger at step 3 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -257,3 +258,3 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8]);
       const [[source], [transaction]] = before as object[][];
@@ -266,3 +267,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds step 7 and marks the messages whose last read found no template', () => {
+  it('adds steps 7 and 8 and marks the messages whose last read found no template', () => {
     const db = new Database(':memory:');
@@ -289,3 +290,3 @@ describe('LedgerStore lifecycle', () => {
       add('read-again', 'new', 'unreadable', 'revised');
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8]);
       expect(db.prepare('SELECT message_id, unreadable, reread_due FROM ledger_messages ORDER BY id').all()).toEqual([
@@ -300,3 +301,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 6 and 7 to a ledger at step 5 and keeps its rows', () => {
+  it('adds steps 6 to 8 to a ledger at step 5 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -313,3 +314,3 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8]);
       const [[source], transactions] = before as object[][];
@@ -320,2 +321,32 @@ describe('LedgerStore lifecycle', () => {
   });
+
+  it('gives every owner of an M1 ledger the built-in category', () => {
+    const { dir, path } = tempDbPath();
+    const m1 = new LedgerStore(path, { now: () => NOW, steps: LEDGER_SCHEMA_STEPS.slice(0, 7) });
+    m1.close();
+    const db = new Database(path);
+    db.exec(`
+      INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 1, 5, 6), ('u-bob', 'USD', 'UTC', 3, 7, 8);
+      INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
+        VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
+      INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state)
+        VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified');
+    `);
+    const rows = (): unknown[] => ['ledger_owners', 'ledger_sources', 'ledger_transactions']
+      .map((table) => db.prepare(`SELECT * FROM ${table}`).all());
+    const before = rows();
+    const store = new LedgerStore(path, { now: () => NOW });
+    try {
+      expect(rows()).toEqual(before);
+      for (const [owner, at] of [[ALICE, 5], [BOB, 7]] as const) {
+        expect(store.categoryPage(owner, 50)).toEqual({
+          categories: [{ name: 'internal transfer', built_in: true, revision: 1, created_at: at, updated_at: at }], last: null,
+        });
+      }
+    } finally {
+      store.close();
+      db.close();
+      rmSync(dir, { recursive: true, force: true });
+    }
+  });
 });
@@ -954,2 +985,55 @@ describe('LedgerStore accounts and cards', () => {
 
+describe('LedgerStore categories', () => {
+  const setup = (): LedgerStore => {
+    const store = makeStore();
+    for (const owner of [ALICE, BOB]) {
+      store.addSource(owner, { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC' }, {});
+    }
+    return store;
+  };
+  const names = (store: LedgerStore, owner = ALICE): string[] => store.categoryPage(owner, 50).categories.map(({ name }) => name);
+
+  it('compares names without regard to case or to how an accent is encoded, and keeps them as written', () => {
+    const store = setup();
+    store.addCategory(ALICE, 'Caf\u00e9', {});
+    store.addCategory(ALICE, 'อาหาร', {});
+    store.addCategory(ALICE, 'J\u030c', {});
+    store.addCategory(ALICE, 'Продукты', {});
+    for (const [name, taken] of [['CAFE\u0301', 'Caf\u00e9'], ['\u01f0', 'J\u030c'], ['продукты', 'Продукты'], ['อาหาร', 'อาหาร'], ['Internal Transfer', 'internal transfer']]) {
+      const error = ledgerError(() => store.addCategory(ALICE, name, {}));
+      expect(error).toMatchObject({ code: 'conflict', details: { category: { name: taken } } });
+    }
+    expect(names(store)).toEqual(['internal transfer', 'Caf\u00e9', 'อาหาร', 'J\u030c', 'Продукты']);
+    // Each owner has their own names.
+    store.addCategory(BOB, 'CAF\u00c9', {});
+    expect(names(store, BOB)).toEqual(['internal transfer', 'CAF\u00c9']);
+    store.close();
+  });
+
+  it('renames in place: another case of the own name, no change, and a name that is taken', () => {
+    const store = setup();
+    store.addCategory(ALICE, 'Food', {});
+    store.addCategory(ALICE, 'Taxi', {});
+    expect(store.renameCategory(ALICE, 'food', 'FOOD', { expectedRevision: 1 }).category).toMatchObject({ name: 'FOOD', revision: 2 });
+    expect(store.renameCategory(ALICE, 'food', 'FOOD', {}).category).toMatchObject({ name: 'FOOD', revision: 2 });
+    expect(ledgerError(() => store.renameCategory(ALICE, 'FOOD', 'taxi', {}))).toMatchObject({ code: 'conflict' });
+    expect(ledgerError(() => store.renameCategory(ALICE, 'FOOD', 'Meals', { expectedRevision: 1 })))
+      .toMatchObject({ code: 'conflict', details: { current_revision: 2 } });
+    expect(names(store)).toEqual(['internal transfer', 'FOOD', 'Taxi']);
+    store.close();
+  });
+
+  it('never uses the id of a deleted category again', () => {
+    const store = setup();
+    const ids = (): number[] => (store as unknown as { db: Database.Database }).db
+      .prepare('SELECT id FROM ledger_categories ORDER BY id').pluck().all() as number[];
+    store.addCategory(ALICE, 'Food', {});
+    const last = ids().pop()!;
+    expect(store.deleteCategory(ALICE, 'food', {})).toEqual({ deleted: 'Food' });
+    store.addCategory(ALICE, 'Food', {});
+    expect(ids().pop()).toBe(last + 1);
+    store.close();
+  });
+});
+
 describe('LedgerStore found messages', () => {
```

- [ ] **Step 2: See them fail**

Run: `pnpm run build`
Expected: `tsc` reports that `addCategory`, `renameCategory`, `deleteCategory` and `categoryPage` do not exist on `LedgerStore`.

- [ ] **Step 3: Add `ledger/categories.ts`, `labelKey` and schema step 8**

```diff
diff --git a/packages/bank-mcp/src/ledger/schema.ts b/packages/bank-mcp/src/ledger/schema.ts
index 618034c..047d8bc 100644
--- a/packages/bank-mcp/src/ledger/schema.ts
+++ b/packages/bank-mcp/src/ledger/schema.ts
@@ -221,2 +221,26 @@ export const LEDGER_SCHEMA_STEPS: readonly SchemaStep[] = [
   },
+  {
+    // Step 8: the owner's categories, which `category_id` of a transaction
+    // names. `name_key` is the name as it is compared. An id is never used
+    // again. Every owner has the built-in category; one added later gets it
+    // together with the settings.
+    step: 8,
+    sql: `
+      CREATE TABLE ledger_categories (
+        id INTEGER PRIMARY KEY AUTOINCREMENT,      -- list order
+        owner TEXT NOT NULL,
+        name TEXT NOT NULL,
+        name_key TEXT NOT NULL,
+        built_in INTEGER NOT NULL DEFAULT 0 CHECK (built_in IN (0, 1)),
+        revision INTEGER NOT NULL,
+        created_at INTEGER NOT NULL,
+        updated_at INTEGER NOT NULL,
+        UNIQUE (owner, name_key)
+      );
+
+      INSERT INTO ledger_categories (owner, name, name_key, built_in, revision, created_at, updated_at)
+      SELECT owner, 'internal transfer', 'internal transfer', 1, 1, created_at, created_at
+      FROM ledger_owners ORDER BY owner;
+    `,
+  },
 ];
```

- [ ] **Step 4: Add the store methods**

  - All three writes run inside `this.write(owner, keys, …)`, which replays a key before anything else.
  - `addCategory`: `requireSettings` (throws `setup_required`), `checkExpectedRevision` with the revision of the settings, name free, insert with revision 1.
  - `renameCategory` and `deleteCategory` share one lookup: `requireSettings`, `findCategory` or `not_found` "No such category." with `details: { field: 'name', value: name }`, `checkExpectedRevision` with the row's revision, then `conflict` "A built-in category cannot be renamed or deleted." with `details.category` when `built_in` is 1.
  - A rename to exactly the current name returns the category unchanged. Otherwise the new name must be free, not counting the row itself, and the update sets `name`, `name_key`, `revision + 1` and `updated_at`.
  - A name that is taken: `conflict` "A category with this name already exists." with the category that has it in `details.category`, as `toCategory` shows it.
  - A deletion counts `ledger_transactions` by `owner` and `category_id`; above zero it is `conflict` "This category is in use and cannot be deleted. It can be renamed." with `details: { uses: { transactions: <n> } }`.
  - `categoryPage`: `requireSettings`, then `limit + 1` rows by id, as `accountPage` does.
  - `addSource` inserts `INTERNAL_TRANSFER` with `built_in = 1` right after it inserts the row of `ledger_owners`, with the same time.

- [ ] **Step 5: See them pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts`
Expected: every test passes.

- [ ] **Step 6: Commit**

```bash
git add packages/bank-mcp/src/ledger openspec/changes/keep-categories-per-owner
git commit -m "feat(bank-mcp): store the categories of each owner" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 1.2: The tool `manage_categories`

**Files:**
- Create: `packages/bank-mcp/src/tools/actions.ts`, `packages/bank-mcp/src/tools/manage-categories.ts`, `packages/bank-mcp/docs/guide/tools/manage_categories.md`
- Modify: `packages/bank-mcp/src/tools/{index,deps,paging,manage-accounts,manage-templates}.ts`, `packages/bank-mcp/src/resources.ts`, `packages/server/src/{registrations,data-layout}.ts` (comments: eleven tools, six bank tools, twelve resources)
- Test: `packages/bank-mcp/src/tools/ledger-tools.test.ts`, `packages/bank-mcp/src/tools/list-transactions.test.ts`, `packages/bank-mcp/src/contracts.test.ts`, `packages/bank-mcp/src/register-tools.test.ts`, `packages/server/src/composition.test.ts`, `packages/server/src/legacy-categories.test.ts`, `tests/support/smoke-helpers.ts`, `tests/docker/docker-smoke.test.ts`, `tests/e2e.test.ts`

**Interfaces**

- Consumes: the four store methods of 1.1 and `labelKey`.
- Produces, `tools/actions.ts`, complete:

```ts
import { z } from 'zod';
import { invalidArgument } from '../ledger/errors';

type FieldType = 'string' | 'integer' | ['string', 'null'];

/** An argument that `tools/list` shows with its type and that only the handler checks. */
export function field(description: string, type: FieldType): z.ZodOptional<z.ZodUnknown> {
  return z.unknown().optional().meta({ type, description });
}

/** The `action` argument of a tool with actions. */
export function parseAction<A extends string>(value: unknown, actions: readonly A[]): A {
  if (value === undefined) throw invalidArgument('action', 'action is required');
  if (typeof value !== 'string' || !(actions as readonly string[]).includes(value)) {
    throw invalidArgument('action', `action must be one of ${actions.join(', ')}`);
  }
  return value as A;
}

/** Refuses an argument of `names` that is given and that the chosen action does not use. */
export function refuseUnusedFields(
  input: Record<string, unknown>, action: string, names: readonly string[], allowed: readonly string[],
): void {
  for (const name of names) {
    if (input[name] !== undefined && !allowed.includes(name)) {
      throw invalidArgument(name, `${name} is not used by action ${action}`);
    }
  }
}
```

- `tools/paging.ts`: `planAccountPage` is renamed to `planListPage`, and its `list` is `'accounts' | 'cards' | 'categories'`.
- `tools/manage-categories.ts`: `registerManageCategories<P extends Principal>(server: McpServer, context: RequestContext<P>, deps: BankToolDeps<P>): void`.

- [ ] **Step 1: Write the failing tool tests**

```diff
diff --git a/packages/bank-mcp/src/tools/ledger-tools.test.ts b/packages/bank-mcp/src/tools/ledger-tools.test.ts
index 0e4a6c1..42d9b2c 100644
--- a/packages/bank-mcp/src/tools/ledger-tools.test.ts
+++ b/packages/bank-mcp/src/tools/ledger-tools.test.ts
@@ -4,3 +4,3 @@ import { tmpdir } from 'os';
 import { join } from 'path';
-import type { Database } from 'better-sqlite3';
+import Database from 'better-sqlite3';
 import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
@@ -12,4 +12,6 @@ import type { LineReadResult, Message, MessageReader } from '@raidenyn/line-clie
 import { registerBankTools, type BankToolDeps } from './index';
+import { registerManageCategories } from './manage-categories';
 import { LedgerRefresher } from '../ledger/refresh';
 import { LedgerStore } from '../ledger/ledger-store';
+import { LEDGER_SCHEMA_STEPS, applySchemaSteps } from '../ledger/schema';
 import { TemplateStore } from '../template-store';
@@ -32,2 +34,4 @@ interface ToolBody {
   cards?: Array<Record<string, unknown>>;
+  category?: Record<string, unknown>;
+  categories?: Array<Record<string, unknown>>;
   error?: { code: string; message: string; action?: string; details?: Record<string, unknown> };
@@ -555,2 +559,156 @@ describe('accounts and cards', () => {
 
+describe('manage_categories', () => {
+  const manage = async (args: Record<string, unknown>): Promise<ToolBody> => body(await call(args, 'manage_categories'));
+  const add = async (name: string): Promise<Record<string, unknown>> => {
+    const { category, error } = await manage({ action: 'add_category', name });
+    expect(error).toBeUndefined();
+    return category!;
+  };
+  const list = async (): Promise<unknown[]> =>
+    ((await manage({ action: 'list_categories' })).categories ?? []).map(({ name, built_in: builtIn, revision }) => [name, builtIn, revision]);
+  const BUILT_IN = ['internal transfer', true, 1];
+
+  it('gives a new owner the built-in category and refuses to rename or delete it', async () => {
+    await setupLedger('u-alice');
+    expect(await manage({ action: 'list_categories' })).toEqual({
+      categories: [{ name: 'internal transfer', built_in: true, revision: 1, created_at: currentNow, updated_at: currentNow }],
+      next_cursor: null,
+    });
+    for (const args of [
+      { action: 'rename_category', name: 'Internal Transfer', new_name: 'Moves' },
+      { action: 'delete_category', name: 'internal transfer' },
+    ]) {
+      expect((await manage(args)).error, args.action).toMatchObject({
+        code: 'conflict', details: { category: { name: 'internal transfer', built_in: true } },
+      });
+    }
+    expect(await list()).toEqual([BUILT_IN]);
+  });
+
+  it('shows the built-in category to an owner whose ledger was set up in M1', async () => {
+    const path = join(templatesDir, 'm1.db');
+    const db = new Database(path);
+    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 7), 1);
+    db.exec("INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 1, 1, 1)");
+    db.close();
+    const m1 = new LedgerStore(path);
+    const m1Server = new McpServer({ name: 'm1', version: '0.0.0' });
+    registerManageCategories(m1Server, makeContext(), { ledger: m1 } as unknown as BankToolDeps<Principal>);
+    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
+    const m1Client = new Client({ name: 'm1', version: '0.0.0' });
+    try {
+      await m1Server.connect(serverSide);
+      await m1Client.connect(clientSide);
+      const ask = async (args: Record<string, unknown>): Promise<ToolBody> =>
+        body(await m1Client.callTool({ name: 'manage_categories', arguments: args }) as CallToolResult);
+      expect((await ask({ action: 'list_categories' })).categories).toMatchObject([{ name: 'internal transfer', built_in: true }]);
+      expect((await ask({ action: 'delete_category', name: 'internal transfer' })).error?.code).toBe('conflict');
+      expect((await ask({ action: 'rename_category', name: 'internal transfer', new_name: 'x' })).error?.code).toBe('conflict');
+    } finally {
+      await m1Client.close();
+      await m1Server.close();
+      m1.close();
+    }
+  });
+
+  it('adds, renames and deletes, and refuses a taken or reserved name', async () => {
+    await setupLedger('u-alice');
+    expect(await add(' Groceries ')).toMatchObject({ name: 'Groceries', built_in: false, revision: 1 });
+    expect((await manage({ action: 'add_category', name: ' groceries ' })).error)
+      .toMatchObject({ code: 'conflict', details: { category: { name: 'Groceries' } } });
+    await add('Taxi');
+    for (const name of ['uncategorised', ' Uncategorised']) {
+      expect((await manage({ action: 'add_category', name })).error).toMatchObject({ code: 'invalid_argument', details: { field: 'name' } });
+      expect((await manage({ action: 'rename_category', name: 'Taxi', new_name: name })).error)
+        .toMatchObject({ code: 'invalid_argument', details: { field: 'new_name' } });
+    }
+    expect((await manage({ action: 'rename_category', name: 'taxi', new_name: 'GROCERIES' })).error?.code).toBe('conflict');
+    expect((await manage({ action: 'rename_category', name: 'taxi', new_name: 'Rides' })).category).toMatchObject({ name: 'Rides', revision: 2 });
+    expect(await list()).toEqual([BUILT_IN, ['Groceries', false, 1], ['Rides', false, 2]]);
+    expect(await manage({ action: 'delete_category', name: 'GROCERIES' })).toEqual({ deleted: 'Groceries' });
+    expect((await manage({ action: 'delete_category', name: 'Groceries' })).error)
+      .toMatchObject({ code: 'not_found', details: { field: 'name', value: 'Groceries' } });
+    expect(await list()).toEqual([BUILT_IN, ['Rides', false, 2]]);
+  });
+
+  it('applies a repeated write once and refuses a stale expected_revision', async () => {
+    await setupLedger('u-alice');
+    const writes = [
+      { action: 'add_category', name: 'Food', idempotency_key: 'a', expected_revision: 1 },
+      { action: 'rename_category', name: 'Food', new_name: 'Meals', idempotency_key: 'b', expected_revision: 1 },
+      { action: 'delete_category', name: 'Meals', idempotency_key: 'c', expected_revision: 2 },
+    ];
+    for (const args of writes) {
+      expect((await manage({ ...args, idempotency_key: undefined, expected_revision: 9 })).error, args.action)
+        .toMatchObject({ code: 'conflict', details: { current_revision: args.expected_revision } });
+      const answer = await manage(args);
+      expect(answer.error, args.action).toBeUndefined();
+      expect(await manage(args), args.action).toEqual(answer);
+    }
+    expect(await list()).toEqual([BUILT_IN]);
+    expect((await manage({ action: 'add_category', name: 'Other', idempotency_key: 'a' })).error)
+      .toMatchObject({ code: 'conflict', details: { reason: 'idempotency_key_reused' } });
+    // The same key of another tool is another write.
+    expect((await call({ action: 'update_settings', timezone: 'UTC', idempotency_key: 'a' })).isError).toBeFalsy();
+  });
+
+  it('keeps the categories of two owners apart', async () => {
+    await setupLedger('u-alice');
+    await add('Food');
+    await setupLedger('u-bob');
+    expect(await list()).toEqual([BUILT_IN]);
+    for (const args of [{ action: 'rename_category', new_name: 'Mine' }, { action: 'delete_category' }]) {
+      const theirs = (await manage({ ...args, name: 'Food' })).error;
+      const nobodys = (await manage({ ...args, name: 'None' })).error;
+      expect(theirs?.code).toBe('not_found');
+      expect({ ...theirs, details: null }).toEqual({ ...nobodys, details: null });
+    }
+    await add('Food');
+    asOwner('u-alice');
+    expect(await list()).toEqual([BUILT_IN, ['Food', false, 1]]);
+  });
+
+  it('pages without repeats, also with one added and one deleted in between', async () => {
+    await setupLedger('u-alice');
+    const added = Array.from({ length: 51 }, (_, index) => `n${index}`);
+    for (const name of added) await add(name);
+    const first = await manage({ action: 'list_categories' });
+    await add('late');
+    await manage({ action: 'delete_category', name: 'n3' });
+    const second = await manage({ action: 'list_categories', cursor: first.next_cursor });
+    expect([...first.categories!, ...second.categories!].map(({ name }) => name)).toEqual(['internal transfer', ...added, 'late']);
+    expect(first.categories).toHaveLength(50);
+    expect(second.next_cursor).toBeNull();
+    expect(body(await call({ action: 'list_accounts', cursor: first.next_cursor })).error)
+      .toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
+  });
+
+  it('checks every argument first, then asks for the setup', async () => {
+    asOwner('u-fresh');
+    for (const args of [
+      {}, { action: 'add' }, { action: 'add_category' }, { action: 'add_category', name: 5 }, { action: 'add_category', name: '  ' },
+      { action: 'add_category', name: 'x'.repeat(201) },
+      { action: 'rename_category', name: 'a' }, { action: 'rename_category', new_name: 'b' }, { action: 'delete_category' },
+      { action: 'list_categories', idempotency_key: 'k' },
+      { action: 'list_categories', expected_revision: 1 }, { action: 'list_categories', limit: 0 },
+      { action: 'delete_category', name: 'a', limit: 5 }, { action: 'add_category', name: 'a', expected_revision: 0 },
+    ]) {
+      expect((await manage(args)).error?.code, JSON.stringify(args)).toBe('invalid_argument');
+    }
+    for (const [field, args] of [
+      ['new_name', { action: 'add_category', name: 'a', new_name: 'b' }],
+      ['name', { action: 'list_categories', name: 'a' }],
+      ['pattern', { action: 'add_category', name: 'a', pattern: 'x' }],
+    ] as const) {
+      expect((await manage(args)).error, field).toMatchObject({ code: 'invalid_argument', details: { field } });
+    }
+    for (const args of [
+      { action: 'add_category', name: 'a' }, { action: 'list_categories' },
+      { action: 'rename_category', name: 'a', new_name: 'b' }, { action: 'delete_category', name: 'a' },
+    ]) {
+      expect((await manage(args)).error, args.action).toMatchObject({ code: 'setup_required', action: expect.stringContaining('add_source') as string });
+    }
+  });
+});
+
 describe('request_range', () => {
diff --git a/packages/bank-mcp/src/tools/list-transactions.test.ts b/packages/bank-mcp/src/tools/list-transactions.test.ts
index d3585f2..79c164b 100644
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -77,2 +77,8 @@ function mark(shop: string, column: string, value: unknown): void {
 
+/** What `category_id` holds for a category of the owner. */
+function categoryId(name: string): number {
+  return (store as unknown as { db: Database }).db
+    .prepare('SELECT id FROM ledger_categories WHERE owner = ? AND name = ?').pluck().get(owner, name) as number;
+}
+
 beforeEach(async () => {
@@ -290,2 +296,13 @@ describe('list_transactions filters', () => {
 
+  it('keeps a category that transactions are in, and deletes it once they are not', async () => {
+    const manage = async (args: Record<string, unknown>): Promise<unknown> => (await call('manage_categories', args)).structuredContent;
+    await manage({ action: 'add_category', name: 'Food' });
+    for (const shop of ['lunch', 'rent']) mark(shop, 'category_id', categoryId('Food'));
+    expect(await manage({ action: 'delete_category', name: 'food' })).toMatchObject({
+      error: { code: 'conflict', details: { uses: { transactions: 2 } } },
+    });
+    for (const shop of ['lunch', 'rent']) mark(shop, 'category_id', null);
+    expect(await manage({ action: 'delete_category', name: 'food' })).toEqual({ deleted: 'Food' });
+  });
+
   it.each(['reversal', 'refunded', 'duplicate_of'])('does not count a row with %s in the totals', async (column) => {
```

- [ ] **Step 2: Add the tool to the lists, the contract cases and the legacy test**

The replaced assertions are those that called `manage_categories` an unknown tool; the other two names stay.

```diff
diff --git a/packages/bank-mcp/src/contracts.test.ts b/packages/bank-mcp/src/contracts.test.ts
index 3f7b8a1..84d987b 100644
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -204,2 +204,3 @@ describe('contract: Tool envelope', () => {
     manage_accounts: { action: 'get_settings' },
+    manage_categories: { action: 'list_categories' },
     manage_templates: { chatMid: BANK, action: 'list' },
@@ -238,3 +239,3 @@ describe('contract: Tool envelope', () => {
 
-  /** Every action of the two tools that have them, by what the contract asks of it. */
+  /** Every action of the three tools that have them, by what the contract asks of it. */
   const ACTIONS = {
@@ -245,2 +246,7 @@ describe('contract: Tool envelope', () => {
     },
+    manage_categories: {
+      reads: [],
+      lists: ['list_categories'],
+      writes: ['add_category', 'rename_category', 'delete_category'],
+    },
     manage_templates: {
@@ -269,2 +275,3 @@ describe('contract: Tool envelope', () => {
     await saveTemplates({ chatMid: BANK, action: 'upsert', template: { ...PAY, name: 'spare', pattern: `spare ${PAY.pattern}` } });
+    await ok('manage_categories', { action: 'add_category', name: 'Food' });
     const effect = { chatMid: BANK, action: 'upsert', template: { ...PAY, amount_sign: 'credit', pattern: PAY.pattern.replace('PAY ', 'PAY -') } };
@@ -278,2 +285,3 @@ describe('contract: Tool envelope', () => {
       ['manage_accounts', { action: 'list_cards' }, (body) => body, 'cards'],
+      ['manage_categories', { action: 'list_categories' }, (body) => body, 'categories'],
       ['manage_templates', { action: 'list', chatMid: BANK }, (body) => body, 'templates'],
@@ -326,2 +334,7 @@ describe('contract: Tool envelope', () => {
     ];
+    const categoryWrites: Args[] = [
+      { action: 'add_category', name: 'Food' },
+      { action: 'rename_category', name: 'Food', new_name: 'Meals' },
+      { action: 'delete_category', name: 'Meals' },
+    ];
     const templateWrites: Args[] = [
@@ -336,2 +349,3 @@ describe('contract: Tool envelope', () => {
     expect(accountWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_accounts.writes);
+    expect(categoryWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_categories.writes);
     expect(templateWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_templates.writes);
@@ -347,2 +361,3 @@ describe('contract: Tool envelope', () => {
     for (const args of accountWrites) await check('manage_accounts', args, 999);
+    for (const args of categoryWrites) await check('manage_categories', args, 999);
     for (const args of templateWrites) {
@@ -414,3 +429,3 @@ describe('contract: Filter set', () => {
 describe('contract: Ledger data model', () => {
-  /** The tables Appendix D assigns to M1, under their names in `bank/bank.db`, with the columns that hold what it lists. */
+  /** The tables Appendix D assigns to M1 and those M2 adds, under their names in `bank/bank.db`, with the columns that hold what it lists. */
   const TABLES: Record<string, string[]> = {
@@ -421,2 +436,3 @@ describe('contract: Ledger data model', () => {
     ledger_accounts: ['source', 'parent', 'name', 'identifier'],
+    ledger_categories: ['name', 'built_in', 'revision'],
     ledger_transactions: [
@@ -429,3 +445,3 @@ describe('contract: Ledger data model', () => {
 
-  it('has the M1 tables, every row with its owner', async () => {
+  it('has the tables, every row with its owner', async () => {
     await setUp();
diff --git a/packages/bank-mcp/src/register-tools.test.ts b/packages/bank-mcp/src/register-tools.test.ts
index 756e773..152421b 100644
--- a/packages/bank-mcp/src/register-tools.test.ts
+++ b/packages/bank-mcp/src/register-tools.test.ts
@@ -131,3 +131,3 @@ afterEach(async () => {
 describe('registerBankTools', () => {
-  it('registers exactly the five bank tools', () => {
+  it('registers exactly the six bank tools', () => {
     const server = new FakeServer();
@@ -136,3 +136,3 @@ describe('registerBankTools', () => {
       [
-        'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'list_transactions',
+        'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
       ].sort(),
@@ -342,6 +342,6 @@ describe('registerBankTools', () => {
 describe('registerBankResources', () => {
-  it('registers the shared overview plus five tool guides by default', () => {
+  it('registers the shared overview plus six tool guides by default', () => {
     const server = new FakeServer();
     registerBankResources(server as unknown as McpServer);
-    expect(server.resources.size).toBe(6);
+    expect(server.resources.size).toBe(7);
     expect([...server.resources.keys()]).toContain('line://guide');
@@ -353,3 +353,3 @@ describe('registerBankResources', () => {
     const uris = [...server.resources.keys()];
-    expect(uris).toHaveLength(5);
+    expect(uris).toHaveLength(6);
     expect(uris).not.toContain('line://guide');
@@ -360,3 +360,3 @@ describe('registerBankResources', () => {
     registerBankResources(server as unknown as McpServer);
-    for (const uri of ['ledger_status', 'manage_accounts', 'list_transactions'].map((name) => `line://guide/tools/${name}`)) {
+    for (const uri of ['ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions'].map((name) => `line://guide/tools/${name}`)) {
       const reader = server.readers.get(uri);
diff --git a/packages/server/src/composition.test.ts b/packages/server/src/composition.test.ts
index 5247fdc..55905f2 100644
--- a/packages/server/src/composition.test.ts
+++ b/packages/server/src/composition.test.ts
@@ -69,3 +69,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('lists exactly ten tools, with no duplicates', async () => {
+  it('lists exactly eleven tools, with no duplicates', async () => {
     const result = await client.listTools();
@@ -77,3 +77,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
         'manage_templates', 'sample_messages',
-        'ledger_status', 'manage_accounts', 'list_transactions',
+        'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
       ].sort(),
@@ -91,3 +91,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('lists exactly eleven resources: one composed overview + ten tool guides, with no duplicates', async () => {
+  it('lists exactly twelve resources: one composed overview + eleven tool guides, with no duplicates', async () => {
     const result = await client.listResources();
@@ -107,2 +107,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
         'line://guide/tools/manage_accounts',
+        'line://guide/tools/manage_categories',
         'line://guide/tools/list_transactions',
@@ -112,3 +113,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  it('reads the composed (ten-tool) overview at line://guide — not either package-relative one', async () => {
+  it('reads the composed (eleven-tool) overview at line://guide — not either package-relative one', async () => {
     const result = await client.readResource({ uri: 'line://guide' });
@@ -127,3 +128,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
 
-  const REMOVED = ['get_transactions', 'summarize_transactions', 'manage_categories'];
+  const REMOVED = ['get_transactions', 'summarize_transactions'];
 
@@ -140,3 +141,3 @@ describe('composed server — tool/resource registration (real MCP roundtrip)',
     for (const name of ['bank-mcp', 'line-mcp']) texts.push(fs.readFileSync(`${__dirname}/../../${name}/docs/guide/overview.md`, 'utf8'));
-    expect(texts).toHaveLength(14);
+    expect(texts).toHaveLength(15);
     for (const name of REMOVED) expect(texts.filter((text) => text.includes(name))).toEqual([]);
diff --git a/packages/server/src/legacy-categories.test.ts b/packages/server/src/legacy-categories.test.ts
index b154cff..005bf91 100644
--- a/packages/server/src/legacy-categories.test.ts
+++ b/packages/server/src/legacy-categories.test.ts
@@ -124,2 +124,12 @@ describe('composed server — legacy categories table', () => {
 
+    const categories = async (): Promise<string[]> =>
+      (JSON.parse(await ok('manage_categories', { action: 'list_categories' })) as { categories: Array<{ name: string }> })
+        .categories.map(({ name }) => name);
+    expect(await categories()).toEqual(['internal transfer']);
+    // The owner's own "Food" has nothing to do with the legacy one.
+    await ok('manage_categories', { action: 'add_category', name: 'Food' });
+    await ok('manage_categories', { action: 'rename_category', name: 'Food', new_name: 'Rent' });
+    expect(await categories()).toEqual(['internal transfer', 'Rent']);
+    await ok('manage_categories', { action: 'delete_category', name: 'Rent' });
+
     const bankTools = (await client.listTools()).tools.map((t) => t.name).filter((n) => !MESSENGER_TOOLS.includes(n));
diff --git a/tests/docker/docker-smoke.test.ts b/tests/docker/docker-smoke.test.ts
index 4730ef7..5619637 100644
--- a/tests/docker/docker-smoke.test.ts
+++ b/tests/docker/docker-smoke.test.ts
@@ -15,3 +15,3 @@ import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/
  * proves — over a REAL MCP `tools/list` roundtrip, not a byte grep — that the
- * composed `server` target exposes all ten tool registrations and the
+ * composed `server` target exposes all eleven tool registrations and the
  * standalone `line-mcp` target exposes only the five messenger registrations.
@@ -149,3 +149,3 @@ const COMPOSED_TOOLS = [
   ...MESSENGER_TOOLS,
-  'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'list_transactions',
+  'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
 ].sort();
@@ -158,3 +158,3 @@ describe.skipIf(!dockerAvailable())('Docker runtime targets — real MCP tools/l
 
-  it('composed `server` target exposes exactly the ten composed tools', async () => {
+  it('composed `server` target exposes exactly the eleven composed tools', async () => {
     const c = startContainer(SERVER_IMAGE);
diff --git a/tests/e2e.test.ts b/tests/e2e.test.ts
index 8dabebb..5435c5e 100644
--- a/tests/e2e.test.ts
+++ b/tests/e2e.test.ts
@@ -186,3 +186,3 @@ describe('LINE MCP server e2e (real account)', () => {
 
-  it('resources/list returns all 11 guide URIs', async () => {
+  it('resources/list returns all 12 guide URIs', async () => {
     const result = await mcpClient.listResources();
@@ -200,2 +200,3 @@ describe('LINE MCP server e2e (real account)', () => {
       'line://guide/tools/manage_accounts',
+      'line://guide/tools/manage_categories',
       'line://guide/tools/list_transactions',
diff --git a/tests/support/smoke-helpers.ts b/tests/support/smoke-helpers.ts
index 3a79b3e..4bec748 100644
--- a/tests/support/smoke-helpers.ts
+++ b/tests/support/smoke-helpers.ts
@@ -20,3 +20,3 @@ const MESSENGER_TOOLS = ['complete_import', 'get_image', 'get_messages', 'initia
 const BANK_TOOLS = [
-  'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'list_transactions',
+  'manage_templates', 'sample_messages', 'ledger_status', 'manage_accounts', 'manage_categories', 'list_transactions',
 ];
@@ -193,3 +193,3 @@ export async function runComposedBankAssertions(client: Client): Promise<void> {
 
-  for (const name of ['get_transactions', 'summarize_transactions', 'manage_categories']) {
+  for (const name of ['get_transactions', 'summarize_transactions']) {
     const removed = await client.callTool({ name, arguments: {} });
```

- [ ] **Step 3: See them fail**

Run: `pnpm run build`
Expected: `tsc` does not find `./manage-categories`.

- [ ] **Step 4: Extract `tools/actions.ts`**

Move `field`, the parsing of `action` and the loop over the declared fields out of `manage-accounts.ts` and `manage-templates.ts`, which then call `refuseUnusedFields(input, action, DECLARED_FIELDS, ALLOWED_FIELDS[action])`. The function skips no field, so `'action'` leaves the `DECLARED_FIELDS` of `manage-accounts.ts`, whose loop skipped it. The type of `field` there is the wider one, `'string' | 'integer' | ['string', 'null']`. Their messages must stay as they are; the existing tests of the two tools prove it.

- [ ] **Step 5: Implement `tools/manage-categories.ts`**

  - `inputSchema` is `z.looseObject({ action, name, new_name, idempotency_key, expected_revision, ...PAGING_FIELDS })` with `field()`; the description of `action` is `Required. One of ${ACTIONS.join(', ')}.`, which `contracts.test.ts` parses. `refuseUnusedFields(input, action, Object.keys(input), ['action', ...ALLOWED_FIELDS[action]])` then refuses undeclared arguments too. The allowed fields are the table in `design.md`.
  - The order: action, unused fields, the action's own arguments, `idempotency_key`, `expected_revision`, then the store. `requestHash(input)` is computed only with a key, and `tool` in the `WriteKeys` is `manage_categories`.
  - `name` and `new_name` go through `parseText`. A name to store whose `labelKey` is `UNCATEGORISED` is `invalidArgument(<argument>, '"uncategorised" is reserved for transactions without a category')`.
  - The list is `planListPage(input, 'categories', undefined, …)` over `categoryPage`.
  - The description names the four actions and their arguments, says that names stand for ids and are compared without regard to case, and tells about "internal transfer", `uncategorised`, the refusal of a category in use, the pages and the write keys.

- [ ] **Step 6: Register it and write the guide**

`registerBankTools` calls it after `registerManageAccounts`; `resources.ts` lists `line://guide/tools/manage_categories`. The guide has the sections of the guide of `manage_accounts`: when to use, prerequisites, next steps, Actions (the table of `design.md`), Names, Built-in category, Rename and delete, Write keys, Errors. It says that `list_transactions` takes the names in `categories`.

- [ ] **Step 7: See them pass**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server tests/smoke/mock-line-smoke.test.ts`
Expected: every test passes.

- [ ] **Step 8: Commit**

```bash
git add packages/bank-mcp packages/server tests openspec/changes/keep-categories-per-owner
git commit -m "feat(bank-mcp): keep categories in manage_categories" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 2.1: Rows and filter

**Files:**
- Modify: `packages/bank-mcp/src/ledger/filter-sql.ts`, `packages/bank-mcp/src/ledger/filter.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts`, `packages/bank-mcp/src/tools/list-transactions.ts`
- Test: `packages/bank-mcp/src/tools/list-transactions.test.ts`, `packages/server/src/ledger-isolation.test.ts`

**Interfaces**

- Consumes: `findCategory`, `labelKey`, `UNCATEGORISED`.
- Produces, `ledger/filter-sql.ts`:

```ts
/** Ties a transaction `t` to its category `g`; one without a category has none. */
export const CATEGORY_JOIN = 'LEFT JOIN ledger_categories g ON g.id = t.category_id AND g.owner = t.owner';

/** The categories a filter names, by their ids. */
export interface CategoryChoice {
  ids: readonly number[];
  /** Also the transactions without a category. */
  uncategorised: boolean;
}

export function filterConditions(
  filter: TransactionFilter, categories: CategoryChoice | null, period: Period, timezone: string,
): SqlConditions
```

- `ledger/filter.ts`: `comparedFilter(filter: TransactionFilter): TransactionFilter`, the filter with its category names replaced by their sorted `labelKey`s without repeats.
- `ledger/ledger-store.ts`: `ResolvedFilter.categories: CategoryChoice | null`, `LedgerTransaction.category: string | null`.

- [ ] **Step 1: Write the failing tests**

```diff
diff --git a/packages/bank-mcp/src/tools/list-transactions.test.ts b/packages/bank-mcp/src/tools/list-transactions.test.ts
index 79c164b..45b46f6 100644
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -223,2 +223,5 @@ describe('list_transactions paging', () => {
     expect(names(await list({ cursor: named, filter: { currency: 'thb', sources: [BANK, CARD, BANK] } }))).toEqual(['two']);
+    await call('manage_categories', { action: 'add_category', name: 'Caf\u00e9' });
+    const { next_cursor: sorted } = await list({ limit: 1, filter: { categories: ['Caf\u00e9', 'uncategorised'] } });
+    expect(names(await list({ cursor: sorted, filter: { categories: ['Uncategorised', 'CAFE\u0301', 'caf\u00e9'] } }))).toEqual(['two']);
   });
@@ -296,2 +299,37 @@ describe('list_transactions filters', () => {
 
+  it('selects by category name, by "uncategorised" and by both, and shows the name', async () => {
+    const manage = async (args: Record<string, unknown>): Promise<unknown> => (await call('manage_categories', args)).structuredContent;
+    for (const name of ['Food', 'Books', 'Продукты']) await manage({ action: 'add_category', name });
+    mark('lunch', 'category_id', categoryId('Food'));
+    mark('snack', 'category_id', categoryId('Food'));
+    mark('book', 'category_id', categoryId('Books'));
+    mark('salary', 'category_id', categoryId('Продукты'));
+    expect(await shops({ categories: ['ПРОДУКТЫ'] })).toEqual(['salary']);
+    mark('salary', 'category_id', null);
+    mark('rent', 'category_id', categoryId('internal transfer'));
+    for (const [categories, expected] of [
+      [['food'], ['lunch', 'snack']],
+      [['Food', 'BOOKS'], ['lunch', 'book', 'snack']],
+      [['Internal Transfer'], ['rent']],
+      [['uncategorised'], ['salary']],
+      [['Uncategorised', 'Books'], ['book', 'salary']],
+    ]) {
+      expect((await shops({ categories })).sort(), String(categories)).toEqual([...expected].sort());
+    }
+    expect(await shops({ categories: ['Food'], currency: 'JPY' })).toEqual(['snack']);
+    // The remainder without a base amount follows the filter too.
+    expect((await list({ filter: { categories: ['Books'] } })).unvalued.count).toBe(1);
+    expect((await list({ filter: { categories: ['Food', 'uncategorised'] } })).unvalued.count).toBe(1);
+
+    const before = (await list({ include_changes: true })).transactions;
+    expect(Object.fromEntries(before.map((row) => [row.merchant_code, row.category])))
+      .toEqual({ lunch: 'Food', book: 'Books', snack: 'Food', salary: null, rent: 'internal transfer' });
+    await manage({ action: 'rename_category', name: 'Food', new_name: 'Meals' });
+    // Only the name changes: no state, no mark and no entry in the change log.
+    expect((await list({ include_changes: true })).transactions)
+      .toEqual(before.map((row) => (row.category === 'Food' ? { ...row, category: 'Meals' } : row)));
+    expect(await shops({ categories: ['Meals'] })).toEqual(['lunch', 'snack']);
+    expect((await list({ filter: { categories: ['Food'] } })).error?.code).toBe('not_found');
+  });
+
   it('keeps a category that transactions are in, and deletes it once they are not', async () => {
diff --git a/packages/server/src/ledger-isolation.test.ts b/packages/server/src/ledger-isolation.test.ts
index 4749d63..1c6d78e 100644
--- a/packages/server/src/ledger-isolation.test.ts
+++ b/packages/server/src/ledger-isolation.test.ts
@@ -201,2 +201,43 @@ describe('composed server — ledger owner isolation', () => {
 
+  it('filters by the caller\u2019s own categories and answers another owner\u2019s name with not_found', async () => {
+    interface ListBody { transactions: Array<{ id: string; category: string | null }>; error?: { code: string; details?: unknown } }
+    const list = async (client: Client, categories?: string[]): Promise<ListBody> => (await client.callTool({
+      name: 'list_transactions', arguments: { filter: { sources: [SHARED_CHAT], ...(categories ? { categories } : {}) } },
+    })).structuredContent as unknown as ListBody;
+    const add = (client: Client, name: string) =>
+      client.callTool({ name: 'manage_categories', arguments: { action: 'add_category', name } });
+    for (const [client, name] of [[aliceClient, 'Groceries'], [aliceClient, 'Rent'], [bobClient, 'groceries']] as const) {
+      expect((await add(client, name)).isError).toBeFalsy();
+    }
+    const [first, second] = (await list(aliceClient)).transactions.map(({ id }) => id);
+    const [bobs] = (await list(bobClient)).transactions.map(({ id }) => id);
+
+    // No tool gives a transaction a category yet, so the test writes it.
+    const db = new Database(path.join(fixture.dataRoot, 'bank', 'bank.db'));
+    try {
+      const put = db.prepare(`
+        UPDATE ledger_transactions SET category_id =
+          (SELECT id FROM ledger_categories c WHERE c.owner = ledger_transactions.owner AND c.name = ?)
+        WHERE id = ?`);
+      put.run('Groceries', first);
+      put.run('groceries', bobs);
+    } finally {
+      db.close();
+    }
+
+    const rows = async (client: Client, categories: string[]): Promise<unknown[]> =>
+      (await list(client, categories)).transactions.map(({ id, category }) => [id, category]);
+    expect(await rows(aliceClient, ['groceries'])).toEqual([[first, 'Groceries']]);
+    expect(await rows(aliceClient, ['uncategorised'])).toEqual([[second, null]]);
+    expect(await rows(aliceClient, ['Groceries', 'uncategorised'])).toEqual([[first, 'Groceries'], [second, null]]);
+    expect(await rows(aliceClient, ['Rent'])).toEqual([]);
+    expect(await rows(bobClient, ['Groceries'])).toEqual([[bobs, 'groceries']]);
+
+    // Only Alice has "Rent"; nobody has "Travel".
+    for (const name of ['Rent', 'Travel']) {
+      expect((await list(bobClient, ['Groceries', name])).error)
+        .toMatchObject({ code: 'not_found', details: { field: 'filter.categories', value: name } });
+    }
+  });
+
   it('treats the same idempotency key as a new write for the other owner', async () => {
```

- [ ] **Step 2: See them fail**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools/list-transactions.test.ts packages/server/src/ledger-isolation.test.ts`
Expected: the new cases fail with `not_found` for a category the owner has.

- [ ] **Step 3: Implement the filter**

  - The condition: `(t.category_id IN (SELECT value FROM json_each(@category_ids)) OR t.category_id IS NULL)`, the second half only with `uncategorised`; `params.category_ids` is the JSON list of the ids, also when it is empty.
  - `resolveFilter` splits the names by `labelKey(name) === UNCATEGORISED`, finds the others with `findCategory` and throws `not_found` "No such entry in filter.categories." with `details: { field: 'filter.categories', value: <name as sent> }` for the first that is missing. `merchants` and `tags` keep refusing every name with the same form.
  - `list_transactions` hashes `{ filter: comparedFilter(filter), ids, order }` for the cursor and passes the filter itself to `resolveFilter`.
  - The description of the field `categories` in `FILTER_SCHEMA` now says: category names of `manage_categories`, in any case, and `uncategorised` for transactions without one.

- [ ] **Step 4: Show the name on the row**

`listTransactions` adds `CATEGORY_JOIN` and selects `g.name AS category`; `toRow` answers `category: row.category` in place of `null`. The description of the tool says what `category` is.

- [ ] **Step 5: See them pass**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server`
Expected: every test passes, `legacy-categories.test.ts` included.

- [ ] **Step 6: Commit**

```bash
git add packages/bank-mcp packages/server openspec/changes/keep-categories-per-owner
git commit -m "feat(bank-mcp): show and filter transactions by category" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 3.1: Smoke test on a legacy data root

**Files:**
- Test: `tests/smoke/mock-line-smoke.test.ts`

The legacy rows go into `cache/messages.db`, the combined database of a release before the split; the first start migrates them into `bank/bank.db`.

- [ ] **Step 1: Extend the scenario "ledger_status stores each bank message once"**

```diff
diff --git a/tests/smoke/mock-line-smoke.test.ts b/tests/smoke/mock-line-smoke.test.ts
index d909933..bd92b9a 100644
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -265,2 +265,9 @@ describe.sequential('mock-backed LINE smoke', () => {
       const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
+      // Categories of a release before the ledger, which the first start copies into bank/bank.db.
+      const legacyRows = [{ id: 3, name: 'Food', pattern: 'Cafe' }, { id: 7, name: 'Rent', pattern: 'Landlord' }];
+      fs.mkdirSync(path.join(dataRoot, 'cache'), { recursive: true });
+      const legacy = new Database(path.join(dataRoot, 'cache', 'messages.db'));
+      legacy.exec('CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, pattern TEXT NOT NULL)');
+      for (const row of legacyRows) legacy.prepare('INSERT INTO categories VALUES (@id, @name, @pattern)').run(row);
+      legacy.close();
       app = await startApplication({
@@ -331,2 +338,20 @@ describe.sequential('mock-backed LINE smoke', () => {
 
+      // The new manage_categories: its own arguments, none of the legacy rows.
+      const tool = (await client.listTools()).tools.find(({ name }) => name === 'manage_categories');
+      expect(Object.keys(tool?.inputSchema.properties ?? {}).sort())
+        .toEqual(['action', 'cursor', 'expected_revision', 'idempotency_key', 'limit', 'name', 'new_name']);
+      const categories = async (args: Record<string, unknown>): Promise<unknown> =>
+        (await client.callTool({ name: 'manage_categories', arguments: args })).structuredContent;
+      expect(await categories({ action: 'list_categories' })).toMatchObject({
+        categories: [{ name: 'internal transfer', built_in: true }], next_cursor: null,
+      });
+      expect(await categories({ action: 'add_category', name: 'Food' })).toMatchObject({ category: { name: 'Food', built_in: false } });
+      expect(await categories({ action: 'delete_category', name: 'Food' })).toEqual({ deleted: 'Food' });
+      const db = new Database(bankDb, { readonly: true });
+      try {
+        expect(db.prepare('SELECT * FROM categories ORDER BY id').all()).toEqual(legacyRows);
+      } finally {
+        db.close();
+      }
+
       const finalReport = await mock.report();
```

- [ ] **Step 2: Run it**

Run: `pnpm run build && pnpm exec vitest run tests/smoke/mock-line-smoke.test.ts`
Expected: 7 tests pass. The behaviour exists since 1.2, so the test passes at once; to see that it can fail, change one expected legacy row and run it again, then undo that.

- [ ] **Step 3: Commit**

```bash
git add tests/smoke openspec/changes/keep-categories-per-owner
git commit -m "test: list new categories beside legacy ones on the compiled server" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 3.2: Documentation

**Files:** `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `packages/line-mcp/docs/guide/overview.md`, `packages/bank-mcp/docs/guide/tools/list_transactions.md`, `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, `openspec/specs/expense-ledger/spec.md` (Purpose only)

- [ ] **Step 1: Numbers.** Ten tools become eleven, five bank tools six, eleven resources or guides of the composed server twelve, in `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md` and the comments of `Dockerfile`, `docker-compose.yml` and `ci.yml`. The standalone server keeps its five. Two places are easy to miss: "composed = ten" in `docs/ARCHITECTURE.md`, and "five messenger + five / bank/ledger" over two lines of `docker-compose.yml`.
- [ ] **Step 2: Overview guides** of `bank-mcp` and `server`: a row "Keep categories" in the workflow table (`list_categories`, then `add_category`, then `list_transactions` with `categories` in `filter`), `manage_categories` in the note that the ledger is per account, a note that categories have no id, that "internal transfer" is built in and `uncategorised` reserved, and the link to the guide. The overview of `line-mcp` names the tool among those it does not have.
- [ ] **Step 3: Guide of `list_transactions`:** the row of `categories` starts with "Category names of `manage_categories`, in any case"; `categories` leaves the row of the names that cannot exist yet; `category` on a row is the name, `null` without one.
- [ ] **Step 4: `README.md`:** the tool in the table and in the ledger walkthrough; the note on removed tools says that `manage_categories` is a new tool under the old name, that the two others are gone, and that legacy categories stay in `bank/bank.db`, unread.
- [ ] **Step 5: `docs/ARCHITECTURE.md`:** `manage_categories` in the list of tools, `tools/actions.ts`, `planListPage` in the note on paging, a paragraph on categories in the ledger (table, step 8, `category_id`, `labelKey` as trim, lower case and NFC, the built-in row from step 8 and `addSource`, names resolved once, `comparedFilter` for the cursor), `ledger_categories` among the tables with an owner, the guide's URI, and the smoke scenario.
- [ ] **Step 6: Purpose** of `openspec/specs/expense-ledger/spec.md`: add "the owner's categories," after "the accounts of a chat with the cards under them,". The deltas do not carry a Purpose, so it is edited here.
- [ ] **Step 7: Check** with the Verify command of task 3.2 in `tasks.md`; it must pass.
- [ ] **Step 8: Commit**

```bash
git add README.md AGENTS.md Dockerfile docker-compose.yml .github/workflows/ci.yml docs packages/*/docs openspec/specs/expense-ledger/spec.md openspec/changes/keep-categories-per-owner
git commit -m "docs: describe categories per owner" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

---

## Task 3.3: Gate

- [ ] **Step 1:** Commit everything; `git status --short` prints nothing.
- [ ] **Step 2:** Run `./verify task-end` (timeout at least 320 s). Expected: it ends with a pass.
- [ ] **Step 3:** Run `pnpm run verify:all`, in the background when the shell limits the time: it builds both images. Expected: the Docker smoke finds the eleven tools in the composed image and five in the standalone one, and the pack check passes.
- [ ] **Step 4:** Record in `handoff.md` the results, the size from `git diff --stat origin/main...HEAD`, and the changed existing assertions, which the pull request reports: `manage_categories` as an unknown tool (`composition.test.ts`, `smoke-helpers.ts`), the numbers and lists of tools and resources, and the step lists of `ledger-store.test.ts`. Commit it as `docs(openspec): record the gate`.
- [ ] **Step 5:** Run `./verify task-end` again on that commit before any push for the pull request: the gate counts for the committed head only.
