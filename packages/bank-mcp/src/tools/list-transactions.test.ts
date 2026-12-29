import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Database } from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { registerBankTools } from './index';
import { RAW_TEXT_MAX } from './raw-text';
import { LedgerRefresher } from '../ledger/refresh';
import { LedgerStore } from '../ledger/ledger-store';
import { FINISHED_SCHEMA } from '../ledger/schema-test-support';
import type { SourceMessage } from '../ledger/source-port';
import { PresetStore } from '../preset-store';
import { RegexExecutor } from '../regex-executor';
import { TemplateStore } from '../template-store';

interface Row extends Record<string, unknown> {
  id: string;
  merchant_code: string;
}
interface Figures {
  income: string;
  outcome: string;
  net: string;
  count: number;
}
interface Summary {
  total: Figures;
  groups: Array<Figures & { category: string }>;
  other: (Figures & { categories: number }) | null;
  left_out: Array<Figures & { reason: string }>;
}
interface Body {
  summary?: Summary;
  unvalued: { count: number; totals: Array<Record<string, unknown>> };
  period: { from: string | null; to: string | null; timezone: string } | null;
  transactions: Row[];
  next_cursor: string | null;
  sources: Array<{ source_id: string; last_caught_up_at: number | null }>;
  error?: { code: string; message: string; details?: Record<string, unknown> };
  incomplete?: Array<Record<string, unknown>>;
}

// Friday 2026-06-05, 23:00 in Bangkok.
const NOW = Date.parse('2026-06-05T16:00:00Z');
const CARD = 'c-card';
const BANK = 'c-bank';

let root: string;
let now: number;
let owner: string;
let fetches: number;
let offline: boolean;
let rate: number | null;
let asked: number;
let store: LedgerStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
/** What the message source holds, per chat. */
let messages: Record<string, SourceMessage[]>;

async function call(tool: string, args?: Record<string, unknown>): Promise<CallToolResult> {
  return client.callTool({ name: tool, arguments: args }) as Promise<CallToolResult>;
}

async function answer(args?: Record<string, unknown>): Promise<Body> {
  const result = await call('list_transactions', args);
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent as unknown as Body;
}

/** A call that must succeed. */
async function list(args?: Record<string, unknown>): Promise<Body> {
  const body = await answer(args);
  expect(body.error, 'list_transactions returned an error').toBeUndefined();
  return body;
}

/** A call that must fail: the error it returns. */
async function refused(args?: Record<string, unknown>): Promise<NonNullable<Body['error']>> {
  const { error } = await answer(args);
  expect(error, `no error for ${JSON.stringify(args)}`).toBeDefined();
  return error!;
}

const names = (body: Body): string[] => body.transactions.map((row) => row.merchant_code);
const shops = async (filter: Record<string, unknown>): Promise<string[]> => names(await list({ filter }));

/** A bank message: sign, amount, currency, date and shop, as the template below reads them. */
function pay(chat: string, text: string): void {
  const held = (messages[chat] ??= []);
  held.push({ id: `${chat}-${held.length}`, createdAtMs: NOW - 1_000_000 + held.length, text: `PAY ${text}`, imported: false });
}

/** Writes a state or a mark past the tools. */
function mark(shop: string, column: string, value: unknown): void {
  (store as unknown as { db: Database }).db
    .prepare(`UPDATE ledger_transactions SET ${column} = ? WHERE merchant_code = ?`).run(value, shop);
}

/** What `category_id` holds for a category of the owner. */
function categoryId(name: string): number {
  return (store as unknown as { db: Database }).db
    .prepare('SELECT id FROM ledger_categories WHERE owner = ? AND name = ?').pluck().get(owner, name) as number;
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'list-transactions-'));
  now = NOW;
  owner = 'u-alice';
  fetches = 0;
  offline = false;
  rate = null;
  asked = 0;
  messages = {};
  store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
  // These tests do not test the time limit, so load must not reach it.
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
          if (offline) return { ok: false, error: { code: 'unavailable', message: 'offline' } };
          return { ok: true, messages: [], caughtUpAt: now };
        },
        read: (source) => messages[source.source_id] ?? [],
      }),
      templates,
      regex,
      rates: async () => {
        asked += 1;
        return rate;
      },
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

  for (const source of [CARD, BANK]) {
    store.addSource(owner, {
      provider: 'line', source_id: source, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
    }, {});
    templates.upsert(source, {
      name: 'pay',
      pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)(?: FROM (?<account>\\S+))?',
    });
  }
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe('list_transactions paging', () => {
  it.each(['ingest', 'date'])('returns 25 transactions once each in %s order', async (order) => {
    // Three days, some with a time and some without, so that dates repeat across pages.
    for (let index = 0; index < 25; index += 1) {
      pay(CARD, `-1.00 THB 2026-06-0${3 - (index % 3)}${index % 2 ? `T10:0${index % 5}` : ''} shop${index}`);
    }
    const all = await list({ order });
    expect(all.next_cursor).toBeNull();
    expect(all.transactions).toHaveLength(25);
    if (order === 'date') {
      const dates = all.transactions.map((row) => row.date as string);
      expect(dates).toEqual([...dates].sort());
    } else {
      expect(names(all)).toEqual(Array.from({ length: 25 }, (_, index) => `shop${index}`));
    }

    const paged: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page: Body = await list({ order, limit: 10, cursor: cursor ?? undefined });
      expect(page.transactions.length).toBeLessThanOrEqual(10);
      paged.push(...names(page));
      cursor = page.next_cursor;
    } while (cursor !== null);
    expect(paged).toEqual(names(all));
  });

  it('returns a message ingested between pages last, whatever its date', async () => {
    for (let index = 0; index < 25; index += 1) pay(CARD, `-1.00 THB 2026-06-01 shop${index}`);
    const first = await list({ limit: 10 });
    pay(BANK, '-1.00 THB 2026-05-01 late');
    const second = await list({ limit: 10, cursor: first.next_cursor });
    const third = await list({ limit: 10, cursor: second.next_cursor });
    expect([first, second, third].flatMap(names)).toEqual([...Array.from({ length: 25 }, (_, index) => `shop${index}`), 'late']);
    expect(third.next_cursor).toBeNull();
  });

  it('has no next page after exactly one page of rows', async () => {
    pay(CARD, '-1.00 THB 2026-06-01 one');
    pay(CARD, '-1.00 THB 2026-06-01 two');
    expect((await list({ limit: 2 })).next_cursor).toBeNull();
  });

  it('keeps the days of a preset while paging over midnight', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 one');
    pay(CARD, '-1.00 THB 2026-06-05 two');
    const args = { filter: { period: 'today' }, limit: 1 };
    const first = await list(args);
    now += 2 * 3_600_000;
    const second = await list({ ...args, cursor: first.next_cursor });
    expect([names(first), names(second)]).toEqual([['one'], ['two']]);
    expect(second.period).toEqual({ from: '2026-06-05', to: '2026-06-05', timezone: 'Asia/Bangkok' });
    expect(names(await list(args))).toEqual([]);
  });

  it('refuses a cursor of another list, filter or order', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 one');
    pay(CARD, '-1.00 THB 2026-06-05 two');
    const { next_cursor: cursor } = await list({ limit: 1 });
    // A missing row would leave no cursor, which the loop below also sees refused.
    expect(typeof cursor).toBe('string');
    const { next_cursor: sources } = (await call('ledger_status', { limit: 1 })).structuredContent as unknown as Body;
    expect(typeof sources).toBe('string');
    for (const args of [{ cursor, filter: { state: 'open' } }, { cursor, order: 'date' }, { cursor: sources }, { cursor: 'x' }]) {
      expect(await refused(args), JSON.stringify(args)).toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
    }
    // The page size and the raw text may change between pages.
    expect(names(await list({ cursor, limit: 5, include_raw_text: true }))).toEqual(['two']);
  });

  it('accepts the same query written differently with a cursor', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 one');
    pay(CARD, '-1.00 THB 2026-06-05 two');
    const { next_cursor: plain } = await list({ limit: 1 });
    expect(names(await list({ cursor: plain, filter: {}, order: 'ingest' }))).toEqual(['two']);
    const { next_cursor: named } = await list({ limit: 1, filter: { sources: [CARD, BANK], currency: 'THB' } });
    expect(names(await list({ cursor: named, filter: { currency: 'thb', sources: [BANK, CARD, BANK] } }))).toEqual(['two']);
    await call('manage_categories', { action: 'add_category', name: 'Caf\u00e9' });
    const { next_cursor: sorted } = await list({ limit: 1, filter: { categories: ['Caf\u00e9', 'uncategorised'] } });
    expect(names(await list({ cursor: sorted, filter: { categories: ['Uncategorised', 'CAFE\u0301', 'caf\u00e9'] } }))).toEqual(['two']);
  });

  it('neither repeats nor skips a row when an earlier one leaves the filter between pages', async () => {
    for (const shop of ['one', 'two', 'three']) pay(CARD, `-1.00 THB 2026-06-05 ${shop}`);
    const args = { filter: { state: 'open' }, limit: 1 };
    const first = await list(args);
    mark('one', 'state', 'checked');
    const second = await list({ ...args, cursor: first.next_cursor });
    const third = await list({ ...args, cursor: second.next_cursor });
    expect([first, second, third].map(names)).toEqual([['one'], ['two'], ['three']]);
  });
});

