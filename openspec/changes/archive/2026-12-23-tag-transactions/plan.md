Planning: detailed

# Tag Transactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The owner keeps tags in `manage_categories`, puts them on transactions by id or on everything one filter matches with `classify_transactions`, and sees and filters them in `list_transactions`.

**Architecture:** Tags are rows of `ledger_tags`, linked to transactions by `ledger_transaction_tags` (schema step 11). `LedgerStore.classify` plans the answers and every entry of `tags` on the state before the call and only then writes, in one database transaction. A filter becomes transaction ids through `resolveFilter` and `matching`, the functions of the list, so the two sets cannot differ.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (request, order, refusals, store), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Schema step 11 is added at the end of `LEDGER_SCHEMA_STEPS`; steps 1 to 10 are not edited. Table names start with `ledger_`, and every row has its owner.
- Tags change no state, category, merchant, mark, trace entry, change log entry or total.
- A refusal of any part of a call refuses the whole call, and nothing is stored.
- A transaction carries at most 20 tags (`TAGS_MAX`), counted after the whole call. No other count limit, so `optionalTexts` (100 entries) is not used for the lists of an entry.
- Another owner's tag or transaction is answered exactly like an unknown one: `not_found`. An unknown tag is never created.
- Every argument rule is checked in the handler and answered with `invalid_argument`; the JSON Schema is for `tools/list` only.
- No SQL statement of the ledger holds the word `categories` alone (`packages/server/src/legacy-categories.test.ts`).
- `contracts.test.ts`: entries are added, nothing is removed.
- `acknowledge`, `corrections` and `duplicates` stay refused arguments.
- Legacy names in repository text: `get_transactions` and `summarize_transactions` stay out of every guide and tool description.
- Commit messages are Conventional Commits, lines of at most 100 characters, no apostrophe in the subject, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test below:

1. A filter that matches more than one page of the list, beside the transactions of another owner: all matches are tagged and no other (1.2, "tags exactly what the list returns for a filter, over all its pages, and a second call changes nothing").
2. An answer or an earlier entry of the same call changes what a filter would match: the filter sees the state before the call (1.2, "matches the filters on the state before the call and applies the entries in their order").
3. A bad entry after a good one and beside answers: every table is as before (1.2, "stores nothing of a call with answers when one entry of tags is bad").
4. A transaction with 20 tags gets one and loses one in the same call: allowed, because the limit counts the result (1.2, "refuses more tags on a transaction than it can carry, counted after the whole call").
5. Tag names in another case or order beside a cursor, or repeated in an entry: the page is accepted, and the name counts once (1.2, "filters by any of the named tags, shows a new name, and keeps a tag that is in use" and "puts several tags on transactions of every state and takes them off, and changes nothing else").

## Dependencies and intermediate states

