Planning: detailed

# Acknowledge Shown Transactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step. Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes, before the commit of the task. The planning files are committed before 1.1.

**Goal:** One `classify_transactions` call with the tokens of the pages the owner saw checks exactly their `auto` rows, or refuses when one changed.

**Architecture:** `ledger/acknowledge.ts` makes and reads the token: the filter with its days, the first and last `seq`, a fingerprint of the `auto` rows and a check value over these and the owner. `list_transactions` makes it from the rows it returns. `LedgerStore.classify` selects each page again with `listTransactions` and compares, before it writes anything.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, Zod 4, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (token, order within a call, refusals), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Nothing about a token is stored, and there is no schema step.
- The token is made with no `await` between `listTransactions` and `encodeAckToken`.
- `fingerprint` is the only place that names the frozen fields; the list and the comparison both use it.
- Tokens are compared before the first write of the call; any refusal refuses the whole call.
- `parseAcknowledge` runs in the handler, before the store, and answers `invalid_argument`; a changed page is `conflict`.
- `ledger/acknowledge.ts` imports from `ledger-store.ts` types only.
- `classify_transactions` fetches nothing.
- No SQL statement of the ledger holds the word `categories` alone (`packages/server/src/legacy-categories.test.ts`).
- `get_transactions` and `summarize_transactions` stay out of every guide and tool description.
- Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session. Stage named files only.
- Run `pnpm install` and `pnpm run build` once in the worktree before the first command, and `./verify` after each task.

## Review Focus

Cases the spec implies that a happy-path implementation gets wrong. Each has a test in 1.1:

1. A shown row without a category becomes `auto` after the page was read: the page is stale, although each row that was `auto` is unchanged ("a new merchant makes a shown row auto").
2. An answer for an `auto` row of an acknowledged page: one trace entry, counted once, with the category of the answer ("lets an answer win over the acknowledgement of its row").
3. A name in the token's filter was renamed: `conflict` for that token, not `not_found` for the call ("names every stale page, also when a name of the filter is gone or a row is checked by now").
4. Two lists that overlap: the shared row is checked and counted once ("checks a row on two acknowledged pages once").
5. The same call sent again: the stored answer with a key, `conflict` without one ("applies a repeated call once with a key, and compares the classification revision").

## Dependencies and intermediate states

1.1 → 2.1 → 2.2. The code and tests below ran in a throwaway prototype on `af54c8d`, the base of this branch, and the diffs come from it. With all of it, lint, build and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke/mock-line-smoke.test.ts` passed.

- After 1.1 the behaviour is complete and only the tool descriptions explain it; 2.1 adds the guides. Each state can be merged.

The task names three tests that can fail on a busy machine: two in `tests/smoke/process-harness.test.ts`, and "refuses a cursor of another list, filter or order" in `list-transactions.test.ts`. Run such a file alone before looking for a cause in the change, and do not weaken it.

The diffs show one line of context, those of documents none (`git apply --unidiff-zero`). A hunk that no longer fits is applied by its meaning.

---

## Task 1.1: `ack_token` and `acknowledge`

**Files:**
- Create: `packages/bank-mcp/src/ledger/acknowledge.ts`
- Modify: `answers.ts` and `ledger-store.ts` in `packages/bank-mcp/src/ledger/`, `list-transactions.ts` and `classify-transactions.ts` in `packages/bank-mcp/src/tools/`
- Test: new `packages/bank-mcp/src/ledger/acknowledge.test.ts`, new `packages/bank-mcp/src/tools/acknowledge.test.ts`, `packages/bank-mcp/src/tools/classify-transactions.test.ts`

**Interfaces**

- Consumes: `queryHash`, `isPosition` (`cursor.ts`); `parseFilter`, `TransactionFilter` (`filter.ts`); `isDay` (`validation.ts`); `LedgerStore.resolveFilter(owner, filter, period?)`; `traceClassification`; `OPEN`.
- Produces:
  - `ShownPage { filter, period, first, last, fingerprint }`, `Acknowledged extends ShownPage { token }`, `ACKNOWLEDGE_SCHEMA`
  - `isReviewList(filter: TransactionFilter): boolean`
  - `fingerprint(rows: readonly LedgerTransaction[]): string`
  - `encodeAckToken(owner: string, page: ShownPage): string`
  - `parseAcknowledge(value: unknown, owner: string): Acknowledged[]`
  - `TransactionQuery.until?: number`; `listTransactions` also returns `range: { first: number; last: number } | null`
  - `ClassifyRequest.acknowledge?: readonly Acknowledged[]`; `ClassifyResult.open_on_pages?: number`

- [ ] **Step 1: Write the failing tests**

`packages/bank-mcp/src/ledger/acknowledge.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { fingerprint } from './acknowledge';
import type { LedgerTransaction } from './ledger-store';

const row = {
  id: 't1', state: 'auto', amount: 100, currency: 'THB', direction: 'out', date: '2026-06-05', occurred_at: null, account_identifier: 'x1',
  merchant_code: 'cafe', base_amount: null, fx_rate: null, merchant: 'Cafe', category: 'Food', reversal: false, refunded: false,
  tags: [], text: null, needs_review: true,
} as unknown as LedgerTransaction;

describe('fingerprint', () => {
  it('changes with everything that an acknowledgement freezes', () => {
    const changes: Array<Partial<LedgerTransaction>> = [
      { id: 't2' }, { state: 'suggested' }, { amount: 101 }, { currency: 'USD' }, { direction: 'in' }, { date: '2026-06-04' }, { occurred_at: 0 },
      { account_identifier: null }, { merchant_code: 'cafe 2' }, { base_amount: 100 }, { fx_rate: 1 }, { merchant: 'Bistro' },
      { category: 'Travel' }, { reversal: true }, { refunded: true },
    ];
    const all = [row, ...changes.map((change) => ({ ...row, ...change }))].map((changed) => fingerprint([changed]));
    expect(new Set(all).size).toBe(changes.length + 1);
  });

  it('does not change with what is not frozen, or with rows that are not auto', () => {
    const other = { ...row, id: 't2', state: 'suggested' } as LedgerTransaction;
    expect(fingerprint([{ ...row, tags: ['Trip'], text: 'PAY', needs_review: false }, other])).toBe(fingerprint([row]));
    expect(fingerprint([other])).toBe(fingerprint([]));
  });
});
```

`packages/bank-mcp/src/tools/acknowledge.test.ts`:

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
import { LedgerStore, RATE_RETRY_MS } from '../ledger/ledger-store';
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
  next_cursor: string | null;
  ack_token?: string;
  classification_revision: number;
  error?: { code: string; message: string; action?: string; details?: Args };
}

// Friday 2026-06-05, 23:00 in Bangkok.
const NOW = Date.parse('2026-06-05T16:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';
const CHAT = 'c-bank';
const REVIEW = { needs_review: true };

let root: string;
let now: number;
let owner: string;
let fetches: number;
let rate: number | null;
let messages: SourceMessage[];
let store: LedgerStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
/** The transactions of Alice by their shop. */
let ids: Record<string, string>;

const database = (): Database => (store as unknown as { db: Database }).db;

async function call(tool: string, args: Args = {}): Promise<Body> {
  const result = await client.callTool({ name: tool, arguments: args });
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent as Body;
}
const list = (args: Args = {}): Promise<Body> => call('list_transactions', args);
const classify = (args: Args): Promise<Body> => call('classify_transactions', args);
const merchant = (action: string, args: Args): Promise<Body> => call('manage_merchants', { action, ...args });
const rows = async (): Promise<Record<string, Row>> =>
  Object.fromEntries((await list({ limit: 200 })).transactions.map((row) => [row.merchant_code, row]));
const states = async (): Promise<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(await rows()).map(([shop, { state }]) => [shop, state]));

/** Every page of a list, three rows each. */
async function pages(filter: Args = REVIEW, limit = 3): Promise<Body[]> {
  const found = [await list({ filter, limit })];
  while (found[found.length - 1].next_cursor !== null) {
    found.push(await list({ filter, limit, cursor: found[found.length - 1].next_cursor }));
  }
  return found;
}
const tokens = (shown: readonly Body[]): string[] => shown.map(({ ack_token: token }) => token!);

function pay(text: string): void {
  messages.push({ id: `m${messages.length}`, createdAtMs: NOW - 1000 + messages.length, text: `PAY ${text}`, imported: false });
}
function rewrite(shop: string, from: string, to: string): void {
  messages = messages.map((message) => message.text.includes(` ${shop}`) ? { ...message, text: message.text.replace(from, to) } : message);
}

/** Everything a call may change, over all owners. */
const written = (): unknown[] => [
  'ledger_transactions', 'ledger_classification_trace', 'ledger_owners', 'ledger_changes', 'ledger_transaction_tags',
].map((table) => database().prepare(`SELECT * FROM ${table}`).all());
const trace = (shop: string): unknown[] => database().prepare(`
  SELECT set_by, at, state, merchant, category FROM ledger_classification_trace WHERE transaction_id = ? ORDER BY id