describe('list_transactions filters', () => {
  beforeEach(async () => {
    pay(CARD, '-100.00 THB 2026-06-05 lunch');
    pay(CARD, '-20.50 USD 2026-05-29 book');
    pay(CARD, '-100 JPY 2026-04-30 snack');
    pay(BANK, '+100.00 THB 2026-06-01 salary');
    pay(BANK, '-250.00 THB 2026-05-30 rent');
    await list();
    mark('book', 'state', 'auto');
    mark('salary', 'state', 'suggested');
    mark('rent', 'state', 'checked');
    mark('rent', 'refunded', 1);
  });

  it.each([
    [{}, ['lunch', 'book', 'snack', 'salary', 'rent']],
    [{ period: 'today' }, ['lunch']],
    // Saturday 30 May to Friday 5 June
    [{ period: 'this_week' }, ['lunch', 'salary', 'rent']],
    [{ period: 'previous_week' }, ['book']],
    [{ period: 'previous_month' }, ['book', 'rent']],
    [{ date_from: '2026-05-30' }, ['lunch', 'salary', 'rent']],
    [{ date_to: '2026-05-30' }, ['book', 'snack', 'rent']],
    [{ date_from: '2026-05-29', date_to: '2026-05-30' }, ['book', 'rent']],
    [{ sources: [BANK] }, ['salary', 'rent']],
    [{ sources: [BANK, CARD] }, ['lunch', 'book', 'snack', 'salary', 'rent']],
    [{ state: 'open' }, ['lunch', 'book', 'snack', 'salary']],
    [{ state: 'auto' }, ['book']],
    [{ state: 'suggested' }, ['salary']],
    [{ state: 'unidentified' }, ['lunch', 'snack']],
    [{ state: 'checked' }, ['rent']],
    // snack is dated before review_from
    [{ needs_review: true }, ['lunch', 'book', 'salary']],
    [{ needs_review: false }, ['snack', 'rent']],
    [{ categories: ['uncategorised'] }, ['lunch', 'book', 'snack', 'salary', 'rent']],
    [{ currency: 'thb' }, ['lunch', 'salary', 'rent']],
    [{ currency: 'EUR' }, []],
    [{ direction: 'in' }, ['salary']],
    [{ direction: 'out' }, ['lunch', 'book', 'snack', 'rent']],
    // each amount in its own currency
    [{ amount_min: 100 }, ['lunch', 'snack', 'salary', 'rent']],
    [{ amount_min: '100.01' }, ['rent']],
    [{ amount_max: '20.5' }, ['book']],
    [{ amount_min: '20.50', amount_max: '100' }, ['lunch', 'book', 'snack', 'salary']],
    [{ counts_in_totals: true }, ['lunch', 'book', 'snack', 'salary']],
    [{ counts_in_totals: false }, ['rent']],
    [{
      period: 'this_week', sources: [BANK, CARD], state: 'open', needs_review: true, categories: ['uncategorised'],
      currency: 'THB', direction: 'out', amount_min: 50, amount_max: 150, counts_in_totals: true,
    }, ['lunch']],
    [{ currency: 'THB', direction: 'out', sources: [BANK] }, ['rent']],
  ])('%j', async (filter, expected) => {
    expect((await shops(filter)).sort()).toEqual([...expected].sort());
  });

  it('leaves out a categorised row under "uncategorised"', async () => {
    mark('lunch', 'category_id', 1);
    expect(await shops({ categories: ['uncategorised'] })).not.toContain('lunch');
  });

  it('selects by category name, by "uncategorised" and by both, and shows the name', async () => {
    const manage = async (args: Record<string, unknown>): Promise<unknown> => (await call('manage_categories', args)).structuredContent;
    for (const name of ['Food', 'Books', 'Продукты']) await manage({ action: 'add_category', name });
    mark('lunch', 'category_id', categoryId('Food'));
    mark('snack', 'category_id', categoryId('Food'));
    mark('book', 'category_id', categoryId('Books'));
    mark('salary', 'category_id', categoryId('Продукты'));
    expect(await shops({ categories: ['ПРОДУКТЫ'] })).toEqual(['salary']);
    mark('salary', 'category_id', null);
    mark('rent', 'category_id', categoryId('internal transfer'));
    for (const [categories, expected] of [
      [['food'], ['lunch', 'snack']],
      [['Food', 'BOOKS'], ['lunch', 'book', 'snack']],
      [['Internal Transfer'], ['rent']],
      [['uncategorised'], ['salary']],
      [['Uncategorised', 'Books'], ['book', 'salary']],
    ]) {
      expect((await shops({ categories })).sort(), String(categories)).toEqual([...expected].sort());
    }
    expect(await shops({ categories: ['Food'], currency: 'JPY' })).toEqual(['snack']);
    // The remainder without a base amount follows the filter too.
    expect((await list({ filter: { categories: ['Books'] } })).unvalued.count).toBe(1);
    expect((await list({ filter: { categories: ['Food', 'uncategorised'] } })).unvalued.count).toBe(1);

    const before = (await list({ include_changes: true })).transactions;
    expect(Object.fromEntries(before.map((row) => [row.merchant_code, row.category])))
      .toEqual({ lunch: 'Food', book: 'Books', snack: 'Food', salary: null, rent: 'internal transfer' });
    await manage({ action: 'rename_category', name: 'Food', new_name: 'Meals' });
    // Only the name changes: no state, no mark and no entry in the change log.
    expect((await list({ include_changes: true })).transactions)
      .toEqual(before.map((row) => (row.category === 'Food' ? { ...row, category: 'Meals' } : row)));
    expect(await shops({ categories: ['Meals'] })).toEqual(['lunch', 'snack']);
    expect((await refused({ filter: { categories: ['Food'] } })).code).toBe('not_found');
  });

  it('keeps a category that transactions are in, and deletes it once they are not', async () => {
    const manage = async (args: Record<string, unknown>): Promise<unknown> => (await call('manage_categories', args)).structuredContent;
    await manage({ action: 'add_category', name: 'Food' });
    for (const shop of ['lunch', 'rent']) mark(shop, 'category_id', categoryId('Food'));
    expect(await manage({ action: 'delete_category', name: 'food' })).toMatchObject({
      error: { code: 'conflict', details: { uses: { transactions: 2 } } },
    });
    for (const shop of ['lunch', 'rent']) mark(shop, 'category_id', null);
    expect(await manage({ action: 'delete_category', name: 'food' })).toEqual({ deleted: 'Food' });
  });

  it.each(['reversal', 'refunded', 'duplicate_of'])('does not count a row with %s in the totals', async (column) => {
    const [salary] = (await list({ filter: { direction: 'in' } })).transactions;
    mark('lunch', column, column === 'duplicate_of' ? salary.id : 1);
    const left = { counts_in_totals: false, currency: 'THB', sources: [CARD] };
    expect(await shops({ ...left, marked_duplicate: column === 'duplicate_of' })).toEqual(['lunch']);
    // A marked duplicate is hidden unless the filter asks for it.
    expect(await shops(left)).toEqual(column === 'duplicate_of' ? [] : ['lunch']);
  });

  it('does not count an internal transfer in the totals, also in the remainder without a base amount', async () => {
    for (const shop of ['lunch', 'book']) mark(shop, 'category_id', categoryId('internal transfer'));
    // The rent is refunded already.
    expect(await shops({ counts_in_totals: false })).toEqual(['lunch', 'book', 'rent']);
    expect((await list({ filter: { counts_in_totals: false } })).unvalued.totals).toMatchObject([{ currency: 'USD', count: 1 }]);
    expect((await list({ filter: { counts_in_totals: true } })).unvalued.totals).not.toContainEqual(expect.objectContaining({ currency: 'USD' }));
  });

  it.each(['accounts', 'cards', 'categories', 'merchants', 'tags'])('answers a name in %s with not_found, without a fetch', async (field) => {
    fetches = 0;
    const error = await refused({ filter: { [field]: field === 'categories' ? ['uncategorised', 'Food'] : ['Food'] } });
    expect(error).toMatchObject({ code: 'not_found', details: { field: `filter.${field}`, value: 'Food' } });
    expect(fetches).toBe(0);
  });

  it('agrees with the counts of ledger_status', async () => {
    const { sources } = (await call('ledger_status')).structuredContent as unknown as {
      sources: Array<{ source_id: string; transactions: { open: number; needs_review: number } }>;
    };
    for (const { source_id: id, transactions } of sources) {
      expect(await shops({ sources: [id], state: 'open' })).toHaveLength(transactions.open);
      expect(await shops({ sources: [id], needs_review: true })).toHaveLength(transactions.needs_review);
    }
  });

  it('selects transactions by id', async () => {
    const { transactions } = await list();
    const ids = transactions.slice(0, 2).map((row) => row.id);
    expect((await list({ transaction_ids: ids })).transactions.map((row) => row.id)).toEqual(ids);
    expect(await refused({ transaction_ids: [ids[0], 'nope'] }))
      .toMatchObject({ code: 'not_found', details: { transaction_id: 'nope' } });
  });
});

