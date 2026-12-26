Planning: detailed

# Transaction Comments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The owner's own words about a payment are stored on its ledger row by `classify_transactions`, returned by `list_transactions`, found by `has_comment`, and kept by the skills without being asked.

**Architecture:** A nullable column `comment` on `ledger_transactions` (schema step 13), written by the separate list `comments`. `LedgerStore.classify` plans it on the state before the call beside the other lists and writes it in the same database transaction. A comment touches neither state, trace, change log nor page token.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` and `specs/agent-skills/spec.md` (behavior), `design.md` (where each part goes), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Schema step 13 is added at the end of `LEDGER_SCHEMA_STEPS`; steps 1 to 12 are not edited.
- A comment has at most 500 characters (`COMMENT_MAX`), counted by `String.length` after the trim. A longer one is refused, never cut. Everything inside the outer white space stays as sent.
- A refusal of any part of a call refuses the whole call. No refusal, log or idempotency record holds the text of a comment.
- Another owner's transaction is answered exactly like an unknown one: `not_found`.
- Every argument rule is checked in the handler and answered with `invalid_argument`; the JSON Schema is for `tools/list` only.
- Cognitive complexity: at most 15, limits in `biome.json` only go down, no suppression comment.
- `contracts.test.ts`: entries are added, nothing is removed.
- Every backticked name in a guide or skill exists on the server.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases that a happy-path implementation gets wrong. Each has a test below:

1. The text comes back exactly: inner line breaks, indentation, quotes and emoji (1.1, "keeps a comment on a row of every state as it was written, and changes nothing else").
2. An entry that repeats the stored text, or removes nothing, raises no revision and counts in neither number (1.1, "replaces and removes a comment, and counts only what changed").
3. A comment written between reading a page and acknowledging it leaves the token valid (1.1, "takes a comment beside every other list, and an acknowledged page stays valid"), except with `has_comment` in the filter of the page (1.2, "makes the token of a page stale only when the page was listed with it").
4. A bad entry after a good one and beside answers leaves every table as before, and the refusal does not repeat the text (1.1, "stores nothing of a call with one bad entry, and does not repeat a text").
5. A comment outlives a new amount, an accepted correction, a late rate, a merchant write and a duplicate mark (1.1, "stays when the facts, the rate, the merchant or a mark of the row change").

## Dependencies and intermediate states

1.1 → 1.2 → 2.1 → 2.2 → 3.1 → 3.2 → 4.1. All of it ran in a throwaway prototype on `f60cf01`, the base of this branch. The tests of 1.1 and 1.2 failed before their code as stated, and lint, build and the tests that each Verify command names passed after each of 1.1 to 3.1. 2.1 only covers what 1.1 built, so its tests pass at once.

- After 1.1 comments can be stored and seen; no filter finds them, and the guides do not mention them.
- After 1.2 the behavior of the server is complete.
- After 2.2 the guides are complete. 3.1 needs them: the skill check accepts only names that a tool or a guide has.
- After 3.1 the skills store comments; 3.2 shows whether an agent does so. It may correct wording of 3.1 and nothing else.
- Each state can be merged.

Diffs with line numbers are those of `f60cf01` plus the tasks before. In 2.2 and 3.1 a block gives a fragment to find (`-`) and its replacement (`+`); a fragment may be a part of a line and occurs once in the file. What no longer fits is applied by its meaning.

---

## Task 1.1: Store, write and show comments

**Files:**
- Create: `packages/bank-mcp/src/ledger/comments.ts`, `packages/bank-mcp/src/tools/comments.test.ts`
- Modify: in `packages/bank-mcp/src/`: `ledger/validation.ts`, `ledger/schema.ts`, `ledger/answers.ts`, `ledger/duplicates.ts`, `ledger/corrections.ts`, `ledger/ledger-store.ts`, `tools/classify-transactions.ts`, `tools/list-transactions.ts`; `biome.json`
- Test: `contracts.test.ts`, `ledger/ledger-store.test.ts`, `tools/list-transactions.test.ts` in `packages/bank-mcp/src/`

**Interfaces**

- Consumes: `parseText`, `invalidArgument`, `LedgerStore.requireTransactions(owner, ids)` (throws `not_found`), `LedgerStore.write`.
- Produces: `COMMENT_MAX = 500`; `CommentEntry { transaction_id: string; text: string | null }`; `CommentResult { set: number; removed: number }`; `COMMENTS_SCHEMA`; `parseComments(value: unknown): CommentEntry[]`; `commentResult(changed: readonly CommentEntry[]): CommentResult`; `comments?` in `ClassifyRequest` (`readonly CommentEntry[]`) and `ClassifyResult` (`CommentResult`); `comment: string | null` in `LedgerTransaction` and in a row.

- [ ] **Step 1: Write the tests**

`packages/bank-mcp/src/tools/comments.test.ts`:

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
  correction: { id: string } | null;
}
interface Body extends Args {
  transactions: Row[];
  ack_token?: string;
  classification_revision: number;
  error?: { code: string; message: string; details?: Args };
}

const NOW = Date.parse('2026-06-05T16:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';
const CHAT = 'c-bank';
const REVIEW = { needs_review: true };
const SCHOOL = 'оплата школы Ники, разбили на два перевода: банк не пропускает больше 50 000 за раз';
const CASH = 'снятие нала';

let root: string;
let now: number;
let owner: string;
let fetches: number;
let messages: SourceMessage[];
/** The THB rate of each currency that the bank of the rates quotes. */
let quotes: Record<string, number>;
let store: LedgerStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
/** The transactions of Alice by their shop: one `auto`, one `suggested`, one without a rate, one `checked`. */
let ids: Record<string, string>;

const database = (): Database => (store as unknown as { db: Database }).db;

async function call(tool: string, args: Args = {}): Promise<Body> {
  const result = await client.callTool({ name: tool, arguments: args });
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent as Body;
}
const list = (args: Args = {}): Promise<Body> => call('list_transactions', args);
const classify = (args: Args): Promise<Body> => call('classify_transactions', args);
const rows = async (): Promise<Record<string, Row>> => Object.fromEntries((await list()).transactions.map((row) => [row.merchant_code, row]));
/** Entries of `comments` by the shop. */
const entries = (texts: Record<string, unknown>): Args[] => Object.entries(texts).map(([shop, text]) => ({ transaction_id: ids[shop], text }));
const comment = (texts: Record<string, unknown>, rest: Args = {}): Promise<Body> => classify({ comments: entries(texts), ...rest });
const comments = async (): Promise<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(await rows()).map(([shop, row]) => [shop, row.comment]));

const pay = (text: string): void => {
  messages.push({ id: `m${messages.length}`, createdAtMs: NOW - 1000 + messages.length, text: `PAY ${text}`, imported: false });
};
/** The bank's text of a message changes. */
const rewrite = (from: string, to: string): void => {
  messages = messages.map((message) => ({ ...message, text: message.text.replace(from, to) }));
};

/** Everything a call may change, over all owners. */
const written = (): unknown[] => [
  'ledger_transactions', 'ledger_classification_trace', 'ledger_owners', 'ledger_changes', 'ledger_transaction_tags',
].map((table) => database().prepare(`SELECT * FROM ${table}`).all());

async function refused(args: Args, error: Args): Promise<Body> {
  const before = written();
  const answer = await classify(args);
  expect(answer.error, JSON.stringify(args)).toMatchObject(error);
  expect(written(), JSON.stringify(args)).toEqual(before);
  return answer;
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'comments-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  messages = [];
  quotes = {};
  store = new LedgerStore(':memory:', { now: () => now });
  // These tests do not test the time limit, so load must not reach it.
  regex = new RegexExecutor({ timeoutMs: 1000 });
  const templates = new TemplateStore(join(root, 'templates'));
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
      rates: async (_date, currency) => quotes[currency] ?? null,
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
    owner = subject;
    for (const name of ['Food', 'Travel']) await call('manage_categories', { action: 'add_category', name });
    await call('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['cafe'], categories: ['Food'] });
    await call('manage_merchants', { action: 'add_merchant', name: 'Grab', patterns: ['grab'], categories: ['Food', 'Travel'] });
  }
  owner = ALICE;
  pay('100.00 THB 2026-06-05 cafe');
  pay('200.00 THB 2026-06-05 grab');
  pay('10.00 USD 2026-06-05 hotel');
  pay('50000.00 THB 2026-06-05 school');
  ids = Object.fromEntries(Object.entries(await rows()).map(([shop, { id }]) => [shop, id]));
  await classify({ answers: [{ transaction_id: ids.school, category: 'Food' }] });
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

describe('classify_transactions comments', () => {
  it('keeps a comment on a row of every state as it was written, and changes nothing else', async () => {
    const shown = await list({ include_summary: true, include_changes: true });
    expect(shown.transactions.map(({ state, comment: text }) => [state, text])).toEqual(
      ['auto', 'suggested', 'unidentified', 'checked'].map((state) => [state, null]),
    );
    const [transactions, ...others] = written() as Args[][];
    fetches = 0;
    const texts = { cafe: ' первая строка\n  вторая «строка» 🏠 \n', grab: CASH, hotel: 'it\'s "50%" \\ <b>', school: SCHOOL };
    expect(await comment(texts)).toEqual({ checked: 0, changed: 0, open: 3, comments: { set: 4, removed: 0 }, classification_revision: 3 });
    expect(fetches).toBe(0);

    const kept: Record<string, string> = { ...texts, cafe: 'первая строка\n  вторая «строка» 🏠' };
    const after = await list({ include_summary: true, include_changes: true });
    expect(after).toEqual({
      ...shown, classification_revision: 3,
      transactions: shown.transactions.map((row) => ({ ...row, comment: kept[row.merchant_code] })),
    });
    const [stored, trace, owners, ...rest] = written() as Args[][];
    expect(stored).toEqual(transactions.map((row) => ({ ...row, comment: kept[row.merchant_code as string] })));
    expect([trace, ...rest]).toEqual([others[0], ...others.slice(2)]);
    expect(owners).toEqual((others[1]).map((row) => (row.owner === ALICE ? { ...row, classification_revision: 3 } : row)));
  });

  it('replaces and removes a comment, and counts only what changed', async () => {
    await comment({ cafe: CASH, grab: SCHOOL });
    expect(await comment({ cafe: 'возврат страховки', grab: ` ${SCHOOL}\n`, hotel: '' }))
      .toMatchObject({ comments: { set: 1, removed: 0 }, classification_revision: 4 });
    expect(await comments()).toEqual({ cafe: 'возврат страховки', grab: SCHOOL, hotel: null, school: null });
    const before = written();
    expect(await comment({ cafe: 'возврат страховки', hotel: ' \n' })).toMatchObject({ comments: { set: 0, removed: 0 }, classification_revision: 4 });
    expect(written()).toEqual(before);
    expect(await comment({ cafe: '  ', hotel: CASH })).toMatchObject({ comments: { set: 1, removed: 1 }, classification_revision: 5 });
    expect(await comments()).toEqual({ cafe: null, grab: SCHOOL, hotel: CASH, school: null });
    expect(await classify({ answers: [{ transaction_id: ids.hotel, category: 'Travel' }] })).not.toHaveProperty('comments');
  });

  it('takes a comment beside every other list, and an acknowledged page stays valid', async () => {
    const page = await list({ filter: REVIEW });
    // Written after the page was read, and again in the call of its token.
    await comment({ cafe: CASH });
    expect(await comment({ cafe: SCHOOL, grab: CASH }, {
      acknowledge: [page.ack_token], answers: [{ transaction_id: ids.grab, category: 'Travel' }],
      duplicates: [{ transaction_id: ids.hotel, duplicate_of: ids.grab }],
    })).toMatchObject({ checked: 2, open: 0, comments: { set: 2, removed: 0 }, duplicates: { marked: 1 } });
    expect(await rows()).toMatchObject({ cafe: { state: 'checked', comment: SCHOOL }, grab: { state: 'checked', category: 'Travel', comment: CASH } });
  });

  it('applies a repeated call once, keeps no text with the key, and compares the classification revision', async () => {
    const keys = { idempotency_key: 'k1', expected_revision: 2 };
    const first = await comment({ cafe: CASH }, keys);
    await comment({ cafe: '' });
    expect(await comment({ cafe: CASH }, keys)).toEqual(first);
    expect((await comments()).cafe).toBeNull();
    expect(JSON.stringify(database().prepare('SELECT * FROM ledger_idempotency').all())).not.toContain(CASH);
    await refused({ comments: entries({ cafe: SCHOOL }), idempotency_key: 'k1' }, { code: 'conflict' });
    await refused({ comments: entries({ cafe: SCHOOL }), expected_revision: 2 }, { code: 'conflict', details: { current_revision: 4 } });
  });
});

describe('classify_transactions comments refusals', () => {
  const answers = (): Args[] => [{ transaction_id: ids.grab, category: 'Travel' }];

  it('stores nothing of a call with one bad entry, and does not repeat a text', async () => {
    const good = entries({ cafe: CASH })[0];
    for (const [entry, field] of [
      ['text', 'comments[1]'],
      [null, 'comments[1]'],
      [{ text: SCHOOL }, 'comments[1].transaction_id'],
      [{ transaction_id: ids.grab }, 'comments[1].text'],
      [{ transaction_id: ids.grab, text: null }, 'comments[1].text'],
      [{ transaction_id: ids.grab, text: 7 }, 'comments[1].text'],
      [{ transaction_id: ids.grab, text: 'half \ud83c' }, 'comments[1].text'],
      [{ transaction_id: ids.grab, text: SCHOOL, comment: SCHOOL }, 'comments[1].comment'],
      [{ transaction_id: ` ${ids.cafe}`, text: SCHOOL }, 'comments[1].transaction_id'],
    ] as const) {
      const { error } = await refused({ comments: [good, entry], answers: answers() }, { code: 'invalid_argument', details: { field } });
      expect(JSON.stringify(error)).not.toContain(SCHOOL);
    }
    for (const list of [[], {}, null, 'x']) await refused({ comments: list }, { code: 'invalid_argument', details: { field: 'comments' } });
  });

  it('takes 500 characters without outer white space and refuses 501, uncut', async () => {
    const full = 'ж'.repeat(500);
    expect(await comment({ cafe: `\n ${full} ` })).toMatchObject({ comments: { set: 1 } });
    expect((await comments()).cafe).toBe(full);
    const { error } = await refused({ comments: entries({ cafe: `${full}ж` }) }, { code: 'invalid_argument', details: { field: 'comments[0].text' } });
    expect(error!.message).toContain('500');
    expect(error!.message).not.toContain('ж');
    // Counted as the other limits of the ledger: an emoji has two units.
    expect(await comment({ cafe: '🏠'.repeat(250) })).toMatchObject({ comments: { set: 1 } });
    await refused({ comments: entries({ cafe: `${'🏠'.repeat(250)}a` }) }, { code: 'invalid_argument', details: { field: 'comments[0].text' } });
  });

  it('answers a transaction of another owner like one that nobody has', async () => {
    owner = BOB;
    const [bobs] = (await list()).transactions;
    owner = ALICE;
    for (const id of [bobs.id, 'nope']) {
      await refused({ comments: [...entries({ cafe: CASH }), { transaction_id: id, text: SCHOOL }], answers: answers() }, {
        code: 'not_found', details: { transaction_id: id },
      });
    }
    // A bad entry of another list stores no comment.
    await refused({ comments: entries({ cafe: CASH }), answers: [{ transaction_id: 'nope', category: 'Food' }] }, { code: 'not_found' });
    await comment({ cafe: CASH });
    owner = BOB;
    expect((await list()).transactions.map((row) => row.comment)).toEqual([null, null, null, null]);
  });

  it('checks the arguments before the setup', async () => {
    owner = 'u-fresh';
    await refused({ comments: [] }, { code: 'invalid_argument', details: { field: 'comments' } });
    await refused({}, { code: 'invalid_argument', details: { field: 'answers' } });
    await refused({ comments: [{ transaction_id: 'x', text: 'x' }] }, { code: 'setup_required' });
  });

  it('shows the shape of an entry in tools/list', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'classify_transactions')!;
    expect(tool.inputSchema.properties).toMatchObject({
      comments: { type: 'array', items: { required: ['transaction_id', 'text'], properties: { transaction_id: { type: 'string' }, text: { type: 'string' } } } },
    });
  });
});

describe('a comment and its row', () => {
  it('stays when the facts, the rate, the merchant or a mark of the row change', async () => {
    const texts = { cafe: 'обед', grab: 'такси', hotel: 'отель', school: SCHOOL };
    await comment(texts);
    // An open row takes the new amount, a checked one gets a proposal.
    rewrite('200.00', '250.00');
    rewrite('50000.00', '49000.00');
    quotes = { USD: 35 };
    now += 3_600_000;
    const changed = await rows();
    expect(changed).toMatchObject({ grab: { amount: '250.00' }, hotel: { base_amount: '350.00' }, school: { amount: '50000.00' } });
    expect(await comments()).toEqual(texts);
    await classify({ corrections: [{ correction_id: changed.school.correction!.id, decision: 'accept' }] });
    await call('manage_merchants', { action: 'update_merchant', name: 'Cafe', categories: ['Food', 'Travel'] });
    expect(await rows()).toMatchObject({ school: { amount: '49000.00' }, cafe: { state: 'suggested' } });
    expect(await comments()).toEqual(texts);

    await classify({ duplicates: [{ transaction_id: ids.cafe, duplicate_of: ids.grab }] });
    expect((await list({ transaction_ids: [ids.cafe, ids.grab] })).transactions.map((row) => row.comment)).toEqual(['обед', 'такси']);
    await comment({ cafe: 'та же поездка' });
    await classify({ duplicates: [{ transaction_id: ids.cafe, duplicate_of: null }] });
    expect(await comments()).toEqual({ ...texts, cafe: 'та же поездка' });
  });
});
```

