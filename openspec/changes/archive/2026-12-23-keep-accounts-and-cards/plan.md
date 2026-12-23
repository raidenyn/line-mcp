Planning: detailed

# Keep Accounts and Their Cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The owner keeps accounts with cards under them through `manage_accounts`, and `list_transactions` shows and filters transactions by account and card.

**Architecture:** One table, `ledger_accounts`, holds accounts and cards; a card has a parent. `LedgerStore` writes it with the existing idempotency and revision rules. A transaction is tied to a record when a list is read, by a left join on source and exact identifier, so nothing is stored on it.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (contracts, order of checks, refusals), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Schema steps 1 to 3 are not edited; step 4 is appended.
- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`.
- Every argument rule is checked in the handler, inside `runTool`; `details.field` names the argument, a filter field as `filter.<field>`. Zod fields stay `z.unknown()`; their `.meta()` is what `tools/list` shows.
- Another owner's id is answered exactly like an unknown one: `not_found`.
- Texts have 1 to 200 characters after `trim()` (`LABEL_MAX`); pages hold 50 rows by default, at most 200.
- The refresh, the source port, the LINE cache and the older tools stay as they are.
- `pnpm run lint` passes. Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session.
- In a fresh worktree run `pnpm install` once before the first command.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test below:

1. The agent retries a write after a lost answer: the same answer, one record, one new revision (tasks 1.1, 1.2).
2. The same identifier is captured in two chats, or by two owners of one chat: only the record's own source matches (tasks 1.1, 2.1).
3. A bank message changes to name another card: the row moves with it (task 2.1).
4. The agent passes an identifier as a JSON number, or with white space around it (task 1.2).
5. The agent mixes up account and card ids in a filter: a clear `invalid_argument`, not an empty list (task 2.1).

## Dependencies and intermediate states

1.1 → 1.2 → 2.1 → 3.1 → 3.2. Every step below was run in a throwaway prototype at `7e8c902`. After 1.1 the table and store methods exist and no tool uses them. After 1.2 the owner can keep accounts, while `list_transactions` still answers every name in `accounts` and `cards` with `not_found`; its field descriptions change in 2.1 with the behaviour. Each state builds, passes its tests and can be merged.

---

## Task 1.1: Schema step 4 and the store

**Files:**
- Create: `packages/bank-mcp/src/ledger/accounts.ts`
- Modify: `packages/bank-mcp/src/ledger/schema.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts`
- Test: `packages/bank-mcp/src/ledger/ledger-store.test.ts`

**Interfaces produced**

`ledger/accounts.ts`:

```ts
/** An account of a source, as the owner keeps it. */
export interface LedgerAccount {
  id: string;
  provider: 'line';
  source_id: string;
  name: string;
  /** The text a template captures as `account`; `null` matches no transaction. */
  identifier: string | null;
  revision: number;
  created_at: number;
  updated_at: number;
}

/** A card under an account of the same source. */
export interface LedgerCard extends LedgerAccount {
  account_id: string;
}

export type AccountKind = 'account' | 'card';

/** Accounts and cards share one table; a card is a row with a parent. */
export interface AccountRow extends LedgerAccount {
  /** The ledger's own number of the source. */
  source: number;
  /** The order in which the owner added them. */
  seq: number;
  parent: string | null;
}

export const ACCOUNT_ROWS = `
  SELECT a.id, s.provider, s.source_id, a.name, a.identifier, a.revision, a.created_at, a.updated_at,
         a.source, a.seq, a.parent
  FROM ledger_accounts a
  JOIN ledger_sources s ON s.id = a.source`;

export const kindOf = (row: AccountRow): AccountKind => (row.parent === null ? 'account' : 'card');

/** The record as the tools show it. */
export function toAccount({ source: _source, seq: _seq, parent, ...account }: AccountRow): LedgerAccount | LedgerCard {
  return parent === null ? account : { ...account, account_id: parent };
}
```

`LedgerStore` (types exported from `ledger-store.ts`):

```ts
export interface AddAccountInput { source_id: string; name: string; identifier: string | null }
export interface AddCardInput { account_id: string; name: string; identifier: string }
/** `undefined` leaves a value as it is; `identifier: null` clears it; `account_id` only for a card. */
export interface AccountPatch { name?: string; identifier?: string | null; account_id?: string }