describe('list_transactions accounts and cards', () => {
  const addAccount = (name: string, identifier: string | null, source = CARD): string =>
    store.addAccount(owner, { source_id: source, name, identifier }, {}).account.id;
  const addCard = (account: string, name: string, identifier: string): string =>
    store.addCard(owner, { account_id: account, name, identifier }, {}).card.id;
  const tied = (body: Body): unknown[] => body.transactions.map(({ merchant_code: shop, account, card }) => [shop, account, card]);

  it('shows a card transaction under its card and account, and both filters return it', async () => {
    const account = addAccount('Savings', 'x1');
    const [visa, master] = [addCard(account, 'Visa', 'x2'), addCard(account, 'Master', 'x3')];
    const other = addAccount('Other', 'x4');
    for (const [shop, from] of [['rent', 'x1'], ['lunch', 'x2'], ['book', 'x3'], ['snack', 'x4'], ['tea', 'X2']]) {
      pay(CARD, `-1.00 THB 2026-06-05 ${shop} FROM ${from}`);
    }
    pay(CARD, '-1.00 THB 2026-06-05 cash');
    // The same identifier in another chat is another account.
    pay(BANK, '-1.00 THB 2026-06-05 gift FROM x2');

    const savings = { id: account, name: 'Savings' };
    expect(tied(await list({ filter: { sources: [CARD] } }))).toEqual([
      ['rent', savings, null],
      ['lunch', savings, { id: visa, name: 'Visa' }],
      ['book', savings, { id: master, name: 'Master' }],
      ['snack', { id: other, name: 'Other' }, null],
      ['tea', null, null],
      ['cash', null, null],
    ]);
    expect(tied(await list({ filter: { sources: [BANK] } }))).toEqual([['gift', null, null]]);
    expect(await shops({ cards: [visa] })).toEqual(['lunch']);
    expect(await shops({ accounts: [account] })).toEqual(['rent', 'lunch', 'book']);
    expect(await shops({ accounts: [account, other], cards: [visa, master] })).toEqual(['lunch', 'book']);
    expect(await shops({ accounts: [other], cards: [visa] })).toEqual([]);
    expect(await shops({ accounts: [account], sources: [BANK] })).toEqual([]);
    // Only `sources` narrows what is refreshed.
    expect((await list({ filter: { accounts: [account] } })).sources).toHaveLength(2);
  });

  it('ties stored transactions to an account added later, and follows its changes, without a log entry', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch FROM x1');
    expect(tied(await list())).toEqual([['lunch', null, null]]);
    const account = addAccount('Savings', 'x1');
    expect(tied(await list({ filter: { accounts: [account] } }))).toEqual([['lunch', { id: account, name: 'Savings' }, null]]);
    const [row] = (await list({ include_changes: true })).transactions;
    expect(row.changes).toMatchObject([{ kind: 'new' }]);

    store.updateAccount(owner, account, { identifier: null }, {});
    const card = addCard(account, 'Visa', 'x1');
    expect(tied(await list({ filter: { cards: [card] } }))).toEqual([['lunch', { id: account, name: 'Savings' }, { id: card, name: 'Visa' }]]);
    const other = addAccount('Other', null);
    store.updateCard(owner, card, { account_id: other }, {});
    expect(await shops({ accounts: [account] })).toEqual([]);
    expect(tied(await list({ filter: { accounts: [other] } }))).toEqual([['lunch', { id: other, name: 'Other' }, { id: card, name: 'Visa' }]]);
  });

  it('moves a transaction whose message changes to another identifier', async () => {
    const account = addAccount('Savings', 'x1');
    const card = addCard(account, 'Visa', 'x2');
    pay(CARD, '-1.00 THB 2026-06-05 lunch FROM x1');
    expect(await shops({ cards: [card] })).toEqual([]);
    messages[CARD][0] = { ...messages[CARD][0], text: 'PAY -1.00 THB 2026-06-05 lunch FROM x2' };
    expect(await shops({ cards: [card] })).toEqual(['lunch']);
  });

  it('refuses the id of another owner like an unknown one, and an own id of the other kind, without a fetch', async () => {
    const account = addAccount('Savings', 'x1');
    const card = addCard(account, 'Visa', 'x2');
    fetches = 0;
    expect(await refused({ filter: { accounts: [card] } })).toMatchObject({ code: 'invalid_argument', details: { field: 'filter.accounts' } });
    expect(await refused({ filter: { cards: [account] } })).toMatchObject({ code: 'invalid_argument', details: { field: 'filter.cards' } });
    owner = 'u-bob';
    store.addSource(owner, { provider: 'line', source_id: CARD, base_currency: 'USD', owner_timezone: 'UTC' }, {});
    for (const filter of [{ accounts: [account] }, { cards: [card] }, { accounts: [card] }, { cards: ['nobody'] }]) {
      expect((await refused({ filter })).code).toBe('not_found');
    }
    expect(fetches).toBe(0);
    // Both owners follow the chat; only the one with the account sees it on the row.
    pay(CARD, '-1.00 THB 2026-06-05 lunch FROM x1');
    expect(tied(await list())).toEqual([['lunch', null, null]]);
  });
});