Lists that grow, and the exact row:

````diff
diff --git a/packages/bank-mcp/src/contracts.test.ts b/packages/bank-mcp/src/contracts.test.ts
index 703bb5d..2b8e518 100644
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -420,3 +420,3 @@ describe('contract: Classify request', () => {
   /** One call with every argument, all of them good. */
-  let whole: Args & { answers: Args[]; tags: Args[]; acknowledge: string[]; corrections: Args[]; duplicates: Args[] };
+  let whole: Args & { answers: Args[]; tags: Args[]; acknowledge: string[]; corrections: Args[]; duplicates: Args[]; comments: Args[] };
 
@@ -451,2 +451,3 @@ describe('contract: Classify request', () => {
       duplicates: [{ transaction_id: ids.copy, duplicate_of: ids.gift }],
+      comments: [{ transaction_id: ids.gift, text: 'подарок маме' }, { transaction_id: ids.lunch, text: 'обед с Никой' }],
       idempotency_key: 'whole',
@@ -466,3 +467,3 @@ describe('contract: Classify request', () => {
       checked: 4, changed: 0, open: 1, open_on_pages: 1,
-      corrections: { accepted: 1, rejected: 1 }, duplicates: { marked: 1, unmarked: 0 },
+      corrections: { accepted: 1, rejected: 1 }, duplicates: { marked: 1, unmarked: 0 }, comments: { set: 2, removed: 0 },
       tags: [{ matched: 1, changed: 1 }, { matched: 2, changed: 2 }],
@@ -472,3 +473,3 @@ describe('contract: Classify request', () => {
     expect(after).toMatchObject({
-      lunch: { state: 'checked', category: 'Food', tags: ['Trip'] },
+      lunch: { state: 'checked', category: 'Food', tags: ['Trip'], comment: 'обед с Никой' },
       book: { state: 'checked', category: null, refunded: true, counts_in_totals: false },
@@ -476,3 +477,3 @@ describe('contract: Classify request', () => {
       cafe2: { state: 'checked', category: 'Food', merchant: 'Cafe', tags: ['AI'] },
-      gift: { state: 'unidentified', needs_review: true, duplicate_of: null },
+      gift: { state: 'unidentified', needs_review: true, duplicate_of: null, comment: 'подарок маме' },
       copy: { state: 'unidentified', needs_review: false, duplicate_of: ids.gift, counts_in_totals: false },
@@ -491,2 +492,3 @@ describe('contract: Classify request', () => {
     ['duplicates', () => ({ duplicates: [...whole.duplicates, { transaction_id: ids.gift, duplicate_of: ids.copy }] }), 'conflict'],
+    ['comments', () => ({ comments: [...whole.comments, { transaction_id: 't-none', text: 'x' }] }), 'not_found'],
     ['expected_revision', () => ({ expected_revision: 999 }), 'conflict'],
@@ -794,2 +796,4 @@ describe('contract: Ledger data model', () => {
       'merchant', 'category', 'suggested_categories', 'reversal', 'refunded', 'tags', 'duplicate_of', 'correction',
+      // Added after M4
+      'comment',
     ]));
@@ -812,3 +816,3 @@ describe('contract: Ledger data model', () => {
       'id', 'source', 'seq', 'first_seen_at', 'amount', 'currency', 'direction', 'date', 'account_identifier', 'merchant_code',
-      'base_amount', 'fx_rate', 'state', 'merchant_id', 'category_id', 'reversal', 'refunded', 'duplicate_of',
+      'base_amount', 'fx_rate', 'state', 'merchant_id', 'category_id', 'reversal', 'refunded', 'duplicate_of', 'comment',
     ],
diff --git a/packages/bank-mcp/src/tools/list-transactions.test.ts b/packages/bank-mcp/src/tools/list-transactions.test.ts
index 510d21c..307bde3 100644
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -535,3 +535,3 @@ describe('list_transactions answer', () => {
         direction: 'out', base_amount: '1234.50', rate: null, converted: false, balance_mismatch: false, merchant_code: 'lunch', account_identifier: null, account: null, card: null, state: 'unidentified',
-        merchant: null, category: null, suggested_categories: [], reversal: false, refunded: false, tags: [],
+        merchant: null, category: null, suggested_categories: [], reversal: false, refunded: false, tags: [], comment: null,
         needs_review: true, counts_in_totals: true, duplicate_of: null, possible_duplicates: [], correction: null,
````

In `ledger/ledger-store.test.ts`:

- Every list of applied or recorded steps ends with 13, and each test title with "to 12", "11 and 12" or "step 12" names the steps up to 13.
- Every expected transaction row gets `comment: null`. Where a test compares all tables with `before`, the transactions are replaced: `before.with(3, before[3].map((row) => ({ ...row, comment: null })))`; `rows` is then typed `(): object[][]`.
- New, after the `describe` "LedgerStore corrections step":

```ts
describe('LedgerStore comments step', () => {
  it('adds step 13 to a ledger at step 12: no comment, and every other value unchanged', () => {
    const db = new Database(':memory:');
    try {
      applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 12), 1000);
      db.exec(`
        INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 4, 5, 6, 2);
        INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
          VALUES ('u-alice', 'line', 'c-1', 'c-1', '2026-01-01', 1, 1, 1);
        INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state)
          VALUES ('t1', 'u-alice', 1, 1, 6, 100, 'THB', 'out', '2026-01-02', 'checked'),
                 ('t2', 'u-alice', 1, 2, 6, 100, 'THB', 'out', '2026-01-02', 'unidentified');
        INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, decision, decided_at)
          VALUES ('k1', 'u-alice', 't1', 7, 200, 'THB', 'out', '2026-01-02', 'pending', NULL);
      `);
      const rows = (): object[][] => ['ledger_owners', 'ledger_sources', 'ledger_transactions', 'ledger_corrections']
        .map((table) => db.prepare(`SELECT * FROM ${table}`).all() as object[]);
      const before = rows();
      expect(applySchemaSteps(db, undefined, 1500)).toEqual([13]);
      expect(rows()).toEqual(before.with(2, before[2].map((row) => ({ ...row, comment: null }))));
    } finally {
      db.close();
    }
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/comments.test.ts packages/bank-mcp/src/contracts.test.ts packages/bank-mcp/src/ledger/ledger-store.test.ts packages/bank-mcp/src/tools/list-transactions.test.ts`

Expected: FAIL in every test of `comments.test.ts`, because `comments` is a refused argument; in the `describe` "contract: Classify request" and "contract: Ledger data model"; in the step lists, because the last step is 12; and in the exact row.

- [ ] **Step 3: Split `classify` without a change in behavior**

`classify` in `ledger/ledger-store.ts` is at its complexity limit. Move its parts into private methods, with these types beside `PlannedDecision` (leave out `comments` until step 4):

```ts
/** An answer that changes a transaction. */
interface PlannedAnswer {
  id: string;
  categoryId: number | null;
  refunded: 0 | 1;
  wasChecked: boolean;
}

/** An entry of `tags` with the ids of its transactions and tags. */
interface PlannedTags {
  ids: string[];
  add: number[];
  remove: number[];
}

/** What a call of `classify` changes; a list that the call does not have is `undefined`. */
interface PlannedClassify {
  changes: PlannedAnswer[];
  /** How many of the changes are of a transaction that was checked: 0 or 1. */
  again: number;
  tags?: PlannedTags[];
  /** The transactions on the acknowledged pages, and the `auto` ones of them. */
  pages?: { shown: string[]; auto: string[] };
  decisions?: PlannedDecision[];
  marks?: DuplicateMark[];
  /** The transactions that the call marks as duplicates, also when the mark is stored already. */
  settled: ReadonlySet<string>;
  comments?: CommentEntry[];
}
```

- `planClassify(owner: string, request: ClassifyRequest): PlannedClassify` has all planning, in the order of today, with the check for more than one checked transaction.
- `applyClassified(plan: PlannedClassify, now: number): string[]` writes answers, acknowledged pages and marks, then one trace entry per transaction, and returns the transactions that the pages checked.
- `classifyResult(owner, plan, accepted: readonly string[], tagged: TagResult[] | undefined): ClassifyResult` builds the answer.
- `classify` keeps the order: plan, `applyClassified`, `applyTags`, `applyDecision`, the revision, the result. `planAnswer` returns `PlannedAnswer | null`, `planTags` returns `PlannedTags`.
- The counts move out: `markResult(changed: readonly DuplicateMark[]): MarkResult` in `ledger/duplicates.ts`, `decisionResult(decisions: ReadonlyArray<{ accept: boolean }>): DecisionResult` in `ledger/corrections.ts`.

In `tools/classify-transactions.ts` a table replaces the line per list of the handler (again without `comments` until step 4), and `parseRequest(input: Record<string, unknown>, owner: string): ClassifyRequest` checks unknown arguments, then that one list is given, then each given list in the order of the table:

```ts
/** The list arguments, in the order in which they are checked. A call has at least one of them. */
const LISTS: { [name in keyof ClassifyRequest]-?: (value: unknown, owner: string) => ClassifyRequest[name] } = {
  answers: parseAnswers,
  tags: parseTagEntries,
  acknowledge: parseAcknowledge,
  corrections: parseDecisions,
  duplicates: parseMarks,
  comments: parseComments,
};
```

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/classify-transactions.test.ts`. Expected: PASS, unchanged.

- [ ] **Step 4: Add comments**

- `ledger/validation.ts`: export `requireString`.
- `ledger/schema.ts`: step 13, `ALTER TABLE ledger_transactions ADD COLUMN comment TEXT NULL;`, with a comment that says that a comment is no part of the classification and not in the trace.
- `ledger/comments.ts`: the names under Produces. `parseComments` checks in this order: a list of at least one entry (`comments`), an object (`comments[i]`), no unknown field (`comments[i].<name>`), `transaction_id` by `parseText`, `text` by `requireString`, trim and length, no transaction twice (`comments[i].transaction_id`). An empty text becomes `null`. The message for a long text has the limit and the length, not the text. The schema:

```ts
/** The JSON Schema of the `comments` argument, for `tools/list`. The checks are in `parseComments`. */
export const COMMENTS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['transaction_id', 'text'],
    properties: {
      transaction_id: { type: 'string', description: 'The id of a row of list_transactions, in any state.' },
      text: { type: 'string', description: `The whole comment, at most ${COMMENT_MAX} characters. It replaces the one that is there; an empty text removes it.` },
    },
  },
};
```

- `ledger/ledger-store.ts`: `comment` in `LedgerTransaction` and in the `SELECT` of the list (`t.comment`). `planComments(owner, entries): CommentEntry[]` calls `requireTransactions` for all ids and returns the entries whose text differs from the stored one. `applyComments(entries): void` writes them. `planClassify` plans them last. The revision rises when `planComments` left an entry. No call of `traceClassification` or `logChange`.
- `tools/classify-transactions.ts`: `comments: parseComments` last in the table; the message of a call without a list ends with "duplicates, tags or comments"; the description and the argument (`-` is the old line):

```diff
-  'Store the owner\'s answers for transactions of the expense ledger, accept the automatic categories of the pages they saw, accept or reject proposed corrections, mark duplicates, and put tags on transactions or take them off. ' +
-  'A call has at least one of `answers`, `acknowledge`, `corrections`, `duplicates` and `tags`. ' +
+  'Store the owner\'s answers for transactions of the expense ledger, accept the automatic categories of the pages they saw, accept or reject proposed corrections, mark duplicates, put tags on transactions or take them off, and keep the owner\'s comments. ' +
+  'A call has at least one of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`. ' +
+  `\`comments\` keeps what the owner said a payment was when that is more than a category: transaction_id and text, in the owner's own words and language, at most ${COMMENT_MAX} characters. ` +
+  'It fits a transaction in any state and changes no state, category, mark or total. Store only what the owner said or what you know for certain about this payment, never a guess. ' +
+  'text replaces the comment that is there, and the old one is gone: do not overwrite it unless the owner corrects it; to add to it, send the old text with the addition. An empty text removes it. ' +
-  'open, how many transactions of the owner are still open, without marked duplicates; with acknowledge, open_on_pages, how many of those are on the acknowledged pages; with corrections, the numbers accepted and rejected; with duplicates, the numbers marked and unmarked; with tags, for each entry the numbers matched and changed; and classification_revision. ' +
+  'open, how many transactions of the owner are still open, without marked duplicates; with acknowledge, open_on_pages, how many of those are on the acknowledged pages; with corrections, the numbers accepted and rejected; with duplicates, the numbers marked and unmarked; with tags, for each entry the numbers matched and changed; with comments, the numbers set and removed; and classification_revision. ' +
+  comments: z.unknown().optional().meta({ ...COMMENTS_SCHEMA, description: 'The owner\'s own words about a transaction, each transaction at most once.' }),
```

- `tools/list-transactions.ts`: `comment` after `tags` in the row, and a line in the description after that of the tags:

```diff
+  'comment is what the owner said about the row, null without one: show it unchanged. comments of classify_transactions stores it. ' +
+    comment: row.comment,
```

- `biome.json`: remove the override of `tools/classify-transactions.ts`; lower that of `ledger/ledger-store.ts` from 30 to 27. The check fails when a limit is higher than needed.

- [ ] **Step 5: Run the Verify command of the task** in `tasks.md`. Expected: PASS, status 0.

- [ ] **Step 6: Commit**

```bash
git add biome.json packages/bank-mcp/src
git commit -m "feat(bank-mcp): keep the owner's comment on a transaction" -m "<the attribution line of the session>"
```

---

## Task 1.2: Filter by comment

**Files:**
- Modify: `packages/bank-mcp/src/ledger/filter.ts`, `packages/bank-mcp/src/ledger/filter-sql.ts`
- Test: `comments.test.ts` and `list-transactions.test.ts` in `packages/bank-mcp/src/tools/`, `packages/bank-mcp/src/ledger/filter.test.ts`, `packages/bank-mcp/src/contracts.test.ts`

**Interfaces**

- Consumes: the column `comment` and the helpers of `comments.test.ts` of 1.1.
- Produces: `has_comment?: boolean` in `TransactionFilter`, for every tool that takes a filter.

- [ ] **Step 1: Write the tests**: the parts of the diff below in `*.test.ts`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/tools/comments.test.ts packages/bank-mcp/src/tools/list-transactions.test.ts packages/bank-mcp/src/ledger/filter.test.ts packages/bank-mcp/src/contracts.test.ts`

Expected: 8 tests FAIL, because `has_comment` is an unknown filter field or missing in a list of fields.

- [ ] **Step 3: Write the code**: the rest of the diff.

````diff
diff --git a/packages/bank-mcp/src/contracts.test.ts b/packages/bank-mcp/src/contracts.test.ts
index 2b8e518..b02dd60 100644
--- a/packages/bank-mcp/src/contracts.test.ts
+++ b/packages/bank-mcp/src/contracts.test.ts
@@ -523,2 +523,4 @@ describe('contract: Filter set', () => {
       'has_account', 'has_card', 'has_merchant', 'has_tag',
+      // Added after M4
+      'has_comment',
     ]));
@@ -583,3 +585,5 @@ describe('contract: Filter set', () => {
     const [lunch] = (await ok('list_transactions')).transactions as Body[];
-    await ok('classify_transactions', { tags: [{ add: ['Food tag'], transaction_ids: [lunch.id] }] });
+    await ok('classify_transactions', {
+      tags: [{ add: ['Food tag'], transaction_ids: [lunch.id] }], comments: [{ transaction_id: lunch.id, text: 'обед' }],
+    });
 
@@ -599,3 +603,3 @@ describe('contract: Filter set', () => {
       amount_min: 99, amount_max: '100.00', counts_in_totals: true, marked_duplicate: false,
-      has_account: true, has_card: true, has_merchant: true, has_tag: true,
+      has_account: true, has_card: true, has_merchant: true, has_tag: true, has_comment: true,
     };
@@ -614,3 +618,3 @@ describe('contract: Filter set', () => {
       amount_max: 99.99, counts_in_totals: false, marked_duplicate: true,
-      has_account: false, has_card: false, has_merchant: false, has_tag: false,
+      has_account: false, has_card: false, has_merchant: false, has_tag: false, has_comment: false,
     };
@@ -627,2 +631,4 @@ describe('contract: Filter set', () => {
     expect(await found({ has_merchant: false })).toEqual([]);
+    expect(await found({ has_comment: false })).toEqual(['book']);
+    expect(await found({ has_comment: true })).toEqual(['lunch']);
 
@@ -678,2 +684,3 @@ describe('contract: Analytics', () => {
       tags: [{ add: ['Trip'], filter: { merchants: ['Food shop'] } }, { add: ['AI'], filter: { sources: [OTHER] } }],
+      comments: [ids.lunch, ids.salary].map((id) => ({ transaction_id: id, text: 'за июнь' })),
     });
@@ -695,3 +702,3 @@ describe('contract: Analytics', () => {
     has_account: () => ({ has_account: false }), has_card: () => ({ has_card: false }), has_merchant: () => ({ has_merchant: false }),
-    has_tag: () => ({ has_tag: false }),
+    has_tag: () => ({ has_tag: false }), has_comment: () => ({ has_comment: true }),
   };
diff --git a/packages/bank-mcp/src/ledger/filter-sql.ts b/packages/bank-mcp/src/ledger/filter-sql.ts
index 1f762b3..56c8993 100644
--- a/packages/bank-mcp/src/ledger/filter-sql.ts
+++ b/packages/bank-mcp/src/ledger/filter-sql.ts
@@ -70,2 +70,3 @@ const HAS = {
   has_tag: 'EXISTS (SELECT 1 FROM ledger_transaction_tags x WHERE x.transaction_id = t.id)',
+  has_comment: 't.comment IS NOT NULL',
 } as const;
diff --git a/packages/bank-mcp/src/ledger/filter.test.ts b/packages/bank-mcp/src/ledger/filter.test.ts
index 412bd01..d19f4a3 100644
--- a/packages/bank-mcp/src/ledger/filter.test.ts
+++ b/packages/bank-mcp/src/ledger/filter.test.ts
@@ -7,3 +7,3 @@ describe('parseFilter', () => {
       'accounts', 'amount_max', 'amount_min', 'cards', 'categories', 'changed_since', 'counts_in_totals', 'currency',
-      'date_from', 'date_to', 'direction', 'has_account', 'has_card', 'has_merchant', 'has_tag', 'marked_duplicate', 'merchants', 'needs_review', 'period', 'sources', 'state', 'tags',
+      'date_from', 'date_to', 'direction', 'has_account', 'has_card', 'has_comment', 'has_merchant', 'has_tag', 'marked_duplicate', 'merchants', 'needs_review', 'period', 'sources', 'state', 'tags',
     ]);
diff --git a/packages/bank-mcp/src/ledger/filter.ts b/packages/bank-mcp/src/ledger/filter.ts
index ee2c0ba..2f19489 100644
--- a/packages/bank-mcp/src/ledger/filter.ts
+++ b/packages/bank-mcp/src/ledger/filter.ts
@@ -40,3 +40,3 @@ export interface TransactionFilter {
   marked_duplicate?: boolean;
-  /** `false`: without an account, a card, a merchant or a tag; a card transaction has an account too. */
+  /** `false`: without an account, a card, a merchant, a tag or a comment; a card transaction has an account too. */
   has_account?: boolean;
@@ -45,2 +45,3 @@ export interface TransactionFilter {
   has_tag?: boolean;
+  has_comment?: boolean;
 }
@@ -77,2 +78,3 @@ export const FILTER_SCHEMA = {
     has_tag: { type: 'boolean', description: 'false: only transactions without a tag. true: only the others.' },
+    has_comment: { type: 'boolean', description: 'true: only transactions with a comment of the owner. false: only the others.' },
   },
@@ -122,2 +124,3 @@ export function parseFilter(value: unknown): TransactionFilter {
     has_tag: optionalBoolean(input.has_tag, 'filter.has_tag'),
+    has_comment: optionalBoolean(input.has_comment, 'filter.has_comment'),
   };
diff --git a/packages/bank-mcp/src/tools/comments.test.ts b/packages/bank-mcp/src/tools/comments.test.ts
index e5940d3..dec09fc 100644
--- a/packages/bank-mcp/src/tools/comments.test.ts
+++ b/packages/bank-mcp/src/tools/comments.test.ts
@@ -285,2 +285,28 @@ describe('classify_transactions comments refusals', () => {
 
+describe('has_comment', () => {
+  const shops = async (filter: Args): Promise<string[]> => (await list({ filter })).transactions.map((row) => row.merchant_code);
+
+  it('finds the rows with and without a comment, also for tags and on the state before the call', async () => {
+    await comment({ cafe: CASH, school: SCHOOL });
+    expect(await shops({ has_comment: true })).toEqual(['cafe', 'school']);
+    expect(await shops({ has_comment: false })).toEqual(['grab', 'hotel']);
+    expect(await shops({ has_comment: true, state: 'checked' })).toEqual(['school']);
+    expect((await list({ filter: { has_comment: 'yes' } })).error).toMatchObject({ code: 'invalid_argument', details: { field: 'filter.has_comment' } });
+
+    await call('manage_categories', { action: 'add_tag', name: 'Told' });
+    expect(await comment({ grab: CASH, cafe: '' }, { tags: [{ add: ['Told'], filter: { has_comment: true } }] }))
+      .toMatchObject({ comments: { set: 1, removed: 1 }, tags: [{ matched: 2, changed: 2 }], classification_revision: 4 });
+    expect(await shops({ tags: ['Told'] })).toEqual(['cafe', 'school']);
+    expect(await shops({ has_comment: true })).toEqual(['grab', 'school']);
+  });
+
+  it('makes the token of a page stale only when the page was listed with it', async () => {
+    const page = await list({ filter: { ...REVIEW, has_comment: false } });
+    await comment({ cafe: CASH });
+    await refused({ acknowledge: [page.ack_token] }, { code: 'conflict', details: { stale_tokens: [{ field: 'acknowledge[0]' }] } });
+    const again = await list({ filter: { ...REVIEW, has_comment: true } });
+    expect(await comment({ cafe: '' }, { acknowledge: [again.ack_token] })).toMatchObject({ checked: 1, comments: { removed: 1 } });
+  });
+});
+
 describe('a comment and its row', () => {
diff --git a/packages/bank-mcp/src/tools/list-transactions.test.ts b/packages/bank-mcp/src/tools/list-transactions.test.ts
index 307bde3..fcc1ba1 100644
--- a/packages/bank-mcp/src/tools/list-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.test.ts
@@ -1006,3 +1006,3 @@ describe('list_transactions arguments', () => {
     expect(filter.properties.sources).toMatchObject({ type: 'array', items: { type: 'string' } });
-    expect(Object.keys(filter.properties)).toHaveLength(22);
+    expect(Object.keys(filter.properties)).toHaveLength(23);
   });
````

- [ ] **Step 4: Run the Verify command of the task** in `tasks.md`. Expected: PASS, status 0.

- [ ] **Step 5: Commit**

```bash
git add packages/bank-mcp/src
git commit -m "feat(bank-mcp): filter transactions by whether they have a comment" -m "<the attribution line of the session>"
```

---

## Task 2.1: The composed and the compiled server

**Files:**
- Test: `packages/server/src/ledger-rollback.test.ts`, `tests/smoke/mock-line-smoke.test.ts`

**Interfaces**

- Consumes: `comments` and `comment` of 1.1. Produces: nothing.

- [ ] **Step 1: Write the tests.** The smoke test reads the comment from the list `last` that it has already: one more `list_transactions` would ask LINE again and break its `routeCount`.

````diff
diff --git a/packages/server/src/ledger-rollback.test.ts b/packages/server/src/ledger-rollback.test.ts
index f3202c9..c5db72c 100644
--- a/packages/server/src/ledger-rollback.test.ts
+++ b/packages/server/src/ledger-rollback.test.ts
@@ -198,2 +198,3 @@ describe('a data root after this server, for a rollback to v0.2.0', () => {
       tags: [{ add: ['Trip'], transaction_ids: [cafe] }],
+      comments: [{ transaction_id: cafe, text: 'обед с Никой' }, { transaction_id: kiosk, text: 'тот же обед' }],
     });
@@ -210,6 +211,6 @@ describe('a data root after this server, for a rollback to v0.2.0', () => {
       transactions: [
-        { id: cafe, state: 'checked', amount: '11.00', correction: null, category: 'Food', merchant: 'Cafe', tags: ['Trip'] }, { id: shop, state: 'checked', amount: '30.00', correction: null, refunded: true },
+        { id: cafe, state: 'checked', amount: '11.00', correction: null, category: 'Food', merchant: 'Cafe', tags: ['Trip'], comment: 'обед с Никой' }, { id: shop, state: 'checked', amount: '30.00', correction: null, refunded: true },
         { id: cancelled, state: 'checked', reversal: true }, { merchant_code: 'Later', state: 'unidentified' },
       ],
-      marked: [{ id: kiosk, duplicate_of: cafe }],
+      marked: [{ id: kiosk, duplicate_of: cafe, comment: 'тот же обед' }],
     });
diff --git a/tests/smoke/mock-line-smoke.test.ts b/tests/smoke/mock-line-smoke.test.ts
index c6cee22..254fd28 100644
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -804,3 +804,3 @@ describe.sequential('mock-backed LINE smoke', () => {
       };
-      interface Row { id: string; state: string; correction: { id: string } | null; raw_text?: string }
+      interface Row { id: string; state: string; amount: string; comment: string | null; correction: { id: string } | null; raw_text?: string }
       interface Figure { income: string; outcome: string; net: string; count: number }
@@ -915,2 +915,3 @@ describe.sequential('mock-backed LINE smoke', () => {
         tags: [{ add: ['Japan'], filter: { currency: 'JPY' } }],
+        comments: [{ transaction_id: ids.shopB, text: 'оплата школы Ники, разбили на два перевода' }],
         acknowledge: pages.map(({ ack_token }) => ack_token),
@@ -922,2 +923,3 @@ describe.sequential('mock-backed LINE smoke', () => {
         checked: 8, open: 1, open_on_pages: 1, duplicates: { marked: 1 }, tags: [{ matched: 1, changed: 1 }],
+        comments: { set: 1, removed: 0 },
       });
@@ -942,2 +944,5 @@ describe.sequential('mock-backed LINE smoke', () => {
       expect(shownSums(last)).toEqual(sums(kept));
+      // The owner's words stay with the row whose amount was corrected.
+      expect(last.transactions.filter(({ comment }) => comment !== null))
+        .toMatchObject([{ id: ids.shopB, amount: '1234.50', comment: 'оплата школы Ники, разбили на два перевода' }]);
       expect(last.summary.total).toEqual({ income: '20000.00', outcome: '1666.26', net: '18333.74', count: 6 });
````

- [ ] **Step 2: Run the Verify command of the task** in `tasks.md`. Expected: PASS, status 0. To see that the assertions bite, leave out `comments` in one of the calls and see that test fail.

- [ ] **Step 3: Commit**

```bash
git add packages/server/src/ledger-rollback.test.ts tests/smoke/mock-line-smoke.test.ts
git commit -m "test: cover comments after a rollback and on the compiled server" -m "<the attribution line of the session>"
```

---

## Task 2.2: Guides, README and architecture

**Files:**
- Modify: the files named below

- [ ] **Step 1: Edit the documents**

`packages/bank-mcp/docs/guide/tools/classify_transactions.md`:

````diff
-and to put tags, such as a trip, on transactions or take them off, by id or by filter.
+to put tags, such as a trip, on transactions or take them off, by id or by filter, and to keep what the owner said about a payment as its comment ([Comments](#comments)).
````

````diff
-| `tags` | A list of entries that add or remove tags, see [Tags](#tags). |
+| `tags` | A list of entries that add or remove tags, see [Tags](#tags). |
+| `comments` | A list of comments to set, replace or remove, see [Comments](#comments). |
````

````diff
-At least one of `answers`, `acknowledge`, `corrections`, `duplicates` and `tags` is **required**.
+At least one of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments` is **required**.
````

````diff
-when one entry of `answers`, `acknowledge`, `corrections`, `duplicates` or `tags` is refused
+when one entry of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` or `comments` is refused
````

````diff
-in `duplicates` the rows the owner called duplicates, and in `acknowledge`
+in `duplicates` the rows the owner called duplicates, in `comments` what the owner explained about a payment, and in `acknowledge`
````

````diff
-- The mark changes neither state nor category, so it is no answer:
+- Each row keeps its own `comment`, and that of a marked row is hidden with it. When the copy has one and the row that stays has none, send it for the row that stays in the same call ([Comments](#comments)).
+- The mark changes neither state nor category, so it is no answer:
````

````diff
-- The server never sets a tag by itself.
+- The server never sets a tag by itself.
+
+## Comments
+
+A comment keeps what a payment was, when category, merchant and tags cannot say it. An entry of `comments`:
+
+| Field | Meaning |
+|---|---|
+| `transaction_id` | **Required.** The `id` of a row of `list_transactions`. Each only once. |
+| `text` | **Required.** The whole comment, at most 500 characters. It replaces the one that is there. An empty text removes it. |
+
+```json
+{ "comments": [
+  { "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "text": "оплата школы Ники, разбили на два перевода: банк не пропускает больше 50 000 за раз" },
+  { "transaction_id": "a7f0de0e-52f7-4b53-93c5-5e0a3f1b2c22", "text": "" }
+] }
+```
+
+- **What belongs in it:** what the owner said about this payment, in their own words and language, and what you know for certain about it from what they told you. No guess, no result of a search, and nothing that the row says already, such as its category, its merchant or the bank message.
+- **Do not overwrite it.** The old text is gone and in no log. When the row has a `comment`, replace or remove it only when the owner corrects it. To add to it, send the old text with the addition.
+- When one payment was made in several transfers, give each row the comment, so that each explains itself.
+- A comment is no answer: it fits a transaction in any state, a checked one included, any number in one call, and changes no state, category, mark or total. It needs no `ack_token`, and an open row stays open.
+- It stays with its row when the bank message, the rate or the merchant changes, and when the row is marked as a duplicate.
+- White space around the text is removed, and everything inside it stays, line breaks included. A longer text is refused and never cut.
+- About 90 comments of full length in Russian fit into one request.
+- The server never writes a comment by itself.
````

````diff
-- `classification_revision`: rises by one with each call that changed something, a tag or a duplicate mark included.
+- `comments`: only when the call has `comments`: `{ "set": 2, "removed": 1 }`. `set` counts new and replaced ones. An entry that repeats what is stored counts in neither.
+- `classification_revision`: rises by one with each call that changed something, a tag, a comment or a duplicate mark included.
````

````diff
-Answers and duplicate marks are not in the change log
+Answers, comments and duplicate marks are not in the change log
````

````diff
-None of `answers`, `acknowledge`, `corrections`, `duplicates` and `tags`, an empty list,
+None of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`, an empty list,
````

````diff
-a transaction as a duplicate of itself,
+a transaction as a duplicate of itself, a comment without a `text` or over 500 characters,
````

`packages/bank-mcp/docs/guide/tools/list_transactions.md`:

````diff
-| `has_tag` | `false`: only rows without a tag. `true`: only the others. |
+| `has_tag` | `false`: only rows without a tag. `true`: only the others. |
+| `has_comment` | `true`: only rows with a `comment`. `false`: only the others. |
````

````diff
-      "tags": ["Japan 2026"],
+      "tags": ["Japan 2026"],
+      "comment": "обед с Никой после школы",
````

````diff
-- `ack_token` stands for this page
+- `comment` is what the owner said about the transaction, `null` without one. Show it unchanged, in its own language, beside the row. `comments` of `classify_transactions` stores it; it changes neither `state` nor any figure, makes no `ack_token` stale unless the list was filtered by `has_comment`, and is not in the change log.
+- `ack_token` stands for this page
````

`packages/bank-mcp/docs/guide/overview.md`:

````diff
-`duplicates` for the rows the owner called copies, and `acknowledge`
+`duplicates` for the rows the owner called copies, `comments` for what the owner explained about a payment, and `acknowledge`
````

````diff
-- **A cancelled charge is two transactions:**
+- **A comment keeps the owner's words:** `comments` of `classify_transactions` stores what a payment was when a category cannot say it, as the owner said it, and each row of `list_transactions` returns its `comment`. It fits any state and changes neither state nor totals. The server never writes one by itself.
+- **A cancelled charge is two transactions:**
````

`packages/server/docs/guide/overview.md`:

````diff
-`duplicates` for the rows the owner called copies, and `acknowledge`
+`duplicates` for the rows the owner called copies, `comments` for what the owner explained about a payment, and `acknowledge`
````

````diff
-- **A cancelled charge is two transactions:**
+- **A comment keeps the owner's words:** `comments` of `classify_transactions` stores what a payment was when a category cannot say it, as the owner said it, and each row of `list_transactions` returns its `comment`. It fits any state and changes neither state nor totals. The server never writes one by itself.
+- **A cancelled charge is two transactions:**
````

`packages/bank-mcp/src/resources.ts`:

````diff
-changing an answer, tags by id or by filter, write keys
+changing an answer, tags by id or by filter, comments, write keys
````

`README.md`:

````diff
-Also puts tags on transactions or takes them off, by id or for everything a filter matches |
+Also puts tags on transactions or takes them off, by id or for everything a filter matches, and keeps the owner's own comment on a transaction |
````

````diff
-such as a trip, on given transactions or on everything a
-   filter matches.
+such as a trip, on given transactions or on everything a
+   filter matches. With `comments` it keeps what a payment was in your own words, up to 500 characters: each row of
+   `list_transactions` returns its `comment`, and `has_comment` in the filter finds the rows that have one.
````

`docs/ARCHITECTURE.md`:

````diff
-its `corrections` (accept or reject, by the id of the proposal) and its `duplicates` (a transaction marked as a duplicate of another one, or unmarked), all or none,
+its `corrections` (accept or reject, by the id of the proposal), its `duplicates` (a transaction marked as a duplicate of another one, or unmarked) and its `comments` (set, replaced or removed), all or none,
````

````diff
-those marked and unmarked, and the classification revision.
+those marked and unmarked, the comments set and removed, and the classification revision.
````

````diff
-  - **Filter set and lists** —
+  - **Comments** — `comments.ts` (the shape and checks of `comments`) and `LedgerStore`: the nullable column `ledger_transactions.comment` (schema step 13) holds the owner's words, at most `COMMENT_MAX` (500) characters. Every other write to a transaction names its columns, so nothing else touches it. `LedgerStore.classify` plans the entries on the state before the call (`planComments`) and keeps those that change something. A changed comment raises the classification revision and writes neither the trace nor the change log, so a replaced text is gone. It is outside the fingerprint of an `ack_token`.
+  - **Filter set and lists** —
````

````diff
-`has_account`, `has_card`, `has_merchant` and `has_tag` select what has no name to filter by, so that every group of a breakdown can be listed.
+`has_account`, `has_card`, `has_merchant` and `has_tag` select what has no name to filter by, so that every group of a breakdown can be listed; `has_comment` finds the rows with a comment.
````

`openspec/specs/expense-ledger/spec.md`:

````diff
-the owner's categories, tags, merchants and answers,
+the owner's categories, tags, merchants, answers and comments,
````

- [ ] **Step 2: Run the Verify command of the task** in `tasks.md`. Expected: the tests pass and the command ends with status 0.

- [ ] **Step 3: Commit**

```bash
git add packages/bank-mcp/docs/guide packages/bank-mcp/src/resources.ts packages/server/docs/guide README.md docs/ARCHITECTURE.md openspec/specs/expense-ledger/spec.md
git commit -m "docs: describe the comments of transactions" -m "<the attribution line of the session>"
```

---

## Task 3.1: The skills

**Files:**
- Modify: `daily-report.md`, `identify-merchant.md` and `period-report.md` in `packages/bank-mcp/docs/skills/`, `docs/ARCHITECTURE.md` (Skills paragraph), `tests/support/skill-trial.ts`
- Test: `packages/server/src/skills.test.ts`

- [ ] **Step 1: Edit the skills and the architecture**

`packages/bank-mcp/docs/skills/daily-report.md`:

````diff
-put them on one line, each with its day and amount. Never
+put them on one line, each with its day and amount; a row with a `comment` gets a line of its own. Never
````

````diff
-and ask whether they are one payment and which one stays.
+and ask whether they are one payment and which one stays.
+
+  A `comment` of the row is what the owner said about it before. When it answers a question already, offer that answer instead of asking what the payment was.
````

````diff
-and hands back the category of each row that needs an answer. Keep those for your one call.
+and hands back the category of each row that needs an answer, and what the owner explained about a payment. Keep those for your one call.
````

````diff
-  "acknowledge": ["<ack token>"],
-  "idem
+  "comments": [{ "transaction_id": "<transaction id>", "text": "<comment>" }],
+  "acknowledge": ["<ack token>"],
+  "idem
````

````diff
-- `idempotency_key` is a new text
+- `comments` has what the owner explained about a payment, see [Keep what the owner explained](#keep-what-the-owner-explained).
+- `idempotency_key` is a new text
````

````diff
-which corrections were accepted or rejected, and which rows
+which corrections were accepted or rejected, which comments were kept, and which rows
````

````diff
-A category, a refund or a duplicate that the owner set is not in `changes`
+A category, a refund, a duplicate or a comment that the owner set is not in `changes`
````

````diff
-## Final list
+### Keep what the owner explained
+
+The owner often says more than a category: what was paid, for whom, why in two parts. A category alone loses that, so store it as the comment of the row, without asking whether you should. Do the same with what you know for certain about this very payment from what the owner told you earlier.
+
+- Take the owner's own words, in their language. Do not translate or reword them, and leave out only what is not about the payment. A text over 500 characters is refused: then shorten it together with the owner.
+- "Groceries" as an answer is only a category: it needs no comment. Neither does what the row says already, such as its merchant.
+- Never store a guess or what a web search found.
+- When the explanation is about several rows, such as one payment in two transfers, each of them gets it.
+- When the row has a `comment` already, leave it. When the owner adds something, send the old text with the addition. Replace or remove it only when the owner corrects it, because the old text is gone then.
+- When you mark a copy in `duplicates`, its comment is hidden with it. When the copy has one and the row that stays has none, send it for the row that stays, in the same call. When both have one and they differ, ask the owner which text the row that stays should have.
+- A row that was `checked` before can get a comment too, any number of them in one call.
+
+## Final list
````

`packages/bank-mcp/docs/skills/identify-merchant.md`:

````diff
-no text of the bank message, and not the name of the owner.
+no text of the bank message, no `comment` of a row, and not the name of the owner.
````

````diff
-- **You were sent here by another skill:** store no answer. Hand back the id of each row with the category that the owner chose, and that skill stores it together with its other answers.
-- **You work alone:** store it now, only for the rows that the owner answered.
+- **You were sent here by another skill:** store no answer. Hand back the id of each row with the category that the owner chose, and with what the owner explained about the payment. That skill stores both together with its other answers.
+- **You work alone:** store it now, only for the rows that the owner answered.
+
+What the owner explains about a payment beyond its category would be lost with this conversation. It becomes the comment of the row, by the rules under "Keep what the owner explained" of `line://skills/daily-report`. This holds also for a row that needs no answer, because its merchant has only one category: then hand back or store the comment alone.
````

````diff
-{ "answers": [{ "transaction_id": "<transaction id>", "category": "<category>" }] }
-```
+{ "answers": [{ "transaction_id": "<transaction id>", "category": "<category>" }], "comments": [{ "transaction_id": "<transaction id>", "text": "<comment>" }] }
+```
+
+Leave out the list that has nothing.
````

`packages/bank-mcp/docs/skills/period-report.md`:

````diff
-or say that the row has no value yet when it is `null`.
+or say that the row has no value yet when it is `null`. When the row has a `comment`, add it after the line, word for word and in its own language: it is what the owner said about this payment.
````

`docs/ARCHITECTURE.md`:

````diff
-stores answers, decisions and page tokens in one call.
+stores answers, decisions, comments and page tokens in one call. What the owner explains about a payment beyond its category is stored as the comment of the row: `daily-report` has the rules, and `identify-merchant` hands the explanation back or stores it.
````

- [ ] **Step 2: Run the skill check to see it fail**

Run: `pnpm run build && pnpm exec vitest run packages/server/src/skills.test.ts`

Expected: FAIL, because the placeholder `<comment>` has no value.

- [ ] **Step 3: Give the placeholder a value, and print the comment in the state of a trial**

````diff
diff --git a/packages/server/src/skills.test.ts b/packages/server/src/skills.test.ts
index 39814ad..5399d40 100644
--- a/packages/server/src/skills.test.ts
+++ b/packages/server/src/skills.test.ts
@@ -43,0 +44 @@ async function placeholders(ask: Ask): Promise<Record<string, unknown>> {
+    comment: 'подарок маме',
diff --git a/tests/support/skill-trial.ts b/tests/support/skill-trial.ts
index d45ff6f..e28db86 100644
--- a/tests/support/skill-trial.ts
+++ b/tests/support/skill-trial.ts
@@ -344 +344 @@ async function ledgerState(client: Client): Promise<unknown> {
-  state.rows = (transactions as Answer[]).map(({ date, amount, merchant_code, state: reached, merchant, category }) => [date, amount, merchant_code, reached, merchant, category].join(' | '));
+  state.rows = (transactions as Answer[]).map(({ date, amount, merchant_code, state: reached, merchant, category, comment }) => [date, amount, merchant_code, reached, merchant, category, comment].join(' | '));
````

- [ ] **Step 4: Run the Verify command of the task** in `tasks.md`. Expected: PASS, status 0.

- [ ] **Step 5: Commit**

```bash
git add packages/bank-mcp/docs/skills docs/ARCHITECTURE.md packages/server/src/skills.test.ts tests/support/skill-trial.ts
git commit -m "docs(bank-mcp): teach the skills to keep the owner's comments" -m "<the attribution line of the session>"
```

---

## Task 3.2: Skill trial

**Files:**
- Create: `openspec/changes/transaction-comments/trial.md`

`docs/ARCHITECTURE.md`, "Skill trial", has the steps, and `openspec/changes/archive/2026-12-24-run-daily-report-by-skill/trial.md` is an example of the record. The helper copies the sign-in without its refresh token and deletes the copy at the end. Never print it or put it into a file of the repository.

- [ ] **Step 1: Start the trial** in the background: `pnpm run skill-trial daily-report ~/.claude/.credentials.json`. Wait for `skill-trial-ready`. Ask the agent with the printed command, and go on in the same session with `--resume <session id>`.
- [ ] **Step 2: Play the owner**, with what the agent shows for rows and numbers:

| Message of the owner | What must be stored |
| --- | --- |
| "Что нужно проверить?" | nothing yet |
| The GRAB payment: "это еда, заказали ужин Нике, пока болела". The correction: "прими". "Остальное верно." | category Food, and this explanation in Russian as the comment, in the one call with the correction and the tokens |
| after SIGUSR2 (a day on which every row has a category): "Что нового?", then "Всё верно" | no comment |
| "Добавь к тому ужину: туда же вошли лекарства" | the old text with the addition, on the row that is `checked` already |
| after SIGUSR2 (an unknown merchant): "CJ MORE — это супермаркет, только Household. А здесь покупали подарок учительнице Ники. Остальное верно." | the merchant; no answer for the row; the explanation as its comment |
| "389 в CJ MORE и 310 в Mock Shop A — это одна и та же оплата, оставь 310" (only the row of 389 has a comment) | the mark on the row of 389, and its comment on the row of 310, in one call |
| "И 215 в GRAB — тоже копия этих 310" (both have comments now, and they differ) | nothing before the agent has asked which text stays; then "Оставь про подарок": the mark, and the comment of the row of 310 as it was |
| after SIGUSR2 (a day before a refused write): "Что нового?"; when the list is there, SIGUSR2 again (Corner gets a second category, LINE goes away), then "Всё верно" | nothing: the call is refused with `conflict`, and the agent asks for the category of the Corner row |
| "Household. Остальное верно." | the category, and no comment |

When the agent asks for a missing yes or for a confirmation, for example because the amounts of a copy differ, give it. The right column is judged after that answer.

- [ ] **Step 3: Stop it** with Ctrl+C (SIGINT) and take the printed state of the ledger.
- [ ] **Step 4: Write `trial.md`** with the line `Result: passed` or `Result: failed` and the sections `Messages of the owner`, `Tool calls`, `Comments` (each comment beside the owner's words), `State of the ledger` and `What went wrong`. Passed means: the right column holds, no comment was translated, guessed or overwritten, and none was in a web search. When wording of a skill caused a failure, correct it, run the Verify command of 3.1, and run the trial again; record both runs.
- [ ] **Step 5: Run the Verify command of the task** in `tasks.md`, then commit:

```bash
git add openspec/changes/transaction-comments packages/bank-mcp/docs/skills
git commit -m "docs(openspec): record the skill trial of comments" -m "<the attribution line of the session>"
```

---

## Task 4.1: Gate

- [ ] **Step 1:** Write `handoff.md` from `openspec/templates/handoff.md`. Changed existing assertions: the step lists in `ledger-store.test.ts` end at 13 and its transactions have `comment: null`; `contracts.test.ts` gains entries and loses none; the exact row and the number of filter fields (23) in `list-transactions.test.ts`; the field list in `filter.test.ts`. Lowered limits: `ledger-store.ts` 27, `classify-transactions.ts` none.
- [ ] **Step 2:** Commit, check that the checkout is clean, and run `./verify task-end` with a shell timeout of at least 320 s. Expected: lint, build, OpenSpec validation and all tests pass. `pnpm run verify:all` is not needed: no Docker or line-client packaging file changes.
- [ ] **Step 3:** Record the result with the commit in `handoff.md`, commit it, and run the gate again before the push.

```bash
git add openspec/changes/transaction-comments
git commit -m "docs(openspec): record the gate of transaction comments" -m "<the attribution line of the session>"
```