`).all(ids[shop]);

async function refused(args: Args, error: Args): Promise<void> {
  const before = written();
  expect((await classify(args)).error, JSON.stringify(args)).toMatchObject(error);
  expect(written(), JSON.stringify(args)).toEqual(before);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'acknowledge-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  rate = null;
  messages = [];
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
      rates: async () => rate,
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
    name: 'pay',
    pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)(?: AS (?<amount>\\S+) (?<currency>\\S+))?',
    amount_sign: 'debit',
  });
  for (const subject of [ALICE, BOB]) {
    store.addSource(subject, {
      provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
    }, {});
    owner = subject;
    for (const name of ['Food', 'Travel']) await call('manage_categories', { action: 'add_category', name });
    await merchant('add_merchant', { name: 'Cafe', patterns: ['cafe*'], categories: ['Food'] });
    await merchant('add_merchant', { name: 'Grab', patterns: ['grab'], categories: ['Food', 'Travel'] });
    await merchant('add_merchant', { name: 'Market', patterns: ['market'], categories: ['Food'] });
    await merchant('add_merchant', { name: 'Hotel', patterns: ['hotel'], categories: ['Travel'] });
  }
  owner = ALICE;
  // Three pages of three rows: one auto; two auto, of which one has no rate and one states its base amount; one auto.
  pay('100.00 THB 2026-06-05 cafe_1');
  pay('200.00 THB 2026-06-05 grab');
  pay('300.00 THB 2026-06-05 misc');
  pay('10.00 USD 2026-06-05 market');
  pay('20.00 USD 2026-06-05 hotel AS 700.00 THB');
  pay('400.00 THB 2026-06-05 kiosk');
  pay('500.00 THB 2026-06-05 cafe_2');
  ids = Object.fromEntries(Object.entries(await rows()).map(([shop, { id }]) => [shop, id]));
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

describe('ack_token of list_transactions', () => {
  it('comes with every page of a review list and of an open list, with any other filter field', async () => {
    for (const filter of [REVIEW, { state: 'open' }, { ...REVIEW, state: 'auto', currency: 'THB' }, { state: 'open', period: 'today' }]) {
      const shown = tokens(await pages(filter, 2));
      expect(shown, JSON.stringify(filter)).toEqual(shown.map(() => expect.stringMatching(/^[\w-]+$/) as string));
      expect(new Set(shown).size).toBe(shown.length);
      expect(shown.length).toBeGreaterThan(0);
    }
  });

  it('does not come with another list, date order, transaction_ids or a page without rows', async () => {
    for (const args of [
      {}, { filter: { state: 'auto' } }, { filter: { needs_review: false } }, { filter: { categories: ['Food'] } },
      { filter: REVIEW, order: 'date' }, { filter: { state: 'open' }, order: 'date' },
      { filter: REVIEW, transaction_ids: [ids.cafe_1] }, { filter: { ...REVIEW, state: 'checked' } },
    ]) {
      const page = await list(args);
      expect(page.error, JSON.stringify(args)).toBeUndefined();
      expect(page, JSON.stringify(args)).not.toHaveProperty('ack_token');
    }
  });
});

describe('classify_transactions acknowledge', () => {
  it('checks every shown auto row and every answered one in one call, and nothing else', async () => {
    const before = await rows();
    expect(await states()).toEqual({
      cafe_1: 'auto', grab: 'suggested', misc: 'unidentified', market: 'auto', hotel: 'auto', kiosk: 'unidentified', cafe_2: 'auto',
    });
    const shown = await pages();
    expect(shown).toHaveLength(3);
    now += 1000;
    fetches = 0;
    expect(await classify({ acknowledge: tokens(shown), answers: [{ transaction_id: ids.grab, category: 'Travel' }] }))
      .toEqual({ checked: 5, changed: 0, open: 2, open_on_pages: 2, classification_revision: 2 });
    expect(fetches).toBe(0);

    const checked = { state: 'checked', needs_review: false };
    expect(await rows()).toEqual({
      cafe_1: { ...before.cafe_1, ...checked },
      grab: { ...before.grab, ...checked, category: 'Travel', suggested_categories: [] },
      misc: before.misc,
      market: { ...before.market, ...checked },
      hotel: { ...before.hotel, ...checked },
      kiosk: before.kiosk,
      cafe_2: { ...before.cafe_2, ...checked },
    });
    expect(trace('cafe_1')).toEqual([
      { set_by: 'auto', at: NOW, state: 'auto', merchant: 'Cafe', category: 'Food' },
      { set_by: 'owner', at: now, state: 'checked', merchant: 'Cafe', category: 'Food' },
    ]);
    expect(trace('misc')).toHaveLength(1);
  });

  it('counts the open rows of the acknowledged pages apart from all open ones', async () => {
    const [first] = await pages();
    expect(await classify({ acknowledge: tokens([first]) })).toMatchObject({ checked: 1, open: 6, open_on_pages: 2 });
    expect(await classify({ answers: [{ transaction_id: ids.grab, category: 'Food' }] })).not.toHaveProperty('open_on_pages');
    database().prepare('UPDATE ledger_transactions SET duplicate_of = ? WHERE id = ?').run(ids.cafe_1, ids.misc);
    // An open list still shows the marked duplicate, which neither number counts.
    const [open] = await pages({ state: 'open' });
    expect(open.transactions.map(({ merchant_code: shop }) => shop)).toEqual(['misc', 'market', 'hotel']);
    expect(await classify({ acknowledge: tokens([open]) })).toMatchObject({ checked: 2, open: 2, open_on_pages: 0 });
  });

  it('leaves a transaction open that arrived after the page was read', async () => {
    const shown = await pages();
    pay('50.00 THB 2026-06-01 cafe_3');
    expect((await rows()).cafe_3).toMatchObject({ state: 'auto', needs_review: true });
    expect(await classify({ acknowledge: tokens(shown) })).toMatchObject({ checked: 4, open: 4, open_on_pages: 3 });
    expect((await rows()).cafe_3).toMatchObject({ state: 'auto', needs_review: true });
  });

  it('lets an answer win over the acknowledgement of its row', async () => {
    const shown = await pages();
    expect(await classify({
      acknowledge: tokens(shown),
      answers: [{ transaction_id: ids.market, category: 'Travel' }, { transaction_id: ids.hotel, refunded: true }],
    })).toMatchObject({ checked: 4, changed: 0, open: 3 });
    expect(await rows()).toMatchObject({
      cafe_1: { state: 'checked', category: 'Food' },
      market: { state: 'checked', merchant: 'Market', category: 'Travel' },
      hotel: { state: 'checked', category: 'Travel', refunded: true },
      cafe_2: { state: 'checked', category: 'Food' },
    });
    expect(trace('market')).toHaveLength(2);
  });

  const CAUSES: Array<[string, () => Promise<unknown>]> = [
    ['a merchant write gives a shown row another category', () => merchant('update_merchant', { name: 'Market', categories: ['Travel'] })],
    ['a merchant write takes the category of a shown row away', () => merchant('add_merchant', { name: 'Shop', patterns: ['mark*'], categories: ['Food'] })],
    ['a new merchant makes a shown row auto', () => merchant('add_merchant', { name: 'Kiosk', patterns: ['kiosk'], categories: ['Food'] })],
    ['a shown category gets another name', () => call('manage_categories', { action: 'rename_category', name: 'Travel', new_name: 'Trips' })],
    ['a new read changes the amount of a shown row', async () => rewrite('market', '10.00', '11.00')],
    ['a new read changes only the stated base amount', async () => rewrite('hotel', '700.00', '710.00')],
    ['the missing rate of a shown row arrives', async () => { rate = 33.5; now += RATE_RETRY_MS; }],
  ];
  it.each(CAUSES)('refuses the call and names the page when %s', async (_cause, change) => {
    const [first, second, third] = await pages();
    await change();
    await call('ledger_status');
    const args = (page: Body): Args => (
      { acknowledge: tokens([first, page, third]), answers: [{ transaction_id: ids.grab, category: 'Food' }] }
    );
    await refused(args(second), {
      code: 'conflict',
      details: { field: 'acknowledge', stale_tokens: [{ field: 'acknowledge[1]', ack_token: second.ack_token }] },
    });

    const again = await list({ filter: REVIEW, limit: 3, cursor: first.next_cursor });
    expect(again.transactions.map(({ id }) => id)).toEqual(second.transactions.map(({ id }) => id));
    expect(again.ack_token).not.toBe(second.ack_token);
    const auto = [first, again, third].flatMap(({ transactions }) => transactions).filter(({ state }) => state === 'auto');
    expect(await classify(args(again))).toMatchObject({ checked: auto.length + 1, open: 6 - auto.length, open_on_pages: 6 - auto.length });
    const after = await rows();
    for (const row of auto) expect(after[row.merchant_code]).toMatchObject({ state: 'checked', category: row.category, base_amount: row.base_amount });
  });

  it('is not disturbed by a change of rows without an automatic category, or of tags', async () => {
    const shown = await pages();
    rewrite('misc', '300.00', '310.00');
    await call('manage_categories', { action: 'add_tag', name: 'Trip' });
    await classify({ tags: [{ add: ['Trip'], filter: {} }], answers: [{ transaction_id: ids.grab, category: 'Food' }] });
    expect((await rows()).misc).toMatchObject({ amount: '310.00' });
    expect(await classify({ acknowledge: tokens(shown) })).toMatchObject({ checked: 4, open: 2, open_on_pages: 2 });
  });

  it('refuses a page of a tag filter when a shown row lost the tag, and accepts the same row on a page without that filter', async () => {
    await call('manage_categories', { action: 'add_tag', name: 'Trip' });
    const cafe = { transaction_ids: [ids.cafe_1] };
    await classify({ tags: [{ add: ['Trip'], ...cafe }] });
    const [tagged] = await pages({ ...REVIEW, tags: ['Trip'] });
    const [first] = await pages();
    await classify({ tags: [{ remove: ['Trip'], ...cafe }] });
    await refused({ acknowledge: tokens([first, tagged]) }, {
      code: 'conflict', details: { stale_tokens: [{ field: 'acknowledge[1]', ack_token: tagged.ack_token }] },
    });
    expect(await classify({ acknowledge: tokens([first]) })).toMatchObject({ checked: 1 });
  });

  it('names every stale page, also when a name of the filter is gone or a row is checked by now', async () => {
    await call('manage_categories', { action: 'add_tag', name: 'Trip' });
    await classify({ tags: [{ add: ['Trip'], transaction_ids: [ids.cafe_1] }] });
    const [tagged] = await pages({ ...REVIEW, tags: ['Trip'] });
    const [first, second, third] = await pages();
    await call('manage_categories', { action: 'rename_tag', name: 'Trip', new_name: 'Japan' });
    await classify({ acknowledge: tokens([third]) });
    await refused({ acknowledge: tokens([tagged, first, third, second]) }, {
      code: 'conflict',
      details: { stale_tokens: [
        { field: 'acknowledge[0]', ack_token: tagged.ack_token }, { field: 'acknowledge[2]', ack_token: third.ack_token },
      ] },
    });
  });

  it('refuses a damaged token, one of another owner, one sent twice and a list without tokens', async () => {
    const [first, second] = tokens(await pages());
    owner = BOB;
    const [bobs] = tokens(await pages());
    owner = ALICE;
    const answers = [{ transaction_id: ids.grab, category: 'Food' }];
    const parts = JSON.parse(Buffer.from(first, 'base64url').toString()) as unknown[];
    const made = (...values: unknown[]): string => Buffer.from(JSON.stringify(values)).toString('base64url');
    for (const token of [
      bobs, '', 'nope', `${first}A`, ` ${first}`, first.slice(0, -4), first.slice(4), made(...parts.slice(0, 6)), made({}), made(),
      made({ state: 'auto' }, ...parts.slice(1)), made(parts[0], '2026-06-01', ...parts.slice(2)), made(parts[0], null, null, 1, 99, ...parts.slice(5)),
      Buffer.from('null').toString('base64url'), 5, null, {},
    ]) {
      await refused({ answers, acknowledge: [second, token] }, { code: 'invalid_argument', details: { field: 'acknowledge[1]' } });
    }
    await refused({ answers, acknowledge: [first, second, first] }, { code: 'invalid_argument', details: { field: 'acknowledge[2]' } });
    for (const none of [[], first, {}, null]) await refused({ answers, acknowledge: none }, { code: 'invalid_argument', details: { field: 'acknowledge' } });
    // Bob's own token works for Bob, and only on his transactions.
    owner = BOB;
    expect(await classify({ acknowledge: [bobs] })).toMatchObject({ checked: 1, open: 6 });
    owner = ALICE;
    expect((await rows()).cafe_1).toMatchObject({ state: 'auto' });
    expect(await classify({ answers, acknowledge: [first, second] })).toMatchObject({ checked: 4 });
  });

  it('keeps the days of a preset after midnight', async () => {
    const shown = await pages({ ...REVIEW, period: 'today' });
    now += 2 * 3_600_000;
    pay('60.00 THB 2026-06-06 cafe_3');
    expect((await list({ filter: { ...REVIEW, period: 'today' } })).transactions.map(({ merchant_code: shop }) => shop)).toEqual(['cafe_3']);
    expect(await classify({ acknowledge: tokens(shown) })).toMatchObject({ checked: 4, open: 4, open_on_pages: 3 });
  });

  it('checks a row on two acknowledged pages once', async () => {
    const [review] = await pages(REVIEW, 5);
    const [open] = await pages({ state: 'open' }, 5);
    expect(await classify({ acknowledge: tokens([review, open]) })).toMatchObject({ checked: 3, open: 4, open_on_pages: 2 });
    expect(trace('cafe_1')).toHaveLength(2);
  });

  it('changes nothing on a page without an auto row, and checks an auto reversal', async () => {
    const [page] = await pages({ ...REVIEW, categories: ['uncategorised'] });
    const before = written();
    expect(await classify({ acknowledge: tokens([page]) }))
      .toEqual({ checked: 0, changed: 0, open: 7, open_on_pages: 3, classification_revision: 1 });
    expect(written()).toEqual(before);
    database().prepare('UPDATE ledger_transactions SET reversal = 1 WHERE id IN (?, ?)').run(ids.cafe_1, ids.misc);
    await classify({ acknowledge: tokens(await pages()) });
    expect(await rows()).toMatchObject({
      cafe_1: { state: 'checked', reversal: true, category: 'Food', counts_in_totals: false }, misc: { state: 'unidentified', reversal: true },
    });
  });

  it('applies a repeated call once with a key, and compares the classification revision', async () => {
    const acknowledge = tokens(await pages());
    await refused({ acknowledge, expected_revision: 2 }, { code: 'conflict', details: { current_revision: 1 } });
    const args = { acknowledge, expected_revision: 1, idempotency_key: 'k1' };
    const first = await classify(args);
    expect(first).toMatchObject({ checked: 4, classification_revision: 2 });
    const before = written();
    expect(await classify(args)).toEqual(first);
    expect(written()).toEqual(before);
    // Without the key the rows of the pages are checked by now.
    await refused({ acknowledge }, { code: 'conflict', details: { field: 'acknowledge' } });
  });

  it('compares the tokens and matches the filters of tags on the state before the call', async () => {
    await call('manage_categories', { action: 'add_tag', name: 'Trip' });
    await classify({ tags: [{ add: ['Trip'], transaction_ids: [ids.cafe_1] }] });
    const [page] = await pages({ ...REVIEW, tags: ['Trip'] });
    expect(await classify({
      acknowledge: tokens([page]), tags: [{ remove: ['Trip'], filter: { tags: ['Trip'] } }, { add: ['Trip'], filter: { state: 'auto' } }],
    })).toMatchObject({ checked: 1, tags: [{ matched: 1, changed: 1 }, { matched: 4, changed: 4 }] });
    // A refused tag stores no acknowledgement.
    await refused({ acknowledge: tokens(await pages()), tags: [{ add: ['Nothing'], filter: {} }] }, { code: 'not_found' });
  });

  it('checks the tokens before the setup, and shows their shape in tools/list', async () => {
    const acknowledge = tokens(await pages());
    owner = 'u-fresh';
    await refused({ acknowledge }, { code: 'invalid_argument', details: { field: 'acknowledge[0]' } });
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'classify_transactions')!;
    expect(tool.inputSchema.properties).toMatchObject({ acknowledge: { type: 'array', items: { type: 'string' } } });
  });
});
```