describe('list_transactions period', () => {
  it('puts a known time on its day in the owner timezone, and a day alone on that day', async () => {
    store.addSource(owner, { provider: 'line', source_id: 'c-tokyo', timezone: 'Asia/Tokyo' }, {});
    new TemplateStore(join(root, 'templates')).upsert('c-tokyo', {
      name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)',
    });
    // 01:30 on Saturday in Tokyo is 23:30 on Friday in Bangkok.
    pay('c-tokyo', '-1.00 JPY 2026-05-30T01:30 night');
    pay('c-tokyo', '-1.00 JPY 2026-05-30 day');
    expect(await shops({ period: 'previous_week' })).toEqual(['night']);
    expect(await shops({ period: 'this_week' })).toEqual(['day']);
    expect((await list({ filter: { period: 'previous_week' } })).transactions[0].date).toBe('2026-05-30');
  });
});

describe('list_transactions period with one bound', () => {
  it.each([
    [{ date_from: '2026-06-01' }, { from: '2026-06-01', to: null }],
    [{ date_to: '2026-06-01' }, { from: null, to: '2026-06-01' }],
  ])('shows the period of %j', async (filter, period) => {
    expect((await list({ filter })).period).toEqual({ ...period, timezone: 'Asia/Bangkok' });
  });
});