addAccount(owner: string, input: AddAccountInput, keys: WriteKeys): { account: LedgerAccount }
addCard(owner: string, input: AddCardInput, keys: WriteKeys): { card: LedgerCard }
updateAccount(owner: string, id: string, patch: Omit<AccountPatch, 'account_id'>, keys: WriteKeys): { account: LedgerAccount }
updateCard(owner: string, id: string, patch: AccountPatch, keys: WriteKeys): { card: LedgerCard }
accountPage(owner: string, sourceId: string | undefined, limit: number, after?: number): { accounts: LedgerAccount[]; last: number | null }
cardPage(owner: string, accountId: string | undefined, limit: number, after?: number): { cards: LedgerCard[]; last: number | null }
/** Used by 2.1 too. */
private requireAccount(owner: string, kind: AccountKind, id: string, field: string): AccountRow
```

- [ ] **Step 1: Write the failing tests**

```diff
diff --git a/packages/bank-mcp/src/ledger/ledger-store.test.ts b/packages/bank-mcp/src/ledger/ledger-store.test.ts
index f31bef0..22fbe29 100644
--- a/packages/bank-mcp/src/ledger/ledger-store.test.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.test.ts
@@ -33,5 +33,5 @@ describe('LedgerStore lifecycle', () => {
       expect(tables).toEqual(
         expect.arrayContaining([
-          'ledger_changes', 'ledger_idempotency', 'ledger_messages', 'ledger_owners',
+          'ledger_accounts', 'ledger_changes', 'ledger_idempotency', 'ledger_messages', 'ledger_owners',
           'ledger_schema_steps', 'ledger_sources', 'ledger_transactions',
         ]),
@@ -39,5 +39,5 @@ describe('LedgerStore lifecycle', () => {
       const db = new Database(path, { readonly: true });
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }]);
       } finally {
         db.close();
@@ -93,5 +93,5 @@ describe('LedgerStore lifecycle', () => {
           { owner: 'u-owner', base_currency: 'THB' },
         ]);
-        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }]);
+        expect(check.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }]);
       } finally {
         check.close();
@@ -128,5 +128,5 @@ describe('LedgerStore lifecycle', () => {
       const db = new Database(path, { readonly: true });
       try {
-        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }]);
+        expect(db.prepare('SELECT step FROM ledger_schema_steps').all()).toEqual([{ step: 1 }, { step: 2 }, { step: 3 }, { step: 4 }]);
       } finally {
         db.close();
@@ -181,5 +181,5 @@ describe('LedgerStore lifecycle', () => {
       const before = rows();
       const applied = applySchemaSteps(db, undefined, 1500);
-      expect(applied).toEqual([2, 3]);
+      expect(applied).toEqual([2, 3, 4]);
       expect(rows()).toEqual(before);
       const again = applySchemaSteps(db, undefined, 2000);
@@ -189,4 +189,5 @@ describe('LedgerStore lifecycle', () => {
         { step: 2, applied_at: 1500 },
         { step: 3, applied_at: 1500 },
+        { step: 4, applied_at: 1500 },
       ]);
     } finally {
@@ -196,5 +197,5 @@ describe('LedgerStore lifecycle', () => {
   });
 
-  it('adds step 3 to a ledger that has messages', () => {
+  it('adds steps 3 and 4 to a ledger that has messages', () => {
     const db = new Database(':memory:');
     try {
@@ -208,5 +209,5 @@ describe('LedgerStore lifecycle', () => {
       `);
       const [before] = db.prepare('SELECT * FROM ledger_messages').all() as object[];
-      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3]);
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([3, 4]);
       expect(db.prepare('SELECT * FROM ledger_messages').all())
         .toEqual([{ ...before, reread_failed_at: null, duplicate_group: null }]);
@@ -215,4 +216,24 @@ describe('LedgerStore lifecycle', () => {
     }
   });
+
+  it('adds only step 4 to a ledger at step 3 and keeps its rows', () => {
+    const db = new Database(':memory:');
+    try {
+      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 3), 1000);
+      db.exec(`
+        INSERT INTO ledger_owners VALUES ('u-owner', 'THB', 'UTC', 1, 1, 1);
+        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
+          VALUES ('u-owner', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
+        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, account_identifier, state)
+          VALUES ('t1', 'u-owner', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'x1', 'unidentified');
+      `);
+      const rows = (): unknown[] => ['ledger_sources', 'ledger_transactions'].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
+      const before = rows();
+      expect(applySchemaSteps(db, undefined, 1500)).toEqual([4]);
+      expect(rows()).toEqual(before);
+    } finally {
+      db.close();
+    }
+  });
 });
 
@@ -759,2 +780,91 @@ describe('LedgerStore fetch errors and owners', () => {
   });
 });
+
+describe('LedgerStore accounts and cards', () => {
+  const fail = (work: () => unknown): LedgerError['details'] & { code: string } => {
+    const error = ledgerError(work);
+    return { code: error.code, ...error.details };
+  };
+
+  function withSources(): LedgerStore {
+    const store = makeStore();
+    for (const source of ['c-1', 'c-2']) {
+      store.addSource(ALICE, { provider: 'line', source_id: source, base_currency: 'THB', owner_timezone: 'UTC' }, {});
+    }
+    store.addSource(BOB, { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC' }, {});
+    return store;
+  }
+
+  it('keeps an identifier for one record of a source, account or card', () => {
+    const store = withSources();
+    const { account } = store.addAccount(ALICE, { source_id: 'c-1', name: 'Savings', identifier: 'x1' }, {});
+    expect(account).toEqual({
+      id: expect.any(String), provider: 'line', source_id: 'c-1', name: 'Savings', identifier: 'x1',
+      revision: 1, created_at: NOW, updated_at: NOW,
+    });
+    expect(fail(() => store.addCard(ALICE, { account_id: account.id, name: 'Visa', identifier: 'x1' }, {})))
+      .toEqual({ code: 'conflict', account });
+    const { card } = store.addCard(ALICE, { account_id: account.id, name: 'Visa', identifier: 'x2' }, {});
+    expect(card).toMatchObject({ account_id: account.id, source_id: 'c-1', identifier: 'x2' });
+    expect(fail(() => store.updateAccount(ALICE, account.id, { identifier: 'x2' }, {}))).toEqual({ code: 'conflict', card });
+
+    // Compared exactly, and only within one source of one owner.
+    store.addAccount(ALICE, { source_id: 'c-1', name: 'Upper case', identifier: 'X1' }, {});
+    store.addAccount(ALICE, { source_id: 'c-2', name: 'Other chat', identifier: 'x1' }, {});
+    store.addAccount(BOB, { source_id: 'c-1', name: 'Other owner', identifier: 'x1' }, {});
+    // Any number of records may have none.
+    for (const name of ['One', 'Two']) store.addAccount(ALICE, { source_id: 'c-1', name, identifier: null }, {});
+    store.close();
+  });
+
+  it('frees an identifier that is cleared', () => {
+    const store = withSources();
+    const { account } = store.addAccount(ALICE, { source_id: 'c-1', name: 'Savings', identifier: 'x1' }, {});
+    const { card } = store.addCard(ALICE, { account_id: account.id, name: 'Visa', identifier: 'x2' }, {});
+    expect(store.updateCard(ALICE, card.id, { identifier: null }, {}).card).toMatchObject({ identifier: null, revision: 2 });
+    expect(store.updateAccount(ALICE, account.id, { identifier: 'x2' }, {}).account.identifier).toBe('x2');
+    store.close();
+  });
+
+  it('moves a card only to an account of its own source', () => {
+    const store = withSources();
+    const add = (source: string, name: string): string =>
+      store.addAccount(ALICE, { source_id: source, name, identifier: null }, {}).account.id;
+    const [first, second, elsewhere] = [add('c-1', 'First'), add('c-1', 'Second'), add('c-2', 'Elsewhere')];
+    const { card } = store.addCard(ALICE, { account_id: first, name: 'Visa', identifier: 'x1' }, {});
+    expect(store.updateCard(ALICE, card.id, { account_id: second }, {}).card).toMatchObject({ account_id: second, revision: 2 });
+    for (const target of [elsewhere, card.id]) {
+      expect(fail(() => store.updateCard(ALICE, card.id, { account_id: target }, {})))
+        .toEqual({ code: 'invalid_argument', field: 'account_id' });
+    }
+    expect(store.cardPage(ALICE, second, 10).cards).toMatchObject([{ id: card.id, revision: 2 }]);
+    expect(store.cardPage(ALICE, first, 10).cards).toEqual([]);
+    store.close();
+  });
+
+  it('checks revisions, replays keys and leaves a no-op alone', () => {
+    const store = withSources();
+    const input = { source_id: 'c-1', name: 'Savings', identifier: 'x1' };
+    const keys = { idempotencyKey: 'k', requestHash: 'h' };
+    const added = store.addAccount(ALICE, input, keys);
+    expect(store.addAccount(ALICE, input, keys)).toEqual(added);
+    const { id } = added.account;
+    expect(store.updateAccount(ALICE, id, { name: 'Savings', identifier: 'x1' }, { expectedRevision: 1 }).account.revision).toBe(1);
+    expect(store.updateAccount(ALICE, id, { name: 'Main' }, { expectedRevision: 1 }).account).toMatchObject({ name: 'Main', revision: 2 });
+    const stale = { expectedRevision: 1 };
+    expect(fail(() => store.updateAccount(ALICE, id, { name: 'Old' }, stale))).toEqual({ code: 'conflict', current_revision: 2 });
+    // An added record has no revision yet, so the one of the settings is compared, as for a source.
+    expect(fail(() => store.addCard(ALICE, { account_id: id, name: 'Visa', identifier: 'x2' }, { expectedRevision: 9 })))
+      .toEqual({ code: 'conflict', current_revision: 1 });
+    expect(store.accountPage(ALICE, undefined, 10).accounts).toHaveLength(1);
+
+    const cardInput = { account_id: id, name: 'Visa', identifier: 'x2' };
+    const cardKeys = { idempotencyKey: 'k2', requestHash: 'h2' };
+    const { card } = store.addCard(ALICE, cardInput, cardKeys);
+    expect(store.addCard(ALICE, cardInput, cardKeys)).toEqual({ card });
+    expect(store.cardPage(ALICE, undefined, 10).cards).toEqual([card]);
+    store.updateCard(ALICE, card.id, { name: 'Master' }, {});
+    expect(fail(() => store.updateCard(ALICE, card.id, { name: 'Old' }, stale))).toEqual({ code: 'conflict', current_revision: 2 });
+    store.close();
+  });
+});
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm run build; pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts`
Expected: the build passes, because it leaves out test files; the new tests fail, because `addAccount` does not exist, and the step lists miss step 4.

- [ ] **Step 3: Append step 4 to `LEDGER_SCHEMA_STEPS`**

```sql
CREATE TABLE ledger_accounts (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,     -- list order
  id TEXT NOT NULL UNIQUE,                   -- random UUID
  owner TEXT NOT NULL,
  source INTEGER NOT NULL REFERENCES ledger_sources(id),
  parent TEXT NULL REFERENCES ledger_accounts(id),
  name TEXT NOT NULL,
  identifier TEXT NULL,
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (source, identifier)
);
```

Comment it: a card has a parent, an account has none; a transaction holds no reference, it belongs to the row of its source with its account identifier, so no two rows may share one.

- [ ] **Step 4: Create `ledger/accounts.ts`** as given under Interfaces.

- [ ] **Step 5: Implement the store methods**

- A private `write<T>(owner, keys, work: () => T): T` runs one `database.transaction`: `replay`, else `work()`, then `record`. The four writes use it; the source and settings methods stay as they are.
- Order of checks: design § Actions of `manage_accounts`. An add compares `expectedRevision` with `requireSettings(owner).revision` first; an update compares it with the record's revision right after `requireAccount`.
- `addAccount` takes the source through `this.sourceNumber(owner, this.requireSource(owner, 'line', input.source_id))`; `addCard` takes `source` and `parent` from the account's row.
- `requireAccount`: `LedgerError('not_found', 'No such <kind>.', { details: { field, value: id } })` when `a.owner = ? AND a.id = ?` finds nothing, `invalidArgument(field, …)` when `kindOf(row)` is not `kind`. `field` is `account_id` or `card_id` for the record itself, `account_id` for a card's target.
- The identifier check looks up `a.source = ? AND a.identifier = ?` and throws `conflict` with `details: { [kindOf(holder)]: toAccount(holder) }`. On an update it runs only when the identifier changes. With `null` the SQL comparison finds nothing, which is wanted.
- An update whose name, identifier and parent all stay equal returns the record unchanged; else `revision = revision + 1, updated_at = now`.
- Pages: `a.owner = @owner AND a.seq > @after`, `a.parent IS NULL` or `IS NOT NULL`, the narrowing, `ORDER BY a.seq LIMIT limit + 1`; `last` is the `seq` of the last row returned when one more was found, else `null`. `requireSettings` first; a named source or account must exist.

- [ ] **Step 6: Run the tests and see them pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts`
Expected: PASS, then `./verify`.

- [ ] **Step 7: Commit** — `feat(bank-mcp): store accounts and their cards`

---

## Task 1.2: The actions of `manage_accounts`

**Files:**
- Modify: `packages/bank-mcp/src/tools/manage-accounts.ts`, `packages/bank-mcp/src/tools/paging.ts`, `packages/bank-mcp/src/ledger/validation.ts` (export `parseText`, with a comment)
- Test: `packages/bank-mcp/src/tools/ledger-tools.test.ts`

**Interfaces**
- Consumes: the `LedgerStore` methods of 1.1.
- Produces, in `tools/paging.ts`:

```ts
/** Checks limit and cursor of the list, narrowed to `within`, then returns the read of one page. */
export function planAccountPage<T extends object>(
  input: Record<string, unknown>,
  list: 'accounts' | 'cards',
  within: string | undefined,
  read: (limit: number, after: number | undefined) => T & { last: number | null },
): () => Record<string, unknown>
```

The cursor is `encodeCursor(list, queryHash({ within }), [last])`; the page is the result of `read` without `last` and with `next_cursor`.

- [ ] **Step 1: Write the failing tests**

```diff
diff --git a/packages/bank-mcp/src/tools/ledger-tools.test.ts b/packages/bank-mcp/src/tools/ledger-tools.test.ts
index c9939b9..a69435c 100644
--- a/packages/bank-mcp/src/tools/ledger-tools.test.ts
+++ b/packages/bank-mcp/src/tools/ledger-tools.test.ts
@@ -28,4 +28,8 @@ interface ToolBody {
   next_cursor?: string | null;
   source?: Record<string, unknown>;
+  account?: Record<string, unknown>;
+  accounts?: Array<Record<string, unknown>>;
+  card?: Record<string, unknown>;
+  cards?: Array<Record<string, unknown>>;
   error?: { code: string; message: string; action?: string; details?: Record<string, unknown> };
 }
@@ -257,4 +261,18 @@ describe('validation stays inside the envelope', () => {
       { action: 'update_settings' },
       { action: 'update_settings', idempotency_key: 'k' },
+      { action: 'add_account', provider: 'line', source_id: 'c-one' },
+      { action: 'add_account', provider: 'line', source_id: 'c-one', name: '  ' },
+      { action: 'add_account', source_id: 'c-one', name: 'Savings' },
+      { action: 'add_account', provider: 'line', source_id: 'c-one', name: 'Savings', identifier: 1234 },
+      { action: 'add_account', provider: 'line', source_id: 'c-one', name: 'Savings', account_id: 'a' },
+      { action: 'add_card', account_id: 'a', name: 'Visa' },
+      { action: 'add_card', account_id: 'a', name: 'Visa', identifier: null },
+      { action: 'add_card', account_id: 'a', name: 'Visa', identifier: '  ' },
+      { action: 'update_account', account_id: 'a' },
+      { action: 'update_account', account_id: 'a', name: null },
+      { action: 'update_card', card_id: 'a' },
+      { action: 'list_accounts', source_id: 'c-one' },
+      { action: 'list_accounts', idempotency_key: 'k' },
+      { action: 'list_cards', expected_revision: 1 },
     ];
     for (const args of cases) {
@@ -331,4 +349,10 @@ describe('manage_accounts and ledger_status (acceptance criterion 2)', () => {
       { action: 'get_settings' },
       { action: 'update_settings', timezone: 'UTC' },
+      { action: 'add_account', provider: 'line', source_id: 'c-one', name: 'Savings' },
+      { action: 'list_accounts' },
+      { action: 'update_account', account_id: 'a', name: 'Savings' },
+      { action: 'add_card', account_id: 'a', name: 'Visa', identifier: 'x1' },
+      { action: 'list_cards' },
+      { action: 'update_card', card_id: 'a', name: 'Visa' },
     ];
     for (const args of cases) {
@@ -426,4 +450,104 @@ describe('source lists', () => {
 });
 
+describe('accounts and cards', () => {
+  const add = async (args: Record<string, unknown>): Promise<string> => {
+    const { account, card, error } = body(await call(args));
+    expect(error).toBeUndefined();
+    return (account ?? card)!.id as string;
+  };
+  const addAccount = (name: string, identifier?: string, source = 'c-primary'): Promise<string> =>
+    add({ action: 'add_account', provider: 'line', source_id: source, name, identifier });
+  const addCard = (account: string, name: string, identifier: string): Promise<string> =>
+    add({ action: 'add_card', account_id: account, name, identifier });
+
+  it('creates, changes and lists an account and its cards', async () => {
+    await setupLedger('u-alice');
+    const account = await addAccount(' Savings ', ' x1000 ');
+    const card = await addCard(account, 'Visa', ' x1234 ');
+    const { cards } = body(await call({ action: 'list_cards', account_id: account }));
+    expect(cards).toEqual([{
+      id: card, account_id: account, provider: 'line', source_id: 'c-primary', name: 'Visa', identifier: 'x1234',
+      revision: 1, created_at: currentNow, updated_at: currentNow,
+    }]);
+    const update = { action: 'update_account', account_id: account, identifier: null, idempotency_key: 'k', expected_revision: 1 };
+    const changed = body(await call(update));
+    expect(changed.account).toMatchObject({ name: 'Savings', identifier: null, revision: 2 });
+    expect(body(await call(update))).toEqual(changed);
+    expect(body(await call({ action: 'list_accounts' }))).toEqual({ accounts: [changed.account], next_cursor: null });
+    expect(body(await call({ action: 'update_card', card_id: card, name: 'Master' })).card).toMatchObject({ name: 'Master', revision: 2 });
+  });
+
+  it('refuses a card under a card, in every way to ask for it', async () => {
+    await setupLedger('u-alice');
+    const account = await addAccount('Savings');
+    const [card, other] = [await addCard(account, 'Visa', 'x1'), await addCard(account, 'Master', 'x2')];
+    for (const args of [
+      { action: 'add_card', account_id: card, name: 'Extra', identifier: 'x3' },
+      { action: 'update_card', card_id: other, account_id: card },
+      { action: 'list_cards', account_id: card },
+    ]) {
+      expect(body(await call(args)).error, args.action).toMatchObject({ code: 'invalid_argument', details: { field: 'account_id' } });
+    }
+    expect(body(await call({ action: 'list_cards' })).cards).toHaveLength(2);
+  });
+
+  it('answers what another owner has like what nobody has', async () => {
+    await setupLedger('u-alice');
+    const account = await addAccount('Savings');
+    const card = await addCard(account, 'Visa', 'x1');
+    await setupLedger('u-bob');
+    const mine = await addCard(await addAccount('Mine'), 'Mine', 'x1');
+    const tries = (accountId: string, cardId: string): Array<Record<string, unknown>> => [
+      { action: 'update_account', account_id: accountId, name: 'Stolen' },
+      { action: 'add_card', account_id: accountId, name: 'Stolen', identifier: 'x9' },
+      { action: 'list_cards', account_id: accountId },
+      { action: 'update_card', card_id: cardId, name: 'Stolen' },
+      { action: 'update_card', card_id: mine, account_id: accountId },
+    ];
+    const errors = async (accountId: string, cardId: string): Promise<unknown[]> => {
+      const answers = [];
+      for (const args of tries(accountId, cardId)) {
+        const { error } = body(await call(args));
+        expect(error?.code, String(args.action)).toBe('not_found');
+        answers.push({ ...error, details: { ...error?.details, value: 'the id' } });
+      }
+      return answers;
+    };
+    expect(await errors(account, card)).toEqual(await errors('nobody', 'nobody'));
+    expect(body(await call({ action: 'list_accounts' })).accounts).toMatchObject([{ name: 'Mine' }]);
+    asOwner('u-alice');
+    expect(body(await call({ action: 'list_accounts' })).accounts).toMatchObject([{ name: 'Savings', revision: 1 }]);
+    expect(body(await call({ action: 'list_cards' })).cards).toMatchObject([{ name: 'Visa', revision: 1 }]);
+  });
+
+  it.each(['accounts', 'cards'] as const)('pages %s without repeats, also with one added in between', async (list) => {
+    await setupLedger('u-alice');
+    await setupLedger('u-alice', { sourceId: 'c-other' });
+    const account = await addAccount('Parent', undefined, 'c-other');
+    const added: string[] = [];
+    const addOne = async (): Promise<void> => {
+      const name = `n${added.length}`;
+      added.push(list === 'accounts' ? await addAccount(name) : await addCard(account, name, name));
+    };
+    for (let index = 0; index < 51; index += 1) await addOne();
+    const args = list === 'accounts'
+      ? { action: 'list_accounts', provider: 'line', source_id: 'c-primary' }
+      : { action: 'list_cards', account_id: account };
+    const page = async (extra: Record<string, unknown> = {}): Promise<ToolBody> => body(await call({ ...args, ...extra }));
+    const ids = (answer: ToolBody): unknown[] => (answer[list] ?? []).map((row) => row.id);
+    const first = await page();
+    expect(ids(first)).toHaveLength(50);
+    await addOne();
+    const second = await page({ cursor: first.next_cursor });
+    expect([...ids(first), ...ids(second)]).toEqual(added);
+    expect(second.next_cursor).toBeNull();
+    // The cursor belongs to this list only.
+    for (const other of [{ action: 'list_accounts' }, { action: 'list_cards' }, { action: 'list_sources' }]) {
+      expect(body(await call({ ...other, cursor: first.next_cursor })).error)
+        .toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
+    }
+  });
+});
+
 describe('timezone handling', () => {
   it('inherits the owner timezone, follows later changes, keeps an own one and refuses a second owner value', async () => {
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools/ledger-tools.test.ts`
Expected: FAIL; `add_account` is an unknown action. The added cases of "answers a wrong type…" pass already, for that reason.

- [ ] **Step 3: Implement**

`ALLOWED_FIELDS` of the new actions (and `account_id`, `card_id`, `name`, `identifier` in `DECLARED_FIELDS`):

```ts
add_account: ['provider', 'source_id', 'name', 'identifier', ...WRITE_KEYS],
list_accounts: ['provider', 'source_id', 'limit', 'cursor'],
update_account: ['account_id', 'name', 'identifier', ...WRITE_KEYS],
add_card: ['account_id', 'name', 'identifier', ...WRITE_KEYS],
list_cards: ['account_id', 'limit', 'cursor'],
update_card: ['card_id', 'account_id', 'name', 'identifier', ...WRITE_KEYS],
```

- `planAction` gets one case per action. Texts go through `parseText(value, field)`; `source_id` through `parseLineSourceId`, `provider` through `requireProvider`. `list_accounts` requires both when either is given.
- `identifier`: on `add_account` absent means `null` in the store, a given one goes through `parseText`, so `null` is refused; on `add_card` it is required; on an update `null` passes through.
- An update without anything to change: `invalidArgument('action', 'update_account needs a name or an identifier')`, and for a card `'update_card needs a name, an identifier or an account_id'`.
- New input fields: `account_id`, `card_id`, `name` of type `string`, `identifier` of type `['string', 'null']`. The `action` field and the tool description list the actions from `ACTIONS`. The description adds: a card sits under an account, never under a card; `identifier` is the text bank messages carry, exactly as `account_identifier` in `list_transactions` shows it, and every transaction of the source with it, stored before or after, belongs to the record; every write accepts `idempotency_key` and `expected_revision`.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools/ledger-tools.test.ts packages/bank-mcp/src/register-tools.test.ts`
Expected: PASS, then `./verify`.

- [ ] **Step 5: Commit** — `feat(bank-mcp): manage accounts and their cards`

---

## Task 2.1: Rows and filters of `list_transactions`

**Files:**
- Modify: `packages/bank-mcp/src/ledger/filter-sql.ts`, `packages/bank-mcp/src/ledger/filter.ts`, `packages/bank-mcp/src/ledger/ledger-store.ts`, `packages/bank-mcp/src/tools/list-transactions.ts`
- Test: `packages/bank-mcp/src/tools/list-transactions.test.ts`

**Interfaces**
- Consumes: `requireAccount` and the writes of 1.1.
- Produces: `ACCOUNT_JOIN` in `filter-sql.ts`; `account: { id: string; name: string } | null` and `card` of the same type on `LedgerTransaction` and on the tool's row, after `account_identifier`.

- [ ] **Step 1: Write the failing tests** (the template of the fixture gains an optional `FROM <account>`)

```diff
diff --git a/packages/bank-mcp/src/tools/list-transactions.test.ts b/packages/bank-mcp/src/tools/list-transactions.test.ts
index 5473ad3..4d45b0f 100644
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -121,5 +121,5 @@ beforeEach(async () => {
     templates.upsert(source, {
       name: 'pay',
-      pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)',
+      pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)(?: FROM (?<account>\\S+))?',
     });
   }
@@ -314,4 +314,85 @@ describe('list_transactions filters', () => {
 });
 
+describe('list_transactions accounts and cards', () => {
+  const addAccount = (name: string, identifier: string | null, source = CARD): string =>
+    store.addAccount(owner, { source_id: source, name, identifier }, {}).account.id;
+  const addCard = (account: string, name: string, identifier: string): string =>
+    store.addCard(owner, { account_id: account, name, identifier }, {}).card.id;
+  const tied = (body: Body): unknown[] => body.transactions.map(({ merchant_code: shop, account, card }) => [shop, account, card]);
+
+  it('shows a card transaction under its card and account, and both filters return it', async () => {
+    const account = addAccount('Savings', 'x1');
+    const [visa, master] = [addCard(account, 'Visa', 'x2'), addCard(account, 'Master', 'x3')];
+    const other = addAccount('Other', 'x4');
+    for (const [shop, from] of [['rent', 'x1'], ['lunch', 'x2'], ['book', 'x3'], ['snack', 'x4'], ['tea', 'X2']]) {
+      pay(CARD, `-1.00 THB 2026-06-05 ${shop} FROM ${from}`);
+    }
+    pay(CARD, '-1.00 THB 2026-06-05 cash');
+    // The same identifier in another chat is another account.
+    pay(BANK, '-1.00 THB 2026-06-05 gift FROM x2');
+
+    const savings = { id: account, name: 'Savings' };
+    expect(tied(await list({ filter: { sources: [CARD] } }))).toEqual([
+      ['rent', savings, null],
+      ['lunch', savings, { id: visa, name: 'Visa' }],
+      ['book', savings, { id: master, name: 'Master' }],
+      ['snack', { id: other, name: 'Other' }, null],
+      ['tea', null, null],
+      ['cash', null, null],
+    ]);
+    expect(tied(await list({ filter: { sources: [BANK] } }))).toEqual([['gift', null, null]]);
+    expect(await shops({ cards: [visa] })).toEqual(['lunch']);
+    expect(await shops({ accounts: [account] })).toEqual(['rent', 'lunch', 'book']);
+    expect(await shops({ accounts: [account, other], cards: [visa, master] })).toEqual(['lunch', 'book']);
+    expect(await shops({ accounts: [other], cards: [visa] })).toEqual([]);
+    expect(await shops({ accounts: [account], sources: [BANK] })).toEqual([]);
+    // Only `sources` narrows what is refreshed.
+    expect((await list({ filter: { accounts: [account] } })).sources).toHaveLength(2);
+  });
+
+  it('ties stored transactions to an account added later, and follows its changes, without a log entry', async () => {
+    pay(CARD, '-1.00 THB 2026-06-05 lunch FROM x1');
+    expect(tied(await list())).toEqual([['lunch', null, null]]);
+    const account = addAccount('Savings', 'x1');
+    expect(tied(await list({ filter: { accounts: [account] } }))).toEqual([['lunch', { id: account, name: 'Savings' }, null]]);
+    const [row] = (await list({ include_changes: true })).transactions;
+    expect(row.changes).toMatchObject([{ kind: 'new' }]);
+
+    store.updateAccount(owner, account, { identifier: null }, {});
+    const card = addCard(account, 'Visa', 'x1');
+    expect(tied(await list({ filter: { cards: [card] } }))).toEqual([['lunch', { id: account, name: 'Savings' }, { id: card, name: 'Visa' }]]);
+    const other = addAccount('Other', null);
+    store.updateCard(owner, card, { account_id: other }, {});
+    expect(await shops({ accounts: [account] })).toEqual([]);
+    expect(tied(await list({ filter: { accounts: [other] } }))).toEqual([['lunch', { id: other, name: 'Other' }, { id: card, name: 'Visa' }]]);
+  });
+
+  it('moves a transaction whose message changes to another identifier', async () => {
+    const account = addAccount('Savings', 'x1');
+    const card = addCard(account, 'Visa', 'x2');
+    pay(CARD, '-1.00 THB 2026-06-05 lunch FROM x1');
+    expect(await shops({ cards: [card] })).toEqual([]);
+    messages[CARD][0] = { ...messages[CARD][0], text: 'PAY -1.00 THB 2026-06-05 lunch FROM x2' };
+    expect(await shops({ cards: [card] })).toEqual(['lunch']);
+  });
+
+  it('refuses the id of another owner like an unknown one, and an own id of the other kind, without a fetch', async () => {
+    const account = addAccount('Savings', 'x1');
+    const card = addCard(account, 'Visa', 'x2');
+    fetches = 0;
+    expect((await list({ filter: { accounts: [card] } })).error).toMatchObject({ code: 'invalid_argument', details: { field: 'filter.accounts' } });
+    expect((await list({ filter: { cards: [account] } })).error).toMatchObject({ code: 'invalid_argument', details: { field: 'filter.cards' } });
+    owner = 'u-bob';
+    store.addSource(owner, { provider: 'line', source_id: CARD, base_currency: 'USD', owner_timezone: 'UTC' }, {});
+    for (const filter of [{ accounts: [account] }, { cards: [card] }, { accounts: [card] }, { cards: ['nobody'] }]) {
+      expect((await list({ filter })).error?.code).toBe('not_found');
+    }
+    expect(fetches).toBe(0);
+    // Both owners follow the chat; only the one with the account sees it on the row.
+    pay(CARD, '-1.00 THB 2026-06-05 lunch FROM x1');
+    expect(tied(await list())).toEqual([['lunch', null, null]]);
+  });
+});
+
 describe('list_transactions period', () => {
   it('puts a known time on its day in the owner timezone, and a day alone on that day', async () => {
@@ -338,5 +419,5 @@ describe('list_transactions answer', () => {
         id: expect.any(String), provider: 'line', source_id: CARD, date: '2026-06-05',
         occurred_at: Date.parse('2026-06-05T07:05:00Z'), first_seen_at: NOW, amount: '1234.50', currency: 'THB',
-        direction: 'out', merchant_code: 'lunch', account_identifier: null, state: 'unidentified', category: null,
+        direction: 'out', merchant_code: 'lunch', account_identifier: null, account: null, card: null, state: 'unidentified', category: null,
         needs_review: true, counts_in_totals: true, possible_duplicates: [],
       }],
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/tools/list-transactions.test.ts`
Expected: FAIL; rows have no `account` and the filters answer `not_found`.

- [ ] **Step 3: Implement**

```ts
export const ACCOUNT_JOIN = `
  LEFT JOIN ledger_accounts a ON a.source = t.source AND a.identifier = t.account_identifier
  LEFT JOIN ledger_accounts p ON p.id = a.parent`;
```

- `filterConditions`, when the field is given:
  - `accounts`: `COALESCE(a.parent, a.id) IN (SELECT value FROM json_each(@accounts))`
  - `cards`: `a.parent IS NOT NULL AND a.id IN (SELECT value FROM json_each(@cards))`

  Its comment names the tables it needs: `t`, `s` and `ACCOUNT_JOIN`.
- `resolveFilter`: remove `accounts` and `cards` from the loop of names that cannot exist, and call `requireAccount(owner, 'account', id, 'filter.accounts')` and `requireAccount(owner, 'card', id, 'filter.cards')` for each id. The covered sources do not change.
- `listTransactions`: put `ACCOUNT_JOIN` after the join of the sources. Account id and name are `COALESCE(p.id, a.id)` and `COALESCE(p.name, a.name)`; the card is `a` when `p.id IS NOT NULL`. Do not leave the helper columns on the returned row.
- `filter.ts`: describe `accounts` as "Account ids of manage_accounts list_accounts. The transactions of an account include those of its cards." and `cards` as "Card ids of manage_accounts list_cards."
- The tool description adds that `account` and `card` name the records that hold the row's `account_identifier`, `null` without one.

- [ ] **Step 4: Run the tests and see them pass**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/ledger/filter.test.ts packages/bank-mcp/src/tools`
Expected: PASS, then `./verify`.

- [ ] **Step 5: Commit** — `feat(bank-mcp): list transactions by account and card`

---

## Task 3.1: Documentation

**Files:** as in the diff. The composed server serves `packages/server/docs/guide/overview.md`, so both overviews change.

- [ ] **Step 1: Apply these texts** (`git apply --unidiff-zero`; the hunks carry no context, so check that the files are unchanged since `7e8c902`)

```diff
diff --git a/README.md b/README.md
index 4f09df3..511e67a 100644
--- a/README.md
+++ b/README.md
@@ -45,2 +45,2 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
-| `manage_accounts` | Add, get, list and update ledger sources (LINE chats); read and update the owner's base currency (set once) and timezone |
-| `list_transactions` | List the ledger's stored transactions by period, source, state, currency, direction, amount, change date and more, in pages; change log and bank message text only on request |
+| `manage_accounts` | Add, get, list and update ledger sources (LINE chats), their accounts and the cards under an account; read and update the owner's base currency (set once) and timezone |
+| `list_transactions` | List the ledger's stored transactions by period, source, account, card, state, currency, direction, amount, change date and more, in pages; change log and bank message text only on request |
@@ -62,0 +63,3 @@ ledger feature; the existing parser tools (`get_transactions`, `summarize_transa
+6. `manage_accounts` (`add_account`, `add_card`) — optional: name the accounts of a chat and the cards under them by the
+   identifier their messages carry. Transactions stored before and after are then listed under them, and the filter
+   takes `accounts` and `cards`.
@@ -69 +72 @@ the six contract codes. The ledger refreshes itself every hour, and `list_transa
-ingested all the same. Sources are owner-scoped: another account on the same data root never sees them.
+ingested all the same. Sources, accounts and cards are owner-scoped: another account on the same data root never sees them.
diff --git a/docs/ARCHITECTURE.md b/docs/ARCHITECTURE.md
index 8401af7..a87e0b4 100644
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -71 +71 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - `manage_accounts` — `add_source` / `get_source` / `list_sources` / `update_source` / `get_settings` / `update_settings` over the owner-scoped ledger. Input schemas are permissive (`z.unknown()` per field) and every rule runs in the handler, so no argument escapes the structured envelope; write keys are refused on read actions.
+  - `manage_accounts` — `add_source` / `get_source` / `list_sources` / `update_source` / `get_settings` / `update_settings`, and `add_` / `list_` / `update_` for `account` and `card`, over the owner-scoped ledger. Input schemas are permissive (`z.unknown()` per field) and every rule runs in the handler, so no argument escapes the structured envelope; write keys are refused on read actions.
@@ -77,0 +78 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
+  - **Accounts and cards** — `accounts.ts` and `LedgerStore`: one table, `ledger_accounts`, where a card is a row with a `parent`. A transaction holds no reference to it: `ACCOUNT_JOIN` in `filter-sql.ts` ties the two when a list is read, by source and exact `account_identifier`, so stored and new transactions follow the same rule and no stored fact changes. A unique key keeps an identifier for one record of a source; the store keeps the depth at one level.
@@ -79 +80 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-- **`tools/paging.ts`, `tools/raw-text.ts`** — the paging arguments and the source page shared by `ledger_status` and `manage_accounts`; the one rule that shortens raw message text (500 characters) in bank tool answers; `list_transactions` uses it, and `sample_messages` still returns the full text.
+- **`tools/paging.ts`, `tools/raw-text.ts`** — the paging arguments, the source page shared by `ledger_status` and `manage_accounts` and the account and card pages; the one rule that shortens raw message text (500 characters) in bank tool answers; `list_transactions` uses it, and `sample_messages` still returns the full text.
@@ -136 +137 @@ The composed server suppresses both product packages' own overviews (`includeOve
-- The **expense ledger is owner-scoped**: every `ledger_owners` / `ledger_sources` / `ledger_idempotency` / `ledger_messages` / `ledger_transactions` / `ledger_changes` row is keyed by the principal's subject and another owner's source is answered exactly like an unknown one (`not_found`). Its tables live in the same `bank/bank.db` file as the legacy `categories` table, created by ordered additive steps (`ledger_schema_steps`, never `PRAGMA user_version`), and the legacy table and LINE cache schema are untouched. Two owners may register the same chat MID; each sees only their own row and idempotency keys are per owner.
+- The **expense ledger is owner-scoped**: every `ledger_owners` / `ledger_sources` / `ledger_idempotency` / `ledger_messages` / `ledger_transactions` / `ledger_changes` / `ledger_accounts` row is keyed by the principal's subject and another owner's source, account or card is answered exactly like an unknown one (`not_found`). Its tables live in the same `bank/bank.db` file as the legacy `categories` table, created by ordered additive steps (`ledger_schema_steps`, never `PRAGMA user_version`), and the legacy table and LINE cache schema are untouched. Two owners may register the same chat MID; each sees only their own row and idempotency keys are per owner.
diff --git a/openspec/specs/expense-ledger/spec.md b/openspec/specs/expense-ledger/spec.md
index c5a7d5e..2a30ac3 100644
--- a/openspec/specs/expense-ledger/spec.md
+++ b/openspec/specs/expense-ledger/spec.md
@@ -5 +5 @@
-The owner-scoped expense ledger behind the bank tools: the owner's base currency and timezone, the LINE chats that feed the ledger, each source's review start and freshness, the ingest of their bank messages as stored transactions through a source port, structured tool results with typed errors, idempotent writes with optimistic revisions, ordered ledger schema steps in `bank/bank.db`, and the rule that the ledger module never imports `@raidenyn/line-client`.
+The owner-scoped expense ledger behind the bank tools: the owner's base currency and timezone, the LINE chats that feed the ledger, the accounts of a chat with the cards under them, each source's review start and freshness, the ingest of their bank messages as stored transactions through a source port, structured tool results with typed errors, idempotent writes with optimistic revisions, ordered ledger schema steps in `bank/bank.db`, and the rule that the ledger module never imports `@raidenyn/line-client`.
diff --git a/packages/bank-mcp/docs/guide/overview.md b/packages/bank-mcp/docs/guide/overview.md
index 6354eee..384af3d 100644
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -10,0 +11 @@ These tools turn bank notification messages from a LINE chat into structured, ca
+| Keep accounts and cards | `list_transactions` (read `account_identifier`) → `manage_accounts` (`add_account`, then `add_card`) → `list_transactions` with `accounts` or `cards` in `filter` |
diff --git a/packages/bank-mcp/docs/guide/tools/list_transactions.md b/packages/bank-mcp/docs/guide/tools/list_transactions.md
index 5fe1d0d..0b15b3b 100644
--- a/packages/bank-mcp/docs/guide/tools/list_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/list_transactions.md
@@ -29,0 +30,2 @@ All are optional. Without any, the answer is the first page of every transaction
+| `accounts` | Account ids of `manage_accounts` `list_accounts`. Returns the transactions of the account and of its cards. |
+| `cards` | Card ids of `manage_accounts` `list_cards`. |
@@ -38 +40 @@ All are optional. Without any, the answer is the first page of every transaction
-| `accounts`, `cards`, `merchants`, `tags`, named `categories` | Declared, but none can exist yet: any name is answered with `not_found`. |
+| `merchants`, `tags`, named `categories` | Declared, but none can exist yet: any name is answered with `not_found`. |
@@ -59,0 +62,2 @@ A transaction with a known time belongs to the day of that time in the owner tim
+      "account": { "id": "0b9c4c52-6a53-4c0e-8a8e-3a1f4f0f7a11", "name": "Savings" },
+      "card": { "id": "a7f0de0e-52f7-4b53-93c5-5e0a3f1b2c22", "name": "Visa" },
@@ -73,0 +78 @@ A transaction with a known time belongs to the day of that time in the owner tim
+- `account_identifier` is what the message says about its account. `account` and `card` are the records of `manage_accounts` that hold that identifier: `card` is `null` for a transaction of the account itself, both are `null` when nothing holds it. They follow every change made there, for old rows too.
@@ -119 +124 @@ Repeat the call with `cursor` set to `next_cursor` and the same `filter`, `trans
-| `invalid_argument` | A wrong type or value, an unknown argument, a filter field outside `filter`, or a cursor of another list, filter or order. `details.field` names it. |
+| `invalid_argument` | A wrong type or value, an unknown argument, a card id in `accounts` or an account id in `cards`, a filter field outside `filter`, or a cursor of another list, filter or order. `details.field` names it. |
diff --git a/packages/bank-mcp/docs/guide/tools/manage_accounts.md b/packages/bank-mcp/docs/guide/tools/manage_accounts.md
index d8feda9..35acbdf 100644
--- a/packages/bank-mcp/docs/guide/tools/manage_accounts.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_accounts.md
@@ -3 +3 @@
-**When to use:** To set up the expense ledger for the signed-in LINE account and to manage its sources (chats). A source is a chat whose bank messages will feed the ledger. The first call registers the base currency and the owner timezone; later calls add more chats or change a source's label, own timezone and review start. Also use it to read or change the owner settings.
+**When to use:** To set up the expense ledger for the signed-in LINE account and to manage its sources (chats). A source is a chat whose bank messages will feed the ledger. The first call registers the base currency and the owner timezone; later calls add more chats or change a source's label, own timezone and review start. Also use it to keep the accounts of a source with the cards under them, and to read or change the owner settings.
@@ -20,0 +21,6 @@ Every answer is structured: a success carries the result as `structuredContent`
+| `add_account` | `provider`, `source_id`, `name` | `identifier`, `idempotency_key`, `expected_revision` | `{ account }` |
+| `list_accounts` | — | `provider` and `source_id` together, `limit`, `cursor` | `{ accounts, next_cursor }` |
+| `update_account` | `account_id`, and at least one of `name`, `identifier` | `idempotency_key`, `expected_revision` | `{ account }` |
+| `add_card` | `account_id`, `name`, `identifier` | `idempotency_key`, `expected_revision` | `{ card }` |
+| `list_cards` | — | `account_id`, `limit`, `cursor` | `{ cards, next_cursor }` |
+| `update_card` | `card_id`, and at least one of `name`, `identifier`, `account_id` | `idempotency_key`, `expected_revision` | `{ card }` |
@@ -24 +30 @@ Every answer is structured: a success carries the result as `structuredContent`
-Read actions (`get_source`, `list_sources`, `get_settings`) refuse `idempotency_key` and `expected_revision`. `update_source` refuses `base_currency`. `list_sources` returns up to `limit` sources (1 to 200, default 50); repeat it with `cursor` set to `next_cursor` until that is `null`.
+Read actions (`get_source`, `get_settings` and the `list_` actions) refuse `idempotency_key` and `expected_revision`. `update_source` refuses `base_currency`. The `list_` actions return up to `limit` rows (1 to 200, default 50), in the order they were added; repeat the call with `cursor` set to `next_cursor` until that is `null`.
@@ -47,0 +54,15 @@ Optional `label` is free text up to 200 characters. On `update_source`, `label:
+## Accounts and cards
+
+An account belongs to one source; a card sits under one account, one level deep. Both have a `name` for the owner and an `identifier`: the text that the bank's messages carry for them, such as `x1234`.
+
+1. Call `list_transactions` and look at `account_identifier` of the rows. The templates of the chat capture it with the `account` group; without that group no transaction can be tied to an account.
+2. Ask the owner what each identifier is: an account or a card, of which account.
+3. `add_account` with `provider`, `source_id`, `name` and the `identifier`. Leave `identifier` out when messages only ever name the cards of the account.
+4. `add_card` with the `account_id`, `name` and `identifier` of each card.
+
+**Matching.** Every transaction of the source whose `account_identifier` equals the `identifier` belongs to that account or card, whether it was stored before or after. The texts are compared exactly (`x1234` and `X1234` differ), only outer white space is removed. A transaction that matches nothing has no account. Nothing is written to the transactions, so their change log has no entry for it.
+
+**One holder per identifier.** Within a source, an identifier belongs to one account or card; giving it to a second one is `conflict`, with the holder in `details.account` or `details.card`. To hand it over, first clear it on the holder with `identifier: null`.
+
+**Changes.** `update_card` with `account_id` moves the card, and its transactions with it, to another account of the same source. Accounts and cards cannot be deleted: rename one that was added by mistake, or clear its identifier.
+
@@ -51 +72 @@ Optional `label` is free text up to 200 characters. On `update_source`, `label:
-- `expected_revision` refuses the write with `conflict` and `details.current_revision` when it does not match the current row revision: the source's revision for `update_source`, the settings' revision for `update_settings` and `add_source`. Before any settings exist, any `expected_revision` is refused with `current_revision: null`.
+- `expected_revision` refuses the write with `conflict` and `details.current_revision` when it does not match the current row revision: the source's revision for `update_source`, the account's or card's for `update_account` and `update_card`, the settings' revision for `update_settings` and the `add_` actions. Before any settings exist, any `expected_revision` is refused with `current_revision: null`.
@@ -59,3 +80,3 @@ Optional `label` is free text up to 200 characters. On `update_source`, `label:
-| `invalid_argument` | A wrong JSON type, a missing or unknown `action`, a bad currency (`ABC`), a fixed-offset timezone (`+07:00`), a malformed `YYYY-MM-DD`, a `source_id` containing `/`, an unknown field for the action, or a refused write key on a read action. `details.field` names the argument. |
-| `not_found` | The source does not exist for this account (another account's source looks identical). |
-| `conflict` | A duplicate source, a base-currency change, an `owner_timezone` change through `add_source`, a stale `expected_revision`, or an idempotency key reused with other arguments. |
+| `invalid_argument` | A wrong JSON type, a missing or unknown `action`, a bad currency (`ABC`), a fixed-offset timezone (`+07:00`), a malformed `YYYY-MM-DD`, a `source_id` containing `/`, a card where an account is needed (a card under a card) or the reverse, a card moved to another source, an unknown field for the action, or a refused write key on a read action. `details.field` names the argument. |
+| `not_found` | The source, account or card does not exist for this LINE account (one of another LINE account looks identical). |
+| `conflict` | A duplicate source, an identifier that another account or card of the source holds, a base-currency change, an `owner_timezone` change through `add_source`, a stale `expected_revision`, or an idempotency key reused with other arguments. |
diff --git a/packages/bank-mcp/src/resources.ts b/packages/bank-mcp/src/resources.ts
index d0b79eb..c8f0cd7 100644
--- a/packages/bank-mcp/src/resources.ts
+++ b/packages/bank-mcp/src/resources.ts
@@ -37 +37 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
-  { name: 'manage_accounts', description: 'When to use manage_accounts, source setup, base currency set once, timezone inheritance, write keys' },
+  { name: 'manage_accounts', description: 'When to use manage_accounts, source setup, accounts and cards, base currency set once, timezone inheritance, write keys' },
diff --git a/packages/server/docs/guide/overview.md b/packages/server/docs/guide/overview.md
index 7c379c4..a7ae06f 100644
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -11,0 +12 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
+| Keep accounts and cards | `list_transactions` (read `account_identifier`) → `manage_accounts` (`add_account`, then `add_card`) → `list_transactions` with `accounts` or `cards` in `filter` |
```

- [ ] **Step 2: Run the Verify command of task 3.1 in `tasks.md`.** Expected: exit 0.
- [ ] **Step 3: Commit** — `docs(bank-mcp): describe accounts and cards`

---

## Task 3.2: Gate

- [ ] **Step 1:** Update `handoff.md`: state, the change size (`git diff origin/main --shortstat`), and the changed existing assertions: the schema step lists and the step-3 test in `ledger-store.test.ts`, the exact row and the fixture template in `list-transactions.test.ts`. Commit it as `docs(openspec): …`.
- [ ] **Step 2:** On the clean checkout run `./verify task-end` with a timeout of at least 320 s. Expected: exit 0. `regex-executor.test.ts` measures milliseconds and can fail on a busy machine; run it alone before looking further.
- [ ] **Step 3:** Record the result in `handoff.md` and tick the task.