The rule this task replaces, in the existing test of the refused arguments:

````diff
--- a/packages/bank-mcp/src/tools/classify-transactions.test.ts
+++ b/packages/bank-mcp/src/tools/classify-transactions.test.ts
@@ -242,3 +242,3 @@ describe('classify_transactions refusals', () => {
       for (const answers of [undefined, [], {}, null]) await refused(answers, { code: 'invalid_argument', details: { field: 'answers' } });
-      for (const name of ['acknowledge', 'corrections', 'duplicates', 'filter']) {
+      for (const name of ['corrections', 'duplicates', 'filter']) {
         await refused(good, { code: 'invalid_argument', details: { field: name } }, { [name]: [] });
````

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm exec vitest run packages/bank-mcp/src/ledger/acknowledge.test.ts packages/bank-mcp/src/tools/acknowledge.test.ts`
Expected: FAIL. The first file does not find `./acknowledge`; in the second no page has an `ack_token`, and `acknowledge` is an argument the tool does not have. Only "does not come with another list, …" passes.

- [ ] **Step 3: Add the token module**

`packages/bank-mcp/src/ledger/acknowledge.ts`:

```ts
import { isPosition, queryHash } from './cursor';
import { LedgerError, invalidArgument } from './errors';
import { parseFilter, type TransactionFilter } from './filter';
import type { LedgerTransaction } from './ledger-store';
import type { Period } from './period';
import { isDay } from './validation';

/** A page of a list for review, as the owner was shown it. */
export interface ShownPage {
  filter: TransactionFilter;
  /** The days of the page, so a preset does not move at midnight. */
  period: Period;
  /** The numbers (`seq`) of its first and last row. */
  first: number;
  last: number;
  /** What `fingerprint` gave for its rows. */
  fingerprint: string;
}

/** A page that a call acknowledges. */
export interface Acknowledged extends ShownPage {
  token: string;
}

/** The JSON Schema of the `acknowledge` argument, for `tools/list`. The checks are in `parseAcknowledge`. */
export const ACKNOWLEDGE_SCHEMA = { type: 'array', items: { type: 'string' } };

/** Whether the pages of a list in ingest order can be acknowledged: one of what needs review, or of open transactions. */
export function isReviewList(filter: TransactionFilter): boolean {
  return filter.needs_review === true || filter.state === 'open';
}

/** Changes with everything that an acknowledgement of these rows freezes, and with which of them are `auto`. */
export function fingerprint(rows: readonly LedgerTransaction[]): string {
  return queryHash(rows.filter(({ state }) => state === 'auto').map((row) => [
    row.id, row.amount, row.currency, row.direction, row.date, row.occurred_at, row.account_identifier, row.merchant_code,
    row.base_amount, row.fx_rate, row.merchant, row.category, row.reversal, row.refunded,
  ]));
}

/**
 * The `ack_token` of a page. Nothing about it is stored on the server. Its last
 * part ties the others to the owner, so a damaged token and one of another
 * owner are known without a look at the ledger.
 */
export function encodeAckToken(owner: string, { filter, period, first, last, fingerprint: shown }: ShownPage): string {
  const page = [filter, period.from, period.to, first, last, shown];
  return Buffer.from(JSON.stringify([...page, queryHash([owner, ...page])])).toString('base64url');
}

/** The page of a token that `encodeAckToken` made for this owner, else `undefined`. */
function decodeAckToken(owner: string, token: string): Acknowledged | undefined {
  try {
    const [filter, from, to, first, last, shown] = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as unknown[];
    const days = [from, to].every((day) => day === null || isDay(day));
    if (!days || !isPosition(first) || !isPosition(last) || first > last || typeof shown !== 'string') return undefined;
    const page: ShownPage = {
      filter: parseFilter(filter), period: { from, to } as Period, first, last, fingerprint: shown,
    };
    return isReviewList(page.filter) && encodeAckToken(owner, page) === token ? { ...page, token } : undefined;
  } catch (error) {
    // Not JSON, no list, or a filter that no list has.
    if (error instanceof SyntaxError || error instanceof TypeError || error instanceof LedgerError) return undefined;
    throw error;
  }
}

/** Checks the `acknowledge` argument: at least one token, each of this owner and none twice. */
export function parseAcknowledge(value: unknown, owner: string): Acknowledged[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw invalidArgument('acknowledge', 'acknowledge must be a list of at least one ack_token');
  }
  const seen = new Set<unknown>();
  return value.map((token: unknown, index) => {
    const field = `acknowledge[${index}]`;
    if (seen.has(token)) throw invalidArgument(field, `${field} repeats a token before it`);
    seen.add(token);
    const page = typeof token === 'string' ? decodeAckToken(owner, token) : undefined;
    if (!page) throw invalidArgument(field, `${field} must be an ack_token of list_transactions, unchanged`);
    return page;
  });
}
```

- [ ] **Step 4: Compare and check in the store**

````diff
--- a/packages/bank-mcp/src/ledger/answers.ts
+++ b/packages/bank-mcp/src/ledger/answers.ts
@@ -1 +1,2 @@
+import type { Acknowledged } from './acknowledge';
 import { invalidArgument } from './errors';
@@ -17,2 +18,4 @@ export interface ClassifyRequest {
   tags?: readonly TagEntry[];
+  /** Pages the owner was shown, whose automatic categories they accept. */
+  acknowledge?: readonly Acknowledged[];
 }
@@ -26,2 +29,4 @@ export interface ClassifyResult {
   open: number;
+  /** Those of them on the acknowledged pages, only when the call has `acknowledge`. */
+  open_on_pages?: number;
   /** One result per entry of `tags`, only when the call has them. */
````

````diff
--- a/packages/bank-mcp/src/ledger/ledger-store.ts
+++ b/packages/bank-mcp/src/ledger/ledger-store.ts
@@ -7,2 +7,3 @@ import {
 } from './accounts';
+import { fingerprint, type Acknowledged } from './acknowledge';
 import type { Answer, ClassifyRequest, ClassifyResult } from './answers';
@@ -170,2 +171,4 @@ export interface TransactionQuery {
   after?: ListPosition;
+  /** The number (`seq`) of the last row to return, in ingest order. */
+  until?: number;
   /** Read the message text too. */
@@ -1082,7 +1085,8 @@ export class LedgerStore {
   /**
-   * Stores the owner's answers and tags, all or none. Each answered transaction
-   * becomes `checked`: this is the only way into that state, and nothing leads
-   * out of it. Tags change no classification.
+   * Stores the owner's answers, tags and acknowledgements, all or none. Each
+   * answered transaction and each `auto` one of an acknowledged page becomes
+   * `checked`: this is the only way into that state, and nothing leads out of
+   * it. Tags change no classification.
    */
-  classify(owner: string, { answers = [], tags }: ClassifyRequest, keys: WriteKeys): ClassifyResult {
+  classify(owner: string, { answers = [], tags, acknowledge }: ClassifyRequest, keys: WriteKeys): ClassifyResult {
     return this.write(owner, keys, () => {
@@ -1098,2 +1102,3 @@ export class LedgerStore {
       const planned = tags?.map((entry, index) => this.planTags(owner, entry, `tags[${index}]`));
+      const pages = acknowledge && this.planAcknowledge(owner, acknowledge);
       const now = this.now();
@@ -1105,12 +1110,19 @@ export class LedgerStore {
       }
+      // An answer wins over the acknowledgement of its page: its transaction is checked by now.
+      const accept = this.prepared(`UPDATE ledger_transactions AS t SET state = 'checked' WHERE t.id = ? AND ${OPEN}`);
+      const accepted = (pages?.auto ?? []).filter((id) => accept.run(id).changes > 0);
+      for (const id of accepted) this.traceClassification(id, 'owner', now);
       const tagged = planned && this.applyTags(owner, planned);
-      if (changes.length > 0 || tagged?.some(({ changed }) => changed > 0)) {
+      if (changes.length + accepted.length > 0 || tagged?.some(({ changed }) => changed > 0)) {
         this.database.prepare('UPDATE ledger_owners SET classification_revision = classification_revision + 1 WHERE owner = ?').run(owner);
       }
+      const open = `SELECT COUNT(*) FROM ledger_transactions t WHERE t.owner = ? AND ${OPEN} AND t.duplicate_of IS NULL`;
       return {
-        checked: changes.length - again.length,
+        checked: changes.length - again.length + accepted.length,
         changed: again.length,
-        open: this.database.prepare(`
-          SELECT COUNT(*) FROM ledger_transactions t WHERE t.owner = ? AND ${OPEN} AND t.duplicate_of IS NULL
-        `).pluck().get(owner) as number,
+        open: this.prepared(open).pluck().get(owner) as number,
+        ...(pages ? {
+          open_on_pages: this.prepared(`${open} AND t.id IN (SELECT value FROM json_each(?))`)
+            .pluck().get(owner, JSON.stringify(pages.shown)) as number,
+        } : {}),
         ...(tagged ? { tags: tagged } : {}),
@@ -1121,2 +1133,36 @@ export class LedgerStore {
 
+  /**
+   * The transactions of acknowledged pages, as they are before the call: all of
+   * them, and the `auto` ones. Throws when a page would show other `auto` rows now.
+   */
+  private planAcknowledge(owner: string, pages: readonly Acknowledged[]): { shown: string[]; auto: string[] } {
+    const found = pages.map((page) => this.shownAgain(owner, page));
+    const stale = pages.flatMap(({ token }, index) => found[index] ? [] : [{ field: `acknowledge[${index}]`, ack_token: token }]);
+    if (stale.length > 0) {
+      throw new LedgerError('conflict', 'Transactions of an acknowledged page changed after it was read, so nothing was stored.', {
+        action: 'Read the pages of details.stale_tokens again, show the owner what changed, and repeat the call with their new tokens.',
+        details: { field: 'acknowledge', stale_tokens: stale },
+      });
+    }
+    const rows = found.flatMap((page) => page ?? []);
+    const ids = (of: readonly LedgerTransaction[]): string[] => [...new Set(of.map(({ id }) => id))];
+    return { shown: ids(rows), auto: ids(rows.filter(({ state }) => state === 'auto')) };
+  }
+
+  /** The rows of a page selected again, `null` when its `auto` rows are not the ones that were shown. */
+  private shownAgain(owner: string, { filter, period, first, last, fingerprint: shown }: Acknowledged): LedgerTransaction[] | null {
+    let resolved: ResolvedFilter;
+    try {
+      resolved = this.resolveFilter(owner, filter, period);
+    } catch (error) {
+      // A name in the filter was changed or deleted after the page was read.
+      if (error instanceof LedgerError && error.code === 'not_found') return null;
+      throw error;
+    }
+    const { rows } = this.listTransactions(owner, {
+      resolved, order: 'ingest', after: [first - 1], until: last, limit: last - first + 1, text: false, changes: false,
+    });
+    return fingerprint(rows) === shown ? rows : null;
+  }
+
   /** The transactions and tags an entry is about, as they are before the call. `field` names the entry in a refusal. */
@@ -1378,5 +1424,10 @@ export class LedgerStore {
 
-  /** One page of the owner's transactions, and where the next one starts (`null` on the last page). */
-  listTransactions(owner: string, query: TransactionQuery): { rows: LedgerTransaction[]; last: ListPosition | null } {
-    const { resolved, ids, order, limit, after, text, changes } = query;
+  /**
+   * One page of the owner's transactions, where the next one starts (`null` on the last page), and the numbers
+   * (`seq`) of its first and last row (`null` without one).
+   */
+  listTransactions(owner: string, query: TransactionQuery): {
+    rows: LedgerTransaction[]; last: ListPosition | null; range: { first: number; last: number } | null;
+  } {
+    const { resolved, ids, order, limit, after, until, text, changes } = query;
     const { conditions, params } = this.matching(owner, resolved, ids);
@@ -1384,2 +1435,3 @@ export class LedgerStore {
     if (after) conditions.push(`(${position}) > (${after.map((_value, index) => `@after${index}`).join(', ')})`);
+    if (until !== undefined) conditions.push('t.seq <= @until');
     const found = this.database.prepare(`
@@ -1404,2 +1456,3 @@ export class LedgerStore {
       ...Object.fromEntries((after ?? []).map((value, index) => [`after${index}`, value])),
+      ...(until === undefined ? {} : { until }),
       limit: limit + 1,
@@ -1435,2 +1488,3 @@ export class LedgerStore {
       last,
+      range: end ? { first: page[0].seq, last: end.seq } : null,
     };
````

- [ ] **Step 5: Return the token and take it**

````diff
--- a/packages/bank-mcp/src/tools/list-transactions.ts
+++ b/packages/bank-mcp/src/tools/list-transactions.ts
@@ -3,2 +3,3 @@ import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
 import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
+import { encodeAckToken, fingerprint, isReviewList } from '../ledger/acknowledge';
 import { decodeCursor, encodeCursor, isPosition, queryHash } from '../ledger/cursor';
@@ -42,2 +43,4 @@ const DESCRIPTION =
   'classification_revision is the expected_revision of classify_transactions. ' +
+  'ack_token comes with each page of a list with needs_review: true or state: "open" in ingest order: once the owner saw the page and accepts its auto rows, ' +
+  'send it in acknowledge of classify_transactions. ' +
   'possible_duplicates names other transactions that may be the same payment; ask the owner, nothing is decided. ' +
@@ -183,3 +186,3 @@ export function registerListTransactions<P extends Principal>(
 
-      const { rows, last } = store.listTransactions(owner, {
+      const { rows, last, range } = store.listTransactions(owner, {
         resolved, ids, order, limit, after: cursor?.after, text: withText, changes: withChanges,
@@ -193,2 +196,5 @@ export function registerListTransactions<P extends Principal>(
       const base = store.getSettings(owner).base_currency;
+      const ackToken = range && !ids && order === 'ingest' && isReviewList(filter)
+        ? encodeAckToken(owner, { filter, period: resolved.period, ...range, fingerprint: fingerprint(rows) })
+        : null;
       return transactionsResult(base, unvalued, {
@@ -199,2 +205,3 @@ export function registerListTransactions<P extends Principal>(
         next_cursor: last === null ? null : encodeCursor('transactions', query, [from, to, ...last]),
+        ...(ackToken === null ? {} : { ack_token: ackToken }),
         sources: refreshed.map(({ provider, source_id, last_caught_up_at }) => ({ provider, source_id, last_caught_up_at })),
````

````diff
--- a/packages/bank-mcp/src/tools/classify-transactions.ts
+++ b/packages/bank-mcp/src/tools/classify-transactions.ts
@@ -3,2 +3,3 @@ import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
 import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
+import { ACKNOWLEDGE_SCHEMA, parseAcknowledge } from '../ledger/acknowledge';
 import { ANSWERS_SCHEMA, parseAnswers } from '../ledger/answers';
@@ -15,3 +16,4 @@ const TOOL = 'classify_transactions';
 const DESCRIPTION =
-  'Store the owner\'s answers for transactions of the expense ledger, and put tags on transactions or take them off. A call has `answers`, `tags` or both. ' +
+  'Store the owner\'s answers for transactions of the expense ledger, and accept the automatic categories of the pages they saw, and put tags on transactions or take them off. ' +
+  'A call has at least one of `answers`, `acknowledge` and `tags`. ' +
   '`answers` has one entry per transaction, with its category of manage_categories, refunded: true for a purchase that was refunded in full or whose charge the bank cancelled, or both; ' +
@@ -22,2 +24,6 @@ const DESCRIPTION =
   'The mark can be taken off with refunded: false; a transaction without a category that is no reversal then needs one in the same entry. ' +
+  '`acknowledge` has the ack_token of each page of list_transactions that the owner saw and accepts: every auto row of these pages becomes checked with its category, ' +
+  'the rows without a category stay open, and an answer for a row in the same call wins. ' +
+  'When an auto row of a page changed since, the whole call is refused with conflict and stale_tokens names the pages: read these again, show the owner what changed, and repeat the call. ' +
+  'Write merchants first, then read the list again, then answer and acknowledge in one call. ' +
   '`tags` has entries that add or remove tags of manage_categories, on the given transaction_ids or on every stored transaction that a filter of list_transactions matches, whatever its number: ' +
@@ -26,3 +32,3 @@ const DESCRIPTION =
   'The answer gives checked, the number of open transactions that became checked; changed, the number of checked ones with another answer; ' +
-  'open, how many transactions of the owner are still open; with tags, for each entry the numbers matched and changed; and classification_revision. ' +
+  'open, how many transactions of the owner are still open; with acknowledge, open_on_pages, how many of those are on the acknowledged pages; with tags, for each entry the numbers matched and changed; and classification_revision. ' +
   'It works on the stored ledger and fetches nothing. ' +
@@ -33,2 +39,3 @@ const INPUT = {
   answers: z.unknown().optional().meta({ ...ANSWERS_SCHEMA, description: 'The answers, each transaction at most once.' }),
+  acknowledge: z.unknown().optional().meta({ ...ACKNOWLEDGE_SCHEMA, description: 'The ack_token of each page the owner accepts, unchanged and each once.' }),
   tags: z.unknown().optional().meta({ ...TAGS_SCHEMA, description: 'Entries with add, remove or both, and with either transaction_ids or filter.' }),
@@ -51,7 +58,10 @@ export function registerClassifyTransactions<P extends Principal>(
       }
-      if (input.answers === undefined && input.tags === undefined) throw invalidArgument('answers', `${TOOL} needs answers or tags`);
+      if (input.answers === undefined && input.tags === undefined && input.acknowledge === undefined) {
+        throw invalidArgument('answers', `${TOOL} needs answers, acknowledge or tags`);
+      }
       const answers = input.answers === undefined ? undefined : parseAnswers(input.answers);
       const tags = input.tags === undefined ? undefined : parseTagEntries(input.tags);
+      const acknowledge = input.acknowledge === undefined ? undefined : parseAcknowledge(input.acknowledge, owner);
       const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
-      return { ...deps.ledger.classify(owner, { answers, tags }, {
+      return { ...deps.ledger.classify(owner, { answers, tags, acknowledge }, {
         tool: TOOL,
````

- [ ] **Step 6: Run the Verify command of 1.1 in `tasks.md`**

Expected: exit code 0, all tests pass.

- [ ] **Step 7: Commit**

```bash
git add packages/bank-mcp/src/ledger/acknowledge.ts packages/bank-mcp/src/ledger/acknowledge.test.ts packages/bank-mcp/src/ledger/answers.ts packages/bank-mcp/src/ledger/ledger-store.ts packages/bank-mcp/src/tools/acknowledge.test.ts packages/bank-mcp/src/tools/list-transactions.ts packages/bank-mcp/src/tools/classify-transactions.ts packages/bank-mcp/src/tools/classify-transactions.test.ts openspec/changes/acknowledge-shown-transactions/tasks.md
git commit -m "feat(bank-mcp): acknowledge the shown transactions with a page token"
```

## Task 2.1: Compiled server and documents

**Files:**
- Modify: `tests/smoke/mock-line-smoke.test.ts`, `packages/bank-mcp/src/resources.ts`, `packages/bank-mcp/docs/guide/overview.md`, `classify_transactions.md`, `list_transactions.md` and `manage_merchants.md` in `packages/bank-mcp/docs/guide/tools/`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`

**Interfaces**

- Consumes: the field `ack_token`, the argument `acknowledge`, `details.stale_tokens` and `open_on_pages` of 1.1.

- [ ] **Step 1: Extend the smoke test**

The mock counts the LINE requests of this scenario (`LEDGER_ROUTE_COUNTS`), and every `list_transactions` call makes one. So the token comes from the list call that is there already, which gets a second filter field.

````diff
--- a/tests/smoke/mock-line-smoke.test.ts
+++ b/tests/smoke/mock-line-smoke.test.ts
@@ -327,3 +327,5 @@ describe.sequential('mock-backed LINE smoke', () => {
 
-      const list = async (args: Record<string, unknown>): Promise<{ transactions: Array<{ id: string }>; next_cursor: string | null }> =>
+      const list = async (args: Record<string, unknown>): Promise<{
+        transactions: Array<{ id: string }>; next_cursor: string | null; ack_token?: string;
+      }> =>
         (await client.callTool({ name: 'list_transactions', arguments: args })).structuredContent as Awaited<ReturnType<typeof list>>;
@@ -359,3 +361,4 @@ describe.sequential('mock-backed LINE smoke', () => {
       });
-      expect((await list({ filter: { merchants: ['shops'] } })).transactions).toMatchObject(
+      const shown = await list({ filter: { merchants: ['shops'], needs_review: true } });
+      expect(shown.transactions).toMatchObject(
         known.map(() => ({ state: 'auto', merchant: 'Shops', category: 'internal transfer', counts_in_totals: false })),
@@ -366,2 +369,8 @@ describe.sequential('mock-backed LINE smoke', () => {
 
+      // The page was read while the merchant existed, so its token accepts nothing now.
+      const stale = await client.callTool({ name: 'classify_transactions', arguments: { acknowledge: [shown.ack_token] } });
+      expect(stale.structuredContent).toMatchObject({
+        error: { code: 'conflict', details: { stale_tokens: [{ field: 'acknowledge[0]', ack_token: shown.ack_token }] } },
+      });
+
       const answered = await client.callTool({
````

- [ ] **Step 2: Update the guides and documents**

````diff
--- a/packages/bank-mcp/src/resources.ts
+++ b/packages/bank-mcp/src/resources.ts
@@ -36,4 +36,4 @@ const TOOL_GUIDES: ReadonlyArray<{ name: string; description: string }> = [
   { name: 'manage_merchants', description: 'When to use manage_merchants, patterns for merchant codes, automatic and suggested categories, merchants in use, write keys' },
-  { name: 'list_transactions', description: 'When to use list_transactions, the filter fields, periods, the summary by category, paging with next_cursor, raw text' },
-  { name: 'classify_transactions', description: 'When to use classify_transactions, the owner answers, category and refunded mark, changing an answer, tags by id or by filter, write keys' },
+  { name: 'list_transactions', description: 'When to use list_transactions, the filter fields, periods, the summary by category, ack_token, paging with next_cursor, raw text' },
+  { name: 'classify_transactions', description: 'When to use classify_transactions, the daily report, the owner answers, category and refunded mark, acknowledging shown pages, changing an answer, tags by id or by filter, write keys' },
 ];
````

````diff
--- a/packages/bank-mcp/docs/guide/tools/classify_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/classify_transactions.md
@@ -3 +3 @@
-**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. Send only answers the owner gave, never a guess. Also to put tags, such as a trip, on transactions or take them off, by id or by filter.
+**When to use:** To store what the owner decided about transactions: the category of each, and whether a purchase was refunded in full or its charge cancelled. An answered transaction is `checked`: it no longer needs review, and no later message or template changes it; another answer of the owner changes its category or mark; only a missing base amount is still filled in. Send only answers the owner gave, never a guess. Also to accept, in one step, the automatic categories on the pages the owner saw ([Acknowledging](#acknowledging)), and to put tags, such as a trip, on transactions or take them off, by id or by filter.
@@ -15,0 +16 @@ Every answer is structured: a success carries the result as `structuredContent`
+| `acknowledge` | A list with the `ack_token` of each page of `list_transactions` that the owner accepts, each once and unchanged. See [Acknowledging](#acknowledging). |
@@ -20 +21 @@ Every answer is structured: a success carries the result as `structuredContent`
-At least one of `answers` and `tags` is **required**.
+At least one of `answers`, `acknowledge` and `tags` is **required**.
@@ -43 +44 @@ An entry of `answers`:
-- All or nothing: when one entry of `answers` or `tags` is refused, nothing of the call is stored.
+- All or nothing: when one entry of `answers`, `acknowledge` or `tags` is refused, nothing of the call is stored.
@@ -49,0 +51,23 @@ An entry of `answers`:
+## The daily report
+
+1. Read the list: `list_transactions` with `needs_review: true` in `filter` and `include_summary`, every page. Keep the `ack_token` of each page. Show the owner the rows with their categories, and the summary with `unvalued`.
+2. Talk with the owner only about the rows without a category (`suggested` and `unidentified`), and about what they want to change.
+3. Write everything in one call: `answers` for those rows, and in `acknowledge` the token of every page the owner saw. When every row is `auto`, the tokens alone are enough.
+4. Read the same days again without `needs_review` and with `include_summary`, and show the final list and figures.
+
+**Merchants come first.** When an answer holds for every transaction of a merchant, write it with `manage_merchants` before step 3. That changes the shown rows, so the old tokens of their pages no longer work: read the list again (step 1), show what changed, and only then answer and acknowledge.
+
+## Acknowledging
+
+```json
+{ "acknowledge": ["<ack_token of page 1>", "<ack_token of page 2>"],
+  "answers": [{ "transaction_id": "6f1c1d7e-3b1f-4c43-9a55-0f1f7d2f9a10", "category": "Groceries" }] }
+```
+
+- A token checks exactly the `auto` rows of its page, each with the category it has. Send only tokens of pages that the owner saw and accepted.
+- Rows without a category stay open; `open_on_pages` says how many. A transaction that arrived after the page was read is on no page: it stays open and is on the next list.
+- An answer for a row of an acknowledged page wins over the token, so the owner can accept a page except for one row.
+- When an `auto` row of a page is not as it was shown, or another row became `auto`, the whole call is refused with `conflict`, and neither the answers nor the other pages are stored. Causes are a merchant write, a changed bank message or template, a new name, a rate that arrived for a row without a base amount, or a row that was checked meanwhile. `details.stale_tokens` names each such page, as `{ "field": "acknowledge[1]", "ack_token": "…" }`. Read those pages again (the same `list_transactions` call with the same `cursor`), show the owner what changed, and repeat the call with the new tokens.
+- Use an `idempotency_key`: a repeated call without one is a `conflict`, because its rows are checked by now.
+- A token of `period: "today"` still means that day after midnight. A token works only for the owner who read the page, and the server stores none.
+
@@ -79 +103 @@ An entry of `tags`:
-- `checked`: open transactions that this call checked.
+- `checked`: open transactions that this call checked, by an answer or by a token.
@@ -80,0 +105 @@ An entry of `tags`:
+- `open_on_pages`: only when the call has `acknowledge`: how many of the open ones are on the acknowledged pages. These rows have no category yet: ask the owner.
@@ -92 +117 @@ The call works on the stored ledger and does not read LINE. Answers are not in t
-| `invalid_argument` | Neither `answers` nor `tags`, an empty list, a transaction named twice, an entry without a category or mark for a transaction that is no reversal, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category` or `tags[0].filter.period`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
+| `invalid_argument` | None of `answers`, `acknowledge` and `tags`, an empty list, a token that is damaged, sent twice or of another account, a transaction named twice, an entry without a category or mark for a transaction that is no reversal, a field or argument that does not exist, or the reserved name `uncategorised`; `details.field` names it, such as `answers[2].category`, `acknowledge[0]` or `tags[0].filter.period`. Also a second checked transaction to change in one call: `details.transaction_ids` names them. |
@@ -94 +119 @@ The call works on the stored ledger and does not read LINE. Answers are not in t
-| `conflict` | A stale `expected_revision`, more than 20 tags on a transaction (`details.transactions` counts them), or an idempotency key reused with other arguments. |
+| `conflict` | A page that changed after it was read (`details.stale_tokens`), a stale `expected_revision`, more than 20 tags on a transaction (`details.transactions` counts them), or an idempotency key reused with other arguments. |
````

````diff
--- a/packages/bank-mcp/docs/guide/tools/list_transactions.md
+++ b/packages/bank-mcp/docs/guide/tools/list_transactions.md
@@ -7 +7 @@
-**Next steps:** Follow `next_cursor` for more rows. Store what the owner says about a row with `classify_transactions`, and what holds for every transaction of a merchant with `manage_merchants`. When the answer has `incomplete`, tell the owner that the list may not be full.
+**Next steps:** Follow `next_cursor` for more rows. Store what the owner says about a row, and that they accept a page (`ack_token`), with `classify_transactions`, and what holds for every transaction of a merchant with `manage_merchants`. When the answer has `incomplete`, tell the owner that the list may not be full.
@@ -85,0 +86 @@ A transaction with a known time belongs to the day of that time in the owner tim
+  "ack_token": "W3sibmVlZHNfcmV2aWV3Ijp0cnVlfSxudWxs…",
@@ -106,0 +108 @@ A transaction with a known time belongs to the day of that time in the owner tim
+- `ack_token` stands for this page as it was shown. It comes with every page that has rows of a list with `needs_review: true` or `state: "open"`, with any other filter fields, in `ingest` order; other lists, `date` order and `transaction_ids` give none. When the owner accepts the `auto` rows of the page, send it in `acknowledge` of `classify_transactions`, whose guide describes the daily report. Keep the token of each page; it is long and must stay unchanged.
--- a/packages/bank-mcp/docs/guide/tools/manage_merchants.md
+++ b/packages/bank-mcp/docs/guide/tools/manage_merchants.md
@@ -50 +50 @@ A merchant is `{ name, patterns, categories, revision, created_at, updated_at }`
-- `auto`, `suggested` and `unidentified` transactions are all open: they need review until the owner answers with `classify_transactions`.
+- `auto`, `suggested` and `unidentified` transactions are all open: they need review until the owner answers, or acknowledges an `auto` one, with `classify_transactions`.
@@ -61,0 +62,2 @@ After `add_merchant` or a new pattern, a number above 0 under `unidentified` mea
+In a daily report write merchants first, then read the list again, then answer and acknowledge: a write that changes a row the owner was shown makes the `ack_token` of its page stale.
+
````

````diff
--- a/packages/bank-mcp/docs/guide/overview.md
+++ b/packages/bank-mcp/docs/guide/overview.md
@@ -16,0 +17 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
+| Daily report | `list_transactions` with `needs_review` in `filter` and `include_summary`, every page → ask about the rows without a category → `manage_merchants` for what holds for a whole merchant, then read the list again → `classify_transactions` once (`answers`, and `acknowledge` with the `ack_token` of each page shown) → `list_transactions` for the same days |
@@ -25 +26 @@ These tools keep an expense ledger of the bank notification messages in LINE cha
-- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark and makes the transaction `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
+- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark, or accepts the automatic categories of the pages the owner saw (`acknowledge`), and makes these transactions `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
--- a/packages/server/docs/guide/overview.md
+++ b/packages/server/docs/guide/overview.md
@@ -17,0 +18 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
+| Daily report | `list_transactions` with `needs_review` in `filter` and `include_summary`, every page → ask about the rows without a category → `manage_merchants` for what holds for a whole merchant, then read the list again → `classify_transactions` once (`answers`, and `acknowledge` with the `ack_token` of each page shown) → `list_transactions` for the same days |
@@ -27 +28 @@ This MCP server connects to LINE messenger and exposes tools for reading chats,
-- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark and makes the transaction `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
+- **Only the owner checks a transaction:** `classify_transactions` stores the owner's category or refunded mark, or accepts the automatic categories of the pages the owner saw (`acknowledge`), and makes these transactions `checked`; no later message or template changes it, only a missing base amount is still filled in. An `internal transfer`, a reversal and a refunded transaction are left out of income and spending (`counts_in_totals: false`).
````

````diff
--- a/README.md
+++ b/README.md
@@ -46 +46 @@ Six workspace packages under `packages/*`, with a strict, one-directional depend
-| `classify_transactions` | Store the owner's answers: the category of each transaction, `internal transfer` included, or a full refund. An answered transaction is `checked`, and only another answer changes its category or mark. Also puts tags on transactions or takes them off, by id or for everything a filter matches |
+| `classify_transactions` | Store the owner's answers: the category of each transaction, `internal transfer` included, or a full refund. An answered transaction is `checked`, and only another answer changes its category or mark. One call also accepts the automatic categories of all pages the owner saw. Also puts tags on transactions or takes them off, by id or for everything a filter matches |
@@ -77,0 +78,2 @@ ledger feature:
+   For the daily report, `list_transactions` gives an `ack_token` with each page of what needs review: sent in
+   `acknowledge`, the tokens check every automatically categorised row the owner was shown, or refuse when one changed.
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -73 +73,2 @@ The bank/transaction product (composed server only; never imported by `line-mcp`
-  - `classify_transactions` — stores the owner's `answers` (a category, the refunded mark or both per transaction; a reversal by its id alone) and its `tags` (added or removed, by ids or by a filter), all or none, and answers with the numbers checked, changed and still open, those matched and changed per entry of `tags`, and the classification revision. It fetches nothing.
+  - An `ack_token` (`ledger/acknowledge.ts`) comes with each page of a review or open list in ingest order. It is not stored: it holds the filter with its resolved days, the first and last `seq`, a fingerprint of the page's `auto` rows and a check value over these and the owner. `LedgerStore.classify` selects the rows again with `listTransactions` and refuses the whole call with `conflict` when a fingerprint differs.
+  - `classify_transactions` — stores the owner's `answers` (a category, the refunded mark or both per transaction; a reversal by its id alone), its `tags` (added or removed, by ids or by a filter) and its `acknowledge` (the `ack_token` of pages the owner saw, whose `auto` rows become checked), all or none, and answers with the numbers checked, changed and still open, also on the acknowledged pages, those matched and changed per entry of `tags`, and the classification revision. It fetches nothing.
````

- [ ] **Step 3: Run the Verify command of 2.1 in `tasks.md`**

Expected: exit code 0.

- [ ] **Step 4: Commit**

```bash
git add tests/smoke/mock-line-smoke.test.ts packages/bank-mcp/src/resources.ts packages/bank-mcp/docs packages/server/docs README.md docs/ARCHITECTURE.md openspec/changes/acknowledge-shown-transactions/tasks.md
git commit -m "docs(bank-mcp): describe the daily report and the acknowledgement"
```

## Task 2.2: Gate and handoff

- [ ] **Step 1:** `git status --porcelain` prints nothing. Run `./verify task-end` with a timeout of at least 320 s. Expected: exit code 0.
- [ ] **Step 2:** Write `handoff.md` in this folder from `openspec/templates/handoff.md`: the gate's result, `git diff --shortstat origin/main...HEAD -- . ':!openspec'` against the estimate of the task (about 900 lines, 12 files), and the one changed existing assertion list.
- [ ] **Step 3:** Tick 2.2, commit (`docs(bank-mcp): record the gate result of the acknowledgement`) and run `./verify task-end` again before the push.