describe('list_transactions answer', () => {
  it('shows both times, the exact amount and the last catch-up of each source in the query', async () => {
    pay(CARD, '-1234.50 THB 2026-06-05T14:05 lunch');
    const body = await list({ filter: { sources: [CARD] } });
    expect(body).toEqual({
      base_currency: 'THB',
      unvalued: { count: 0, totals: [] },
      period: null,
      transactions: [{
        id: expect.any(String), provider: 'line', source_id: CARD, date: '2026-06-05',
        occurred_at: Date.parse('2026-06-05T07:05:00Z'), first_seen_at: NOW, amount: '1234.50', currency: 'THB',
        direction: 'out', base_amount: '1234.50', rate: null, converted: false, settlement: null, corrected: null, investigation: null, deferrals: [], balance_mismatch: false, merchant_code: 'lunch', account_identifier: null, account: null, card: null, state: 'unidentified',
        merchant: null, category: null, suggested_categories: [], reversal: false, refunded: false, tags: [], comment: null,
        needs_review: true, counts_in_totals: true, duplicate_of: null, possible_duplicates: [], origin: 'line', revision: 1, statement_links: [], hidden: false,
        evidence_changed: false, overrides: { purchase: null, assigned: false }, refund_pair: null,
        correction: null,
      }],
      classification_revision: 1,
      next_cursor: null,
      sources: [{ provider: 'line', source_id: CARD, last_caught_up_at: NOW }],
    });
    expect((await list()).sources.map((source) => source.source_id)).toEqual([CARD, BANK]);
  });

  it('shows the deferrals of a row in the order of deferring, to its owner alone', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    const [{ id }] = (await list()).transactions;
    const db = (store as unknown as { db: Database }).db;
    db.pragma('foreign_keys = OFF');
    const insert = db.prepare(`
      INSERT INTO ledger_statement_deferrals (statement, transaction_id, owner, kind, reason, deferred_at, amount, currency, direction, date)
      VALUES (?, ?, ?, ?, ?, ?, 100, 'THB', 'out', '2026-06-05')
    `);
    insert.run('s-a', id, owner, 'elsewhere', 'other card', 20);
    insert.run('s-b', id, owner, 'next_bill', 'late', 10);
    insert.run('s-c', id, 'u-bob', 'next_bill', 'theirs', 5);
    db.pragma('foreign_keys = ON');
    expect((await list()).transactions[0]).toMatchObject({
      deferrals: [
        { statement_id: 's-b', to: 'next_bill', reason: 'late', deferred_at: 10 },
        { statement_id: 's-a', to: 'elsewhere', reason: 'other card', deferred_at: 20 },
      ],
    });
  });

  it('shows the merchant and its categories to choose from, and filters by merchant', async () => {
    for (const name of ['Food', 'Taxi']) store.addCategory(owner, name, {});
    store.addMerchant(owner, { name: 'Cafe', patterns: ['cafe*'], categories: ['Food'] }, {});
    store.addMerchant(owner, { name: 'Grab', patterns: ['grab*'], categories: ['Taxi', 'Food'] }, {});
    for (const shop of ['cafe_1', 'grab_1', 'other']) pay(CARD, `-1.00 THB 2026-06-01 ${shop}`);
    expect((await list()).transactions).toMatchObject([
      { state: 'auto', merchant: 'Cafe', category: 'Food', suggested_categories: [] },
      { state: 'suggested', merchant: 'Grab', category: null, suggested_categories: ['Taxi', 'Food'] },
      { state: 'unidentified', merchant: null, category: null, suggested_categories: [] },
    ]);
    expect(await shops({ merchants: ['GRAB'] })).toEqual(['grab_1']);
    const first = await list({ limit: 1, filter: { merchants: ['Cafe', 'Grab'] } });
    expect(names(await list({ limit: 1, cursor: first.next_cursor, filter: { merchants: ['grab', 'CAFE'] } }))).toEqual(['grab_1']);
  });

  it('returns message text only on request, shortened', async () => {
    const tail = 'x'.repeat(RAW_TEXT_MAX);
    pay(CARD, `-1.00 THB 2026-06-05 lunch ${tail}`);
    const without = await call('list_transactions', {});
    expect(JSON.stringify(without)).not.toContain('PAY');
    expect(JSON.stringify(without)).not.toContain('raw_text');
    const [row] = (await list({ include_raw_text: true })).transactions;
    expect(row.raw_text).toMatch(/^PAY -1\.00 THB 2026-06-05 lunch x+…$/);
    expect(row.raw_text).toHaveLength(RAW_TEXT_MAX);
  });

  it('works without arguments and answers setup_required before setup, without a fetch', async () => {
    expect((await list()).transactions).toEqual([]);
    fetches = 0;
    owner = 'u-fresh';
    expect((await refused()).code).toBe('setup_required');
    expect(fetches).toBe(0);
  });

  it('answers from the stored ledger when LINE cannot be read', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    await list();
    now += 60_000;
    offline = true;
    const body = await list();
    expect(names(body)).toEqual(['lunch']);
    expect(body.sources.map((source) => source.last_caught_up_at)).toEqual([NOW, NOW]);
    expect(body.incomplete).toEqual([CARD, BANK].map((id) => ({
      provider: 'line', source_id: id, last_caught_up_at: NOW, error: { code: 'unavailable', message: 'offline' },
      message: expect.stringContaining('may not be full') as string,
    })));
    expect((await list({ filter: { sources: [CARD] } })).incomplete).toHaveLength(1);
    store.addSource(owner, { provider: 'line', source_id: 'c-new' }, {});
    expect((await list({ filter: { sources: ['c-new'] } })).incomplete).toEqual([expect.objectContaining({
      last_caught_up_at: null, message: expect.stringContaining('never been read to the end') as string,
    })]);

    offline = false;
    expect(await list()).not.toHaveProperty('incomplete');
  });

  it('never shows or accepts what another owner has', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    pay(CARD, '-1.00 THB 2026-06-05 dinner');
    const { transactions: [mine], next_cursor: cursor } = await list({ limit: 1 });
    owner = 'u-bob';
    store.addSource(owner, { provider: 'line', source_id: 'c-bob', base_currency: 'USD', owner_timezone: 'UTC' }, {});
    expect((await list()).transactions).toEqual([]);
    expect((await list({ cursor })).transactions).toEqual([]);
    expect((await refused({ filter: { sources: [CARD] } })).code).toBe('not_found');
    expect((await refused({ transaction_ids: [mine.id] })).code).toBe('not_found');
  });
});

describe('list_transactions base amounts', () => {
  const vnd = { currency: 'VND', count: 1, in: '0', out: '100' };
  const oneUnvalued = { count: 1, totals: [vnd] };

  it('shows the same base amount and rate in two lists and asks once', async () => {
    rate = 33.835;
    pay(CARD, '-10.00 USD 2026-06-05 book');
    for (const body of [await list(), await list()]) {
      expect(body.transactions[0]).toMatchObject({ base_amount: '338.35', rate: '33.835', converted: true });
    }
    expect(asked).toBe(1);
  });

  it('counts an unvalued row on every page and values it later', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 one');
    pay(CARD, '-2.00 THB 2026-06-05 two');
    pay(CARD, '-100 VND 2026-06-05 snack');
    let cursor: string | null | undefined;
    const pages: Body[] = [];
    do {
      pages.push(await list({ limit: 1, cursor: cursor ?? undefined }));
      cursor = pages[pages.length - 1].next_cursor;
    } while (cursor !== null);
    expect(pages.map((page) => page.unvalued)).toEqual([oneUnvalued, oneUnvalued, oneUnvalued]);
    expect(pages[2].transactions[0]).toMatchObject({ base_amount: null, rate: null, converted: false });

    rate = 0.0013;
    now += 30 * 60_000;
    const body = await list({ include_changes: true });
    expect(body.unvalued).toEqual({ count: 0, totals: [] });
    expect(body.transactions[2]).toMatchObject({ base_amount: '0.13', rate: '0.0013', converted: true });
    expect((body.transactions[2].changes as Array<{ kind: string }>).map((entry) => entry.kind)).toEqual(['new', 'valued']);
  });

  it('counts only what the filter and transaction_ids match', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    pay(CARD, '-100 VND 2026-06-05 snack');
    const [lunch, snack] = (await list()).transactions;
    expect((await list({ filter: { currency: 'THB' } })).unvalued.count).toBe(0);
    expect((await list({ transaction_ids: [lunch.id] })).unvalued.count).toBe(0);
    expect((await list({ transaction_ids: [snack.id] })).unvalued).toEqual(oneUnvalued);
  });

  it('counts under an account or card filter what belongs to it', async () => {
    const account = store.addAccount(owner, { source_id: CARD, name: 'Savings', identifier: 'x1' }, {}).account.id;
    const card = store.addCard(owner, { account_id: account, name: 'Visa', identifier: 'x2' }, {}).card.id;
    const none = store.addAccount(owner, { source_id: CARD, name: 'Other', identifier: 'x3' }, {}).account.id;
    pay(CARD, '-100 VND 2026-06-05 snack FROM x2');
    await list();
    for (const filter of [{ accounts: [account] }, { cards: [card] }]) {
      expect((await list({ filter })).unvalued).toEqual(oneUnvalued);
    }
    expect((await list({ filter: { accounts: [none] } })).unvalued).toEqual({ count: 0, totals: [] });
  });

  it('follows a revised foreign amount', async () => {
    rate = 33.835;
    pay(CARD, '-10.00 USD 2026-06-05 book');
    await list();
    messages[CARD][0] = { ...messages[CARD][0], text: 'PAY -20.00 USD 2026-06-05 book' };
    expect((await list()).transactions[0]).toMatchObject({ base_amount: '676.70', converted: true });
  });

  it('shows a mismatch', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    await list();
    mark('lunch', 'balance_mismatch', 1);
    expect((await list()).transactions[0].balance_mismatch).toBe(true);
  });

  it('counts only the rows of the owner', async () => {
    pay(CARD, '-100 VND 2026-06-05 snack');
    await list();
    owner = 'u-bob';
    store.addSource(owner, {
      provider: 'line', source_id: CARD, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
    }, {});
    messages[CARD] = [];
    expect((await list()).unvalued).toEqual({ count: 0, totals: [] });
  });
});

