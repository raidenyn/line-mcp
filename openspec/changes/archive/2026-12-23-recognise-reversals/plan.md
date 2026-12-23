Planning: detailed

# Recognise Reversals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** A template with `reversal: true` marks the transactions it reads as reversals, which stay out of the totals and which the owner answers by their id alone.

**Architecture:** The hint is part of what a read of a message gives (`MessageRead.reversal`), and the mark is one of the logged values. Insert, re-read and the effect of a template write share `newValues` and `rereadValues`, so each follows from that one member. The column `ledger_transactions.reversal`, the totals rule and the trace already exist.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (the way of the hint, order of the refusals), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- No schema step: the columns exist since steps 2 and 9. `COUNTS_IN_TOTALS` in `ledger/filter-sql.ts` is not edited.
- No automatic write may change a checked transaction: the mark is written on insert and through `applyClassification`, whose `UPDATE` has the condition `OPEN`.
- Only a template sets or removes the mark; no argument of a tool does.
- Only `true` is the hint. The tool refuses a value that is no boolean; in a file edited by hand it counts as no hint.
- Another owner's transaction is answered exactly like an unknown one: `not_found`.
- Template fields are added, none changes, so v0.2.0 still reads the file.
- `contracts.test.ts`: nothing is removed. This plan does not change it.
- Legacy names in repository text: `get_transactions` and `summarize_transactions` stay out of every guide and tool description.
- Commit messages are Conventional Commits, lines of at most 100 characters, no apostrophe in the subject, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test below:

1. The hint is added after the owner answered: nothing of the checked transaction may move, neither its trace nor its log (1.1, "leaves a checked transaction as it is when the hint is added or removed").
2. The hint alone changes, and no fact of the message: the effect lists the transaction and one refresh, not each, logs it (1.1, "follows the hint of the template on open transactions, with one log and one trace entry each time").
3. A merchant write reclassifies an open reversal: the mark stays (1.1, "keeps the mark through a merchant write and when no template reads the message any more").
4. One entry with an id alone among many answers names no reversal: the whole call is refused and nothing is stored (1.2, "checks an open one by its id alone, and refuses that for any other transaction").
5. A log entry from before this change has no mark: it shows `false`, not a missing field (1.1, "shows false for the reversal mark that an old entry lacks").

## Dependencies and intermediate states

1.1 → 1.2 → 2.1 → 2.2. The code and tests below ran in a throwaway prototype on `292fa7a`, the base of this branch, and the diffs come from it. The Verify commands of 1.1 and 1.2 passed after each of them. With all of it, lint, build and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke` passed.

- After 1.1 a reversal is marked and left out of the totals. The owner can check it with a category or `refunded: true`, as any other transaction, but not by its id alone. The tool descriptions already name the hint; the guides follow in 2.1.
- After 1.2 the behaviour is complete.
- Each state can be merged.

The task names three tests that can fail on a busy machine. Run such a file alone before looking for a cause in the change, and do not weaken it.

The diffs show existing files with one line of context, those of documents with none; line numbers are those of `292fa7a` plus the tasks before. A hunk that no longer fits is applied by its meaning.

---

## Task 1.1: The hint and the mark

**Files:**
- Modify: `packages/bank-mcp/src/template-store.ts`, `packages/bank-mcp/src/ledger/facts.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts`, `packages/bank-mcp/src/ledger/filter.ts` (description), `packages/bank-mcp/src/tools/logged-values.ts`, `packages/bank-mcp/src/tools/list-transactions.ts`, `packages/bank-mcp/src/tools/manage-templates.ts` (description)
- Test: `facts.test.ts`, `ledger-store.test.ts`, `merchants.test.ts`, `refresh.test.ts` and `template-check.test.ts` in `packages/bank-mcp/src/ledger/`, `list-transactions.test.ts` and `manage-templates.test.ts` in `packages/bank-mcp/src/tools/`, `packages/bank-mcp/src/template-rollback.test.ts`

**Interfaces**

- Consumes: `newValues`, `rereadValues`, `applyClassification`, `traceClassification`, `logChange` of `LedgerStore`; `MerchantRules.classify`.
- Produces: `NamedTemplate.reversal?: boolean`; `MessageRead.reversal: boolean`; `LoggedValues.reversal?: boolean`; `LedgerTransaction.reversal: boolean`; the private `applyClassification(id, classification, now, reversal?: boolean): boolean`, which leaves the mark when `reversal` is not given.

- [ ] **Step 1: Write the tests**

Changed expectations: the exact row and the exact log values gain `reversal: false`, and so do the reads that the store tests build by hand.

```diff
diff --git a/packages/bank-mcp/src/ledger/facts.test.ts b/packages/bank-mcp/src/ledger/facts.test.ts
index 9c7e573..78aa399 100644
--- a/packages/bank-mcp/src/ledger/facts.test.ts
+++ b/packages/bank-mcp/src/ledger/facts.test.ts
@@ -14,2 +14,11 @@ const read = (captures?: Record<string, string>) =>
 