1.1 → 1.2 → 2.1 → 2.2 → 2.3. The code and tests below ran in a throwaway prototype on `a7d3cc7`, the base of this branch, and the diffs come from it. The Verify commands of 1.1 and 1.2 passed after each of them, and the tests of both steps failed before their code as stated. With all of it, lint, build and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke/mock-line-smoke.test.ts` passed.

- After 1.1 the owner can keep tags, but put them on nothing: the filter still answers every tag with `not_found`, and the description of `manage_categories` already names `classify_transactions`.
- After 1.2 the behaviour is complete; the guides follow in 2.2.
- After 2.1 the composed and the compiled server are covered.
- Each state can be merged.

The task names three tests that can fail on a busy machine: two in `tests/smoke/process-harness.test.ts`, and "refuses a cursor of another list, filter or order" in `list-transactions.test.ts`. Run such a file alone before looking for a cause in the change, and do not weaken it.

The diffs show existing files with one line of context, those of documents with none; line numbers are those of `a7d3cc7` plus the tasks before. A hunk that no longer fits is applied by its meaning.

---

## Task 1.1: The tags of an owner

**Files:**
- Create: `packages/bank-mcp/src/ledger/tags.ts`
- Modify: `schema.ts` and `ledger-store.ts` in `packages/bank-mcp/src/ledger/`, `manage-categories.ts` and `paging.ts` in `packages/bank-mcp/src/tools/`
- Test: `packages/bank-mcp/src/contracts.test.ts`, `packages/bank-mcp/src/ledger/ledger-store.test.ts`, `packages/bank-mcp/src/tools/ledger-tools.test.ts`

**Interfaces**

- Consumes: `LedgerStore.write`, `requireSettings` and `checkExpectedRevision`; `labelKey` and `parseText`; `parseNewName` of `manage-categories.ts`, which refuses `uncategorised`; `planListPage`.
- Produces: `TAGS_MAX = 20`, `LedgerTag`, `TagRow`, `TAG_ROWS`, `toTag(row: TagRow): LedgerTag`; `LedgerStore.addTag(owner, name, keys)`, `renameTag(owner, name, newName, keys)`, `deleteTag(owner, name, keys)`, `tagPage(owner, limit, after?)` and the private `findTag(owner, name): TagRow | undefined`.

- [ ] **Step 1: Write the tests**

Changed expectations: the step lists end at 11, and the lists of `contracts.test.ts` gain the actions, the list, the writes and the two tables.

```diff
diff --git a/packages/bank-mcp/src/contracts.test.ts b/packages/bank-mcp/src/contracts.test.ts
index 1b158b9..a6fca9b 100644
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -253,4 +253,4 @@ describe('contract: Tool envelope', () => {
       reads: [],
-      lists: ['list_categories'],
-      writes: ['add_category', 'rename_category', 'delete_category'],
+      lists: ['list_categories', 'list_tags'],
+      writes: ['add_category', 'rename_category', 'delete_category', 'add_tag', 'rename_tag', 'delete_tag'],
     },
@@ -289,2 +289,3 @@ describe('contract: Tool envelope', () => {
     }
+    for (const name of ['Trip', 'AI']) await ok('manage_categories', { action: 'add_tag', name });
     const effect = { chatMid: BANK, action: 'upsert', template: { ...PAY, amount_sign: 'credit', pattern: PAY.pattern.replace('PAY ', 'PAY -') } };
@@ -299,2 +300,3 @@ describe('contract: Tool envelope', () => {
       ['manage_categories', { action: 'list_categories' }, (body) => body, 'categories'],
+      ['manage_categories', { action: 'list_tags' }, (body) => body, 'tags'],
       ['manage_merchants', { action: 'list_merchants' }, (body) => body, 'merchants'],
@@ -352,2 +354,5 @@ describe('contract: Tool envelope', () => {
       { action: 'delete_category', name: 'Meals' },
+      { action: 'add_tag', name: 'Trip' },
+      { action: 'rename_tag', name: 'Trip', new_name: 'Japan' },
+      { action: 'delete_tag', name: 'Japan' },
     ];
@@ -464,2 +469,4 @@ describe('contract: Ledger data model', () => {
     ledger_merchant_categories: ['merchant_id', 'category_id'],
+    ledger_tags: ['name', 'revision'],
+    ledger_transaction_tags: ['transaction_id', 'tag_id'],
     ledger_transactions: [
diff --git a/packages/bank-mcp/src/ledger/ledger-store.test.ts b/packages/bank-mcp/src/ledger/ledger-store.test.ts
index e686bc1..59e2f1d 100644
--- a/packages/bank-mcp/src/ledger/ledger-store.test.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.test.ts
@@ -35,3 +35,3 @@ describe('LedgerStore lifecycle', () => {
           'ledger_merchant_patterns', 'ledger_merchants', 'ledger_messages', 'ledger_owners',
-          'ledger_schema_steps', 'ledger_sources', 'ledger_transactions',
+          'ledger_schema_steps', 'ledger_sources', 'ledger_tags', 'ledger_transaction_tags', 'ledger_transactions',
         ]),
@@ -40,3 +40,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }]);
       } finally {
@@ -94,3 +94,3 @@ describe('LedgerStore lifecycle', () => {
         ]);
-        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }]);
+        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }]);
       } finally {
@@ -129,3 +129,3 @@ describe('LedgerStore lifecycle', () => {
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }, { step: 5 }, { step: 6 }, { step: 7 }, { step: 8 }, { step: 9 }, { step: 10 }, { step: 11 }]);
       } finally {
@@ -182,3 +182,3 @@ describe('LedgerStore lifecycle', () => {
       const applied = applySchemaSteps(db, undefined, 1500);
-      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
+      expect(applied).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
       const [[owner], [source]] = before as object[][];
@@ -198,2 +198,3 @@ describe('LedgerStore lifecycle', () => {
         { step: 10, applied_at: 1500 },
+        { step: 11, applied_at: 1500 },
       ]);
@@ -205,3 +206,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 5 to 10 and values what is in the base currency', () => {
+  it('adds steps 5 to 11 and values what is in the base currency', () => {
     const db = new Database(':memory:');
@@ -219,3 +220,3 @@ describe('LedgerStore lifecycle', () => {
       const [thb, usd] = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8, 9, 10]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([5, 6, 7, 8, 9, 10, 11]);
       const added = { fx_rate: null, balance_mismatch: 0, balance: null, balance_currency: null, merchant_id: null };
@@ -228,3 +229,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 3 to 10 to a ledger that has messages', () => {
+  it('adds steps 3 to 11 to a ledger that has messages', () => {
     const db = new Database(':memory:');
@@ -240,3 +241,3 @@ describe('LedgerStore lifecycle', () => {
       const [before] = db.prepare('SELECT * FROM ledger_messages').all() as object[];
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11]);
       expect(db.prepare('SELECT * FROM ledger_messages').all())
@@ -248,3 +249,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 4 to 10 to a ledger at step 3 and keeps its rows', () => {
+  it('adds steps 4 to 11 to a ledger at step 3 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -261,3 +262,3 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8, 9, 10]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
       const [[source], [transaction]] = before as object[][];
@@ -270,3 +271,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 7 to 10 and marks the messages whose last read found no template', () => {
+  it('adds steps 7 to 11 and marks the messages whose last read found no template', () => {
     const db = new Database(':memory:');
@@ -293,3 +294,3 @@ describe('LedgerStore lifecycle', () => {
       add('read-again', 'new', 'unreadable', 'revised');
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8, 9, 10]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([7, 8, 9, 10, 11]);
       expect(db.prepare('SELECT message_id, unreadable, reread_due FROM ledger_messages ORDER BY id').all()).toEqual([
@@ -304,3 +305,3 @@ describe('LedgerStore lifecycle', () => {
 
-  it('adds steps 6 to 10 to a ledger at step 5 and keeps its rows', () => {
+  it('adds steps 6 to 11 to a ledger at step 5 and keeps its rows', () => {
     const db = new Database(':memory:');
@@ -317,3 +318,3 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8, 9, 10]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([6, 7, 8, 9, 10, 11]);
       const [[source], transactions] = before as object[][];
@@ -360,3 +361,3 @@ describe('LedgerStore lifecycle', () => {
 describe('LedgerStore classification step', () => {
-  it('adds steps 9 and 10 to a ledger at step 8: revision 1 for each owner, an empty trace and unchanged rows', () => {
+  it('adds steps 9 to 11 to a ledger at step 8: revision 1 for each owner, an empty trace and unchanged rows', () => {
     const db = new Database(':memory:');
@@ -376,3 +377,3 @@ describe('LedgerStore classification step', () => {
       const [owners, categories, sources, transactions] = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([9, 10]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([9, 10, 11]);
       expect(rows()).toEqual([
@@ -387,3 +388,3 @@ describe('LedgerStore classification step', () => {
 
-  it('adds step 10 to a ledger at step 9: no merchant, and the answers and the trace unchanged', () => {
+  it('adds steps 10 and 11 to a ledger at step 9: no merchant, and the answers and the trace unchanged', () => {
     const db = new Database(':memory:');
@@ -406,3 +407,3 @@ describe('LedgerStore classification step', () => {
       const before = rows();
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([10]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([10, 11]);
       const transactions = before.pop()!.map((row) => ({ ...row, merchant_id: null }));
@@ -414,2 +415,30 @@ describe('LedgerStore classification step', () => {
   });
+
+  it('adds step 11 to a ledger at step 10: no tag, and every row unchanged', () => {
+    const db = new Database(':memory:');
+    try {
+      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 10), 1000);
+      db.exec(`
+        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
+        INSERT INTO ledger_merchants (owner, name, name_key, revision, created_at, updated_at) VALUES ('u-alice', 'Shop', 'shop', 1, 5, 5);
+        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
+          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
+        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, refunded, merchant_id)
+          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked', 1, 1),
+                 ('t2', 'u-alice', 1, 2, 6, 100, 'THB', 'out', '2026-01-02', 'suggested', 0, 1);
+        INSERT INTO ledger_classification_trace (owner, transaction_id, set_by, at, state, merchant, reversal, refunded)
+          VALUES ('u-alice', 't1', 'owner', 7, 'checked', 'Shop', 0, 1);
+      `);
+      const rows = (): unknown[] => ['ledger_owners', 'ledger_merchants', 'ledger_sources', 'ledger_transactions', 'ledger_classification_trace']
+        .map((table) => db.prepare(`SELECT * FROM ${table}`).all());
+      const before = rows();
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([11]);
+      expect(rows()).toEqual(before);
+      for (const table of ['ledger_tags', 'ledger_transaction_tags']) {
+        expect(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), table).toBe(0);
+      }
+    } finally {
+      db.close();
+    }
+  });
 });
diff --git a/packages/bank-mcp/src/tools/ledger-tools.test.ts b/packages/bank-mcp/src/tools/ledger-tools.test.ts
index 42d9b2c..868d95b 100644
--- a/packages/bank-mcp/src/tools/ledger-tools.test.ts
+++ b/packages/bank-mcp/src/tools/ledger-tools.test.ts
@@ -35,2 +35,4 @@ interface ToolBody {
   category?: Record<string, unknown>;
+  tag?: Record<string, unknown>;
+  tags?: Array<Record<string, unknown>>;
   categories?: Array<Record<string, unknown>>;
@@ -713,2 +715,90 @@ describe('manage_categories', () => {
 
+describe('manage_categories tags', () => {
+  const manage = async (args: Record<string, unknown>): Promise<ToolBody> => body(await call(args, 'manage_categories'));
+  const list = async (): Promise<unknown[]> => ((await manage({ action: 'list_tags' })).tags ?? []).map(({ name, revision }) => [name, revision]);
+
+  it('adds, renames and deletes, apart from the categories', async () => {
+    await setupLedger('u-alice');
+    expect(await manage({ action: 'list_tags' })).toEqual({ tags: [], next_cursor: null });
+    expect(await manage({ action: 'add_tag', name: ' Trip ' }))
+      .toEqual({ tag: { name: 'Trip', revision: 1, created_at: currentNow, updated_at: currentNow } });
+    expect((await manage({ action: 'add_tag', name: 'TRIP' })).error).toMatchObject({ code: 'conflict', details: { tag: { name: 'Trip' } } });
+    // A category may have the name of a tag.
+    expect((await manage({ action: 'add_category', name: 'Trip' })).error).toBeUndefined();
+    await manage({ action: 'add_tag', name: 'AI' });
+    for (const args of [{ action: 'add_tag', name: 'Uncategorised' }, { action: 'rename_tag', name: 'AI', new_name: 'uncategorised' }]) {
+      expect((await manage(args)).error, args.action).toMatchObject({ code: 'invalid_argument' });
+    }
+    expect((await manage({ action: 'rename_tag', name: 'ai', new_name: 'trip' })).error?.code).toBe('conflict');
+    expect((await manage({ action: 'rename_tag', name: 'trip', new_name: 'TRIP' })).tag).toMatchObject({ name: 'TRIP', revision: 2 });
+    expect((await manage({ action: 'rename_tag', name: 'trip', new_name: 'TRIP' })).tag).toMatchObject({ revision: 2 });
+    expect(await list()).toEqual([['TRIP', 2], ['AI', 1]]);
+    expect(await manage({ action: 'delete_tag', name: 'trip' })).toEqual({ deleted: 'TRIP' });
+    expect((await manage({ action: 'delete_tag', name: 'trip' })).error).toMatchObject({ code: 'not_found', details: { field: 'name', value: 'trip' } });
+    expect(await list()).toEqual([['AI', 1]]);
+  });
+
+  it('applies a repeated write once and refuses a stale expected_revision', async () => {
+    await setupLedger('u-alice');
+    for (const args of [
+      { action: 'add_tag', name: 'Trip', idempotency_key: 'a', expected_revision: 1 },
+      { action: 'rename_tag', name: 'Trip', new_name: 'Japan', idempotency_key: 'b', expected_revision: 1 },
+      { action: 'delete_tag', name: 'Japan', idempotency_key: 'c', expected_revision: 2 },
+    ]) {
+      expect((await manage({ ...args, idempotency_key: undefined, expected_revision: 9 })).error, args.action)
+        .toMatchObject({ code: 'conflict', details: { current_revision: args.expected_revision } });
+      const answer = await manage(args);
+      expect(answer.error, args.action).toBeUndefined();
+      expect(await manage(args), args.action).toEqual(answer);
+    }
+    expect(await list()).toEqual([]);
+  });
+
+  it('keeps the tags of two owners apart', async () => {
+    await setupLedger('u-alice');
+    await manage({ action: 'add_tag', name: 'Trip' });
+    await setupLedger('u-bob');
+    expect(await list()).toEqual([]);
+    for (const args of [{ action: 'rename_tag', new_name: 'Mine' }, { action: 'delete_tag' }]) {
+      const theirs = (await manage({ ...args, name: 'Trip' })).error;
+      const nobodys = (await manage({ ...args, name: 'None' })).error;
+      expect(theirs?.code).toBe('not_found');
+      expect({ ...theirs, details: null }).toEqual({ ...nobodys, details: null });
+    }
+    await manage({ action: 'add_tag', name: 'trip' });
+    asOwner('u-alice');
+    expect(await list()).toEqual([['Trip', 1]]);
+  });
+
+  it('pages in the order added and refuses a cursor of the categories', async () => {
+    await setupLedger('u-alice');
+    const added = Array.from({ length: 51 }, (_, index) => `n${index}`);
+    for (const name of added) await manage({ action: 'add_tag', name });
+    const first = await manage({ action: 'list_tags' });
+    await manage({ action: 'add_tag', name: 'late' });
+    await manage({ action: 'delete_tag', name: 'n3' });
+    const second = await manage({ action: 'list_tags', cursor: first.next_cursor });
+    expect(first.tags).toHaveLength(50);
+    expect([...first.tags!, ...second.tags!].map(({ name }) => name)).toEqual([...added, 'late']);
+    expect(second.next_cursor).toBeNull();
+    expect((await manage({ action: 'list_categories', cursor: first.next_cursor })).error)
+      .toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
+  });
+
+  it('checks every argument first, then asks for the setup', async () => {
+    asOwner('u-fresh');
+    for (const [field, args] of [
+      ['name', { action: 'add_tag' }], ['name', { action: 'add_tag', name: 'x'.repeat(201) }], ['new_name', { action: 'add_tag', name: 'a', new_name: 'b' }],
+      ['new_name', { action: 'rename_tag', name: 'a' }], ['name', { action: 'delete_tag' }], ['name', { action: 'list_tags', name: 'a' }],
+    ] as const) {
+      expect((await manage(args)).error, JSON.stringify(args)).toMatchObject({ code: 'invalid_argument', details: { field } });
+    }
+    for (const args of [
+      { action: 'add_tag', name: 'a' }, { action: 'list_tags' }, { action: 'rename_tag', name: 'a', new_name: 'b' }, { action: 'delete_tag', name: 'a' },
+    ]) {
+      expect((await manage(args)).error?.code, args.action).toBe('setup_required');
+    }
+  });
+});
+
 describe('request_range', () => {
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/contracts.test.ts packages/bank-mcp/src/ledger/ledger-store.test.ts packages/bank-mcp/src/tools/ledger-tools.test.ts`

Expected: FAIL in the step lists, because the last step is 10, in the lists of the contracts, and in the `describe` "manage_categories tags", because the actions are `invalid_argument`.

- [ ] **Step 3: Write the code**

```diff
diff --git a/packages/bank-mcp/src/ledger/ledger-store.ts b/packages/bank-mcp/src/ledger/ledger-store.ts
index cf7f523..4aeee78 100644
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -27,2 +27,3 @@ import type { RateAnswer, RateKey } from './rates';
 import type { SourceError, SourceRef } from './source-port';
+import { TAG_ROWS, toTag, type LedgerTag, type TagRow } from './tags';
 import { defaultReviewFrom, labelKey, normalizeTimezone } from './validation';
@@ -810,2 +811,72 @@ export class LedgerStore {
 
+  addTag(owner: string, name: string, keys: WriteKeys): { tag: LedgerTag } {
+    return this.write(owner, keys, () => {
+      this.checkExpectedRevision(keys.expectedRevision, this.requireSettings(owner).revision);
+      this.requireFreeTagName(owner, name);
+      const now = this.now();
+      this.database.prepare(`
+        INSERT INTO ledger_tags (owner, name, name_key, revision, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)
+      `).run(owner, name, labelKey(name), now, now);
+      return { tag: toTag(this.findTag(owner, name)!) };
+    });
+  }
+
+  renameTag(owner: string, name: string, newName: string, keys: WriteKeys): { tag: LedgerTag } {
+    return this.write(owner, keys, () => {
+      const current = this.requireTag(owner, name, keys);
+      if (newName === current.name) return { tag: toTag(current) };
+      this.requireFreeTagName(owner, newName, current.id);
+      this.database.prepare(`
+        UPDATE ledger_tags SET name = ?, name_key = ?, revision = revision + 1, updated_at = ? WHERE id = ?
+      `).run(newName, labelKey(newName), this.now(), current.id);
+      return { tag: toTag(this.findTag(owner, newName)!) };
+    });
+  }
+
+  /** Deletes a tag that no transaction carries. Returns its name as the owner wrote it. */
+  deleteTag(owner: string, name: string, keys: WriteKeys): { deleted: string } {
+    return this.write(owner, keys, () => {
+      const current = this.requireTag(owner, name, keys);
+      const transactions = this.database.prepare('SELECT COUNT(*) FROM ledger_transaction_tags WHERE tag_id = ?')
+        .pluck().get(current.id) as number;
+      if (transactions > 0) {
+        throw new LedgerError('conflict', 'This tag is in use and cannot be deleted. It can be renamed, or taken off its transactions first.', {
+          details: { uses: { transactions } },
+        });
+      }
+      this.database.prepare('DELETE FROM ledger_tags WHERE id = ?').run(current.id);
+      return { deleted: current.name };
+    });
+  }
+
+  /** One page of the owner's tags, in the order they were added. */
+  tagPage(owner: string, limit: number, after = 0): { tags: LedgerTag[]; last: number | null } {
+    this.requireSettings(owner);
+    const found = this.database.prepare(`${TAG_ROWS} WHERE owner = ? AND id > ? ORDER BY id LIMIT ?`)
+      .all(owner, after, limit + 1) as TagRow[];
+    const rows = found.slice(0, limit);
+    return { tags: rows.map(toTag), last: found.length > limit ? rows[rows.length - 1].id : null };
+  }
+
+  private findTag(owner: string, name: string): TagRow | undefined {
+    return this.database.prepare(`${TAG_ROWS} WHERE owner = ? AND name_key = ?`).get(owner, labelKey(name)) as TagRow | undefined;
+  }
+
+  /** The tag a rename or deletion is for. */
+  private requireTag(owner: string, name: string, keys: WriteKeys): TagRow {
+    this.requireSettings(owner);
+    const row = this.findTag(owner, name);
+    if (!row) throw new LedgerError('not_found', 'No such tag.', { details: { field: 'name', value: name } });
+    this.checkExpectedRevision(keys.expectedRevision, row.revision);
+    return row;
+  }
+
+  /** `except` is the tag being renamed, which may change the case of its own name. */
+  private requireFreeTagName(owner: string, name: string, except?: number): void {
+    const taken = this.findTag(owner, name);
+    if (taken && taken.id !== except) {
+      throw new LedgerError('conflict', 'A tag with this name already exists.', { details: { tag: toTag(taken) } });
+    }
+  }
+
   /** Adds a merchant and applies it to every open transaction of the owner. */
diff --git a/packages/bank-mcp/src/ledger/schema.ts b/packages/bank-mcp/src/ledger/schema.ts
index 249bc55..244a3b8 100644
--- a/packages/bank-mcp/src/ledger/schema.ts
+++ b/packages/bank-mcp/src/ledger/schema.ts
@@ -308,2 +308,27 @@ export const LEDGER_SCHEMA_STEPS: readonly SchemaStep[] = [
   },
+  {
+    // Step 11: the owner's tags and the transactions that carry them. A tag is
+    // no part of the classification, so the trace does not know it.
+    step: 11,
+    sql: `
+      CREATE TABLE ledger_tags (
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
+      CREATE TABLE ledger_transaction_tags (
+        owner TEXT NOT NULL,
+        transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
+        tag_id INTEGER NOT NULL REFERENCES ledger_tags(id),
+        PRIMARY KEY (transaction_id, tag_id)
+      ) WITHOUT ROWID;
+      CREATE INDEX ledger_transaction_tags_tag ON ledger_transaction_tags (tag_id);
+    `,
+  },
 ];
diff --git a/packages/bank-mcp/src/ledger/tags.ts b/packages/bank-mcp/src/ledger/tags.ts
new file mode 100644
index 0000000..46307fb
--- /dev/null
+++ b/packages/bank-mcp/src/ledger/tags.ts
@@ -0,0 +1,23 @@
+/** Most tags that one transaction can carry. */
+export const TAGS_MAX = 20;
+
+/** A tag as the tools show it. It is named by its name, never by an id. */
+export interface LedgerTag {
+  name: string;
+  revision: number;
+  created_at: number;
+  updated_at: number;
+}
+
+export interface TagRow extends LedgerTag {
+  /** What `tag_id` of a tagged transaction holds, and the order in which the owner added them. */
+  id: number;
+}
+
+export const TAG_ROWS = `
+  SELECT id, name, revision, created_at, updated_at
+  FROM ledger_tags`;
+
+export function toTag({ id: _id, ...tag }: TagRow): LedgerTag {
+  return tag;
+}
diff --git a/packages/bank-mcp/src/tools/manage-categories.ts b/packages/bank-mcp/src/tools/manage-categories.ts
index 64a3bc0..888ee4b 100644
--- a/packages/bank-mcp/src/tools/manage-categories.ts
+++ b/packages/bank-mcp/src/tools/manage-categories.ts
@@ -7,2 +7,3 @@ import type { WriteKeys } from '../ledger/ledger-store';
 import { requestHash } from '../ledger/request-hash';
+import { TAGS_MAX } from '../ledger/tags';
 import { labelKey, optionalIdempotencyKey, optionalRevision, parseText } from '../ledger/validation';
@@ -14,3 +15,5 @@ import { PAGING_FIELDS, planListPage } from './paging';
 const TOOL = 'manage_categories';
-const ACTIONS = ['add_category', 'list_categories', 'rename_category', 'delete_category'] as const;
+const ACTIONS = [
+  'add_category', 'list_categories', 'rename_category', 'delete_category', 'add_tag', 'list_tags', 'rename_tag', 'delete_tag',
+] as const;
 type Action = (typeof ACTIONS)[number];
@@ -25,2 +28,6 @@ const ALLOWED_FIELDS: Record<Action, readonly string[]> = {
   delete_category: ['name', ...WRITE_KEYS],
+  add_tag: ['name', ...WRITE_KEYS],
+  list_tags: ['limit', 'cursor'],
+  rename_tag: ['name', 'new_name', ...WRITE_KEYS],
+  delete_tag: ['name', ...WRITE_KEYS],
 };
@@ -28,6 +35,7 @@ const ALLOWED_FIELDS: Record<Action, readonly string[]> = {
 const DESCRIPTION =
-  'Keep the categories of the signed-in owner, by which the transactions of the expense ledger are sorted. ' +
+  'Keep the categories of the signed-in owner, by which the transactions of the expense ledger are sorted, and their tags, free labels such as a trip. ' +
   `\`action\` is required and is one of ${ACTIONS.join(', ')}. ` +
-  'add_category and delete_category need name; rename_category needs name and new_name. ' +
-  'A category is always named by its name, here, in the filter of list_transactions and on its rows. ' +
+  'The add and delete actions need name; the rename actions need name and new_name. ' +
+  `A transaction has at most one category and up to ${TAGS_MAX} tags; classify_transactions puts tags on. ` +
+  'A category or tag is always named by its name, here, in the filter of list_transactions and on its rows. ' +
   'Names are compared without regard to case and returned as the owner wrote them. ' +
@@ -36,4 +44,5 @@ const DESCRIPTION =
   'A rename shows on every transaction of the category at once. A category that a transaction is in or that a merchant has cannot be deleted: conflict, with the numbers of uses. ' +
-  'list_categories comes in pages: follow next_cursor until it is null. ' +
-  'Every write accepts idempotency_key and expected_revision; list_categories does not. ' +
+  'A tag that a transaction carries cannot be deleted either: conflict, with their number. ' +
+  'The lists come in pages: follow next_cursor until it is null. ' +
+  'Every write accepts idempotency_key and expected_revision; the lists do not. ' +
   'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';
@@ -52,7 +61,7 @@ export function registerManageCategories<P extends Principal>(
         action: field(`Required. One of ${ACTIONS.join(', ')}.`, 'string'),
-        name: field('The name of the category, 1-200 characters. On rename_category, its name now.', 'string'),
-        new_name: field('For rename_category: the new name, 1-200 characters.', 'string'),
+        name: field('The name of the category or tag, 1-200 characters. On a rename, its name now.', 'string'),
+        new_name: field('For the rename actions: the new name, 1-200 characters.', 'string'),
         idempotency_key: field('A write key of 1-200 characters. A repeat with the same arguments returns the stored answer.', 'string'),
         expected_revision: field(
-          'Refuse the write with conflict when this does not match the current revision: of the category, or of the owner settings for add_category.',
+          'Refuse the write with conflict when this does not match the current revision: of the category or tag, or of the owner settings for the add actions.',
           'integer',
@@ -101,2 +110,17 @@ function planAction<P extends Principal>(
     }
+    case 'add_tag': {
+      const name = parseNewName(input.name, 'name');
+      return (keys) => deps.ledger.addTag(owner, name, keys);
+    }
+    case 'list_tags':
+      return planListPage(input, 'tags', undefined, (limit, after) => deps.ledger.tagPage(owner, limit, after));
+    case 'rename_tag': {
+      const name = parseText(input.name, 'name');
+      const newName = parseNewName(input.new_name, 'new_name');
+      return (keys) => deps.ledger.renameTag(owner, name, newName, keys);
+    }
+    case 'delete_tag': {
+      const name = parseText(input.name, 'name');
+      return (keys) => deps.ledger.deleteTag(owner, name, keys);
+    }
   }
diff --git a/packages/bank-mcp/src/tools/paging.ts b/packages/bank-mcp/src/tools/paging.ts
index 1a2074c..9378cc4 100644
--- a/packages/bank-mcp/src/tools/paging.ts
+++ b/packages/bank-mcp/src/tools/paging.ts
@@ -37,3 +37,3 @@ export function planListPage<T extends object>(
   input: Record<string, unknown>,
-  list: 'accounts' | 'cards' | 'categories' | 'merchants',
+  list: 'accounts' | 'cards' | 'categories' | 'merchants' | 'tags',
   within: string | undefined,
```

- [ ] **Step 4: Run the Verify command of the task** in `tasks.md`. Expected: PASS, status 0.

- [ ] **Step 5: Commit**

```bash
git add packages/bank-mcp/src openspec/changes/tag-transactions/tasks.md
git commit -m "feat(bank-mcp): keep tags per owner in manage_categories" -m "Co-Authored-By: <the attribution line of the session>"
```

## Task 1.2: Tags on transactions

**Files:**
- Modify: `tags.ts`, `errors.ts`, `answers.ts`, `ledger-store.ts`, `filter.ts` and `filter-sql.ts` in `packages/bank-mcp/src/ledger/`, `classify-transactions.ts` and `list-transactions.ts` in `packages/bank-mcp/src/tools/`
- Test: `classify-transactions.test.ts` and `list-transactions.test.ts` in `packages/bank-mcp/src/tools/`, `refresh.test.ts` and `merchants.test.ts` in `packages/bank-mcp/src/ledger/`

**Interfaces**

- Consumes: `findTag`, `TAGS_MAX`, `TAG_ROWS` and `toTag` of 1.1; `resolveFilter`, `matching`, `requireTransactions` and `unknownName` of `LedgerStore`; `parseFilter` and `FILTER_SCHEMA`.
- Produces:
  - `atField<T>(place: string, check: () => T): T` in `errors.ts`
  - `TagEntry`, `TagResult { matched, changed }`, `TAGS_SCHEMA`, `parseTagEntries(value: unknown): TagEntry[]` in `tags.ts`
  - `ClassifyRequest { answers?, tags? }` and `ClassifyResult.tags?: TagResult[]` in `answers.ts`
  - `LedgerStore.classify(owner: string, request: ClassifyRequest, keys: WriteKeys): ClassifyResult`
  - `ResolvedFilter.tags: number[] | null`, `LedgerTransaction.tags: string[]`, `TAG_NAMES`, and `filterConditions(filter, categories, merchants, tags, period, timezone)`

- [ ] **Step 1: Write the tests**

Changed expectations: `tags` leaves the refused arguments, the rule this task replaces; the exact row gains `tags: []`; seven calls of `LedgerStore.classify` take the request object and assert what they did.

```diff
diff --git a/packages/bank-mcp/src/ledger/merchants.test.ts b/packages/bank-mcp/src/ledger/merchants.test.ts
index ddeceda..3bae847 100644
--- a/packages/bank-mcp/src/ledger/merchants.test.ts
+++ b/packages/bank-mcp/src/ledger/merchants.test.ts
@@ -169,3 +169,3 @@ describe('LedgerStore merchants', () => {
     // An answer after the rename is traced with the new name.
-    store.classify(ALICE, [{ transaction_id: id, category: 'Food' }], {});
+    store.classify(ALICE, { answers: [{ transaction_id: id, category: 'Food' }] }, {});
     expect(trace(id)).toEqual([...before, { set_by: 'owner', at: now, state: 'checked', merchant: 'GRAB', category: 'Food' }]);
@@ -177,6 +177,6 @@ describe('LedgerStore merchants', () => {
     const ids = ['GRAB_1', 'CAFE', 'BOTH', null].map((code) => pay(code));
-    store.classify(ALICE, [
+    store.classify(ALICE, { answers: [
       { transaction_id: ids[0], refunded: true }, { transaction_id: ids[1], category: 'internal transfer' },
       { transaction_id: ids[2], category: 'Food' }, { transaction_id: ids[3], category: 'Food' },
-    ], {});
+    ] }, {});
     expect(ids.map(row)).toEqual([
diff --git a/packages/bank-mcp/src/ledger/refresh.test.ts b/packages/bank-mcp/src/ledger/refresh.test.ts
index 83a21a8..ff3e935 100644
--- a/packages/bank-mcp/src/ledger/refresh.test.ts
+++ b/packages/bank-mcp/src/ledger/refresh.test.ts
@@ -1254,4 +1254,4 @@ describe('refresh: the answers of the owner', () => {
     const [first, second, open] = transactions().map(({ id }) => id);
-    store.classify(OWNER, [{ transaction_id: first, category: 'Food' }, { transaction_id: second, refunded: true }], {});
-    store.classify(OWNER, [{ transaction_id: first, category: 'internal transfer' }], {});
+    store.classify(OWNER, { answers: [{ transaction_id: first, category: 'Food' }, { transaction_id: second, refunded: true }] }, {});
+    store.classify(OWNER, { answers: [{ transaction_id: first, category: 'internal transfer' }] }, {});
     const checked = (): unknown[] => transactions().filter(({ id }) => id !== open);
@@ -1353,3 +1353,3 @@ describe('refresh: merchants', () => {
     await refresh();
-    store.classify(OWNER, [{ transaction_id: transactions()[0].id, category: 'Taxi' }], {});
+    store.classify(OWNER, { answers: [{ transaction_id: transactions()[0].id, category: 'Taxi' }] }, {});
     const before = [transactions(), trace()];
@@ -1443,3 +1443,3 @@ describe('refresh: reversals', () => {
     const [{ id: first }] = transactions();
-    store.classify(OWNER, [{ transaction_id: first, category: 'Food' }], {});
+    store.classify(OWNER, { answers: [{ transaction_id: first, category: 'Food' }] }, {});
     templates.upsert('c-1', HINTED);
@@ -1448,3 +1448,3 @@ describe('refresh: reversals', () => {
     const second = transactions()[1].id;
-    store.classify(OWNER, [{ transaction_id: second, refunded: true }], {});
+    store.classify(OWNER, { answers: [{ transaction_id: second, refunded: true }] }, {});
     const before = [transactions(), trace(), logged()];
diff --git a/packages/bank-mcp/src/tools/classify-transactions.test.ts b/packages/bank-mcp/src/tools/classify-transactions.test.ts
index bd9f4f5..ea457bf 100644
--- a/packages/bank-mcp/src/tools/classify-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/classify-transactions.test.ts
@@ -55,2 +55,3 @@ const shops = async (filter: Args): Promise<string[]> => (await rows(filter)).ma
 const row = async (shop: string): Promise<Row> => (await rows()).find((entry) => entry.merchant_code === shop)!;
+const addTag = (name: string): Promise<Body> => call('manage_categories', { action: 'add_tag', name });
 const addCategory = (name: string): Promise<Body> => call('manage_categories', { action: 'add_category', name });
@@ -63,2 +64,3 @@ const written = (): unknown[] => [
   database().prepare('SELECT * FROM ledger_changes ORDER BY id').all(),
+  database().prepare('SELECT * FROM ledger_transaction_tags ORDER BY transaction_id, tag_id').all(),
 ];
@@ -240,3 +242,3 @@ describe('classify_transactions refusals', () => {
       for (const answers of [undefined, [], {}, null]) await refused(answers, { code: 'invalid_argument', details: { field: 'answers' } });
-      for (const name of ['tags', 'acknowledge', 'corrections', 'duplicates', 'filter']) {
+      for (const name of ['acknowledge', 'corrections', 'duplicates', 'filter']) {
         await refused(good, { code: 'invalid_argument', details: { field: name } }, { [name]: [] });
@@ -387 +389,222 @@ describe('classify_transactions write keys', () => {
 });
+
+describe('classify_transactions tags', () => {
+  const tag = (tags: unknown, rest: Args = {}): Promise<Body> => call('classify_transactions', { tags, ...rest });
+  const tagsOf = async (filter: Args = {}): Promise<Record<string, unknown>> =>
+    Object.fromEntries((await rows(filter)).map((entry) => [entry.merchant_code, entry.tags]));
+  const refusedTags = async (tags: unknown, error: Args, rest: Args = {}): Promise<void> => {
+    const before = written();
+    expect((await tag(tags, rest)).error, JSON.stringify(tags)).toMatchObject(error);
+    expect(written(), JSON.stringify(tags)).toEqual(before);
+  };
+
+  beforeEach(async () => {
+    for (const name of ['Trip', 'AI']) await addTag(name);
+  });
+
+  it('tags exactly what the list returns for a filter, over all its pages, and a second call changes nothing', async () => {
+    const add = database().prepare(`
+      INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount)
+      VALUES (?, ?, ?, ?, 1, ?, ?, 'out', ?, 'unidentified', 100)`);
+    const source = database().prepare('SELECT id FROM ledger_sources WHERE owner = ?').pluck();
+    for (const subject of [ALICE, BOB]) {
+      for (let index = 0; index < 600; index += 1) {
+        add.run(
+          `${subject}-${index}`, subject, source.get(subject), 100 + index, index * 100, index % 2 ? 'THB' : 'JPY',
+          index % 3 ? '2026-05-20' : '2026-04-20',
+        );
+      }
+    }
+    const listed = async (filter: Args): Promise<string[]> => {
+      const found: string[] = [];
+      let cursor: unknown;
+      do {
+        const page = await call('list_transactions', { filter, limit: 50, ...(cursor ? { cursor } : {}) });
+        found.push(...page.transactions.map(({ id }) => id));
+        cursor = page.next_cursor;
+      } while (cursor);
+      return found.sort();
+    };
+    const filter = { period: 'previous_month', currency: 'JPY', amount_min: '50' };
+    const expected = await listed(filter);
+    expect(expected.length).toBeGreaterThan(150);
+    fetches = 0;
+    const entries = [{ add: ['trip'], filter }];
+    expect(await tag(entries)).toEqual({
+      checked: 0, changed: 0, open: 604, tags: [{ matched: expected.length, changed: expected.length }], classification_revision: 2,
+    });
+    expect(fetches).toBe(0);
+    expect(await listed({ tags: ['Trip'] })).toEqual(expected);
+
+    const before = written();
+    expect(await tag(entries)).toMatchObject({ tags: [{ matched: expected.length, changed: 0 }], classification_revision: 2 });
+    expect(written()).toEqual(before);
+    owner = BOB;
+    await addTag('Trip');
+    expect(await listed({ tags: ['Trip'] })).toEqual([]);
+  });
+
+  it('puts several tags on transactions of every state and takes them off, and changes nothing else', async () => {
+    await addCategory('Travel');
+    await call('manage_merchants', { action: 'add_merchant', name: 'Lunch', patterns: ['lunch'], categories: ['Food'] });
+    await call('manage_merchants', { action: 'add_merchant', name: 'Shoes', patterns: ['shoes'], categories: ['Food', 'Travel'] });
+    await classify([{ transaction_id: ids.taxi, category: 'Travel', refunded: true }]);
+    const before = await rows();
+    expect(before.map(({ state }) => state)).toEqual(['auto', 'unidentified', 'suggested', 'checked']);
+    const stored = written();
+    const all = Object.values(ids);
+
+    // The order of a row is the order in which the owner added the tags.
+    expect(await tag([{ add: ['ai', 'TRIP', 'Ai'], transaction_ids: all }])).toMatchObject({
+      checked: 0, changed: 0, open: 3, tags: [{ matched: 4, changed: 4 }], classification_revision: 3,
+    });
+    expect(await rows()).toEqual(before.map((entry) => ({ ...entry, tags: ['Trip', 'AI'] })));
+    expect(await tag([{ remove: ['Trip'], transaction_ids: [ids.lunch, ids.taxi] }, { remove: ['trip'], transaction_ids: [ids.lunch] }]))
+      .toMatchObject({ tags: [{ matched: 2, changed: 2 }, { matched: 1, changed: 0 }], classification_revision: 4 });
+    expect(await tagsOf()).toEqual({ lunch: ['AI'], 'card-bill': ['Trip', 'AI'], shoes: ['Trip', 'AI'], taxi: ['AI'] });
+    await tag([{ remove: ['Trip', 'AI'], filter: {} }]);
+    expect(await rows()).toEqual(before);
+    // Transactions, trace, settings and change log: only the classification revision rose.
+    const after = written();
+    expect([after[0], after[1], after[3], after[4]]).toEqual([stored[0], stored[1], stored[3], []]);
+  });
+
+  it('matches the filters on the state before the call and applies the entries in their order', async () => {
+    await tag([{ add: ['Trip'], transaction_ids: [ids.lunch] }]);
+    expect(await tag([
+      { add: ['AI'], remove: ['Trip'], filter: { tags: ['Trip'] } },
+      { add: ['Trip'], filter: { needs_review: true } },
+      { remove: ['Trip'], filter: { tags: ['AI'] } },
+      { remove: ['AI'], filter: { tags: ['Trip'] } },
+    ], { answers: [{ transaction_id: ids.taxi, category: 'Food' }] })).toEqual({
+      checked: 1, changed: 0, open: 3, classification_revision: 3,
+      tags: [{ matched: 1, changed: 1 }, { matched: 4, changed: 4 }, { matched: 0, changed: 0 }, { matched: 1, changed: 1 }],
+    });
+    // The answered taxi needed review before the call.
+    expect(await tagsOf()).toEqual({ lunch: ['Trip'], 'card-bill': ['Trip'], shoes: ['Trip'], taxi: ['Trip'] });
+    // Each entry counts what it changed, also when a later one takes it back.
+    const lunch = { transaction_ids: [ids.lunch] };
+    expect(await tag([{ add: ['AI'], ...lunch }, { remove: ['AI'], ...lunch }])).toMatchObject({
+      tags: [{ matched: 1, changed: 1 }, { matched: 1, changed: 1 }], classification_revision: 4,
+    });
+    expect((await row('lunch')).tags).toEqual(['Trip']);
+    // An entry counts only the transactions it changed.
+    await tag([{ add: ['AI'], ...lunch }]);
+    expect(await tag([{ add: ['AI'], transaction_ids: [ids.lunch, ids.shoes, ids.taxi] }]))
+      .toMatchObject({ checked: 0, changed: 0, tags: [{ matched: 3, changed: 2 }] });
+    // A row keeps the order of the tags of the owner, not that in which they were put on.
+    await tag([{ remove: ['Trip'], ...lunch }]);
+    await tag([{ add: ['Trip'], ...lunch }]);
+    expect((await row('lunch')).tags).toEqual(['Trip', 'AI']);
+  });
+
+  it('stores nothing of a call with answers when one entry of tags is bad', async () => {
+    owner = BOB;
+    const [bobs] = await rows();
+    await addTag('Secret');
+    owner = ALICE;
+    const answers = [{ transaction_id: ids.lunch, category: 'Food' }];
+    const good = { add: ['Trip'], transaction_ids: [ids.lunch] };
+    for (const value of ['Secret', 'Nothing']) {
+      await refusedTags([good, { add: ['AI', value], transaction_ids: [ids.taxi] }], {
+        code: 'not_found', message: 'No such tag.', details: { field: 'tags[1].add', value },
+      }, { answers });
+      await refusedTags([good, { remove: [value], filter: {} }], { code: 'not_found', details: { field: 'tags[1].remove', value } }, { answers });
+      await refusedTags([good, { add: ['AI'], filter: { tags: [value] } }], {
+        code: 'not_found', details: { field: 'tags[1].filter.tags', value },
+      }, { answers });
+    }
+    for (const id of [bobs.id, 'nope']) {
+      await refusedTags([good, { add: ['AI'], transaction_ids: [ids.taxi, id] }], { code: 'not_found', details: { transaction_id: id } }, { answers });
+    }
+    const taxi = { transaction_ids: [ids.taxi] };
+    for (const [entry, field] of [
+      [{ add: ['AI'], ...taxi, filter: {} }, 'tags[1]'],
+      [{ add: ['AI'] }, 'tags[1]'],
+      [taxi, 'tags[1]'],
+      ['Trip', 'tags[1]'],
+      [{ add: [], ...taxi }, 'tags[1].add'],
+      [{ add: 'AI', ...taxi }, 'tags[1].add'],
+      [{ add: ['AI', ' '], ...taxi }, 'tags[1].add'],
+      [{ add: ['AI'], remove: ['Trip', 'ai'], ...taxi }, 'tags[1].remove'],
+      [{ add: ['AI'], transaction_ids: [] }, 'tags[1].transaction_ids'],
+      [{ add: ['AI'], transaction_ids: [ids.taxi, ` ${ids.taxi}`] }, 'tags[1].transaction_ids'],
+      [{ add: ['AI'], filter: null }, 'tags[1].filter'],
+      [{ add: ['AI'], filter: { period: 'someday' } }, 'tags[1].filter.period'],
+      [{ add: ['AI'], filter: { shop: 'x' } }, 'tags[1].filter.shop'],
+      [{ add: ['AI'], period: 'today' }, 'tags[1].period'],
+    ] as const) {
+      await refusedTags([good, entry], { code: 'invalid_argument', details: { field } }, { answers });
+    }
+    // And a bad answer stores no tag.
+    await refusedTags([good], { code: 'not_found' }, { answers: [{ transaction_id: 'nope', category: 'Food' }] });
+    expect(await tag([good], { answers })).toMatchObject({ checked: 1, tags: [{ matched: 1, changed: 1 }] });
+  });
+
+  it('checks the arguments before the setup', async () => {
+    owner = 'u-fresh';
+    for (const tags of [[], {}, null, 'Trip']) await refusedTags(tags, { code: 'invalid_argument', details: { field: 'tags' } });
+    await refusedTags(undefined, { code: 'invalid_argument', details: { field: 'answers' } });
+    await refusedTags([{ add: ['Trip'], filter: {} }], { code: 'setup_required' });
+  });
+
+  it('refuses more tags on a transaction than it can carry, counted after the whole call', async () => {
+    const many = Array.from({ length: 21 }, (_value, index) => `t${index}`);
+    for (const name of many) await addTag(name);
+    const taxi = { transaction_ids: [ids.taxi] };
+    await refusedTags([{ add: many, filter: {} }], { code: 'conflict', details: { field: 'tags', limit: 20, transactions: 4 } });
+    await tag([{ add: many.slice(1), ...taxi }]);
+    await refusedTags([{ add: ['t0'], ...taxi }], { code: 'conflict', details: { transactions: 1 } });
+    await tag([{ add: ['t0'], ...taxi }, { remove: ['t20'], ...taxi }]);
+    expect((await row('taxi')).tags).toEqual(many.slice(0, 20));
+  });
+
+  it('applies a repeated call once and compares the classification revision', async () => {
+    const entries = [{ add: ['Trip'], transaction_ids: [ids.lunch] }];
+    const keys = { idempotency_key: 'k1', expected_revision: 1 };
+    const first = await tag(entries, keys);
+    expect(first).toMatchObject({ classification_revision: 2 });
+    await tag([{ remove: ['Trip'], transaction_ids: [ids.lunch] }]);
+    const before = written();
+    expect(await tag(entries, keys)).toEqual(first);
+    expect(written()).toEqual(before);
+    await refusedTags(entries, { code: 'conflict', details: { current_revision: 3 } }, { expected_revision: 2 });
+  });
+
+  it('filters by any of the named tags, shows a new name, and keeps a tag that is in use', async () => {
+    await tag([{ add: ['Trip'], transaction_ids: [ids.lunch, ids.taxi] }, { add: ['AI'], transaction_ids: [ids.taxi, ids.shoes] }]);
+    expect(await shops({ tags: ['trip'] })).toEqual(['lunch', 'taxi']);
+    expect(await shops({ tags: ['Trip', 'AI'] })).toEqual(['lunch', 'shoes', 'taxi']);
+    expect(await shops({ tags: ['Trip', 'AI'], amount_min: '400' })).toEqual(['taxi']);
+    const first = await call('list_transactions', { filter: { tags: ['Trip', 'AI'] }, limit: 1 });
+    const second = await call('list_transactions', { filter: { tags: ['ai', 'TRIP'] }, cursor: first.next_cursor });
+    expect(second.transactions.map(({ merchant_code: shop }) => shop)).toEqual(['shoes', 'taxi']);
+
+    await call('manage_categories', { action: 'rename_tag', name: 'Trip', new_name: 'Japan' });
+    expect(await tagsOf({ tags: ['japan'] })).toEqual({ lunch: ['Japan'], taxi: ['Japan', 'AI'] });
+    expect((await call('list_transactions', {})).classification_revision).toBe(first.classification_revision);
+    expect(await call('manage_categories', { action: 'delete_tag', name: 'Japan' }))
+      .toMatchObject({ error: { code: 'conflict', details: { uses: { transactions: 2 } } } });
+    await tag([{ remove: ['Japan'], filter: { tags: ['Japan'] } }]);
+    expect(await call('manage_categories', { action: 'delete_tag', name: 'Japan' })).toEqual({ deleted: 'Japan' });
+
+    owner = BOB;
+    expect((await call('list_transactions', { filter: { tags: ['Own'] } })).error).toMatchObject({ code: 'not_found' });
+    await addTag('Own');
+    expect(await shops({ tags: ['Own'] })).toEqual([]);
+    for (const value of ['AI', 'Nothing']) {
+      expect((await call('list_transactions', { filter: { tags: ['Own', value] } })).error)
+        .toMatchObject({ code: 'not_found', details: { field: 'filter.tags', value } });
+    }
+  });
+
+  it('shows the shape of an entry in tools/list', async () => {
+    const tool = (await client.listTools()).tools.find(({ name }) => name === 'classify_transactions')!;
+    expect(tool.inputSchema.properties).toMatchObject({
+      tags: { type: 'array', items: { properties: {
+        add: { type: 'array' }, remove: { type: 'array' }, transaction_ids: { type: 'array' },
+        filter: { type: 'object', properties: { period: { type: 'string' }, tags: { type: 'array' } } },
+      } } },
+    });
+  });
+});
diff --git a/packages/bank-mcp/src/tools/list-transactions.test.ts b/packages/bank-mcp/src/tools/list-transactions.test.ts
index bbc7dbd..3d4d75b 100644
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -510,3 +510,3 @@ describe('list_transactions answer', () => {
         direction: 'out', base_amount: '1234.50', rate: null, converted: false, balance_mismatch: false, merchant_code: 'lunch', account_identifier: null, account: null, card: null, state: 'unidentified',
-        merchant: null, category: null, suggested_categories: [], reversal: false, refunded: false,
+        merchant: null, category: null, suggested_categories: [], reversal: false, refunded: false, tags: [],
         needs_review: true, counts_in_totals: true, possible_duplicates: [],
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/classify-transactions.test.ts packages/bank-mcp/src/tools/list-transactions.test.ts packages/bank-mcp/src/ledger/refresh.test.ts packages/bank-mcp/src/ledger/merchants.test.ts`

Expected: FAIL in the `describe` "classify_transactions tags", because `tags` is a refused argument, in the exact row, and in the tests whose `classify` gets the request object.

- [ ] **Step 3: Write the code**

```diff
diff --git a/packages/bank-mcp/src/ledger/answers.ts b/packages/bank-mcp/src/ledger/answers.ts
index dd06e79..aa61309 100644
--- a/packages/bank-mcp/src/ledger/answers.ts
+++ b/packages/bank-mcp/src/ledger/answers.ts
@@ -2,2 +2,3 @@ import { invalidArgument } from './errors';
 import { UNCATEGORISED } from './filter';
+import type { TagEntry, TagResult } from './tags';
 import { labelKey, optionalBoolean, parseText } from './validation';
@@ -12,2 +13,8 @@ export interface Answer {
 
+/** One call of `classify_transactions`, stored whole or not at all. */
+export interface ClassifyRequest {
+  answers?: readonly Answer[];
+  tags?: readonly TagEntry[];
+}
+
 export interface ClassifyResult {
@@ -19,2 +26,4 @@ export interface ClassifyResult {
   open: number;
+  /** One result per entry of `tags`, only when the call has them. */
+  tags?: TagResult[];
   classification_revision: number;
diff --git a/packages/bank-mcp/src/ledger/errors.ts b/packages/bank-mcp/src/ledger/errors.ts
index 6b67895..f98a2d1 100644
--- a/packages/bank-mcp/src/ledger/errors.ts
+++ b/packages/bank-mcp/src/ledger/errors.ts
@@ -46,2 +46,13 @@ export function invalidArgument(field: string, message: string): LedgerError {
 
+/** Runs a check of a part of an argument, and names `place` before the field of its refusal. */
+export function atField<T>(place: string, check: () => T): T {
+  try {
+    return check();
+  } catch (error) {
+    if (!(error instanceof LedgerError) || typeof error.details?.field !== 'string') throw error;
+    const { code, message, action, details } = error;
+    throw new LedgerError(code, `${place}: ${message}`, { action, details: { ...details, field: `${place}.${error.details.field}` } });
+  }
+}
+
 /** A failed fetch as `last_error` and `incomplete` name it. */
diff --git a/packages/bank-mcp/src/ledger/filter-sql.ts b/packages/bank-mcp/src/ledger/filter-sql.ts
index 6bbb180..54c9a2f 100644
--- a/packages/bank-mcp/src/ledger/filter-sql.ts
+++ b/packages/bank-mcp/src/ledger/filter-sql.ts
@@ -41,2 +41,9 @@ export const POSSIBLE_DUPLICATES = `(
 
+/** The names of a transaction's tags, as a JSON list in the order in which the owner added the tags. */
+export const TAG_NAMES = `(
+  SELECT json_group_array(l.name ORDER BY l.id)
+  FROM ledger_transaction_tags x
+  JOIN ledger_tags l ON l.id = x.tag_id
+  WHERE x.transaction_id = t.id)`;
+
 /** The name under which the store registers `minorDigits` of `money.ts` for SQL. */
@@ -64,3 +71,3 @@ export interface SqlConditions {
 export function filterConditions(
-  filter: TransactionFilter, categories: CategoryChoice | null, merchants: readonly number[] | null,
+  filter: TransactionFilter, categories: CategoryChoice | null, merchants: readonly number[] | null, tags: readonly number[] | null,
   period: Period, timezone: string,
@@ -101,2 +108,8 @@ export function filterConditions(
   }
+  if (tags) {
+    where.push(`EXISTS (
+      SELECT 1 FROM ledger_transaction_tags x
+      WHERE x.transaction_id = t.id AND x.tag_id IN (SELECT value FROM json_each(@tag_ids)))`);
+    params.tag_ids = JSON.stringify(tags);
+  }
   if (filter.state === 'open') {
diff --git a/packages/bank-mcp/src/ledger/filter.ts b/packages/bank-mcp/src/ledger/filter.ts
index fe9d443..93d5b5c 100644
--- a/packages/bank-mcp/src/ledger/filter.ts
+++ b/packages/bank-mcp/src/ledger/filter.ts
@@ -59,3 +59,3 @@ export const FILTER_SCHEMA = {
     merchants: texts('Merchant names of manage_merchants, in any case. Checked transactions are included.'),
-    tags: texts('Tags. None exists yet, so any value is not_found.'),
+    tags: texts('Tag names of manage_categories, in any case. A transaction with any of them matches.'),
     currency: { type: 'string', description: 'Currency of the transaction, such as THB.' },
@@ -122,3 +122,3 @@ export function comparedFilter(filter: TransactionFilter): TransactionFilter {
   const keys = (names: string[] | undefined): string[] | undefined => names && [...new Set(names.map(labelKey))].sort();
-  return { ...filter, categories: keys(filter.categories), merchants: keys(filter.merchants) };
+  return { ...filter, categories: keys(filter.categories), merchants: keys(filter.merchants), tags: keys(filter.tags) };
 }
diff --git a/packages/bank-mcp/src/ledger/ledger-store.ts b/packages/bank-mcp/src/ledger/ledger-store.ts
index 4aeee78..de6562b 100644
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -7,3 +7,3 @@ import {
 } from './accounts';
-import type { Answer, ClassifyResult } from './answers';
+import type { Answer, ClassifyRequest, ClassifyResult } from './answers';
 import { CATEGORY_ROWS, INTERNAL_TRANSFER, toCategory, type CategoryRow, type LedgerCategory } from './categories';
@@ -15,3 +15,3 @@ import { LEDGER_SCHEMA_STEPS, applySchemaSteps, type SchemaStep } from './schema
 import type { PlannedRead, RecordedMessage } from './compare';
-import { LedgerError, fetchError, invalidArgument } from './errors';
+import { LedgerError, atField, fetchError, invalidArgument } from './errors';
 import type { MessageRead, TransactionFacts } from './facts';
@@ -20,2 +20,3 @@ import {
   ACCOUNT_JOIN, CATEGORY_JOIN, COUNTS_IN_TOTALS, MERCHANT_JOIN, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN, POSSIBLE_DUPLICATES,
+  TAG_NAMES,
   filterConditions, type CategoryChoice,
@@ -27,3 +28,3 @@ import type { RateAnswer, RateKey } from './rates';
 import type { SourceError, SourceRef } from './source-port';
-import { TAG_ROWS, toTag, type LedgerTag, type TagRow } from './tags';
+import { TAGS_MAX, TAG_ROWS, toTag, type LedgerTag, type TagEntry, type TagResult, type TagRow } from './tags';
 import { defaultReviewFrom, labelKey, normalizeTimezone } from './validation';
@@ -151,2 +152,4 @@ export interface ResolvedFilter {
   merchants: number[] | null;
+  /** The ids of the tags the filter names, `null` when it names none. */
+  tags: number[] | null;
   period: Period;
@@ -214,2 +217,4 @@ export interface LedgerTransaction extends TransactionFacts {
   suggested_categories: string[];
+  /** The names of its tags, in the order in which the owner added the tags. */
+  tags: string[];
   /** The bank reported a charge as cancelled: its template has the reversal hint. */
@@ -1076,6 +1081,7 @@ export class LedgerStore {
   /**
-   * Stores the owner's answers, all or none: each answered transaction becomes
-   * `checked`. This is the only way into that state, and nothing leads out of it.
+   * Stores the owner's answers and tags, all or none. Each answered transaction
+   * becomes `checked`: this is the only way into that state, and nothing leads
+   * out of it. Tags change no classification.
    */
-  classify(owner: string, answers: readonly Answer[], keys: WriteKeys): ClassifyResult {
+  classify(owner: string, { answers = [], tags }: ClassifyRequest, keys: WriteKeys): ClassifyResult {
     return this.write(owner, keys, () => {
@@ -1090,2 +1096,3 @@ export class LedgerStore {
       }
+      const planned = tags?.map((entry, index) => this.planTags(owner, entry, `tags[${index}]`));
       const now = this.now();
@@ -1097,3 +1104,4 @@ export class LedgerStore {
       }
-      if (changes.length > 0) {
+      const tagged = planned && this.applyTags(owner, planned);
+      if (changes.length > 0 || tagged?.some(({ changed }) => changed > 0)) {
         this.database.prepare('UPDATE ledger_owners SET classification_revision = classification_revision + 1 WHERE owner = ?').run(owner);
@@ -1106,2 +1114,3 @@ export class LedgerStore {
         `).pluck().get(owner) as number,
+        ...(tagged ? { tags: tagged } : {}),
         classification_revision: this.classificationRevision(owner),
@@ -1111,2 +1120,49 @@ export class LedgerStore {
 
+  /** The transactions and tags an entry is about, as they are before the call. `field` names the entry in a refusal. */
+  private planTags(owner: string, entry: TagEntry, field: string): { ids: string[]; add: number[]; remove: number[] } {
+    const tagIds = (names: readonly string[], list: 'add' | 'remove'): number[] => names.map((name) => {
+      const tag = this.findTag(owner, name);
+      if (!tag) throw new LedgerError('not_found', 'No such tag.', { details: { field: `${field}.${list}`, value: name } });
+      return tag.id;
+    });
+    const add = tagIds(entry.add, 'add');
+    const remove = tagIds(entry.remove, 'remove');
+    if ('filter' in entry) {
+      return { ids: this.matchingIds(owner, atField(field, () => this.resolveFilter(owner, entry.filter))), add, remove };
+    }
+    this.requireTransactions(owner, entry.transaction_ids);
+    return { ids: entry.transaction_ids, add, remove };
+  }
+
+  /** Applies planned entries in their order. Throws when a transaction would carry too many tags. */
+  private applyTags(owner: string, planned: ReadonlyArray<{ ids: string[]; add: number[]; remove: number[] }>): TagResult[] {
+    const removing = this.database.prepare(`
+      DELETE FROM ledger_transaction_tags
+      WHERE transaction_id IN (SELECT value FROM json_each(@ids)) AND tag_id IN (SELECT value FROM json_each(@tags))
+      RETURNING transaction_id
+    `).pluck();
+    const adding = this.database.prepare(`
+      INSERT OR IGNORE INTO ledger_transaction_tags (owner, transaction_id, tag_id)
+      SELECT @owner, i.value, g.value FROM json_each(@ids) i CROSS JOIN json_each(@tags) g
+      RETURNING transaction_id
+    `).pluck();
+    const results = planned.map(({ ids: list, add, remove }) => {
+      const ids = JSON.stringify(list);
+      const changed = new Set([
+        ...removing.all({ ids, tags: JSON.stringify(remove) }), ...adding.all({ owner, ids, tags: JSON.stringify(add) }),
+      ]);
+      return { matched: list.length, changed: changed.size };
+    });
+    const over = this.database.prepare(`
+      SELECT COUNT(*) FROM (
+        SELECT 1 FROM ledger_transaction_tags WHERE owner = ? GROUP BY transaction_id HAVING COUNT(*) > ?)
+    `).pluck().get(owner, TAGS_MAX) as number;
+    if (over > 0) {
+      throw new LedgerError('conflict', `A transaction can carry at most ${TAGS_MAX} tags.`, {
+        details: { field: 'tags', limit: TAGS_MAX, transactions: over },
+      });
+    }
+    return results;
+  }
+
   /** What an answer changes, `null` when it repeats the stored one. `field` names its entry in a refusal. */
@@ -1278,5 +1334,2 @@ export class LedgerStore {
     for (const id of filter.cards ?? []) this.requireAccount(owner, 'card', id, 'filter.cards');
-    // Tags come with a later task, so no name can match yet.
-    const [tag] = filter.tags ?? [];
-    if (tag !== undefined) throw this.unknownName('tags', tag);
     return {
@@ -1290,2 +1343,7 @@ export class LedgerStore {
       }) ?? null,
+      tags: filter.tags?.map((name) => {
+        const row = this.findTag(owner, name);
+        if (!row) throw this.unknownName('tags', name);
+        return row.id;
+      }) ?? null,
       period: period ?? (filter.period
@@ -1332,3 +1390,3 @@ export class LedgerStore {
              CASE WHEN p.id IS NOT NULL THEN a.id END AS card_id, a.name AS own_name, h.name AS merchant, g.name AS category,
-             ${POSSIBLE_DUPLICATES} AS possible_duplicates,
+             ${POSSIBLE_DUPLICATES} AS possible_duplicates, ${TAG_NAMES} AS tags,
              ${text ? '(SELECT m.text FROM ledger_messages m WHERE m.transaction_id = t.id)' : 'NULL'} AS text
@@ -1349,5 +1407,5 @@ export class LedgerStore {
       'needs_review' | 'counts_in_totals' | 'reversal' | 'refunded' | 'possible_duplicates' | 'balance_mismatch' | 'account' | 'card' | 'changes'
-      | 'suggested_categories'
+      | 'suggested_categories' | 'tags'
     > & {
-      seq: number; needs_review: number; counts_in_totals: number; reversal: number; refunded: number; possible_duplicates: string; balance_mismatch: number;
+      seq: number; needs_review: number; counts_in_totals: number; reversal: number; refunded: number; possible_duplicates: string; tags: string; balance_mismatch: number;
       account_id: string | null; account_name: string; card_id: string | null; own_name: string;
@@ -1372,2 +1430,3 @@ export class LedgerStore {
         possible_duplicates: JSON.parse(row.possible_duplicates) as string[],
+        tags: JSON.parse(row.tags) as string[],
         changes: log?.get(row.id) ?? [],
@@ -1400,2 +1459,14 @@ export class LedgerStore {
 
+  /** The ids of every transaction that a filter matches, whatever the pages of its list. */
+  private matchingIds(owner: string, resolved: ResolvedFilter): string[] {
+    const { conditions, params } = this.matching(owner, resolved, undefined);
+    return this.database.prepare(`
+      SELECT t.id
+      FROM ledger_transactions t
+      JOIN ledger_sources s ON s.id = t.source
+      ${ACCOUNT_JOIN}
+      WHERE ${conditions.join(' AND ')}
+    `).pluck().all(params) as string[];
+  }
+
   /** The conditions and parameters of the owner's transactions that a filter and ids match. */
@@ -1406,3 +1477,3 @@ export class LedgerStore {
     const { where, params } = filterConditions(
-      resolved.filter, resolved.categories, resolved.merchants, resolved.period, resolved.timezone,
+      resolved.filter, resolved.categories, resolved.merchants, resolved.tags, resolved.period, resolved.timezone,
     );
diff --git a/packages/bank-mcp/src/ledger/tags.ts b/packages/bank-mcp/src/ledger/tags.ts
index 46307fb..b44305a 100644
--- a/packages/bank-mcp/src/ledger/tags.ts
+++ b/packages/bank-mcp/src/ledger/tags.ts
@@ -1 +1,5 @@
+import { atField, invalidArgument } from './errors';
+import { FILTER_SCHEMA, parseFilter, type TransactionFilter } from './filter';
+import { labelKey, parseText } from './validation';
+
 /** Most tags that one transaction can carry. */
@@ -23 +27,71 @@ export function toTag({ id: _id, ...tag }: TagRow): LedgerTag {
 }
+
+/** Tags to put on and to take off the named transactions, or those that a filter matches. */
+export type TagEntry = { add: string[]; remove: string[] } & ({ transaction_ids: string[] } | { filter: TransactionFilter });
+
+/** What one entry did. */
+export interface TagResult {
+  /** The transactions it named or its filter matched. */
+  matched: number;
+  /** Those of them that have other tags because of it. */
+  changed: number;
+}
+
+const names = (description: string): object => ({ type: 'array', items: { type: 'string' }, description });
+
+/** The JSON Schema of the `tags` argument, for `tools/list`. The checks are in `parseTagEntries`. */
+export const TAGS_SCHEMA = {
+  type: 'array',
+  items: {
+    type: 'object',
+    additionalProperties: false,
+    properties: {
+      add: names('Names of tags of manage_categories to put on, in any case.'),
+      remove: names('Names of tags to take off.'),
+      transaction_ids: names('The ids of rows of list_transactions, each once. Not together with filter.'),
+      filter: { ...FILTER_SCHEMA, description: 'Every stored transaction that list_transactions returns for this filter, on all its pages.' },
+    },
+  },
+};
+
+/** Checks the `tags` argument. A refusal names the place, such as `tags[1].filter.period`. */
+export function parseTagEntries(value: unknown): TagEntry[] {
+  if (!Array.isArray(value) || value.length === 0) throw invalidArgument('tags', 'tags must be a list of at least one entry');
+  return value.map((entry: unknown, index) => {
+    const field = `tags[${index}]`;
+    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw invalidArgument(field, `${field} must be an object`);
+    const input = entry as Record<string, unknown>;
+    for (const name of Object.keys(input)) {
+      if (!Object.hasOwn(TAGS_SCHEMA.items.properties, name)) {
+        throw invalidArgument(`${field}.${name}`, `an entry of tags has no field ${JSON.stringify(name)}`);
+      }
+    }
+    const add = parseNames(input.add, `${field}.add`);
+    const remove = parseNames(input.remove, `${field}.remove`);
+    if (add.length + remove.length === 0) throw invalidArgument(field, `${field} needs tags to add or to remove`);
+    const added = new Set(add.map(labelKey));
+    if (remove.some((name) => added.has(labelKey(name)))) {
+      throw invalidArgument(`${field}.remove`, `${field} adds and removes the same tag`);
+    }
+    if ((input.transaction_ids === undefined) === (input.filter === undefined)) {
+      throw invalidArgument(field, `${field} needs either transaction_ids or a filter`);
+    }
+    if (input.filter !== undefined) return { add, remove, filter: atField(field, () => parseFilter(input.filter)) };
+    const ids = parseTexts(input.transaction_ids, `${field}.transaction_ids`);
+    if (new Set(ids).size < ids.length) {
+      throw invalidArgument(`${field}.transaction_ids`, `${field}.transaction_ids names a transaction twice`);
+    }
+    return { add, remove, transaction_ids: ids };
+  });
+}
+
+function parseTexts(value: unknown, field: string): string[] {
+  if (!Array.isArray(value) || value.length === 0) throw invalidArgument(field, `${field} must be a list of at least one text`);
+  return value.map((entry) => parseText(entry, field));
+}
+
+/** Tag names, a repeated one once; none when the list is not given. */
+function parseNames(value: unknown, field: string): string[] {
+  if (value === undefined) return [];
+  return [...new Map(parseTexts(value, field).map((name) => [labelKey(name), name])).values()];
+}
diff --git a/packages/bank-mcp/src/tools/classify-transactions.ts b/packages/bank-mcp/src/tools/classify-transactions.ts
index 0d7a049..289cfde 100644
--- a/packages/bank-mcp/src/tools/classify-transactions.ts
+++ b/packages/bank-mcp/src/tools/classify-transactions.ts
@@ -6,2 +6,3 @@ import { invalidArgument } from '../ledger/errors';
 import { requestHash } from '../ledger/request-hash';
+import { TAGS_MAX, TAGS_SCHEMA, parseTagEntries } from '../ledger/tags';
 import { optionalIdempotencyKey, optionalRevision } from '../ledger/validation';
@@ -14,5 +15,5 @@ const TOOL = 'classify_transactions';
 const DESCRIPTION =
-  'Store the owner\'s answers for transactions of the expense ledger. ' +
+  'Store the owner\'s answers for transactions of the expense ledger, and put tags on transactions or take them off. A call has `answers`, `tags` or both. ' +
   '`answers` has one entry per transaction, with its category of manage_categories, refunded: true for a purchase that was refunded in full or whose charge the bank cancelled, or both; ' +
-  'what an entry leaves out stays as it is. A row with reversal: true needs neither: its id alone checks it. Any number of transactions fits in one call, and either all answers are stored or none. ' +
+  'what an entry leaves out stays as it is. A row with reversal: true needs neither: its id alone checks it. Any number of transactions fits in one call, and either the whole call is stored or nothing of it. ' +
   'Send only what the owner decided: an answered transaction becomes checked, no longer needs review, and never becomes open again. ' +
@@ -21,4 +22,7 @@ const DESCRIPTION =
   'The mark can be taken off with refunded: false; a transaction without a category that is no reversal then needs one in the same entry. ' +
+  '`tags` has entries that add or remove tags of manage_categories, on the given transaction_ids or on every stored transaction that a filter of list_transactions matches, whatever its number: ' +
+  'use one filter instead of many ids. Filters match the state before the call, and entries apply in their order. ' +
+  `Tags are labels only: they fit a transaction in any state, checked included, change no state, category or mark, and a transaction carries at most ${TAGS_MAX}. ` +
   'The answer gives checked, the number of open transactions that became checked; changed, the number of checked ones with another answer; ' +
-  'open, how many transactions of the owner are still open; and classification_revision. ' +
+  'open, how many transactions of the owner are still open; with tags, for each entry the numbers matched and changed; and classification_revision. ' +
   'It works on the stored ledger and fetches nothing. ' +
@@ -28,3 +32,4 @@ const DESCRIPTION =
 const INPUT = {
-  answers: z.unknown().optional().meta({ ...ANSWERS_SCHEMA, description: 'Required. The answers, each transaction at most once.' }),
+  answers: z.unknown().optional().meta({ ...ANSWERS_SCHEMA, description: 'The answers, each transaction at most once.' }),
+  tags: z.unknown().optional().meta({ ...TAGS_SCHEMA, description: 'Entries with add, remove or both, and with either transaction_ids or filter.' }),
   idempotency_key: field('A write key of 1-200 characters. A repeat with the same arguments returns the stored answer.', 'string'),
@@ -46,5 +51,7 @@ export function registerClassifyTransactions<P extends Principal>(
       }
-      const answers = parseAnswers(input.answers);
+      if (input.answers === undefined && input.tags === undefined) throw invalidArgument('answers', `${TOOL} needs answers or tags`);
+      const answers = input.answers === undefined ? undefined : parseAnswers(input.answers);
+      const tags = input.tags === undefined ? undefined : parseTagEntries(input.tags);
       const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
-      return { ...deps.ledger.classify(owner, answers, {
+      return { ...deps.ledger.classify(owner, { answers, tags }, {
         tool: TOOL,
diff --git a/packages/bank-mcp/src/tools/list-transactions.ts b/packages/bank-mcp/src/tools/list-transactions.ts
index a8bbe60..607d99b 100644
--- a/packages/bank-mcp/src/tools/list-transactions.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.ts
@@ -37,2 +37,3 @@ const DESCRIPTION =
   'refunded marks a purchase refunded in full. counts_in_totals is false for an internal transfer, a reversal and a refunded transaction: they are no income or spending. ' +
+  'tags names the tags of the row, which classify_transactions puts on and takes off; they change neither state nor totals. ' +
   'classification_revision is the expected_revision of classify_transactions. ' +
@@ -99,2 +100,3 @@ function toRow(
     refunded: row.refunded,
+    tags: row.tags,
     needs_review: row.needs_review,
```

- [ ] **Step 4: Run the Verify command of the task** in `tasks.md`. Expected: PASS, status 0.

- [ ] **Step 5: Commit**

```bash
git add packages/bank-mcp/src openspec/changes/tag-transactions/tasks.md
git commit -m "feat(bank-mcp): tag transactions by id or by filter" -m "Co-Authored-By: <the attribution line of the session>"
```

## Task 2.1: The composed and the compiled server

**Files:**
- Test: `packages/server/src/legacy-categories.test.ts`, `tests/smoke/mock-line-smoke.test.ts`

The code exists since 1.2, so these tests pass at once; they prove the two servers, not new code. `LEDGER_ROUTE_COUNTS.recent` rises by one because the smoke test lists once more.

- [ ] **Step 1: Write the tests**

```diff
diff --git a/packages/server/src/legacy-categories.test.ts b/packages/server/src/legacy-categories.test.ts
index 7ce2cdc..e82829f 100644
--- a/packages/server/src/legacy-categories.test.ts
+++ b/packages/server/src/legacy-categories.test.ts
@@ -138,3 +138,8 @@ describe('composed server — legacy categories table', () => {
     await ok('manage_categories', { action: 'delete_category', name: 'Rent' });
-    await ok('classify_transactions', { answers: [{ transaction_id: listed.transactions[0].id, category: 'internal transfer' }] });
+    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
+    await ok('classify_transactions', {
+      answers: [{ transaction_id: listed.transactions[0].id, category: 'internal transfer' }],
+      tags: [{ add: ['Trip'], filter: { categories: ['uncategorised'] } }],
+    });
+    expect(await ok('list_transactions', { filter: { tags: ['Trip'] } })).toContain('"tags":["Trip"]');
 
diff --git a/tests/smoke/mock-line-smoke.test.ts b/tests/smoke/mock-line-smoke.test.ts
index 5614da7..6ae235d 100644
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -99,3 +99,3 @@ const LEDGER_ROUTE_COUNTS = {
   contacts: 1,
-  recent: 9,
+  recent: 10,
 } as const;
@@ -371,2 +371,11 @@ describe.sequential('mock-backed LINE smoke', () => {
       expect(answered.structuredContent).toEqual({ checked: 2, changed: 0, open: 1, classification_revision: 2 });
+      expect(await categories({ action: 'add_tag', name: 'Trip' })).toMatchObject({ tag: { name: 'Trip', revision: 1 } });
+      const tagged = await client.callTool({
+        name: 'classify_transactions', arguments: { tags: [{ add: ['Trip'], filter: { state: 'checked' } }] },
+      });
+      expect(tagged.structuredContent).toEqual({
+        checked: 0, changed: 0, open: 1, tags: [{ matched: 2, changed: 2 }], classification_revision: 3,
+      });
+      expect((await list({ filter: { tags: ['trip'] } })).transactions)
+        .toMatchObject(stored.slice(0, 2).map(({ id }) => ({ id, state: 'checked', tags: ['Trip'] })));
       expect((await list({ filter: { counts_in_totals: false } })).transactions)
```

- [ ] **Step 2: Run the Verify command of the task** in `tasks.md`. Expected: PASS, status 0.

- [ ] **Step 3: Commit**

```bash
git add packages/server/src/legacy-categories.test.ts tests/smoke/mock-line-smoke.test.ts openspec/changes/tag-transactions/tasks.md
git commit -m "test: cover tags on the composed and the compiled server" -m "Co-Authored-By: <the attribution line of the session>"
```

## Task 2.2: Guides, README and architecture

**Files:**
- Modify: the guides of the three tools and the overview in `packages/bank-mcp/docs/guide/`, `packages/bank-mcp/src/resources.ts` (descriptions), `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`, `openspec/specs/expense-ledger/spec.md` (the Purpose only, which a delta cannot change)

- [ ] **Step 1: Edit the documents**

```diff
diff --git a/README.md b/README.md
index 621856e..43b80a3 100644
--- a/README.md
+++ b/README.md
@@ -43 +43 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
-| `manage_categories` | Add, list, rename and delete the owner's categories, named by their names; `internal transfer` is built in |
+| `manage_categories` | Add, list, rename and delete the owner's categories and tags, named by their names; the category `internal transfer` is built in |
@@ -45,2 +45,2 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
-| `list_transactions` | List the ledger's stored transactions by period, source, account, card, merchant, category, state, currency, direction, amount, change date and more, in pages; change log and bank message text only on request |
-| `classify_transactions` | Store the owner's answers: the category of each transaction, `internal transfer` included, or a full refund. An answered transaction is `checked`, and only another answer changes its category or mark |
+| `list_transactions` | List the ledger's stored transactions by period, source, account, card, merchant, category, tag, state, currency, direction, amount, change date and more, in pages; change log and bank message text only on request |
+| `classify_transactions` | Store the owner's answers: the category of each transaction, `internal transfer` included, or a full refund. An answered transaction is `checked`, and only another answer changes its category or mark. Also puts tags on transactions or takes them off, by id or for everything a filter matches |
@@ -76,0 +77,2 @@ ledger feature:
+   The same tool puts tags of `manage_categories` (`add_tag`), such as a trip, on given transactions or on everything a
+   filter matches.
diff --git a/docs/ARCHITECTURE.md b/docs/ARCHITECTURE.md
index 9d23178..0b27ebf 100644
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -70 +70 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - `manage_categories` — `add_category` / `list_categories` / `rename_category` / `delete_category` over the owner's categories, named by their names and never by an id. The actions carry the kind of label, so that those for tags can stand beside them.
+  - `manage_categories` — `add_category` / `list_categories` / `rename_category` / `delete_category` over the owner's categories and `add_tag` / `list_tags` / `rename_tag` / `delete_tag` over the owner's tags, all named by their names and never by an id.
@@ -73 +73 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - `classify_transactions` — stores the owner's `answers` (a category, the refunded mark or both per transaction; a reversal by its id alone), all or none, and answers with the numbers checked, changed and still open and the classification revision. It fetches nothing.
+  - `classify_transactions` — stores the owner's `answers` (a category, the refunded mark or both per transaction; a reversal by its id alone) and its `tags` (added or removed, by ids or by a filter), all or none, and answers with the numbers checked, changed and still open, those matched and changed per entry of `tags`, and the classification revision. It fetches nothing.
@@ -84,0 +85 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
+  - **Tags** — `tags.ts` (the shape and checks of `tags`) and `LedgerStore`: the tables `ledger_tags` and `ledger_transaction_tags` (schema step 11), so that a rename changes no transaction. `LedgerStore.classify` plans every entry on the state before the call: `matchingIds` resolves a filter with the same `resolveFilter` and `matching` as the list, without its pages, and then the entries are applied in their order. A changed tag raises the classification revision and writes neither the trace nor the change log. A transaction carries at most `TAGS_MAX` (20) tags, counted after the whole call.
@@ -87 +88 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-- **`tools/paging.ts`, `tools/raw-text.ts`** — the paging arguments, the source page shared by `ledger_status` and `manage_accounts` and the account, card, category and merchant pages (`planListPage`); the one rule that shortens raw message text (500 characters) in bank tool answers; `list_transactions`, `manage_templates` and `sample_messages` use it.
+- **`tools/paging.ts`, `tools/raw-text.ts`** — the paging arguments, the source page shared by `ledger_status` and `manage_accounts` and the account, card, category, tag and merchant pages (`planListPage`); the one rule that shortens raw message text (500 characters) in bank tool answers; `list_transactions`, `manage_templates` and `sample_messages` use it.
@@ -143 +144 @@ The composed server suppresses both product packages' own overviews (`includeOve
-- The **expense ledger is owner-scoped**: every `ledger_owners` / `ledger_sources` / `ledger_idempotency` / `ledger_messages` / `ledger_transactions` / `ledger_changes` / `ledger_accounts` / `ledger_categories` / `ledger_merchants` / `ledger_merchant_patterns` / `ledger_merchant_categories` / `ledger_classification_trace` / `ledger_fx_rates` / `ledger_found_messages` row is keyed by the principal's subject and another owner's source, account, card, category, merchant or transaction is answered exactly like an unknown one (`not_found`). Its tables live in the same `bank/bank.db` file as the legacy `categories` table, created by ordered additive steps (`ledger_schema_steps`, never `PRAGMA user_version`), and the legacy table and LINE cache schema are untouched. Two owners may register the same chat MID; each sees only their own row and idempotency keys are per owner.
+- The **expense ledger is owner-scoped**: every `ledger_owners` / `ledger_sources` / `ledger_idempotency` / `ledger_messages` / `ledger_transactions` / `ledger_changes` / `ledger_accounts` / `ledger_categories` / `ledger_tags` / `ledger_transaction_tags` / `ledger_merchants` / `ledger_merchant_patterns` / `ledger_merchant_categories` / `ledger_classification_trace` / `ledger_fx_rates` / `ledger_found_messages` row is keyed by the principal's subject and another owner's source, account, card, category, tag, merchant or transaction is answered exactly like an unknown one (`not_found`). Its tables live in the same `bank/bank.db` file as the legacy `categories` table, created by ordered additive steps (`ledger_schema_steps`, never `PRAGMA user_version`), and the legacy table and LINE cache schema are untouched. Two owners may register the same chat MID; each sees only their own row and idempotency keys are per owner.
diff --git a/openspec/specs/expense-ledger/spec.md b/openspec/specs/expense-ledger/spec.md
index e783722..5b43f72 100644
--- a/openspec/specs/expense-ledger/spec.md
+++ b/openspec/specs/expense-ledger/spec.md
@@ -5 +5 @@
-The owner-scoped expense ledger behind the bank tools: the owner's base currency and timezone, the LINE chats that feed the ledger, the accounts of a chat with the cards under them, the owner's categories, merchants and answers, each source's review start and freshness, the ingest of their bank messages as stored transactions through a source port, structured tool results with typed errors, idempotent writes with optimistic revisions, ordered ledger schema steps in `bank/bank.db`, and the rule that the ledger module never imports `@raidenyn/line-client`.
+The owner-scoped expense ledger behind the bank tools: the owner's base currency and timezone, the LINE chats that feed the ledger, the accounts of a chat with the cards under them, the owner's categories, tags, merchants and answers, each source's review start and freshness, the ingest of their bank messages as stored transactions through a source port, structured tool results with typed errors, idempotent writes with optimistic revisions, ordered ledger schema steps in `bank/bank.db`, and the rule that the ledger module never imports `@raidenyn/line-client`.
diff --git a/packages/bank-mcp/docs/guide/overview.md b/packages/bank-mcp/docs/guide/overview.md
index 6e212dd..ef55ede 100644
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -15,0 +16 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
+| Tag transactions | `manage_categories` (`add_tag`) → `list_transactions` with the `filter` that fits → `classify_transactions` (`tags` with `add` and the same `filter`) → `list_transactions` with `tags` in `filter` |
@@ -20 +21 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions` and `classify_transactions` work on one owner's settings, sources, categories and merchants; another account on the same server never sees them. The base currency is set once with the first source.
+- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions` and `classify_transactions` work on one owner's settings, sources, categories, tags and merchants; another account on the same server never sees them. The base currency is set once with the first source.
@@ -23,0 +25 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
+- **Tags are free labels:** `manage_categories` keeps them, and one entry of `tags` in `classify_transactions` puts them on every transaction that a filter matches, or on given ids. They fit any state and change neither state nor totals. The server never sets one by itself.
diff --git a/packages/bank-mcp/docs/guide/tools/classify_transactions.md b/packages/bank-mcp/docs/guide/tools/classify_transactions.md
index 655e0b4..157c1ec 100644
--- a/packages/bank-mcp/docs/guide/tools/classify_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/classify_transactions.md
@@ -3 +3 @@
-**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. Send only answers the owner gave, never a guess.
+**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. Send only answers the owner gave, never a guess. Also to put tags, such as a trip, on transactions or take them off, by id or by filter.
@@ -7 +7 @@ Every answer is structured: a success carries the result as `structuredContent`
-**Prerequisites:** Stored transactions (`list_transactions` with `needs_review: true` in `filter` gives the ones to ask about) and the owner's categories (`manage_categories`).
+**Prerequisites:** Stored transactions (`list_transactions` with `needs_review: true` in `filter` gives the ones to ask about) and the owner's categories and tags (`manage_categories`).
@@ -15 +15,2 @@ Every answer is structured: a success carries the result as `structuredContent`
-| `answers` | **Required.** A list with one entry per transaction, which may be named only once. Their number has no limit of its own, but the server refuses a request over 100 kB: send at most about 700 answers in one call, fewer when the category names are long. |
+| `answers` | A list with one entry per transaction, which may be named only once. Their number has no limit of its own, but the server refuses a request over 100 kB: send at most about 700 answers in one call, fewer when the category names are long. |
+| `tags` | A list of entries that add or remove tags, see [Tags](#tags). |
@@ -18,0 +20,2 @@ Every answer is structured: a success carries the result as `structuredContent`
+At least one of `answers` and `tags` is **required**.
+
@@ -40 +43 @@ An entry of `answers`:
-- All or nothing: when one entry is refused, none is stored.
+- All or nothing: when one entry of `answers` or `tags` is refused, nothing of the call is stored.
@@ -46,0 +50,23 @@ An entry of `answers`:
+## Tags
+
+An entry of `tags`:
+
+| Field | Meaning |
+|---|---|
+| `add`, `remove` | Names of tags of `manage_categories`, in any case. One of the two or both, but no tag in both. A tag that does not exist is `not_found`; it is not created. |
+| `transaction_ids` | The transactions, each once. About 2,000 ids fit into one request: use a filter for more. |
+| `filter` | Instead of `transaction_ids`: a filter with the fields of `list_transactions`. The entry is about every stored transaction that the list returns for it, on all its pages. `{}` means every transaction. |
+
+```json
+{ "tags": [
+  { "add": ["Japan 2026"], "filter": { "currency": "JPY", "period": "previous_month" } },
+  { "remove": ["Japan 2026"], "transaction_ids": ["6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10"] }
+] }
+```
+
+- One filter does in one call what would take many ids. List with the same filter first to see what it matches: the call itself does not read LINE.
+- Every filter matches the state before the call, also when the call has answers. The entries then apply in their order.
+- A tag is a label and no answer: it fits a transaction in any state, a checked one included, and changes no state, category, mark or total. It is not in the change log.
+- A transaction carries at most 20 tags. More is `conflict`, and nothing is stored.
+- The server never sets a tag by itself.
+
@@ -50 +76 @@ An entry of `answers`:
-{ "checked": 3, "changed": 0, "open": 12, "classification_revision": 5 }
+{ "checked": 3, "changed": 0, "open": 12, "tags": [{ "matched": 240, "changed": 238 }], "classification_revision": 5 }
@@ -56 +82,2 @@ An entry of `answers`:
-- `classification_revision`: rises by one with each call that changed something. `list_transactions` returns it too.
+- `tags`: only when the call has `tags`, one result per entry in the same order. `matched` is the number of transactions it named or its filter matched, `changed` how many of them got or lost a tag by it. A repeated call changes none.
+- `classification_revision`: rises by one with each call that changed something, a tag included. `list_transactions` returns it too.
@@ -65,3 +92,3 @@ The call works on the stored ledger and does not read LINE. Answers are not in t
-| `invalid_argument` | An empty list, a transaction named twice, an entry without a category or mark for a transaction that is no reversal, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
-| `not_found` | This account has no such transaction (`details.transaction_id`) or category (`details.value`). |
-| `conflict` | A stale `expected_revision`, or an idempotency key reused with other arguments. |
+| `invalid_argument` | Neither `answers` nor `tags`, an empty list, a transaction named twice, an entry without a category or mark for a transaction that is no reversal, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category` or `tags[0].filter.period`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
+| `not_found` | This account has no such transaction (`details.transaction_id`) or category, tag or name in a filter (`details.value`, with the place in `details.field`). |
+| `conflict` | A stale `expected_revision`, more than 20 tags on a transaction (`details.transactions` counts them), or an idempotency key reused with other arguments. |
diff --git a/packages/bank-mcp/docs/guide/tools/list_transactions.md b/packages/bank-mcp/docs/guide/tools/list_transactions.md
index 8aef362..2aca44c 100644
--- a/packages/bank-mcp/docs/guide/tools/list_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/list_transactions.md
@@ -41 +41 @@ All are optional. Without any, the answer is the first page of every transaction
-| `tags` | Declared, but none can exist yet: any name is answered with `not_found`. |
+| `tags` | Tag names of `manage_categories`, in any case. A transaction with any of them matches. |
@@ -76,0 +77 @@ A transaction with a known time belongs to the day of that time in the owner tim
+      "tags": ["Japan 2026"],
@@ -103,0 +105 @@ A transaction with a known time belongs to the day of that time in the owner tim
+- `tags` holds the names of the transaction's tags, in the order in which the owner added the tags, and is empty without one. `classify_transactions` puts them on and takes them off; they change neither `state` nor `counts_in_totals`, and are not in the change log.
diff --git a/packages/bank-mcp/docs/guide/tools/manage_categories.md b/packages/bank-mcp/docs/guide/tools/manage_categories.md
index 5402228..d569ba4 100644
--- a/packages/bank-mcp/docs/guide/tools/manage_categories.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_categories.md
@@ -3 +3 @@
-**When to use:** To keep the owner's categories, such as "Groceries" or "Rent": add, list, rename and delete them. A transaction has at most one category; `list_transactions` shows it on the row and filters by it.
+**When to use:** To keep the owner's categories, such as "Groceries" or "Rent": add, list, rename and delete them. A transaction has at most one category; `list_transactions` shows it on the row and filters by it. Also to keep the owner's tags: free labels such as "Japan 2026" or "AI", of which a transaction can carry several.
@@ -9 +9 @@ Every answer is structured: a success carries the result as `structuredContent`
-**Next steps:** `classify_transactions` to put a transaction in a category, `manage_merchants` to categorise by merchant, `list_transactions` with `categories` in `filter`.
+**Next steps:** `classify_transactions` to put a transaction in a category or tags on transactions, `manage_merchants` to categorise by merchant, `list_transactions` with `categories` or `tags` in `filter`.
@@ -20,0 +21,4 @@ Every answer is structured: a success carries the result as `structuredContent`
+| `add_tag` | `name` | `idempotency_key`, `expected_revision` | `{ tag }` |
+| `list_tags` | — | `limit`, `cursor` | `{ tags, next_cursor }` |
+| `rename_tag` | `name`, `new_name` | `idempotency_key`, `expected_revision` | `{ tag }` |
+| `delete_tag` | `name` | `idempotency_key`, `expected_revision` | `{ deleted }`, the name of the deleted tag |
@@ -23,0 +28,6 @@ A category is `{ name, built_in, revision, created_at, updated_at }`, with the t
+## Tags
+
+A tag is `{ name, revision, created_at, updated_at }`. The rules for names, paging and write keys below hold for tags too; a tag may have the name of a category, and there is no built-in one. A tag name that is taken is `conflict`, with the existing tag in `details.tag`.
+
+A rename shows on every transaction with the tag at once. A tag that a transaction carries cannot be deleted: `conflict`, with the number in `details.uses.transactions`. Rename it, or take it off first: `classify_transactions` with `tags: [{ "remove": ["AI"], "filter": { "tags": ["AI"] } }]`.
+
@@ -44 +54 @@ A category that a transaction is in, or that a merchant has, cannot be deleted.
-- `expected_revision` refuses the write with `conflict` and `details.current_revision` when it does not match: the category's `revision` for `rename_category` and `delete_category`, the revision of the owner settings (`manage_accounts`, `get_settings`) for `add_category`.
+- `expected_revision` refuses the write with `conflict` and `details.current_revision` when it does not match: the `revision` of the category or tag for a rename and a deletion, the revision of the owner settings (`manage_accounts`, `get_settings`) for `add_category` and `add_tag`.
@@ -52,2 +62,2 @@ A category that a transaction is in, or that a merchant has, cannot be deleted.
-| `not_found` | This account has no category with that name. |
-| `conflict` | A name that is taken, the built-in category, a category in use, a stale `expected_revision`, or an idempotency key reused with other arguments. |
+| `not_found` | This account has no category or tag with that name. |
+| `conflict` | A name that is taken, the built-in category, a category or tag in use, a stale `expected_revision`, or an idempotency key reused with other arguments. |
diff --git a/packages/bank-mcp/src/resources.ts b/packages/bank-mcp/src/resources.ts
index 46f3bbe..5600d6f 100644
--- a/packages/bank-mcp/src/resources.ts
+++ b/packages/bank-mcp/src/resources.ts
@@ -35 +35 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
-  { name: 'manage_categories', description: 'When to use manage_categories, category names, the built-in internal transfer, categories in use, write keys' },
+  { name: 'manage_categories', description: 'When to use manage_categories, category and tag names, the built-in internal transfer, categories and tags in use, write keys' },
@@ -38 +38 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
-  { name: 'classify_transactions', description: 'When to use classify_transactions, the owner answers, category and refunded mark, changing an answer, write keys' },
+  { name: 'classify_transactions', description: 'When to use classify_transactions, the owner answers, category and refunded mark, changing an answer, tags by id or by filter, write keys' },
diff --git a/packages/server/docs/guide/overview.md b/packages/server/docs/guide/overview.md
index 3764819..b052f2b 100644
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -16,0 +17 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
+| Tag transactions | `manage_categories` (`add_tag`) → `list_transactions` with the `filter` that fits → `classify_transactions` (`tags` with `add` and the same `filter`) → `list_transactions` with `tags` in `filter` |
@@ -22 +23 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions` and `classify_transactions` work on one owner's base currency, timezone, sources, categories and merchants; another account on the same server never sees them. The base currency is set once with the first source.
+- **The ledger is per account:** `ledger_status`, `manage_accounts`, `manage_categories`, `manage_merchants`, `list_transactions` and `classify_transactions` work on one owner's base currency, timezone, sources, categories, tags and merchants; another account on the same server never sees them. The base currency is set once with the first source.
@@ -25,0 +27 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
+- **Tags are free labels:** `manage_categories` keeps them, and one entry of `tags` in `classify_transactions` puts them on every transaction that a filter matches, or on given ids. They fit any state and change neither state nor totals. The server never sets one by itself.
```

- [ ] **Step 2: Run the Verify command of the task** in `tasks.md`. Expected: the tests pass and the command ends with status 0.

- [ ] **Step 3: Commit**

```bash
git add README.md docs/ARCHITECTURE.md packages/bank-mcp/docs packages/bank-mcp/src/resources.ts packages/server/docs openspec/specs/expense-ledger/spec.md openspec/changes/tag-transactions/tasks.md
git commit -m "docs: describe tags on transactions" -m "Co-Authored-By: <the attribution line of the session>"
```

## Task 2.3: Gate

- [ ] **Step 1:** Check that the checkout is clean, then run `./verify task-end` with a shell timeout of at least 320 s. Expected: lint, build, OpenSpec validation and all tests pass. `pnpm run verify:all` is not needed: no Docker or line-client packaging file changes.
- [ ] **Step 2:** Record in `handoff.md` the results with the commit, the change size outside `openspec/changes/`, and the changed existing assertions: the step lists in `ledger-store.test.ts` end at 11; `contracts.test.ts` gains entries and loses none; the exact row in `list-transactions.test.ts` gains `tags: []`; `tags` leaves the refused arguments in `classify-transactions.test.ts`; the calls of `classify` in `refresh.test.ts` and `merchants.test.ts` take the request object; the count `recent` of the smoke test is 10.
- [ ] **Step 3:** Commit it and run `./verify task-end` again before the push.

```bash
git add openspec/changes/tag-transactions/handoff.md openspec/changes/tag-transactions/tasks.md
git commit -m "docs(openspec): record the gate of tags on transactions" -m "Co-Authored-By: <the attribution line of the session>"
```