describe('list_transactions summary', () => {
  const figures = (income: string, outcome: string, net: string, count: number): Figures => ({ income, outcome, net, count });
  const NOTHING = figures('0.00', '0.00', '0.00', 0);

  const summary = async (args: Record<string, unknown> = {}): Promise<Summary> => {
    const body = await list({ ...args, include_summary: true });
    expect(body.summary).toBeDefined();
    return body.summary!;
  };

  /** Puts stored transactions into a category, which is created when the owner does not have it. */
  function categorise(category: string, ...shopNames: string[]): void {
    if (categoryId(category) === undefined) store.addCategory(owner, category, {});
    for (const shop of shopNames) mark(shop, 'category_id', categoryId(category));
  }

  it('gives the figures by category over every page, open and checked, in and out', async () => {
    pay(CARD, '-100.10 THB 2026-06-01 lunch');
    pay(CARD, '-50.05 THB 2026-06-02 dinner');
    pay(BANK, '+20.00 THB 2026-06-03 cashback');
    pay(BANK, '+1000.00 THB 2026-06-03 salary');
    pay(BANK, '-3.00 THB 2026-06-04 fee');
    pay(CARD, '-7.00 THB 2026-06-05 kiosk');
    pay(CARD, '+0.50 THB 2026-06-05 found');
    await list();
    categorise('Food', 'lunch', 'dinner', 'cashback');
    categorise('Work', 'salary', 'fee');
    mark('lunch', 'state', 'checked');
    mark('salary', 'state', 'checked');
    mark('dinner', 'state', 'auto');

    const expected: Summary = {
      total: figures('1020.50', '160.15', '860.35', 7),
      groups: [
        { category: 'Work', ...figures('1000.00', '3.00', '997.00', 2) },
        { category: 'Food', ...figures('20.00', '150.15', '-130.15', 3) },
        { category: 'uncategorised', ...figures('0.50', '7.00', '-6.50', 2) },
      ],
      other: null,
      left_out: [],
    };
    const pages: Body[] = [];
    let cursor: string | null | undefined;
    do {
      pages.push(await list({ limit: 3, include_summary: true, cursor: cursor ?? undefined }));
      cursor = pages[pages.length - 1].next_cursor;
    } while (cursor !== null);
    expect(pages.map((page) => page.transactions.length)).toEqual([3, 3, 1]);
    for (const page of pages) expect(page.summary).toEqual(expected);
  });

  it('follows the filter and transaction_ids, and is not there unless asked for', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    pay(CARD, '-2.00 THB 2026-06-05 book');
    pay(BANK, '-4.00 THB 2026-05-05 rent');
    const body = await list({ limit: 1 });
    expect(body).not.toHaveProperty('summary');
    expect((await summary({ filter: { sources: [CARD] } })).total).toEqual(figures('0.00', '3.00', '-3.00', 2));
    expect((await summary({ transaction_ids: [body.transactions[0].id] })).total).toEqual(figures('0.00', '1.00', '-1.00', 1));
    expect(await summary({ filter: { period: 'today', direction: 'in' } })).toEqual({ total: NOTHING, groups: [], other: null, left_out: [] });
    // It may be asked for on a later page only.
    expect((await summary({ limit: 1, cursor: body.next_cursor })).total.count).toBe(3);
  });

  it('leaves out what does not count in totals, each row once with its reason', async () => {
    for (const [amount, shop] of [['-1.00', 'lunch'], ['-2.00', 'card-bill'], ['+4.00', 'cancelled'], ['-8.00', 'returned'], ['-16.00', 'copy']]) {
      pay(CARD, `${amount} THB 2026-06-05 ${shop}`);
    }
    for (const shop of ['all', 'no-copy', 'refunded-transfer']) pay(CARD, `-32.00 THB 2026-06-05 ${shop}`);
    const { transactions } = await list();
    categorise('Food', 'lunch', 'returned', 'copy', 'cancelled');
    categorise('internal transfer', 'card-bill', 'all', 'no-copy', 'refunded-transfer');
    for (const shop of ['cancelled', 'all', 'no-copy']) mark(shop, 'reversal', 1);
    for (const shop of ['returned', 'all', 'no-copy', 'refunded-transfer']) mark(shop, 'refunded', 1);
    for (const shop of ['copy', 'all']) mark(shop, 'duplicate_of', transactions[0].id);

    const all = await summary({ transaction_ids: transactions.map(({ id }) => id) });
    expect(all).toEqual({
      total: figures('0.00', '1.00', '-1.00', 1),
      groups: [{ category: 'Food', ...figures('0.00', '1.00', '-1.00', 1) }],
      other: null,
      left_out: [
        { reason: 'duplicate', ...figures('0.00', '48.00', '-48.00', 2) },
        { reason: 'reversal', ...figures('4.00', '32.00', '-28.00', 2) },
        { reason: 'refunded', ...figures('0.00', '40.00', '-40.00', 2) },
        { reason: 'internal_transfer', ...figures('0.00', '2.00', '-2.00', 1) },
      ],
    });
    expect([all.total, ...all.left_out].reduce((sum, { count }) => sum + count, 0)).toBe(transactions.length);
    // Without the ids the marked duplicates are in the summary only when the filter asks for them.
    const [duplicates, ...others] = all.left_out;
    expect(await summary()).toEqual({ ...all, left_out: others });
    expect(await summary({ filter: { marked_duplicate: true } })).toEqual({ ...all, total: NOTHING, groups: [], left_out: [duplicates] });
    expect(await summary({ filter: { counts_in_totals: true } })).toEqual({ ...all, left_out: [] });
    expect(await summary({ filter: { counts_in_totals: false } })).toEqual({ ...all, total: NOTHING, groups: [], left_out: others });
  });

  it('counts an unvalued transaction without its amount until its rate arrives', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 one');
    pay(CARD, '-2.00 THB 2026-06-05 two');
    pay(CARD, '-10.00 USD 2026-06-05 book');
    await list();
    categorise('Food', 'one', 'two', 'book');
    const before = await list({ limit: 1, include_summary: true });
    expect(names(before)).toEqual(['one']);
    expect(before.unvalued).toEqual({ count: 1, totals: [{ currency: 'USD', count: 1, in: '0.00', out: '10.00' }] });
    expect(before.summary!.groups).toEqual([{ category: 'Food', ...figures('0.00', '3.00', '-3.00', 3) }]);

    rate = 33.835;
    now += 30 * 60_000;
    const after = await list({ limit: 1, include_summary: true });
    expect(after.unvalued.count).toBe(0);
    expect(after.summary!.groups).toEqual([{ category: 'Food', ...figures('0.00', '341.35', '-341.35', 3) }]);
  });

  it('names the 20 largest categories and uncategorised, and sums the rest as other', async () => {
    // cat01 is the smallest; the size of cat00 is money moved both ways, its net is 0.
    for (let index = 1; index <= 22; index += 1) pay(CARD, `-${index}.00 THB 2026-06-05 shop${index}`);
    pay(CARD, '-50.00 THB 2026-06-05 paid');
    pay(CARD, '+50.00 THB 2026-06-05 returned');
    pay(CARD, '-0.01 THB 2026-06-05 unknown');
    await list();
    for (let index = 1; index <= 22; index += 1) categorise(`cat${String(index).padStart(2, '0')}`, `shop${index}`);
    categorise('cat00', 'paid', 'returned');

    const { total, groups, other } = await summary();
    expect(groups.map(({ category }) => category)).toEqual([
      'cat00', ...Array.from({ length: 19 }, (_, index) => `cat${String(22 - index).padStart(2, '0')}`), 'uncategorised',
    ]);
    // cat01, cat02 and cat03
    expect(other).toEqual({ categories: 3, ...figures('0.00', '6.00', '-6.00', 3) });
    // 1 + 2 + ... + 22 = 253
    expect(total).toEqual(figures('50.00', '303.01', '-253.01', 25));

    // cat00 and cat04 to cat22: exactly as many as are named.
    const within = await summary({ filter: { amount_min: '4.00' } });
    expect(within.groups).toHaveLength(20);
    expect(within.other).toBeNull();
  });

  it('orders categories of the same size by count, then by name', async () => {
    for (const [amount, shop] of [['-2.00', 'b'], ['-2.00', 'a'], ['-1.00', 'c'], ['+1.00', 'd']]) pay(CARD, `${amount} THB 2026-06-05 ${shop}`);
    await list();
    categorise('B', 'b');
    categorise('A', 'a');
    categorise('C', 'c', 'd');
    expect((await summary()).groups.map(({ category }) => category)).toEqual(['C', 'A', 'B']);
  });

  it('sums only the rows of the owner', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    await list();
    categorise('Food', 'lunch');
    owner = 'u-bob';
    store.addSource(owner, {
      provider: 'line', source_id: CARD, base_currency: 'JPY', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
    }, {});
    messages[CARD] = [{ ...messages[CARD][0], text: 'PAY -5 JPY 2026-06-05 lunch' }];
    expect(await summary()).toEqual({
      total: figures('0', '5', '-5', 1), groups: [{ category: 'uncategorised', ...figures('0', '5', '-5', 1) }], other: null, left_out: [],
    });
  });
});