+describe('readFacts: reversal', () => {
+  // A template file edited by hand may hold anything; only `true` is the hint.
+  it.each([[true, true], [false, false], [undefined, false], ['yes', false]])('reads the hint %j as %j', (reversal, expected) => {
+    const { template, captures } = match();
+    const hinted = { template: { ...template, reversal: reversal as boolean | undefined }, captures };
+    expect(readFacts(hinted, {}, 0, 'Asia/Bangkok')?.reversal).toBe(expected);
+  });
+});
+
 describe('readFacts: account figures', () => {
diff --git a/packages/bank-mcp/src/ledger/ledger-store.test.ts b/packages/bank-mcp/src/ledger/ledger-store.test.ts
index 5ac3c33..e686bc1 100644
--- a/packages/bank-mcp/src/ledger/ledger-store.test.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.test.ts
@@ -1117,3 +1117,3 @@ describe('LedgerStore found messages', () => {
       possibleDuplicates: [],
-      result: { facts, account: { amount: null, currency: null, balance: null } },
+      result: { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
     });
@@ -1163,3 +1163,3 @@ describe('LedgerStore template check', () => {
   const account = { amount: null, currency: null, balance: null };
-  const read = { facts, account };
+  const read = { facts, account, reversal: false };
   function setup() {
@@ -1201,8 +1201,8 @@ describe('LedgerStore template check', () => {
     const before = rows()[0].transaction!.values;
-    expect(store.rereadValues(ALICE, before, { facts: { ...facts, amount: 200 }, account }, 'THB'))
+    expect(store.rereadValues(ALICE, before, { facts: { ...facts, amount: 200 }, account, reversal: false }, 'THB'))
       .toMatchObject({ amount: 200, state: before.state });
     expect(store.rereadValues(ALICE, before, read, 'THB')).toBeNull();
-    expect(store.rereadValues(ALICE, { ...before, state: 'checked' }, { facts: { ...facts, amount: 200 }, account }, 'THB'))
+    expect(store.rereadValues(ALICE, { ...before, state: 'checked' }, { facts: { ...facts, amount: 200 }, account, reversal: false }, 'THB'))
       .toBeNull();
-    const usd = { facts: { ...facts, currency: 'USD' }, account };
+    const usd = { facts: { ...facts, currency: 'USD' }, account, reversal: false };
     store.publishRefresh(ALICE, [], [], [], [{ date: facts.date, currency: 'USD', rate: 33 }]);
@@ -1215,3 +1215,3 @@ describe('LedgerStore template check', () => {
     const { store, publish, rows } = setup();
-    const balanced = (balance: string) => ({ facts, account: { amount: null, currency: 'THB', balance } });
+    const balanced = (balance: string) => ({ facts, account: { amount: null, currency: 'THB', balance }, reversal: false });
     publish(ALICE, 'm1', 1, balanced('10'));
diff --git a/packages/bank-mcp/src/ledger/merchants.test.ts b/packages/bank-mcp/src/ledger/merchants.test.ts
index 4305480..ddeceda 100644
--- a/packages/bank-mcp/src/ledger/merchants.test.ts
+++ b/packages/bank-mcp/src/ledger/merchants.test.ts
@@ -69,2 +69,3 @@ describe('LedgerStore merchants', () => {
         account: { amount: null, currency: null, balance: null },
+        reversal: false,
       },
diff --git a/packages/bank-mcp/src/ledger/refresh.test.ts b/packages/bank-mcp/src/ledger/refresh.test.ts
index f6c09cc..83a21a8 100644
--- a/packages/bank-mcp/src/ledger/refresh.test.ts
+++ b/packages/bank-mcp/src/ledger/refresh.test.ts
@@ -133,3 +133,3 @@ describe('refresh: ingest', () => {
     expect(changes).toEqual([expect.objectContaining({ transaction_id: first[0].id, kind: 'new', at: START, old_values: null })]);
-    expect(JSON.parse(changes[0].new_values)).toEqual({ ...facts, state: 'unidentified', base_amount: 123450, fx_rate: null });
+    expect(JSON.parse(changes[0].new_values)).toEqual({ ...facts, state: 'unidentified', reversal: false, base_amount: 123450, fx_rate: null });
 
@@ -1370,2 +1370,115 @@ describe('refresh: merchants', () => {
 
+describe('refresh: reversals', () => {
+  const VOID = { ...TEMPLATE, name: 'void', pattern: TEMPLATE.pattern.replace('PAY', 'VOID'), amount_sign: 'credit' as const };
+  const HINTED = { ...VOID, reversal: true };
+  const marks = (): unknown[] => db.prepare(
+    'SELECT merchant_code AS code, state, reversal FROM ledger_transactions ORDER BY seq',
+  ).all();
+  const trace = (): unknown[] => db.prepare('SELECT set_by, state, category, reversal FROM ledger_classification_trace ORDER BY id').all();
+  const logged = (): unknown[] => db.prepare(`
+    SELECT kind, old_values ->> 'reversal' AS before, new_values ->> 'reversal' AS after FROM ledger_changes ORDER BY id
+  `).all();
+  const counted = (): boolean[] => store.listTransactions(OWNER, {
+    resolved: store.resolveFilter(OWNER, {}), order: 'ingest', limit: 50, text: false, changes: false,
+  }).rows.map((row) => row.counts_in_totals);
+
+  beforeEach(() => {
+    store.addCategory(OWNER, 'Food', {});
+    store.addMerchant(OWNER, { name: 'Cafe', patterns: ['cafe'], categories: ['Food'] }, {});
+  });
+
+  it('marks what a template with the hint reads, whatever its merchant', async () => {
+    templates.upsert('c-1', HINTED);
+    hold(message('m1', 'PAY 1 THB at Cafe', 1), message('m2', 'VOID 1 THB at Cafe', 2), message('m3', 'VOID 2 THB', 3));
+    await refresh();
+    expect(marks()).toEqual([
+      { code: 'Cafe', state: 'auto', reversal: 0 }, { code: 'Cafe', state: 'auto', reversal: 1 }, { code: null, state: 'unidentified', reversal: 1 },
+    ]);
+    expect(counted()).toEqual([true, false, false]);
+    expect(trace()).toEqual([
+      { set_by: 'auto', state: 'auto', category: 'Food', reversal: 0 },
+      { set_by: 'auto', state: 'auto', category: 'Food', reversal: 1 },
+      { set_by: 'auto', state: 'unidentified', category: null, reversal: 1 },
+    ]);
+    expect(logged()).toEqual([0, 1, 1].map((after) => ({ kind: 'new', before: null, after })));
+  });
+
+  it('follows the hint of the template on open transactions, with one log and one trace entry each time', async () => {
+    templates.upsert('c-1', VOID);
+    hold(message('m1', 'VOID 1 THB at Cafe'));
+    await refresh();
+    const [before] = transactions();
+    expect(counted()).toEqual([true]);
+
+    templates.upsert('c-1', HINTED);
+    await refresh();
+    await refresh();
+    expect(transactions()).toEqual([{ ...before, reversal: 1 }]);
+    expect(counted()).toEqual([false]);
+
+    templates.upsert('c-1', VOID);
+    await refresh();
+    expect(transactions()).toEqual([before]);
+    expect(counted()).toEqual([true]);
+    expect(logged()).toEqual([
+      { kind: 'new', before: null, after: 0 }, { kind: 'revised', before: 0, after: 1 }, { kind: 'revised', before: 1, after: 0 },
+    ]);
+    expect(trace()).toEqual([0, 1, 0].map((reversal) => ({ set_by: 'auto', state: 'auto', category: 'Food', reversal })));
+  });
+
+  it('writes one trace entry when the mark and the merchant change together', async () => {
+    hold(message('m1', 'PAY 1 THB at Cafe'));
+    templates.upsert('c-1', HINTED);
+    await refresh();
+    hold(message('m1', 'VOID 1 THB at Elsewhere'));
+    await refresh();
+    expect(marks()).toEqual([{ code: 'Elsewhere', state: 'unidentified', reversal: 1 }]);
+    expect(trace()).toHaveLength(2);
+  });
+
+  it('leaves a checked transaction as it is when the hint is added or removed', async () => {
+    templates.upsert('c-1', VOID);
+    hold(message('m1', 'VOID 1 THB at Cafe', 1));
+    await refresh();
+    const [{ id: first }] = transactions();
+    store.classify(OWNER, [{ transaction_id: first, category: 'Food' }], {});
+    templates.upsert('c-1', HINTED);
+    hold(message('m1', 'VOID 1 THB at Cafe', 1), message('m2', 'VOID 2 THB', 2));
+    await refresh();
+    const second = transactions()[1].id;
+    store.classify(OWNER, [{ transaction_id: second, refunded: true }], {});
+    const before = [transactions(), trace(), logged()];
+    expect(marks()).toEqual([{ code: 'Cafe', state: 'checked', reversal: 0 }, { code: null, state: 'checked', reversal: 1 }]);
+
+    for (const template of [VOID, HINTED]) {
+      templates.upsert('c-1', template);
+      await refresh();
+      expect([transactions(), trace(), logged()]).toEqual(before);
+    }
+  });
+
+  it('keeps the mark through a merchant write and when no template reads the message any more', async () => {
+    templates.upsert('c-1', HINTED);
+    hold(message('m1', 'VOID 1 THB at Cafe'));
+    await refresh();
+    store.deleteMerchant(OWNER, 'Cafe', {});
+    templates.setActive('c-1', 'void', false);
+    await refresh();
+    expect(marks()).toEqual([{ code: 'Cafe', state: 'unidentified', reversal: 1 }]);
+    expect(trace()).toEqual([
+      { set_by: 'auto', state: 'auto', category: 'Food', reversal: 1 }, { set_by: 'auto', state: 'unidentified', category: null, reversal: 1 },
+    ]);
+  });
+
+  it('keeps the mark in the log entry of a late rate', async () => {
+    templates.upsert('c-1', HINTED);
+    hold(message('m1', 'VOID 10 USD'));
+    await refresh();
+    quotes.set('2026-06-01 USD', 33);
+    now += 3_600_000;
+    await refresh();
+    expect(logged()).toEqual([{ kind: 'new', before: null, after: 1 }, { kind: 'valued', before: 1, after: 1 }]);
+  });
+});
+
 describe('requestRange: marks', () => {
diff --git a/packages/bank-mcp/src/ledger/template-check.test.ts b/packages/bank-mcp/src/ledger/template-check.test.ts
index 35f5f35..8ab667d 100644
--- a/packages/bank-mcp/src/ledger/template-check.test.ts
+++ b/packages/bank-mcp/src/ledger/template-check.test.ts
@@ -167,2 +167,16 @@ describe('template check: changed transactions', () => {
 
+  it('lists a transaction whose reversal mark alone changes, and its token covers the mark', async () => {
+    const hinted = set({ ...PAY, reversal: true });
+    messages('PAY 1 THB', 'PAY 2 THB');
+    await ingest(set(PAY));
+    db.prepare("UPDATE ledger_transactions SET state = 'checked' WHERE seq = 2").run();
+    const write = { before: set(PAY), after: hinted, written: ['pay'] };
+    const taken = snapshot(write);
+    const { changed } = await refresher.templateEffect(OWNER, taken);
+    expect(changed).toEqual([{ seq: 1, id: expect.any(String), before: expect.objectContaining({ reversal: false }), after: { ...changed[0].before, reversal: true } }]);
+    db.prepare('UPDATE ledger_transactions SET reversal = 1 WHERE seq = 1').run();
+    expect(snapshot(write).token).not.toBe(taken.token);
+    expect((await refresher.templateEffect(OWNER, snapshot(write))).changed).toEqual([]);
+  });
+
   it('leaves out a checked transaction', async () => {
diff --git a/packages/bank-mcp/src/template-rollback.test.ts b/packages/bank-mcp/src/template-rollback.test.ts
index 188955d..fdf6bfd 100644
--- a/packages/bank-mcp/src/template-rollback.test.ts
+++ b/packages/bank-mcp/src/template-rollback.test.ts
@@ -48,2 +48,16 @@ describe('template files after a rollback to v0.2.0', () => {
 
+  it('gives the old loader a template with a reversal hint, which it reads as before', async () => {
+    const hinted = { ...PAY, reversal: true };
+    store.upsert(CHAT, hinted);
+    const { templates } = previous.loadTemplates(CHAT, dir);
+    const active = previous.filterByTime(templates, AT);
+    expect(active).toEqual([hinted]);
+    expect(await matchTemplate(regex, 'PAY 12.50 THB on 31/05/2026', active)).toMatchObject({
+      template: { name: 'pay' }, captures: { original_amount: '12.50', original_currency: 'THB', date: '31/05/2026' },
+    });
+
+    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'x' }, dir);
+    expect(store.load(CHAT).templates).toEqual([hinted, { name: 'other', pattern: 'x' }]);
+  });
+
   it('keeps timezone, deactivation and own end when the old release writes the file', () => {
diff --git a/packages/bank-mcp/src/tools/list-transactions.test.ts b/packages/bank-mcp/src/tools/list-transactions.test.ts
index 62254cc..bbc7dbd 100644
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -510,3 +510,3 @@ describe('list_transactions answer', () => {
         direction: 'out', base_amount: '1234.50', rate: null, converted: false, balance_mismatch: false, merchant_code: 'lunch', account_identifier: null, account: null, card: null, state: 'unidentified',
-        merchant: null, category: null, suggested_categories: [], refunded: false,
+        merchant: null, category: null, suggested_categories: [], reversal: false, refunded: false,
         needs_review: true, counts_in_totals: true, possible_duplicates: [],
@@ -683,3 +683,3 @@ describe('list_transactions changes', () => {
     const body = await list({ filter: { changed_since: '2026-06-06' }, include_changes: true });
-    const same = { direction: 'out', occurred_at: null, account_identifier: null, state: 'unidentified' };
+    const same = { direction: 'out', occurred_at: null, account_identifier: null, state: 'unidentified', reversal: false };
     const before = {
@@ -720,2 +720,10 @@ describe('list_transactions changes', () => {
 
+  it('shows false for the reversal mark that an old entry lacks', async () => {
+    pay(CARD, '-10 THB 2026-06-05 book');
+    await list();
+    (store as unknown as { db: Database }).db.prepare(`UPDATE ledger_changes SET new_values = json_remove(new_values, '$.reversal')`).run();
+    const [row] = (await list({ include_changes: true })).transactions;
+    expect(row.changes).toMatchObject([{ kind: 'new', new_values: { reversal: false } }]);
+  });
+
   it('keeps the row and shows unreadable when no template reads the new text', async () => {
diff --git a/packages/bank-mcp/src/tools/manage-templates.test.ts b/packages/bank-mcp/src/tools/manage-templates.test.ts
index 9a6462c..9da0364 100644
--- a/packages/bank-mcp/src/tools/manage-templates.test.ts
+++ b/packages/bank-mcp/src/tools/manage-templates.test.ts
@@ -241,2 +241,33 @@ describe('manage_templates: the effect', () => {
 
+  it('shows the transactions whose reversal mark the hint changes, and the next refresh sets it', async () => {
+    hold(ALICE, ...pays(2));
+    await confirm(upsert(PAY));
+    const rows = await transactions();
+    const [open, checked] = rows;
+    await client.callTool({ name: 'classify_transactions', arguments: { answers: [{ transaction_id: checked.id, refunded: true }] } });
+    const kept = (await transactions())[1];
+    for (const [template, reversal] of [[{ ...PAY, reversal: true }, true], [PAY, false]] as const) {
+      const before = file();
+      const { effect } = await body(upsert(template));
+      expect(effect.changed_transactions).toMatchObject({
+        count: 1, items: [{ id: open.id, old_values: { reversal: !reversal }, new_values: { reversal } }],
+      });
+      expect(file()).toBe(before);
+      expect((await transactions())[0].reversal).toBe(!reversal);
+      await confirm(upsert(template));
+      expect(await transactions()).toEqual([{ ...open, reversal, counts_in_totals: !reversal }, kept]);
+    }
+  });
+
+  it('lists the hint of a template and refuses one that is no boolean', async () => {
+    await confirm(upsert({ ...PAY, reversal: true }));
+    expect((await body({ action: 'list' })).templates).toMatchObject([{ name: 'pay', reversal: true }]);
+    const before = file();
+    expect((await body(upsert({ ...PAY, reversal: 'yes' }))).error)
+      .toMatchObject({ code: 'invalid_argument', details: { field: 'template.reversal' } });
+    expect(file()).toBe(before);
+    const tool = (await client.listTools()).tools.find(({ name }) => name === 'manage_templates')!;
+    expect(tool.inputSchema.properties).toMatchObject({ template: { properties: { reversal: { type: 'boolean' } } } });
+  });
+
   it('shows each owner only their own messages', async () => {
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger packages/bank-mcp/src/tools packages/bank-mcp/src/template-rollback.test.ts`

Expected: FAIL in the new tests and in the two exact expectations, because `reversal` is `undefined`, missing or `0`. The test of v0.2.0 passes already: it proves that the old loader needs nothing.

- [ ] **Step 3: Write the code**

SQLite returns 0 or 1 for the mark. Every row that feeds a comparison or a log entry goes through `fromValuesRow`; without it `0` and `false` differ, and each refresh would log a change.

```diff
diff --git a/packages/bank-mcp/src/ledger/facts.ts b/packages/bank-mcp/src/ledger/facts.ts
index 4229b97..8aaf142 100644
--- a/packages/bank-mcp/src/ledger/facts.ts
+++ b/packages/bank-mcp/src/ledger/facts.ts
@@ -30,2 +30,4 @@ export interface MessageRead {
   account: AccountFigures;
+  /** The template says that its messages report a cancelled charge. */
+  reversal: boolean;
 }
@@ -54,3 +56,3 @@ export function currencyCode(text: string): string {
 export function readFacts(
-  match: TemplateMatch<TransactionTemplate & { timezone?: string }>,
+  match: TemplateMatch<TransactionTemplate & { timezone?: string; reversal?: boolean }>,
   aliases: Record<string, string>,
@@ -73,3 +75,3 @@ export function readFacts(
   };
-  return { facts, account: readAccount(match, aliases) };
+  return { facts, account: readAccount(match, aliases), reversal: template.reversal === true };
 }
diff --git a/packages/bank-mcp/src/ledger/filter.ts b/packages/bank-mcp/src/ledger/filter.ts
index d899f36..fe9d443 100644
--- a/packages/bank-mcp/src/ledger/filter.ts
+++ b/packages/bank-mcp/src/ledger/filter.ts
@@ -64,3 +64,3 @@ export const FILTER_SCHEMA = {
     amount_max: decimal('Largest amount, included, in the currency of each transaction.'),
-    counts_in_totals: { type: 'boolean', description: 'false selects transactions left out of income and spending, such as internal transfers and refunded ones.' },
+    counts_in_totals: { type: 'boolean', description: 'false selects transactions left out of income and spending, such as internal transfers, reversals and refunded ones.' },
   },
diff --git a/packages/bank-mcp/src/ledger/ledger-store.ts b/packages/bank-mcp/src/ledger/ledger-store.ts
index d395429..ff2853d 100644
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -171,4 +171,10 @@ export interface TransactionQuery {
 
-/** What a log entry holds of a transaction; entries written before base amounts existed lack the two names. */
-export type LoggedValues = TransactionFacts & { state: LedgerTransaction['state'] } & Partial<Valuation>;
+/** What a log entry holds of a transaction; entries written before base amounts or reversals existed lack those names. */
+export type LoggedValues = TransactionFacts & { state: LedgerTransaction['state']; reversal?: boolean } & Partial<Valuation>;
+
+/** Logged values as SQLite returns them. */
+type ValuesRow = Omit<LoggedValues, 'reversal'> & { reversal: number };
+const fromValuesRow = <T extends ValuesRow>(row: T): Omit<T, 'reversal'> & { reversal: boolean } => (
+  { ...row, reversal: row.reversal === 1 }
+);
 
@@ -207,2 +213,4 @@ export interface LedgerTransaction extends TransactionFacts {
   suggested_categories: string[];
+  /** The bank reported a charge as cancelled: its template has the reversal hint. */
+  reversal: boolean;
   /** The owner marked it as refunded in full. */
@@ -971,9 +979,17 @@ export class LedgerStore {
 
-  /** Gives an open transaction its classification, with a trace entry when it is another one. A checked one is left alone. */
-  private applyClassification(id: string, { state, merchant, category }: Classification, now: number): boolean {
+  /**
+   * Gives an open transaction its classification, with a trace entry when it is another one. A checked one is left alone.
+   * Only a read of its message knows the reversal mark; without it the mark stays.
+   */
+  private applyClassification(id: string, { state, merchant, category }: Classification, now: number, reversal?: boolean): boolean {
     const { changes } = this.prepared(`
-      UPDATE ledger_transactions AS t SET state = @state, merchant_id = @merchant, category_id = @category
+      UPDATE ledger_transactions AS t
+         SET state = @state, merchant_id = @merchant, category_id = @category, reversal = COALESCE(@reversal, t.reversal)
       WHERE t.id = @id AND ${OPEN}
-        AND (t.state <> @state OR t.merchant_id IS NOT @merchant OR t.category_id IS NOT @category)
-    `).run({ id, state, merchant: merchant?.id ?? null, category: category?.id ?? null });
+        AND (t.state <> @state OR t.merchant_id IS NOT @merchant OR t.category_id IS NOT @category
+             OR t.reversal <> COALESCE(@reversal, t.reversal))
+    `).run({
+      id, state, merchant: merchant?.id ?? null, category: category?.id ?? null,
+      reversal: reversal === undefined ? null : Number(reversal),
+    });
     if (changes > 0) this.traceClassification(id, 'auto', now);
@@ -1099,3 +1115,3 @@ export class LedgerStore {
              t.id AS transaction_id, t.seq, t.amount, t.currency, t.direction, t.date, t.occurred_at,
-             t.account_identifier, t.merchant_code, t.state, t.base_amount, t.fx_rate
+             t.account_identifier, t.merchant_code, t.state, t.reversal, t.base_amount, t.fx_rate
       FROM ledger_messages m
@@ -1103,3 +1119,3 @@ export class LedgerStore {
       WHERE m.source = ? ORDER BY m.created_at_ms, m.id
-    `).all(this.sourceNumber(owner, source)) as Array<LoggedValues & {
+    `).all(this.sourceNumber(owner, source)) as Array<ValuesRow & {
       id: string; createdAtMs: number; text: string; imported: number; unreadable: number;
@@ -1111,3 +1127,3 @@ export class LedgerStore {
       unreadable: unreadable === 1,
-      transaction: transaction_id === null ? null : { id: transaction_id, seq, values },
+      transaction: transaction_id === null ? null : { id: transaction_id, seq, values: fromValuesRow(values) },
     }));
@@ -1130,3 +1146,5 @@ export class LedgerStore {
   newValues(owner: string, read: MessageRead, base: string, rules = this.merchantRules(owner)): LoggedValues & Valuation {
-    return { ...read.facts, state: rules.classify(read.facts.merchant_code).state, ...this.value(owner, read, base) };
+    return {
+      ...read.facts, state: rules.classify(read.facts.merchant_code).state, reversal: read.reversal, ...this.value(owner, read, base),
+    };
   }
@@ -1233,3 +1251,3 @@ export class LedgerStore {
       SELECT t.id, s.provider, s.source_id, t.seq, t.first_seen_at, t.amount, t.currency, t.direction, t.date,
-             t.occurred_at, t.account_identifier, t.merchant_code, t.state, t.refunded, t.base_amount, t.fx_rate,
+             t.occurred_at, t.account_identifier, t.merchant_code, t.state, t.reversal, t.refunded, t.base_amount, t.fx_rate,
              t.balance_mismatch,
@@ -1254,6 +1272,6 @@ export class LedgerStore {
       LedgerTransaction,
-      'needs_review' | 'counts_in_totals' | 'refunded' | 'possible_duplicates' | 'balance_mismatch' | 'account' | 'card' | 'changes'
+      'needs_review' | 'counts_in_totals' | 'reversal' | 'refunded' | 'possible_duplicates' | 'balance_mismatch' | 'account' | 'card' | 'changes'
       | 'suggested_categories'
     > & {
-      seq: number; needs_review: number; counts_in_totals: number; refunded: number; possible_duplicates: string; balance_mismatch: number;
+      seq: number; needs_review: number; counts_in_totals: number; reversal: number; refunded: number; possible_duplicates: string; balance_mismatch: number;
       account_id: string | null; account_name: string; card_id: string | null; own_name: string;
@@ -1274,2 +1292,3 @@ export class LedgerStore {
         counts_in_totals: row.counts_in_totals === 1,
+        reversal: row.reversal === 1,
         refunded: row.refunded === 1,
@@ -1458,6 +1477,6 @@ export class LedgerStore {
       SELECT id, amount, currency, direction, date, occurred_at, account_identifier, merchant_code, state,
-             base_amount, fx_rate
+             reversal, base_amount, fx_rate
       FROM ledger_transactions WHERE owner = ? AND source = ? AND base_amount IS NULL ORDER BY seq
-    `).all(owner, sourceNumber) as Array<LoggedValues & { id: string }>;
-    for (const { id, ...before } of rows) {
+    `).all(owner, sourceNumber) as Array<ValuesRow & { id: string }>;
+    for (const { id, ...before } of rows.map(fromValuesRow)) {
       const value = valueOf(before, null, base, this.storedRate(owner, before.date, before.currency, base));
@@ -1540,10 +1559,10 @@ export class LedgerStore {
    * the base amount are replaced only by others, and never on a checked
-   * transaction; the classification follows the merchant code.
+   * transaction; the classification follows the merchant code and the hint of the template.
    */
   private applyReread(owner: string, id: string, read: MessageRead, base: string, rules: MerchantRules, now: number): void {
-    const before = this.prepared(`
+    const before = fromValuesRow(this.prepared(`
       SELECT amount, currency, direction, date, occurred_at, account_identifier, merchant_code, state,
-             base_amount, fx_rate
+             reversal, base_amount, fx_rate
       FROM ledger_transactions WHERE id = ?
-    `).get(id) as LoggedValues;
+    `).get(id) as ValuesRow);
     if (before.state === 'checked') return;
@@ -1562,3 +1581,3 @@ export class LedgerStore {
     `).run({ ...after, id });
-    this.applyClassification(id, rules.classify(after.merchant_code), now);
+    this.applyClassification(id, rules.classify(after.merchant_code), now, read.reversal);
     this.logChange(owner, id, 'revised', now, before, after);
@@ -1590,3 +1609,3 @@ export class LedgerStore {
         (id, owner, source, seq, first_seen_at, amount, currency, direction, date, occurred_at,
-         account_identifier, merchant_code, state, merchant_id, category_id, base_amount, fx_rate, balance, balance_currency,
+         account_identifier, merchant_code, state, merchant_id, category_id, reversal, base_amount, fx_rate, balance, balance_currency,
          balance_mismatch)
@@ -1596,3 +1615,3 @@ export class LedgerStore {
          @now, @amount, @currency, @direction, @date, @occurred_at, @account_identifier, @merchant_code, @state,
-         @merchant_id, @category_id, @base_amount, @fx_rate, @balance, @balance_currency, @balance_mismatch)
+         @merchant_id, @category_id, @reversal, @base_amount, @fx_rate, @balance, @balance_currency, @balance_mismatch)
     `).run({
@@ -1601,2 +1620,3 @@ export class LedgerStore {
       category_id: category?.id ?? null,
+      reversal: read.reversal ? 1 : 0,
       balance: read.account.balance,
diff --git a/packages/bank-mcp/src/template-store.ts b/packages/bank-mcp/src/template-store.ts
index 03acc27..b9e480c 100644
--- a/packages/bank-mcp/src/template-store.ts
+++ b/packages/bank-mcp/src/template-store.ts
@@ -21,2 +21,6 @@ export const NamedTemplateSchema = TransactionTemplateSchema.extend({
   ),
+  reversal: z.boolean().optional().describe(
+    'true when the messages this template reads report a charge that the bank cancelled. ' +
+    'The expense ledger marks their transactions as reversals and leaves them out of the totals.'
+  ),
 });
diff --git a/packages/bank-mcp/src/tools/list-transactions.ts b/packages/bank-mcp/src/tools/list-transactions.ts
index 85bca2d..a8bbe60 100644
--- a/packages/bank-mcp/src/tools/list-transactions.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.ts
@@ -35,3 +35,4 @@ const DESCRIPTION =
   'category is the name of the transaction\'s category of manage_categories, null without one; classify_transactions stores the owner\'s answer. ' +
-  'refunded marks a purchase refunded in full. counts_in_totals is false for an internal transfer and a refunded transaction: they are no income or spending. ' +
+  'reversal marks a message in which the bank cancelled a charge; the cancelled charge is a row of its own that the owner marks as refunded. ' +
+  'refunded marks a purchase refunded in full. counts_in_totals is false for an internal transfer, a reversal and a refunded transaction: they are no income or spending. ' +
   'classification_revision is the expected_revision of classify_transactions. ' +
@@ -96,2 +97,3 @@ function toRow(
     suggested_categories: row.suggested_categories,
+    reversal: row.reversal,
     refunded: row.refunded,
diff --git a/packages/bank-mcp/src/tools/logged-values.ts b/packages/bank-mcp/src/tools/logged-values.ts
index 737e563..f4176b6 100644
--- a/packages/bank-mcp/src/tools/logged-values.ts
+++ b/packages/bank-mcp/src/tools/logged-values.ts
@@ -6,5 +6,6 @@ export function toLoggedValues(values: LoggedValues | null, base: string): Recor
   if (values === null) return null;
-  const { base_amount: baseAmount = null, fx_rate: rate = null, ...rest } = values;
+  const { base_amount: baseAmount = null, fx_rate: rate = null, reversal = false, ...rest } = values;
   return {
     ...rest,
+    reversal,
     amount: formatAmount(values.amount, minorDigits(values.currency)),
diff --git a/packages/bank-mcp/src/tools/manage-templates.ts b/packages/bank-mcp/src/tools/manage-templates.ts
index 00eb608..1022dce 100644
--- a/packages/bank-mcp/src/tools/manage-templates.ts
+++ b/packages/bank-mcp/src/tools/manage-templates.ts
@@ -76,2 +76,3 @@ const PATTERN_RULES =
   'timezone: IANA name for dates the message writes without an offset, when it differs from the timezone of the source. ' +
+  'reversal: true when the messages report a cancelled charge: their transactions stay out of the totals, and the owner marks the cancelled charge itself as refunded. ' +
   'active is ignored here: use the actions deactivate and reactivate.';
```

- [ ] **Step 4: Run the Verify command of the task**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/bank-mcp/src/template-store.ts packages/bank-mcp/src/template-rollback.test.ts packages/bank-mcp/src/ledger/{facts.ts,facts.test.ts,filter.ts,ledger-store.ts,ledger-store.test.ts,merchants.test.ts,refresh.test.ts,template-check.test.ts} packages/bank-mcp/src/tools/{list-transactions.ts,list-transactions.test.ts,logged-values.ts,manage-templates.ts,manage-templates.test.ts} openspec/changes/recognise-reversals/tasks.md
git commit -m "feat(bank-mcp): mark reversals by a template hint" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

## Task 1.2: An answer by the id alone

**Files:**
- Modify: `packages/bank-mcp/src/ledger/answers.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts` (`planAnswer`), `packages/bank-mcp/src/tools/classify-transactions.ts` (description)
- Test: `packages/bank-mcp/src/tools/classify-transactions.test.ts`

**Interfaces**

- Consumes: the column `reversal` and `LedgerTransaction.reversal` (1.1).
- Produces: `parseAnswers` returns an `Answer` with neither `category` nor `refunded`; `planAnswer` refuses it with field `answers[i]` unless the transaction is a reversal.

- [ ] **Step 1: Write the tests**

```diff
diff --git a/packages/bank-mcp/src/tools/classify-transactions.test.ts b/packages/bank-mcp/src/tools/classify-transactions.test.ts
index 916a261..a98fc3d 100644
--- a/packages/bank-mcp/src/tools/classify-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/classify-transactions.test.ts
@@ -308,2 +308,57 @@ describe('classify_transactions on a checked transaction', () => {
 
+describe('classify_transactions on a reversal', () => {
+  const mark = (...marked: string[]): void => {
+    for (const shop of marked) database().prepare('UPDATE ledger_transactions SET reversal = 1 WHERE id = ?').run(ids[shop]);
+  };
+  const reversed = (category: string | null, refunded: 0 | 1, at = NOW): unknown => ({ ...(entry(category, refunded, at) as Args), reversal: 1 });
+
+  it('checks an open one by its id alone, and refuses that for any other transaction', async () => {
+    mark('shoes', 'taxi');
+    await refused([{ transaction_id: ids.shoes }, { transaction_id: ids.lunch }], { code: 'invalid_argument', details: { field: 'answers[1]' } });
+    expect(await classify([{ transaction_id: ids.shoes }, { transaction_id: ids.taxi, category: 'Food' }]))
+      .toEqual({ checked: 2, changed: 0, open: 2, classification_revision: 2 });
+    expect(await row('shoes')).toMatchObject({
+      state: 'checked', reversal: true, category: null, refunded: false, needs_review: false, counts_in_totals: false,
+    });
+    expect(await row('taxi')).toMatchObject({ state: 'checked', reversal: true, category: 'Food', counts_in_totals: false });
+    expect([trace('shoes'), trace('taxi')]).toEqual([[INGESTED, reversed(null, 0)], [INGESTED, reversed('Food', 0)]]);
+  });
+
+  it('keeps the category of its merchant when it is answered by its id alone', async () => {
+    mark('lunch');
+    await call('manage_merchants', { action: 'add_merchant', name: 'Lunch', patterns: ['lunch'], categories: ['Food'] });
+    expect(await classify([{ transaction_id: ids.lunch }])).toMatchObject({ checked: 1 });
+    expect(await row('lunch')).toMatchObject({ state: 'checked', merchant: 'Lunch', category: 'Food', reversal: true });
+  });
+
+  it('changes nothing when a checked one is named by its id alone, and refuses that for a checked one without the mark', async () => {
+    mark('shoes');
+    await classify([{ transaction_id: ids.shoes }, { transaction_id: ids.lunch, category: 'Food' }]);
+    const before = written();
+    expect(await classify([{ transaction_id: ids.shoes }])).toEqual({ checked: 0, changed: 0, open: 2, classification_revision: 2 });
+    expect(written()).toEqual(before);
+    await refused([{ transaction_id: ids.lunch }], { code: 'invalid_argument', details: { field: 'answers[0]' } });
+  });
+
+  it('checks an open one with refunded: false alone, and leaves both marks as they are', async () => {
+    mark('shoes');
+    expect(await classify([{ transaction_id: ids.shoes, refunded: false }])).toMatchObject({ checked: 1, changed: 0 });
+    expect(await row('shoes')).toMatchObject({ state: 'checked', category: null, refunded: false, reversal: true });
+  });
+
+  it('lets the refunded mark go without a category, because the reversal mark stays as the answer', async () => {
+    mark('shoes');
+    await classify([{ transaction_id: ids.shoes, refunded: true }]);
+    expect(await classify([{ transaction_id: ids.shoes, refunded: false }])).toMatchObject({ changed: 1 });
+    expect(await row('shoes')).toMatchObject({ state: 'checked', category: null, refunded: false, reversal: true, counts_in_totals: false });
+  });
+
+  it('answers an id alone that this owner does not have with not_found', async () => {
+    owner = BOB;
+    const [bobs] = await rows();
+    owner = ALICE;
+    for (const id of [bobs.id, 'nope']) await refused([{ transaction_id: id }], { code: 'not_found', details: { transaction_id: id } });
+  });
+});
+
 describe('classify_transactions write keys', () => {
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/classify-transactions.test.ts`

Expected: FAIL in the tests of the new `describe`, because an id alone is `invalid_argument` whatever it names. The existing test of an id alone stays as it is and passes.

- [ ] **Step 3: Write the code**

The order of the refusals is in `design.md`, Answers.

```diff
diff --git a/packages/bank-mcp/src/ledger/answers.ts b/packages/bank-mcp/src/ledger/answers.ts
index 778f383..dd06e79 100644
--- a/packages/bank-mcp/src/ledger/answers.ts
+++ b/packages/bank-mcp/src/ledger/answers.ts
@@ -4,3 +4,3 @@ import { labelKey, optionalBoolean, parseText } from './validation';
 
-/** The owner's answer for one transaction; what is not given stays as it is. */
+/** The owner's answer for one transaction; what is not given stays as it is. A reversal may be named by its id alone. */
 export interface Answer {
@@ -58,3 +58,2 @@ export function parseAnswers(value: unknown): Answer[] {
     const refunded = optionalBoolean(input.refunded, `${field}.refunded`);
-    if (category === undefined && refunded === undefined) throw invalidArgument(field, `${field} needs a category or refunded`);
     return { transaction_id: id, category, refunded };
diff --git a/packages/bank-mcp/src/ledger/ledger-store.ts b/packages/bank-mcp/src/ledger/ledger-store.ts
index ff2853d..cf7f523 100644
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -1045,5 +1045,10 @@ export class LedgerStore {
     const id = answer.transaction_id;
-    const before = this.prepared('SELECT state, category_id, refunded FROM ledger_transactions WHERE owner = ? AND id = ?')
-      .get(owner, id) as { state: LedgerTransaction['state']; category_id: number | null; refunded: 0 | 1 } | undefined;
+    const before = this.prepared('SELECT state, category_id, refunded, reversal FROM ledger_transactions WHERE owner = ? AND id = ?')
+      .get(owner, id) as { state: LedgerTransaction['state']; category_id: number | null; refunded: 0 | 1; reversal: 0 | 1 } | undefined;
     if (!before) throw unknownTransaction(id);
+    // The mark of the bank is an answer by itself, so the owner only has to name the transaction.
+    const reversal = before.reversal === 1;
+    if (!reversal && answer.category === undefined && answer.refunded === undefined) {
+      throw invalidArgument(field, `${field} needs a category or refunded: only a reversal is answered by its id alone`);
+    }
     let categoryId = before.category_id;
@@ -1058,6 +1063,6 @@ export class LedgerStore {
     const wasChecked = before.state === 'checked';
-    if (!wasChecked && answer.category === undefined && answer.refunded !== true) {
+    if (!wasChecked && !reversal && answer.category === undefined && answer.refunded !== true) {
       throw invalidArgument(`${field}.category`, `${field} needs a category or refunded: true, because the transaction is still open`);
     }
-    if (categoryId === null && refunded === 0) {
+    if (categoryId === null && refunded === 0 && !reversal) {
       throw invalidArgument(`${field}.category`, `${field} needs a category: without the refunded mark the transaction would have no answer`);
diff --git a/packages/bank-mcp/src/tools/classify-transactions.ts b/packages/bank-mcp/src/tools/classify-transactions.ts
index b8e4812..0d7a049 100644
--- a/packages/bank-mcp/src/tools/classify-transactions.ts
+++ b/packages/bank-mcp/src/tools/classify-transactions.ts
@@ -15,4 +15,4 @@ const DESCRIPTION =
   'Store the owner\'s answers for transactions of the expense ledger. ' +
-  '`answers` has one entry per transaction, with its category of manage_categories, refunded: true for a purchase that was refunded in full, or both; ' +
-  'what an entry leaves out stays as it is. Any number of transactions fits in one call, and either all answers are stored or none. ' +
+  '`answers` has one entry per transaction, with its category of manage_categories, refunded: true for a purchase that was refunded in full or whose charge the bank cancelled, or both; ' +
+  'what an entry leaves out stays as it is. A row with reversal: true needs neither: its id alone checks it. Any number of transactions fits in one call, and either all answers are stored or none. ' +
   'Send only what the owner decided: an answered transaction becomes checked, no longer needs review, and never becomes open again. ' +
@@ -20,3 +20,3 @@ const DESCRIPTION =
   'A later answer replaces an earlier one, for one checked transaction per call. ' +
-  'The mark can be taken off with refunded: false; a transaction without a category then needs one in the same entry. ' +
+  'The mark can be taken off with refunded: false; a transaction without a category that is no reversal then needs one in the same entry. ' +
   'The answer gives checked, the number of open transactions that became checked; changed, the number of checked ones with another answer; ' +
```

- [ ] **Step 4: Run the Verify command of the task**

Run: `pnpm run lint && pnpm run build && pnpm exec vitest run packages/bank-mcp packages/server`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/bank-mcp/src/ledger/answers.ts packages/bank-mcp/src/ledger/ledger-store.ts packages/bank-mcp/src/tools/classify-transactions.ts packages/bank-mcp/src/tools/classify-transactions.test.ts openspec/changes/recognise-reversals/tasks.md
git commit -m "feat(bank-mcp): answer a reversal by its id alone" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

## Task 2.1: Guides, README and architecture

**Files:**
- Modify: `manage_templates.md`, `list_transactions.md` and `classify_transactions.md` in `packages/bank-mcp/docs/guide/tools/`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1: Edit the documents**

```diff
diff --git a/README.md b/README.md
index 8d091c3..621856e 100644
--- a/README.md
+++ b/README.md
@@ -75 +75 @@ ledger feature:
-   then `checked` and off the review list, and no later message or template changes it. Internal transfers and refunded
+   then `checked` and off the review list, and no later message or template changes it. Internal transfers, reversals and refunded
@@ -103 +103 @@ Some LINE channels (e.g. UOB Thai, CardX Thailand, SCB Connect) deliver bank not
-Templates support `valid_from` / `valid_until` (ISO 8601 with timezone) so old messages use old templates and new ones use new templates when a bank changes format.
+Templates support `valid_from` / `valid_until` (ISO 8601 with timezone) so old messages use old templates and new ones use new templates when a bank changes format. A template with `reversal: true` reads the messages that report a cancelled charge: their transactions stay out of the totals, and the owner marks the cancelled charge itself as refunded.
diff --git a/docs/ARCHITECTURE.md b/docs/ARCHITECTURE.md
index 5ac03c4..524a526 100644
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -67 +67 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - `manage_templates` — CRUD for named regex templates (with `deactivate` / `reactivate` and an optional IANA `timezone`) + currency aliases, plus preset `list_presets` / `apply_preset` (additive-by-name), in the envelope with paged lists. Every write is two calls: the first returns its effect on the caller's recorded messages and a `confirm_token` (a fingerprint of the write, the templates and the record), the second saves the whole set under the ledger's idempotency, keyed per tool.
+  - `manage_templates` — CRUD for named regex templates (with `deactivate` / `reactivate`, an optional IANA `timezone` and an optional `reversal` hint) + currency aliases, plus preset `list_presets` / `apply_preset` (additive-by-name), in the envelope with paged lists. Every write is two calls: the first returns its effect on the caller's recorded messages and a `confirm_token` (a fingerprint of the write, the templates and the record), the second saves the whole set under the ledger's idempotency, keyed per tool.
@@ -73 +73 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - `classify_transactions` — stores the owner's `answers` (a category, the refunded mark or both per transaction), all or none, and answers with the numbers checked, changed and still open and the classification revision. It fetches nothing.
+  - `classify_transactions` — stores the owner's `answers` (a category, the refunded mark or both per transaction; a reversal by its id alone), all or none, and answers with the numbers checked, changed and still open and the classification revision. It fetches nothing.
@@ -82,0 +83 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
+  - **Reversals** — a template with `reversal: true` reads cancellation messages; `readFacts` passes the hint on beside the facts, and `ledger_transactions.reversal` keeps it as a mark of the classification. An insert stores it, and a re-read of an open transaction sets or clears it through `applyClassification`; merchant writes leave it alone, and so does everything on a checked transaction. It is among the logged values, so a changed hint alone lists the transaction in the effect of a template write and logs `revised`. `counts_in_totals` is false for it. Nothing ties it to the cancelled charge.
diff --git a/packages/bank-mcp/docs/guide/overview.md b/packages/bank-mcp/docs/guide/overview.md
index ad4933c..6e212dd 100644
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -23 +23,2 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark and makes the transaction `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer` and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
+- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark and makes the transaction `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
+- **A cancelled charge is two transactions:** a template with `reversal: true` marks the bank's cancellation message, which its `transaction_id` alone then checks. The cancelled charge itself is marked by the owner, with `refunded: true`.
diff --git a/packages/bank-mcp/docs/guide/tools/classify_transactions.md b/packages/bank-mcp/docs/guide/tools/classify_transactions.md
index d2e2637..655e0b4 100644
--- a/packages/bank-mcp/docs/guide/tools/classify_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/classify_transactions.md
@@ -3 +3 @@
-**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. Send only answers the owner gave, never a guess.
+**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. Send only answers the owner gave, never a guess.
@@ -25 +25 @@ An entry of `answers`:
-| `refunded` | `true` for a purchase that was refunded in full. `false` takes the mark off again. |
+| `refunded` | `true` for a purchase that was refunded in full, or for a charge that the bank cancelled. `false` takes the mark off again. |
@@ -37,0 +38 @@ An entry of `answers`:
+- A transaction with `reversal: true`, a message in which the bank reports a cancelled charge, needs neither: an entry with only its `transaction_id` checks it with the category it has. It stays out of the totals. The cancelled charge itself is another transaction, which the ledger does not look for: the owner marks that one with `refunded: true`.
@@ -40 +41 @@ An entry of `answers`:
-- An internal transfer and a refunded transaction have `counts_in_totals: false`: they are no income or spending. Their amounts stay as the bank reported them.
+- An internal transfer, a reversal and a refunded transaction have `counts_in_totals: false`: they are no income or spending. Their amounts stay as the bank reported them.
@@ -43 +44 @@ An entry of `answers`:
-- No transaction becomes open again. Taking the refunded mark off a transaction without a category needs a category in the same entry.
+- No transaction becomes open again. Taking the refunded mark off a transaction without a category needs a category in the same entry, unless it is a reversal. No answer changes the `reversal` mark.
@@ -64 +65 @@ The call works on the stored ledger and does not read LINE. Answers are not in t
-| `invalid_argument` | An empty list, a transaction named twice, an entry without a category or mark, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
+| `invalid_argument` | An empty list, a transaction named twice, an entry without a category or mark for a transaction that is no reversal, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
diff --git a/packages/bank-mcp/docs/guide/tools/list_transactions.md b/packages/bank-mcp/docs/guide/tools/list_transactions.md
index 7bd0eef..8aef362 100644
--- a/packages/bank-mcp/docs/guide/tools/list_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/list_transactions.md
@@ -74,0 +75 @@ A transaction with a known time belongs to the day of that time in the owner tim
+      "reversal": false,
@@ -101 +102,2 @@ A transaction with a known time belongs to the day of that time in the owner tim
-- `refunded` is `true` when the owner marked the transaction as refunded in full. Such a row and one in `internal transfer` have `counts_in_totals: false`.
+- `reversal` is `true` when the row is a message in which the bank reports a cancelled charge: its template has the `reversal` hint (`manage_templates`). The cancelled charge is a row of its own that still counts until the owner marks it as refunded.
+- `refunded` is `true` when the owner marked the transaction as refunded in full. Such a row, a reversal and one in `internal transfer` have `counts_in_totals: false`.
@@ -128 +130 @@ With `include_changes`, each row has `changes`, oldest entry first:
-The example is shortened: the values are `amount`, `currency`, `direction`, `date`, `occurred_at`, `account_identifier`, `merchant_code`, `state`, `base_amount` and `rate`. The last two are `null` when there is none, also in entries written before the ledger had base amounts.
+The example is shortened: the values are `amount`, `currency`, `direction`, `date`, `occurred_at`, `account_identifier`, `merchant_code`, `state`, `reversal`, `base_amount` and `rate`. The last two are `null` when there is none, also in entries written before the ledger had base amounts.
@@ -133 +135 @@ The example is shortened: the values are `amount`, `currency`, `direction`, `dat
-| `revised` | The bank message or the chat's templates changed, and with it the facts or the base amount of the transaction. A change of `state` alone, by a merchant or an answer, is not logged. | old and new |
+| `revised` | The bank message or the chat's templates changed, and with it the facts, the reversal mark or the base amount of the transaction. A change of `state` alone, by a merchant or an answer, is not logged. | old and new |
diff --git a/packages/bank-mcp/docs/guide/tools/manage_templates.md b/packages/bank-mcp/docs/guide/tools/manage_templates.md
index 685eb59..7417c78 100644
--- a/packages/bank-mcp/docs/guide/tools/manage_templates.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_templates.md
@@ -16,0 +17 @@
+- `reversal`: `true` when the messages this template reads report a charge that the bank cancelled. See **Cancelled charges**
@@ -61 +62 @@ The effect is worked out from every message your own expense ledger has recorded
-- `changed_transactions`: open transactions whose facts, base amount or rate would change, with old and new values, in ingest order; `state` is the one the merchants give. Follow `next_cursor` by repeating the first call with `cursor`; those pages carry no token. `base_amount: null` can mean that the ledger has not fetched the rate yet. Checked transactions are not changed.
+- `changed_transactions`: open transactions whose facts, reversal mark, base amount or rate would change, with old and new values, in ingest order; `state` is the one the merchants give. Follow `next_cursor` by repeating the first call with `cursor`; those pages carry no token. `base_amount: null` can mean that the ledger has not fetched the rate yet. Checked transactions are not changed.
@@ -91,0 +93,2 @@ A name, alias or preset that does not exist is `not_found`.
+**Cancelled charges:** Some banks send a message when a charge is cancelled. Give it a template of its own with `"reversal": true`. The ledger marks the transactions it reads with `reversal: true` and leaves them out of the totals, whatever their merchant and category. Adding or removing the hint on a saved template changes the mark of the open transactions it reads; the effect lists them first. A checked transaction keeps its mark. The ledger does not look for the charge that was cancelled: that one is a transaction of its own and still counts, so the owner marks it with `refunded: true` in `classify_transactions`.
+
diff --git a/packages/server/docs/guide/overview.md b/packages/server/docs/guide/overview.md
index 4a589d7..3764819 100644
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -25 +25,2 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark and makes the transaction `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer` and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
+- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark and makes the transaction `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
+- **A cancelled charge is two transactions:** a template with `reversal: true` marks the bank's cancellation message, which its `transaction_id` alone then checks. The cancelled charge itself is marked by the owner, with `refunded: true`.
```

- [ ] **Step 2: Run the Verify command of the task** in `tasks.md`. Expected: the tests pass and the command ends with status 0.

- [ ] **Step 3: Commit**

```bash
git add README.md docs/ARCHITECTURE.md packages/server/docs/guide/overview.md packages/bank-mcp/docs/guide/overview.md packages/bank-mcp/docs/guide/tools/{manage_templates,list_transactions,classify_transactions}.md openspec/changes/recognise-reversals/tasks.md
git commit -m "docs(bank-mcp): describe the reversal hint and mark" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

## Task 2.2: Gate

- [ ] **Step 1:** Check that the checkout is clean, then run `./verify task-end` with a shell timeout of at least 320 s. Expected: lint, build, OpenSpec validation and all tests pass. `pnpm run verify:all` is not needed: no Docker or line-client packaging file changes.
- [ ] **Step 2:** Record in `handoff.md` the results with the commit, the change size outside `openspec/changes/`, and the changed existing assertions: the exact row in `list-transactions.test.ts` and the exact log values in `refresh.test.ts` and `list-transactions.test.ts` gain `reversal: false`; the reads built in `ledger-store.test.ts` and `merchants.test.ts` gain `reversal: false`; `contracts.test.ts` is unchanged.
- [ ] **Step 3:** Commit it and run `./verify task-end` again before the push.

```bash
git add openspec/changes/recognise-reversals
git commit -m "docs(openspec): record the gate" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```
