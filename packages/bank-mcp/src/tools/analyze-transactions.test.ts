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
interface Figures {
  income: string;
  outcome: string;
  net: string;
  count: number;
}
type Shared = Figures & { share: { income: string | null; outcome: string | null } };
interface Answer {
  base_currency: string;
  unvalued: { count: number; totals: unknown[] };
  period: { from: string | null; to: string | null; timezone: string } | null;
  filter: Args | null;
  total: Figures;
  groups?: Array<Shared & { filter: Args } & Record<string, unknown>>;
  other?: (Shared & { group_count: number }) | null;
  left_out: Array<Figures & { reason: string }>;
  sources: unknown[];
  incomplete?: unknown[];
  error?: { code: string; message: string; details?: Args };
}
interface Listed {
  transactions: Array<{ id: string; merchant_code: string }>;
  summary: { total: Figures; left_out: unknown[] };
  unvalued: unknown;
  period: unknown;
  sources: unknown[];
  incomplete?: unknown[];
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
let store: LedgerStore;
let templates: TemplateStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
let messages: Record<string, SourceMessage[]>;

async function call<T>(name: string, args: Args = {}): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent as T;
}

async function ok<T>(name: string, args: Args = {}): Promise<T> {
  const body = await call<T & { error?: unknown }>(name, args);
  expect(body.error, `${name} ${JSON.stringify(args)}`).toBeUndefined();
  return body;
}

const analyze = (args: Args = {}): Promise<Answer> => ok('analyze_transactions', args);
const refused = async (args: Args): Promise<Answer['error']> => (await call<Answer>('analyze_transactions', args)).error;
const codes = async (filter: Args): Promise<string[]> =>
  (await ok<Listed>('list_transactions', { filter })).transactions.map((row) => row.merchant_code);

const figures = (income: string, outcome: string, net: string, count: number): Figures => ({ income, outcome, net, count });
const shared = (sums: Figures, income: string | null, outcome: string | null): Shared => ({ ...sums, share: { income, outcome } });
const NOTHING = figures('0.00', '0.00', '0.00', 0);

/** A bank message: sign, amount, currency, date, merchant code and account, as the template below reads them. */
function pay(chat: string, text: string): void {
  const held = (messages[chat] ??= []);
  held.push({ id: `${chat}-${held.length}`, createdAtMs: NOW - 1_000_000 + held.length, text: `PAY ${text}`, imported: false });
}