describe('list_transactions changes', () => {
  const change = (chat: string, index: number, text: string): void => {
    messages[chat][index] = { ...messages[chat][index], text };
  };

  it('shows a revised row with old and new values and finds it by changed_since', async () => {
    pay(CARD, '-1234.50 THB 2026-06-05 lunch');
    pay(CARD, '-1.00 THB 2026-06-05 other');
    const [{ id }] = (await list()).transactions;
    now += 86_400_000;
    change(CARD, 0, 'PAY -7 JPY 2026-06-04 dinner');
    const body = await list({ filter: { changed_since: '2026-06-06' }, include_changes: true });
    const same = { direction: 'out', occurred_at: null, account_identifier: null, state: 'unidentified', reversal: false };
    const before = {
      ...same, amount: '1234.50', currency: 'THB', date: '2026-06-05', merchant_code: 'lunch',
      base_amount: '1234.50', rate: null,
    };
    expect(body.transactions).toEqual([expect.objectContaining({
      id, amount: '7', currency: 'JPY', merchant_code: 'dinner', first_seen_at: NOW,
      changes: [
        { kind: 'new', at: NOW, old_values: null, new_values: before },
        {
          kind: 'revised', at: now, old_values: before,
          new_values: {
            ...same, amount: '7', currency: 'JPY', date: '2026-06-04', merchant_code: 'dinner', base_amount: null, rate: null,
          },
        },
      ],
    })]);
    expect(await shops({ changed_since: '2026-06-05' })).toEqual(['dinner', 'other']);
    expect(await shops({ changed_since: '2026-06-07' })).toEqual([]);
  });

  it('shows a late rate as decimal text, and null for names an old entry lacks', async () => {
    pay(CARD, '-10 USD 2026-06-05 book');
    await list();
    (store as unknown as { db: Database }).db.prepare(
      `UPDATE ledger_changes SET new_values = json_remove(new_values, '$.base_amount', '$.fx_rate')`,
    ).run();
    rate = 33.835;
    now += 3_600_000;
    const [row] = (await list({ include_changes: true })).transactions;
    expect(row.changes).toMatchObject([
      { kind: 'new', new_values: { amount: '10.00', base_amount: null, rate: null } },
      { kind: 'valued', old_values: { base_amount: null, rate: null }, new_values: { base_amount: '338.35', rate: '33.835' } },
    ]);
    expect((row.changes as Array<{ new_values: object }>)[1].new_values).not.toHaveProperty('fx_rate');
  });

  it('shows false for the reversal mark that an old entry lacks', async () => {
    pay(CARD, '-10 THB 2026-06-05 book');
    await list();
    (store as unknown as { db: Database }).db.prepare(`UPDATE ledger_changes SET new_values = json_remove(new_values, '$.reversal')`).run();
    const [row] = (await list({ include_changes: true })).transactions;
    expect(row.changes).toMatchObject([{ kind: 'new', new_values: { reversal: false } }]);
  });

  it('keeps the row and shows unreadable when no template reads the new text', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    const { transactions: [before] } = await list();
    now += 86_400_000;
    change(CARD, 0, 'Your payment was updated');
    const { transactions: [after] } = await list({ filter: { changed_since: '2026-06-06' }, include_changes: true });
    expect(after).toEqual({ ...before, changes: [
      expect.objectContaining({ kind: 'new' }),
      { kind: 'unreadable', at: now, old_values: null, new_values: null },
    ] });
  });

  it('starts changed_since at midnight in the owner timezone', async () => {
    // 23:59:59.999 on Friday and midnight on Saturday, in Bangkok.
    now = Date.parse('2026-06-05T16:59:59.999Z');
    pay(CARD, '-1.00 THB 2026-05-01 friday');
    await list();
    now += 1;
    pay(CARD, '-1.00 THB 2026-05-01 saturday');
    await list();
    expect(await shops({ changed_since: '2026-06-06' })).toEqual(['saturday']);
  });

  it('takes include_changes on a later page only', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 one');
    pay(CARD, '-1.00 THB 2026-06-05 two');
    const { next_cursor: cursor } = await list({ limit: 1 });
    const { transactions: [row] } = await list({ limit: 1, cursor, include_changes: true });
    expect(row).toMatchObject({ merchant_code: 'two', changes: [{ kind: 'new' }] });
  });

  it('leaves the change log out unless asked', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    expect((await list()).transactions[0]).not.toHaveProperty('changes');
  });

  it('names the possible duplicates of a row, which still count and need review', async () => {
    const text = 'PAY -1.00 THB 2026-06-05 coffee';
    const copy = (id: string, createdAtMs: number): SourceMessage =>
      ({ id, createdAtMs, text, imported: id.startsWith('export-') });
    const minute = Date.parse('2026-06-05T03:00:00Z');
    messages[CARD] = [copy('export-a', minute), copy('export-b', minute)];
    pay(BANK, '-1.00 THB 2026-06-05 alone');
    const old = (await list({ filter: { sources: [CARD] } })).transactions;
    expect(old.map((row) => row.possible_duplicates)).toEqual([[], []]);

    messages[CARD] = [copy('export-b', minute), copy('f1', minute + 5000)];
    const rows = (await list()).transactions;
    const coffee = rows.filter((row) => row.merchant_code === 'coffee');
    const ids = coffee.map((row) => row.id);
    expect(ids).toHaveLength(3);
    expect(ids.slice(0, 2)).toEqual(old.map((row) => row.id));
    for (const row of coffee) {
      expect(row.possible_duplicates).toEqual(ids.filter((id) => id !== row.id));
      expect(row).toMatchObject({ needs_review: true, counts_in_totals: true });
    }
    expect(rows.find((row) => row.merchant_code === 'alone')?.possible_duplicates).toEqual([]);
  });
});

describe('list_transactions arguments', () => {
  it.each([
    ['limit', { limit: 0 }],
    ['limit', { limit: 201 }],
    ['limit', { limit: '10' }],
    ['order', { order: 'newest' }],
    ['include_raw_text', { include_raw_text: 1 }],
    ['include_changes', { include_changes: 'yes' }],
    ['include_summary', { include_summary: 'category' }],
    ['transaction_ids', { transaction_ids: [] }],
    ['cursor', { cursor: null }],
    ['filter', { filter: 'today' }],
    ['period', { period: 'today' }],
    ['page', { page: 2 }],
  ])('refuses %s: %j, also before setup', async (field, args) => {
    owner = 'u-fresh';
    expect(await refused(args)).toMatchObject({ code: 'invalid_argument', details: { field } });
  });

  it('tells where a filter field belongs, and that another argument does not exist', async () => {
    expect((await refused({ period: 'today' })).message).toBe('period belongs inside filter');
    expect((await refused({ page: 2 })).message).toBe('list_transactions has no argument "page"');
  });

  it('advertises every filter field', async () => {
    const tool = (await client.listTools()).tools.find((entry) => entry.name === 'list_transactions');
    const { filter } = tool?.inputSchema.properties as Record<string, { type: string; properties: Record<string, unknown> }>;
    expect(filter.type).toBe('object');
    expect(filter.properties.sources).toMatchObject({ type: 'array', items: { type: 'string' } });
    expect(Object.keys(filter.properties)).toHaveLength(30);
  });
});

describe('list_transactions reconciliation filters', () => {
  const db = (): Database => (store as unknown as { db: Database }).db;

  /** A saved statement of one entry of the account; its id. */
  function statementOf(account: string, day: string): string {
    const statement = {
      account_id: account, statement_date: day, currency: 'THB', bank_reference: null, period_from: null, period_to: null,
      period_basis: null, page_count: 1, pages: [1], opening_balance: null, closing_balance: null,
      sections: [{
        card_id: null, opening_balance: null, closing_balance: null, entries: [{
          page: 1, transaction_date: day, transaction_time: null, posting_date: day, description: 'Shop', direction: 'debit' as const,
          billed_amount: 100, original_amount: null, original_currency: null,
        }],
      }],
    };
    const { validation_token: token } = store.bankStatements.preview(owner, statement);
    return store.bankStatements.save(owner, statement, { validationToken: token! }, {}).statement_id;
  }

  /** Ties the entry of a statement to the transaction of a shop. */
  function link(statement: string, shop: string): void {
    db().prepare(`
      INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at, link_id)
      SELECT t.owner, e.id, t.id, 'active', 5, 5, 'l-' || t.merchant_code FROM ledger_transactions t, ledger_statement_entries e
        JOIN ledger_statement_versions v ON v.id = e.version
      WHERE t.merchant_code = ? AND v.statement = ?
    `).run(shop, statement);
  }

  async function threeShops(): Promise<{ first: string; second: string }> {
    for (const shop of ['one', 'two', 'three']) pay(CARD, `-1.00 THB 2026-06-01 ${shop}`);
    await list();
    const account = store.addAccount(owner, { source_id: CARD, name: 'Bank', identifier: null }, {}).account.id;
    return { first: statementOf(account, '2026-06-02'), second: statementOf(account, '2026-06-03') };
  }

  it('finds the linked and the others, in the list and in an analysis', async () => {
    const { first } = await threeShops();
    link(first, 'one');
    expect(await shops({ has_statement_link: false })).toEqual(['two', 'three']);
    expect(await shops({ has_statement_link: true })).toEqual(['one']);
    const analysis = await call('analyze_transactions', { filter: { has_statement_link: false } });
    expect(analysis.structuredContent).toMatchObject({ total: { count: 2 } });
    const [row] = (await list({ filter: { has_statement_link: true } })).transactions;
    expect(row.statement_links).toEqual([{
      link_id: 'l-one', revision: 1, statement_id: first, statement_date: '2026-06-02', entry_id: expect.any(String), linked_at: 5,
    }]);
  });

  it('finds those of any of the named statements', async () => {
    const { first, second } = await threeShops();
    link(first, 'one');
    link(second, 'two');
    expect(await shops({ statements: [first] })).toEqual(['one']);
    expect(await shops({ statements: [first, second] })).toEqual(['one', 'two']);
  });

  it('refuses the statement of another owner like an unknown one, without a fetch', async () => {
    const { first } = await threeShops();
    store.addSource('u-bob', { provider: 'line', source_id: CARD, base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }, {});
    const before = fetches;
    for (const [subject, statement] of [['u-bob', first], ['u-alice', 'nobody']]) {
      owner = subject;
      expect(await refused({ filter: { statements: [statement] } })).toMatchObject({
        code: 'not_found', details: { field: 'filter.statements' },
      });
    }
    expect(fetches).toBe(before);
  });

  it('names the links in its description, and does not say that they are empty', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'list_transactions')!;
    expect(tool.description).toContain('statement_links');
    expect(tool.description).not.toMatch(/is empty|is reconciled yet/);
  });
});