const addSource = (source: string, currency = 'THB', label?: string): unknown => store.addSource(owner, {
  provider: 'line', source_id: source, base_currency: currency, owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01', label,
}, {});

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'analyze-transactions-'));
  now = NOW;
  owner = 'u-alice';
  fetches = 0;
  offline = false;
  messages = {};
  store = new LedgerStore(':memory:', { now: () => now });
  // These tests do not test the time limit, so load must not reach it.
  regex = new RegexExecutor({ timeoutMs: 1000 });
  templates = new TemplateStore(join(root, 'templates'));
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
  addSource(CARD, 'THB', 'Cards');
  addSource(BANK);
  for (const source of [CARD, BANK]) {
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
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

/** The ids of the records that `fill` adds. */
let savings: string;
let daily: string;
let visa: string;

/**
 * Six transactions of this week that count, 1,030.00 in and 170.00 out, one of them without a base amount; three
 * that do not; and one of the week before.
 */
async function fill(): Promise<void> {
  pay(CARD, '-100.00 THB 2026-06-01 lunch FROM x1');
  pay(CARD, '-50.00 THB 2026-06-02 dinner FROM x1');
  pay(BANK, '+1000.00 THB 2026-06-03 salary FROM x9');
  pay(CARD, '-20.00 THB 2026-06-03 fee FROM x0');
  pay(CARD, '-10.00 USD 2026-06-04 book');
  pay(CARD, '+30.00 THB 2026-06-04 cashback FROM x1');
  pay(BANK, '-500.00 THB 2026-06-04 card-bill FROM x9');
  pay(CARD, '+40.00 THB 2026-06-04 cancelled FROM x1');
  pay(CARD, '-70.00 THB 2026-06-05 returned FROM x1');
  pay(CARD, '-7.00 THB 2026-05-29 old FROM x1');

  const account = async (source: string, name: string, identifier: string): Promise<string> => (
    await ok<{ account: { id: string } }>('manage_accounts', { action: 'add_account', provider: 'line', source_id: source, name, identifier })
  ).account.id;
  savings = await account(CARD, 'Savings', 'x0');
  daily = await account(BANK, 'Daily', 'x9');
  visa = (await ok<{ card: { id: string } }>('manage_accounts', {
    action: 'add_card', account_id: savings, name: 'Visa', identifier: 'x1',
  })).card.id;
  for (const name of ['Food', 'Work']) await ok('manage_categories', { action: 'add_category', name });
  for (const name of ['Trip', 'AI']) await ok('manage_categories', { action: 'add_tag', name });
  await ok('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['lunch', 'cashback'], categories: ['Food'] });

  const { transactions } = await ok<Listed>('list_transactions');
  const ids = (...shops: string[]): string[] => shops.map((shop) => transactions.find((row) => row.merchant_code === shop)!.id);
  (store as unknown as { db: Database }).db.prepare('UPDATE ledger_transactions SET reversal = 1 WHERE id = ?').run(ids('cancelled')[0]);
  const answer = (shop: string, category: string, refunded?: boolean): Args => ({ transaction_id: ids(shop)[0], category, refunded });
  await ok('classify_transactions', {
    answers: [
      answer('dinner', 'Food'), answer('salary', 'Work'), answer('card-bill', 'internal transfer'), answer('returned', 'Food', true),
    ],
    tags: [
      { add: ['Trip'], transaction_ids: ids('lunch', 'dinner', 'card-bill') },
      { add: ['AI'], transaction_ids: ids('lunch', 'book', 'returned') },
    ],
  });
}

const WEEK = { period: 'this_week' };
const TOTAL = figures('1030.00', '170.00', '860.00', 6);
const LEFT_OUT = [
  { reason: 'reversal', ...figures('40.00', '0.00', '40.00', 1) },
  { reason: 'refunded', ...figures('0.00', '70.00', '-70.00', 1) },
  { reason: 'internal_transfer', ...figures('0.00', '500.00', '-500.00', 1) },
];

describe('analyze_transactions totals', () => {
  beforeEach(fill);

  it('totals what the filter matches, like the summary of the list', async () => {
    const answer = await analyze({ filter: WEEK });
    const caughtUp = { last_caught_up_at: NOW };
    expect(answer).toEqual({
      base_currency: 'THB',
      unvalued: { count: 1, totals: [{ currency: 'USD', count: 1, in: '0.00', out: '10.00' }] },
      period: { from: '2026-05-30', to: '2026-06-05', timezone: 'Asia/Bangkok' },
      filter: { date_from: '2026-05-30', date_to: '2026-06-05', counts_in_totals: true },
      total: TOTAL,
      left_out: LEFT_OUT,
      sources: [{ provider: 'line', source_id: CARD, ...caughtUp }, { provider: 'line', source_id: BANK, ...caughtUp }],
    });
    const { summary, unvalued, period, sources } = await ok<Listed>('list_transactions', { filter: WEEK, include_summary: true });
    expect(answer).toMatchObject({ total: summary.total, left_out: summary.left_out, unvalued, period, sources });
  });

  it('takes no filter, an empty breakdown, and a filter with names', async () => {
    const all = await analyze();
    expect(all).toMatchObject({ period: null, filter: { counts_in_totals: true }, total: figures('1030.00', '177.00', '853.00', 7) });
    expect(await analyze({ filter: {}, group_by: [] })).toEqual(all);
    expect(await analyze({ filter: { ...WEEK, categories: ['food'], direction: 'out' } })).toMatchObject({
      filter: { date_from: '2026-05-30', date_to: '2026-06-05', categories: ['food'], direction: 'out', counts_in_totals: true },
      total: figures('0.00', '150.00', '-150.00', 2), left_out: [LEFT_OUT[1]],
    });
    expect((await analyze({ filter: { date_from: '2026-06-04' } })).filter).toEqual({ date_from: '2026-06-04', counts_in_totals: true });
  });

  it('has nothing to total when only what does not count is asked for', async () => {
    const args = { filter: { ...WEEK, counts_in_totals: false } };
    const answer = await analyze(args);
    expect(answer).toMatchObject({ filter: null, total: NOTHING, left_out: LEFT_OUT });
    expect(answer).not.toHaveProperty('groups');
    expect(await analyze({ ...args, group_by: ['tag'] })).toEqual({ ...answer, groups: [], other: null });
  });
});

describe('analyze_transactions breakdowns', () => {
  beforeEach(fill);

  const NO_CARD = ['book', 'fee', 'salary'];
  /** Per breakdown the groups in their order: the value, the figures summed by hand, and the transactions behind them. */
  const EXPECTED: Record<string, () => Array<[unknown, Shared, string[]]>> = {
    category: () => [
      ['Work', shared(figures('1000.00', '0.00', '1000.00', 1), '97.1', '0.0'), ['salary']],
      ['Food', shared(figures('30.00', '150.00', '-120.00', 3), '2.9', '88.2'), ['cashback', 'dinner', 'lunch']],
      ['uncategorised', shared(figures('0.00', '20.00', '-20.00', 2), '0.0', '11.8'), ['book', 'fee']],
    ],
    source: () => [
      [{ source_id: BANK, label: null }, shared(figures('1000.00', '0.00', '1000.00', 1), '97.1', '0.0'), ['salary']],
      [
        { source_id: CARD, label: 'Cards' }, shared(figures('30.00', '170.00', '-140.00', 5), '2.9', '100.0'),
        ['book', 'cashback', 'dinner', 'fee', 'lunch'],
      ],
    ],
    account: () => [
      [{ id: daily, name: 'Daily' }, shared(figures('1000.00', '0.00', '1000.00', 1), '97.1', '0.0'), ['salary']],
      [
        { id: savings, name: 'Savings' }, shared(figures('30.00', '170.00', '-140.00', 4), '2.9', '100.0'),
        ['cashback', 'dinner', 'fee', 'lunch'],
      ],
      [null, shared(figures('0.00', '0.00', '0.00', 1), '0.0', '0.0'), ['book']],
    ],
    card: () => [
      [{ id: visa, name: 'Visa' }, shared(figures('30.00', '150.00', '-120.00', 3), '2.9', '88.2'), ['cashback', 'dinner', 'lunch']],
      [null, shared(figures('1000.00', '20.00', '980.00', 3), '97.1', '11.8'), NO_CARD],
    ],
    merchant: () => [
      ['Cafe', shared(figures('30.00', '100.00', '-70.00', 2), '2.9', '58.8'), ['cashback', 'lunch']],
      [null, shared(figures('1000.00', '70.00', '930.00', 4), '97.1', '41.2'), ['book', 'dinner', 'fee', 'salary']],
    ],
    currency: () => [
      ['THB', shared(figures('1030.00', '170.00', '860.00', 5), '100.0', '100.0'), ['cashback', 'dinner', 'fee', 'lunch', 'salary']],
      ['USD', shared(figures('0.00', '0.00', '0.00', 1), '0.0', '0.0'), ['book']],
    ],
    // lunch carries both tags.
    tag: () => [
      ['Trip', shared(figures('0.00', '150.00', '-150.00', 2), '0.0', '88.2'), ['dinner', 'lunch']],
      ['AI', shared(figures('0.00', '100.00', '-100.00', 2), '0.0', '58.8'), ['book', 'lunch']],
      [null, shared(figures('1030.00', '20.00', '1010.00', 3), '100.0', '11.8'), ['cashback', 'fee', 'salary']],
    ],
  };

  it.each(Object.keys(EXPECTED))('gives the figures by %s, and the rows behind each by its filter', async (breakdown) => {
    const answer = await analyze({ filter: WEEK, group_by: [breakdown] });
    expect(answer).toMatchObject({ total: TOTAL, other: null, left_out: LEFT_OUT });
    const expected = EXPECTED[breakdown]();
    expect(answer.groups!.map(({ filter: _filter, ...group }) => group)).toEqual(
      expected.map(([value, sums]) => ({ [breakdown]: value, ...sums })),
    );
    // After midnight, in the next week, the filters still select the same rows.
    now += 2 * 3_600_000;
    const behind = await Promise.all(answer.groups!.map(({ filter }) => codes({ ...answer.filter, ...filter })));
    expect(behind.map((shops) => shops.sort())).toEqual(expected.map(([, , shops]) => shops));
  });

  it('has groups only for the tags that the filter names', async () => {
    const answer = await analyze({ filter: { ...WEEK, tags: ['ai'] }, group_by: ['tag'] });
    expect(answer.total).toEqual(figures('0.00', '100.00', '-100.00', 2));
    expect(answer.groups).toMatchObject([{ tag: 'AI', count: 2, filter: { tags: ['AI'] } }]);
    expect((await codes({ ...answer.filter, ...answer.groups![0].filter })).sort()).toEqual(['book', 'lunch']);
  });

  it('replaces the names of the request in the filter of a group and keeps its other fields', async () => {
    const answer = await analyze({ filter: { ...WEEK, accounts: [daily, savings], cards: [visa] }, group_by: ['account'] });
    expect(answer.groups).toMatchObject([{ account: { id: savings, name: 'Savings' }, count: 3, filter: { accounts: [savings] } }]);
    expect((await codes({ ...answer.filter, ...answer.groups![0].filter })).sort()).toEqual(['cashback', 'dinner', 'lunch']);
    const without = await analyze({ filter: { ...WEEK, accounts: [savings] }, group_by: ['card'] });
    expect(without.groups!.map(({ card, count }) => [card, count])).toEqual([[{ id: visa, name: 'Visa' }, 3], [null, 1]]);
    expect(await codes({ ...without.filter, ...without.groups![1].filter })).toEqual(['fee']);
  });

  it('selects the transactions with and without an account, a card, a merchant or a tag', async () => {
    for (const [field, without] of Object.entries({
      has_account: ['book'], has_card: NO_CARD, has_merchant: ['book', 'dinner', 'fee', 'salary'], has_tag: ['cashback', 'fee', 'salary'],
    })) {
      const counted = { ...WEEK, counts_in_totals: true };
      expect((await codes({ ...counted, [field]: false })).sort(), field).toEqual(without);
      expect((await codes({ ...counted, [field]: true })).sort(), field).toEqual(
        ['book', 'cashback', 'dinner', 'fee', 'lunch', 'salary'].filter((shop) => !without.includes(shop)),
      );
    }
  });

  it('has no share of a total of zero', async () => {
    const answer = await analyze({ filter: { ...WEEK, direction: 'out', currency: 'THB' }, group_by: ['currency'] });
    expect(answer.groups).toMatchObject([{ currency: 'THB', share: { income: null, outcome: '100.0' } }]);
  });
});

describe('analyze_transactions limit', () => {
  it('names the largest groups and the one without a value, and sums the rest once', async () => {
    for (const [amount, shop] of [['-8.00', 'a'], ['-4.00', 'b'], ['-2.00', 'c'], ['-1.00', 'd'], ['-0.50', 'none']]) {
      pay(CARD, `${amount} THB 2026-06-05 ${shop}`);
    }
    const { transactions } = await ok<Listed>('list_transactions');
    for (const name of ['A', 'B', 'C']) await ok('manage_categories', { action: 'add_tag', name });
    // a: A; b: A and B; c: B and C; d: C
    await ok('classify_transactions', {
      tags: [['A', 0, 1], ['B', 1, 2], ['C', 2, 3]].map(([tag, ...rows]) => (
        { add: [tag], transaction_ids: rows.map((index) => transactions[index as number].id) }
      )),
    });
    const total = figures('0.00', '15.50', '-15.50', 5);
    const all = await analyze({ group_by: ['tag'] });
    expect(all).toMatchObject({ total, other: null });
    expect(all.groups!.map(({ tag, outcome }) => [tag, outcome])).toEqual([['A', '12.00'], ['B', '6.00'], ['C', '3.00'], [null, '0.50']]);
    const capped = await analyze({ group_by: ['tag'], limit: 1 });
    expect(capped.total).toEqual(total);
    expect(capped.groups).toEqual([all.groups![0], all.groups![3]]);
    // b, c and d, although c has two of the tags; 7 of 15.50 is 45.16 %.
    expect(capped.other).toEqual({ group_count: 2, ...shared(figures('0.00', '7.00', '-7.00', 3), null, '45.2') });
    expect((await analyze({ group_by: ['tag'], limit: 3 })).other).toBeNull();
  });

  it('names 20 groups by default and up to 100', async () => {
    // Codes without a merchant are one group, so 21 currencies are the many values here.
    const currencies = 'THB USD EUR GBP JPY CHF AUD CAD NZD SEK NOK DKK PLN CZK HUF SGD HKD KRW INR IDR MYR'.split(' ');
    for (const currency of currencies) pay(CARD, `-1.00 ${currency} 2026-06-05 shop`);
    const answer = await analyze({ group_by: ['currency'] });
    expect([answer.groups!.length, answer.other!.group_count, answer.total.count]).toEqual([20, 1, 21]);
    const whole = await analyze({ group_by: ['currency'], limit: 100 });
    expect([whole.groups!.length, whole.other, whole.total]).toEqual([21, null, answer.total]);
  });
});

describe('analyze_transactions answers', () => {
  it('answers from the stored ledger when LINE cannot be read, and says so like the list', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    const before = await analyze();
    expect(before).not.toHaveProperty('incomplete');
    offline = true;
    const during = await analyze();
    expect(during).toMatchObject({ total: before.total, sources: before.sources });
    expect(during.incomplete).toMatchObject([
      { source_id: CARD, last_caught_up_at: NOW, error: { code: 'unavailable' } }, { source_id: BANK },
    ]);
    expect(during.incomplete).toEqual((await ok<Listed>('list_transactions')).incomplete);
    expect((await analyze({ filter: { sources: [BANK] } })).incomplete).toHaveLength(1);
  });

  it('gives each owner of a chat their own figures, and knows no name of another', async () => {
    await fill();
    owner = 'u-bob';
    addSource(CARD, 'JPY');
    messages[CARD] = [{ ...messages[CARD][0], text: 'PAY -5 JPY 2026-06-05 lunch FROM x1' }];
    for (const breakdown of ['category', 'account', 'card', 'merchant', 'tag']) {
      const { base_currency: base, total, groups } = await analyze({ group_by: [breakdown] });
      expect([base, total], breakdown).toEqual(['JPY', figures('0', '5', '-5', 1)]);
      expect(groups, breakdown).toMatchObject([{ [breakdown]: breakdown === 'category' ? 'uncategorised' : null, count: 1 }]);
    }
    fetches = 0;
    for (const [field, value] of Object.entries({
      sources: BANK, accounts: savings, cards: visa, categories: 'Food', merchants: 'Cafe', tags: 'Trip',
    })) {
      expect(await refused({ filter: { [field]: [value] } }), field).toMatchObject({ code: 'not_found' });
    }
    expect(fetches).toBe(0);
  });

  it('answers setup_required before setup, without a fetch', async () => {
    owner = 'u-fresh';
    expect(await refused({ group_by: ['tag'] })).toMatchObject({ code: 'setup_required' });
    expect(fetches).toBe(0);
  });

  it.each([
    ['group_by', { group_by: 'category' }],
    ['group_by', { group_by: ['category', 'tag'] }],
    ['group_by', { group_by: ['month'] }],
    ['group_by', { group_by: [null] }],
    ['group_by', { group_by: null }],
    ['limit', { limit: 0 }],
    ['limit', { limit: 101 }],
    ['limit', { limit: '5' }],
    ['filter', { filter: 'today' }],
    ['filter.shops', { filter: { shops: ['Cafe'] } }],
    ['transaction_ids', { transaction_ids: ['any'] }],
    ['cursor', { cursor: 'x' }],
    ['idempotency_key', { idempotency_key: 'x' }],
  ])('refuses %s: %j, also before setup', async (field, args) => {
    owner = 'u-fresh';
    expect(await refused(args)).toMatchObject({ code: 'invalid_argument', details: { field } });
  });

  it('tells where a filter field belongs, and that another argument does not exist', async () => {
    expect((await refused({ period: 'today' }))!.message).toBe('period belongs inside filter');
    expect((await refused({ page: 2 }))!.message).toBe('analyze_transactions has no argument "page"');
  });

  it('tells the agent which tool answers what', async () => {
    const { tools } = await client.listTools();
    const description = (name: string): string => tools.find((tool) => tool.name === name)!.description!;
    expect(description('analyze_transactions')).toContain('list_transactions shows the rows');
    expect(description('list_transactions')).toContain('analyze_transactions answers every question about how much');
    for (const name of ['analyze_transactions', 'list_transactions']) expect(description(name)).toContain('Never add amounts up');
  });
});
