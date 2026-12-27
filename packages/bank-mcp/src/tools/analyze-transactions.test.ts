import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { FINISHED_SCHEMA } from '../ledger/schema-test-support';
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
type Average = { income: string; outcome: string; net: string; days: number } | null;
/** The figures of an answer with what stands beside them; a time breakdown has no `previous`. */
type Compared = Figures & { daily_average: Average; previous?: Figures | null };
type ComparedDays = { from: string; to: string; timezone: string; unvalued: Answer['unvalued'] };
type Shared = Figures & { share: { income: string | null; outcome: string | null } };
type Other = (Shared & Compared & { group_count: number }) | null;
type Group = Shared & Compared & { filter: Args | null; groups?: Group[]; other?: Other } & Record<string, unknown>;
interface Answer {
  base_currency: string;
  unvalued: { count: number; totals: unknown[] };
  period: { from: string | null; to: string | null; timezone: string } | null;
  filter: Args | null;
  previous_period?: ComparedDays | null;
  previous_same_span: (ComparedDays & { total: Figures }) | null;
  total: Compared;
  groups?: Group[];
  other?: Other;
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
/** Figures without their daily average and those of the previous period, which have tests of their own. */
const alone = <T extends Partial<Compared>>({ daily_average: _average, previous: _previous, ...rest }: T): Omit<T, 'daily_average' | 'previous'> => rest;
const NOTHING = figures('0.00', '0.00', '0.00', 0);

/** A bank message: sign, amount, currency, date, merchant code and account, as the template below reads them. */
function pay(chat: string, text: string, at = NOW - 1_000_000): void {
  const held = (messages[chat] ??= []);
  held.push({ id: `${chat}-${held.length}`, createdAtMs: at + held.length, text: `PAY ${text}`, imported: false });
}

const addSource = (source: string, currency = 'THB', label?: string): unknown => store.addSource(owner, {
  provider: 'line', source_id: source, base_currency: currency, owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01', label,
}, {});

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'analyze-transactions-'));
  now = NOW;
  owner = 'u-alice';
  fetches = 0;
  offline = false;
  messages = {};
  store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
  // These tests do not test the time limit, so load must not reach it.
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
      previous_period: { from: '2026-05-23', to: '2026-05-29', timezone: 'Asia/Bangkok', unvalued: { count: 0, totals: [] } },
      // It is the last day of the week, so the span is all of the week before.
      previous_same_span: {
        from: '2026-05-23', to: '2026-05-29', timezone: 'Asia/Bangkok', unvalued: { count: 0, totals: [] }, total: figures('0.00', '7.00', '-7.00', 1),
      },
      total: {
        ...TOTAL, daily_average: { income: '147.14', outcome: '24.29', net: '122.86', days: 7 }, previous: figures('0.00', '7.00', '-7.00', 1),
      },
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
    expect(answer.groups!.map(({ filter: _filter, ...group }) => alone(group))).toEqual(
      expected.map(([value, sums]) => ({ [breakdown]: value, ...sums })),
    );
    // After midnight, in the next week, the filters still select the same rows.
    now += 2 * 3_600_000;
    const behind = await Promise.all(answer.groups!.map(({ filter }) => codes({ ...answer.filter, ...filter })));
    expect(behind.map((shops) => shops.sort())).toEqual(expected.map(([, , shops]) => shops));
  });

  it('has groups only for the tags that the filter names', async () => {
    const answer = await analyze({ filter: { ...WEEK, tags: ['ai'] }, group_by: ['tag'] });
    expect(answer.total).toMatchObject(figures('0.00', '100.00', '-100.00', 2));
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
    expect(capped.total).toEqual(all.total);
    expect(capped.groups).toEqual([all.groups![0], all.groups![3]]);
    // b, c and d, although c has two of the tags; 7 of 15.50 is 45.16 %.
    expect(alone(capped.other!)).toEqual({ group_count: 2, ...shared(figures('0.00', '7.00', '-7.00', 3), null, '45.2') });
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

/** The first and last day, the outcome and the count of each time bucket. */
const buckets = (unit: string, groups: Group[]): unknown[] => groups.map((group) => {
  const { from, to } = group[unit] as { from: string; to: string };
  expect(group.filter, unit).toMatchObject({ date_from: from, date_to: to });
  return [from, to, group.outcome, group.count];
});

describe('analyze_transactions over time', () => {
  /** Each amount is a power of two, so a sum tells which transactions are in it. Midnight in Bangkok is 17:00Z. */
  const EDGES: Array<[string, string]> = [
    ['1', '2025-12-31'], ['2', '2025-12-31T16:59:59Z'], ['4', '2025-12-31T17:00:00Z'], ['8', '2026-01-02'],
    ['16', '2026-01-02T17:00:00Z'], ['32', '2026-03-31'], ['64', '2026-03-31T17:00:00Z'], ['256', '2026-06-05T17:00:00Z'],
  ];
  const EDGE_FILTER = { date_from: '2025-12-30', date_to: '2026-06-06' };

  const fillEdges = (): void => {
    store.addSource(owner, { provider: 'line', source_id: 'c-tokyo', timezone: 'Asia/Tokyo' }, {});
    templates.upsert('c-tokyo', { name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)' });
    for (const [amount, date] of EDGES) pay(CARD, `-${amount}.00 THB ${date} e${amount}`);
    // Saturday 01:30 in Tokyo, still Friday in Bangkok.
    pay('c-tokyo', '-128.00 THB 2026-06-05T16:30:00Z e128');
  };

  /** The buckets with transactions, and the number of all buckets. */
  const EXPECTED: Record<string, [number, unknown[]]> = {
    day: [159, [
      ['2025-12-31', '2025-12-31', '3.00', 2], ['2026-01-01', '2026-01-01', '4.00', 1], ['2026-01-02', '2026-01-02', '8.00', 1],
      ['2026-01-03', '2026-01-03', '16.00', 1], ['2026-03-31', '2026-03-31', '32.00', 1], ['2026-04-01', '2026-04-01', '64.00', 1],
      ['2026-06-05', '2026-06-05', '128.00', 1], ['2026-06-06', '2026-06-06', '256.00', 1],
    ]],
    week: [24, [
      ['2025-12-30', '2026-01-02', '15.00', 4], ['2026-01-03', '2026-01-09', '16.00', 1], ['2026-03-28', '2026-04-03', '96.00', 2],
      ['2026-05-30', '2026-06-05', '128.00', 1], ['2026-06-06', '2026-06-06', '256.00', 1],
    ]],
    month: [7, [
      ['2025-12-30', '2025-12-31', '3.00', 2], ['2026-01-01', '2026-01-31', '28.00', 3], ['2026-03-01', '2026-03-31', '32.00', 1],
      ['2026-04-01', '2026-04-30', '64.00', 1], ['2026-06-01', '2026-06-06', '384.00', 2],
    ]],
    quarter: [3, [
      ['2025-12-30', '2025-12-31', '3.00', 2], ['2026-01-01', '2026-03-31', '60.00', 4], ['2026-04-01', '2026-06-06', '448.00', 3],
    ]],
    year: [2, [['2025-12-30', '2025-12-31', '3.00', 2], ['2026-01-01', '2026-06-06', '508.00', 7]]],
  };

  it.each(Object.keys(EXPECTED))('puts each transaction into the %s of its day in the timezone of the owner', async (unit) => {
    fillEdges();
    const answer = await analyze({ filter: EDGE_FILTER, group_by: [unit], limit: 1 });
    const groups = answer.groups!;
    const [number, filled] = EXPECTED[unit];
    expect(answer).toMatchObject({ total: figures('0.00', '511.00', '-511.00', 9), other: null });
    expect(groups).toHaveLength(number);
    expect(buckets(unit, groups).filter((bucket) => (bucket as unknown[])[3] !== 0)).toEqual(filled);
    // Without a gap or an overlap, from the first day to the last.
    const days = groups.map((group) => group[unit] as { from: string; to: string });
    expect([days[0].from, days.at(-1)!.to]).toEqual(['2025-12-30', '2026-06-06']);
    for (const [index, { from }] of days.slice(1).entries()) {
      expect(Date.parse(from) - Date.parse(days[index].to)).toBe(86_400_000);
    }
    expect(groups.find(({ count }) => count === 0) ?? NOTHING).toMatchObject(NOTHING);
    for (const group of groups.filter(({ count }) => count > 0)) {
      const sum = (await codes({ ...answer.filter, ...group.filter })).reduce((all, code) => all + Number(code.slice(1)), 0);
      expect(`${sum}.00`).toBe(group.outcome);
    }
  });

  it('starts a day at the clock change that skips its midnight', async () => {
    owner = 'u-havana';
    store.addSource(owner, { provider: 'line', source_id: CARD, base_currency: 'THB', owner_timezone: 'America/Havana' }, {});
    // The clock goes from 24:00 on 7 March to 01:00 on 8 March, at 05:00Z.
    for (const [amount, date] of [['1', '2026-03-08T04:59:59Z'], ['2', '2026-03-08T05:00:00Z'], ['4', '2026-03-09T03:59:59Z'], ['8', '2026-03-09T04:00:00Z']]) {
      pay(CARD, `-${amount}.00 THB ${date} shop`);
    }
    const { groups } = await analyze({ filter: { date_from: '2026-03-07', date_to: '2026-03-09' }, group_by: ['day'] });
    expect(buckets('day', groups!)).toEqual([
      ['2026-03-07', '2026-03-07', '1.00', 1], ['2026-03-08', '2026-03-08', '6.00', 2], ['2026-03-09', '2026-03-09', '8.00', 1],
    ]);
  });

  it('follows a changed timezone of the owner', async () => {
    pay(CARD, '-1.00 THB 2026-06-04T16:00:00Z shop');
    const days = async (): Promise<unknown[]> => (await analyze({ group_by: ['day'], filter: { date_to: '2026-06-05' } })).groups!.map(({ day, count }) => [day, count]);
    expect((await days())[0]).toEqual([{ from: '2026-06-04', to: '2026-06-04' }, 1]);
    store.updateSettings(owner, { timezone: 'Asia/Tokyo' }, {});
    expect(await days()).toEqual([[{ from: '2026-06-05', to: '2026-06-05' }, 1]]);
  });

  it('has the whole period of a preset, also the days to come', async () => {
    const { groups } = await analyze({ filter: { period: 'this_month' }, group_by: ['week'] });
    expect(buckets('week', groups!)).toEqual([
      ['2026-06-01', '2026-06-05', '0.00', 0], ['2026-06-06', '2026-06-12', '0.00', 0], ['2026-06-13', '2026-06-19', '0.00', 0],
      ['2026-06-20', '2026-06-26', '0.00', 0], ['2026-06-27', '2026-06-30', '0.00', 0],
    ]);
  });

  it('ends an open period today or with the last transaction, and starts it with the first', async () => {
    const months = async (filter: Args): Promise<unknown[]> => buckets('month', (await analyze({ filter, group_by: ['month'] })).groups!);
    expect(await months({})).toEqual([]);
    expect(await months({ date_to: '2026-06-30' })).toEqual([]);
    expect(await months({ date_from: '2026-05-10' })).toEqual([['2026-05-10', '2026-05-31', '0.00', 0], ['2026-06-01', '2026-06-05', '0.00', 0]]);
    expect(await months({ date_from: '2026-06-06' })).toEqual([]);
    pay(CARD, '-1.00 THB 2026-04-20 first');
    expect(await months({})).toEqual([
      ['2026-04-20', '2026-04-30', '1.00', 1], ['2026-05-01', '2026-05-31', '0.00', 0], ['2026-06-01', '2026-06-05', '0.00', 0],
    ]);
    pay(CARD, '-2.00 THB 2026-07-02 later');
    expect(await months({ date_from: '2026-06-06' })).toEqual([['2026-06-06', '2026-06-30', '0.00', 0], ['2026-07-01', '2026-07-02', '2.00', 1]]);
    expect(await months({ date_to: '2026-05-01' })).toEqual([['2026-04-20', '2026-04-30', '1.00', 1], ['2026-05-01', '2026-05-01', '0.00', 0]]);
    // What does not count opens no period.
    const { transactions: [first] } = await ok<Listed>('list_transactions');
    await ok('classify_transactions', { answers: [{ transaction_id: first.id, refunded: true }] });
    expect(await months({})).toEqual([['2026-07-02', '2026-07-02', '2.00', 1]]);
  });

  it('has the buckets of the period with zeros and no filter when nothing counts', async () => {
    await fill();
    const filter = { ...WEEK, counts_in_totals: false };
    const zeros = (unit: string, from: string, to: string): Args => ({
      [unit]: { from, to }, ...shared(NOTHING, null, null), filter: null,
    });
    const weeks = await analyze({ filter, group_by: ['week'] });
    expect(weeks).toMatchObject({ filter: null, total: NOTHING, left_out: LEFT_OUT, other: null });
    expect(weeks.groups!.map(alone)).toEqual([zeros('week', '2026-05-30', '2026-06-05')]);
    expect((await analyze({ filter, group_by: ['month', 'tag'] })).groups!.map(alone)).toEqual([
      { ...zeros('month', '2026-05-30', '2026-05-31'), groups: [], other: null },
      { ...zeros('month', '2026-06-01', '2026-06-05'), groups: [], other: null },
    ]);
    expect(await analyze({ filter, group_by: ['tag', 'month'] })).toMatchObject({ groups: [], other: null });
    expect((await analyze({ filter: { counts_in_totals: false }, group_by: ['week'] })).groups).toEqual([]);
  });
});

describe('analyze_transactions by two breakdowns', () => {
  beforeEach(fill);

  const SPAN = { date_from: '2026-05-01', date_to: '2026-06-30' };
  const MAY = { from: '2026-05-01', to: '2026-05-31' };
  const JUNE = { from: '2026-06-01', to: '2026-06-30' };
  /** Per outer group its value and the inner groups: the value, income, outcome and the transactions behind it. */
  type Inner = [unknown, string, string, string[]];
  const EXPECTED: Array<[string, string, Args, () => Array<[unknown, Inner[]]>]> = [
    // One category by month, and a tag by quarter, as the owner asks for them.
    ['category', 'month', { categories: ['food'] }, () => [
      ['Food', [[MAY, '0.00', '0.00', []], [JUNE, '30.00', '150.00', ['cashback', 'dinner', 'lunch']]]],
    ]],
    ['tag', 'quarter', { tags: ['ai'], date_from: '2026-03-31' }, () => [
      ['AI', [
        [{ from: '2026-03-31', to: '2026-03-31' }, '0.00', '0.00', []],
        [{ from: '2026-04-01', to: '2026-06-30' }, '0.00', '100.00', ['book', 'lunch']],
      ]],
    ]],
    // The same names in each month, by their size over both.
    ['month', 'category', {}, () => [
      [MAY, [['Work', '0.00', '0.00', []], ['Food', '0.00', '0.00', []], ['uncategorised', '0.00', '7.00', ['old']]]],
      [JUNE, [
        ['Work', '1000.00', '0.00', ['salary']], ['Food', '30.00', '150.00', ['cashback', 'dinner', 'lunch']],
        ['uncategorised', '0.00', '20.00', ['book', 'fee']],
      ]],
    ]],
    // Two breakdowns that are not time: only what each outer group has.
    ['account', 'category', {}, () => [
      [{ id: daily, name: 'Daily' }, [['Work', '1000.00', '0.00', ['salary']]]],
      [{ id: savings, name: 'Savings' }, [
        ['Food', '30.00', '150.00', ['cashback', 'dinner', 'lunch']], ['uncategorised', '0.00', '27.00', ['fee', 'old']],
      ]],
      [null, [['uncategorised', '0.00', '0.00', ['book']]]],
    ]],
    // lunch carries both tags.
    ['tag', 'card', {}, () => [
      ['Trip', [[{ id: visa, name: 'Visa' }, '0.00', '150.00', ['dinner', 'lunch']]]],
      ['AI', [[{ id: visa, name: 'Visa' }, '0.00', '100.00', ['lunch']], [null, '0.00', '0.00', ['book']]]],
      [null, [[{ id: visa, name: 'Visa' }, '30.00', '7.00', ['cashback', 'old']], [null, '1000.00', '20.00', ['fee', 'salary']]]],
    ]],
  ];

  it.each(EXPECTED)('gives %s by %s, and the rows behind each inner group by the filters together', async (outer, inner, filter, expected) => {
    const answer = await analyze({ filter: { ...SPAN, ...filter }, group_by: [outer, inner] });
    const found = await Promise.all(answer.groups!.map(async (group) => {
      expect([group.other, answer.other]).toEqual([null, null]);
      const rows = await Promise.all(group.groups!.map(async (own): Promise<Inner> => {
        const behind = await codes({ ...answer.filter, ...own.filter });
        expect(behind).toHaveLength(own.count);
        // The filter of an inner group holds the one around it.
        expect(own.filter).toMatchObject(group.filter!);
        return [own[inner], own.income, own.outcome, behind.sort()];
      }));
      return [group[outer], rows];
    }));
    expect(found).toEqual(expected());
  });

  it('gives the outer groups the figures of the breakdown alone, and every share of the whole total', async () => {
    const alone = await analyze({ filter: SPAN, group_by: ['month'] });
    const both = await analyze({ filter: SPAN, group_by: ['month', 'category'] });
    expect(both.groups!.map(({ groups: _groups, other: _other, ...group }) => group)).toEqual(alone.groups);
    // 150 of 177, though it is 88.2 % of June.
    expect(both.groups![1].groups![1]).toMatchObject({ category: 'Food', share: { income: '2.9', outcome: '84.7' } });
  });

  it('gives each outer group its own other, the same names in each bucket, and never sums buckets', async () => {
    const months = await analyze({ filter: SPAN, group_by: ['month', 'category'], limit: 1 });
    expect(months.other).toBeNull();
    expect(months.groups!.map(({ groups }) => groups!.map(({ category }) => category))).toEqual([['Work', 'uncategorised'], ['Work', 'uncategorised']]);
    expect(months.groups!.map(({ other }) => alone(other!))).toEqual([
      { group_count: 1, ...shared(NOTHING, '0.0', '0.0') },
      { group_count: 1, ...shared(figures('30.00', '150.00', '-120.00', 3), '2.9', '84.7') },
    ]);
    const categories = await analyze({ filter: SPAN, group_by: ['category', 'month'], limit: 1 });
    expect(categories.other).toMatchObject({ group_count: 1, count: 3 });
    expect(categories.groups!.map(({ category, groups, other }) => [category, groups!.map(({ month }) => month), other])).toEqual([
      ['Work', [MAY, JUNE], null], ['uncategorised', [MAY, JUNE], null],
    ]);
    // Not time: each outer group chooses its own largest.
    const accounts = await analyze({ filter: { ...SPAN, currency: 'THB' }, group_by: ['card', 'tag'], limit: 1 });
    expect(accounts.groups!.map(({ groups, other }) => [groups!.map(({ tag }) => tag), other && other.group_count])).toEqual([
      [['Trip', null], 1], [[null], null],
    ]);
  });
});

describe('analyze_transactions beside the previous period', () => {
  const merchants = async (...names: string[]): Promise<void> => {
    await ok('manage_categories', { action: 'add_category', name: 'Shops' });
    for (const name of names) await ok('manage_merchants', { action: 'add_merchant', name, patterns: [name.toLowerCase()], categories: ['Shops'] });
  };
  const ZERO = figures('0.00', '0.00', '0.00', 0);
  const day = (text: string, away: number): string => new Date(Date.parse(text) + away * 86_400_000).toISOString().slice(0, 10);

  /** A finished period and the one before it. */
  const PERIODS: Array<[string, Args, [string, string], [string, string]]> = [
    ['week', { period: 'previous_week' }, ['2026-05-23', '2026-05-29'], ['2026-05-16', '2026-05-22']],
    ['month', { date_from: '2026-03-01', date_to: '2026-03-31' }, ['2026-03-01', '2026-03-31'], ['2026-02-01', '2026-02-28']],
    ['quarter', { date_from: '2026-01-01', date_to: '2026-03-31' }, ['2026-01-01', '2026-03-31'], ['2025-10-01', '2025-12-31']],
    ['year', { period: 'previous_year' }, ['2025-01-01', '2025-12-31'], ['2024-01-01', '2024-12-31']],
    ['range of 10 days', { date_from: '2026-03-05', date_to: '2026-03-14' }, ['2026-03-05', '2026-03-14'], ['2026-02-23', '2026-03-04']],
  ];

  /** Amounts that are powers of two on the first and the last day of both periods, and one beyond each end. */
  const fillPeriods = async ([from, to]: [string, string], [before, last]: [string, string]): Promise<void> => {
    for (const [chat, amount, date, shop] of [
      [CARD, '-1', day(before, -1), 'a'], [CARD, '-2', before, 'a'], [CARD, '-128', before, 'x'], [BANK, '+64', last, 'a'], [BANK, '-4', last, 'b'],
      [CARD, '-8', from, 'a'], [BANK, '-16', to, 'c'], [BANK, '-32', day(to, 1), 'c'],
    ]) pay(chat, `${amount}.00 THB ${date} ${shop}`, Date.parse(date));
    await merchants('A', 'B', 'C');
  };
  /** The value, the outcome and count of the period, and the figures of the previous one. */
  const lines = (breakdown: string, groups: Group[]): unknown[] => (
    groups.map((group) => [group[breakdown], group.outcome, group.count, group.previous])
  );

  it.each(PERIODS)('compares a finished %s with the one before', async (_name, filter, period, previous) => {
    await fillPeriods(period, previous);
    const total = { ...figures('0.00', '24.00', '-24.00', 2), previous: figures('64.00', '134.00', '-70.00', 4) };
    const compared = {
      period: { from: period[0], to: period[1] },
      previous_period: { from: previous[0], to: previous[1], timezone: 'Asia/Bangkok', unvalued: { count: 0, totals: [] } },
      previous_same_span: null, total,
    };
    expect(await analyze({ filter })).toMatchObject(compared);

    const one = await analyze({ filter, group_by: ['merchant'] });
    expect(one).toMatchObject({ ...compared, other: null });
    // Largest first in this period, then in the previous one; B and the group without a merchant are only in that.
    const [c, a, b, none] = [
      ['C', '16.00', 1, ZERO], ['A', '8.00', 1, figures('64.00', '2.00', '62.00', 2)],
      ['B', '0.00', 0, figures('0.00', '4.00', '-4.00', 1)], [null, '0.00', 0, figures('0.00', '128.00', '-128.00', 1)],
    ];
    expect(lines('merchant', one.groups!)).toEqual([c, a, b, none]);

    const capped = await analyze({ filter, group_by: ['merchant'], limit: 1 });
    expect(lines('merchant', capped.groups!)).toEqual([c, none]);
    expect(capped.other).toMatchObject({ group_count: 2, ...figures('0.00', '8.00', '-8.00', 1), previous: figures('64.00', '6.00', '58.00', 3) });

    const two = await analyze({ filter, group_by: ['merchant', 'source'], limit: 2 });
    expect(two.groups!.map(({ groups }) => groups!.map((group) => [(group.source as { source_id: string }).source_id, group.outcome, group.previous]))).toEqual([
      [[BANK, '16.00', ZERO]],
      [[CARD, '8.00', figures('0.00', '2.00', '-2.00', 1)], [BANK, '0.00', figures('64.00', '0.00', '64.00', 1)]],
      [[CARD, '0.00', figures('0.00', '128.00', '-128.00', 1)]],
    ]);
    expect(two.other).toMatchObject({ group_count: 1, ...ZERO, previous: figures('0.00', '4.00', '-4.00', 1) });
    const inner = (await analyze({ filter, group_by: ['merchant', 'source'], limit: 1 })).groups!;
    expect(inner.map(({ other }) => other)).toMatchObject([null, null]);
    const sources = await analyze({ filter, group_by: ['source', 'merchant'], limit: 1 });
    // BANK names C; A and B, both only in the previous period there, are its other.
    expect(sources.groups![0].other).toMatchObject({ group_count: 2, ...ZERO, previous: figures('64.00', '4.00', '60.00', 2) });
  });

  it('says nothing about it in a time breakdown', async () => {
    const [, filter, period, previous] = PERIODS[1];
    await fillPeriods(period, previous);
    for (const breakdowns of [['week'], ['month', 'merchant'], ['merchant', 'month']]) {
      const answer = await analyze({ filter, group_by: breakdowns });
      expect(answer.total.count).toBe(2);
      expect(JSON.stringify(answer), breakdowns.join()).not.toMatch(/"previous"|"previous_period"/);
    }
    const outer = await analyze({ filter, group_by: ['merchant', 'month'] });
    // B and the group without a merchant are only in the previous period.
    expect(outer.groups!.map(({ merchant }) => merchant)).toEqual(['C', 'A']);
  });

  it('compares nothing with an open end, and nothing before the first day of the calendar', async () => {
    pay(CARD, '-1.00 THB 2026-06-05 shop');
    for (const filter of [{}, { date_from: '2026-06-01' }, { date_to: '2026-06-30' }, { date_from: '0000-01-01', date_to: '2026-06-30' }]) {
      const answer = await analyze({ filter, group_by: ['merchant'] });
      expect(answer, JSON.stringify(filter)).toMatchObject({
        previous_period: null, previous_same_span: null, total: { count: 1, previous: null }, groups: [{ previous: null }],
      });
    }
  });

  it('has zeros for both periods when only what does not count is asked for', async () => {
    await fill();
    expect(await analyze({ filter: { ...WEEK, counts_in_totals: false }, group_by: ['tag'] })).toMatchObject({
      previous_period: { from: '2026-05-23' }, previous_same_span: { total: NOTHING }, total: { ...NOTHING, previous: NOTHING }, groups: [], other: null,
    });
  });

  it('gives the same first days of the previous period while a period lasts', async () => {
    const at = (date: string): void => { now = Date.parse(`${date}T05:00:00Z`); };
    for (const [amount, date] of [
      ['1', '2026-01-31'], ['2', '2026-02-01'], ['4', '2026-02-28'], ['8', '2026-04-30'], ['16', '2026-05-01'], ['32', '2026-05-10'], ['64', '2026-05-11'],
      ['128', '2026-06-02'],
    ]) pay(CARD, `-${amount}.00 THB ${date} shop`);
    const span = async (filter: Args, breakdowns: string[] = []): Promise<unknown> => {
      const found = (await analyze({ filter, group_by: breakdowns })).previous_same_span;
      return found && [found.from, found.to, found.total];
    };
    at('2026-06-10');
    const tenDays = ['2026-05-01', '2026-05-10', figures('0.00', '48.00', '-48.00', 2)];
    for (const breakdowns of [[], ['merchant'], ['day'], ['month', 'merchant']]) {
      expect(await span({ period: 'this_month' }, breakdowns), breakdowns.join()).toEqual(tenDays);
    }
    expect(await span({ date_from: '2026-06-01', date_to: '2026-06-10' })).toEqual(['2026-05-22', '2026-05-31', ZERO]);
    for (const filter of [
      { period: 'previous_month' }, { date_from: '2026-06-11', date_to: '2026-06-20' }, { date_from: '2026-06-01' }, { date_to: '2026-06-30' }, {},
    ]) {
      for (const breakdowns of [[], ['month']]) expect(await span(filter, breakdowns), JSON.stringify(filter)).toBeNull();
    }
    at('2026-03-31');
    expect(await span({ period: 'this_month' })).toEqual(['2026-02-01', '2026-02-28', figures('0.00', '6.00', '-6.00', 2)]);
  });

  it('gives what has no base amount in the previous period and in the same span on its own', async () => {
    pay(CARD, '-10.00 USD 2026-05-02 book');
    pay(CARD, '+3.00 USD 2026-05-04 book');
    pay(CARD, '-500 JPY 2026-05-20 book');
    pay(CARD, '-1.00 THB 2026-06-05 lunch');
    const usd = { currency: 'USD', count: 2, in: '3.00', out: '10.00' };
    const answer = await analyze({ filter: { period: 'this_month' } });
    expect(answer).toMatchObject({
      unvalued: { count: 0, totals: [] },
      previous_period: { from: '2026-05-01', to: '2026-05-31', unvalued: { count: 3, totals: [{ currency: 'JPY', count: 1, in: '0', out: '500' }, usd] } },
      previous_same_span: { from: '2026-05-01', to: '2026-05-05', unvalued: { count: 2, totals: [usd] }, total: { ...ZERO, count: 2 } },
      total: { count: 1, previous: { ...ZERO, count: 3 } },
    });
  });
});

describe('analyze_transactions per day', () => {
  const average = (income: string, outcome: string, net: string, days: number): Average => ({ income, outcome, net, days });

  it('divides by every day of a finished period and by the days passed of another', async () => {
    pay(CARD, '-100.00 THB 2026-05-23 a');
    pay(BANK, '+50.00 THB 2026-05-24 b');
    pay(CARD, '-1.00 THB 2026-06-02 a');
    const finished = await analyze({ filter: { period: 'previous_week' }, group_by: ['source'], limit: 1 });
    expect(finished.total.daily_average).toEqual(average('7.14', '14.29', '-7.14', 7));
    expect(finished.groups![0].daily_average).toEqual(average('0.00', '14.29', '-14.29', 7));
    expect(finished.other!.daily_average).toEqual(average('7.14', '0.00', '7.14', 7));
    const lasting = await analyze({ filter: { period: 'this_month' }, group_by: ['source', 'currency'] });
    const five = average('0.00', '0.20', '-0.20', 5);
    expect([lasting.total, lasting.groups![0], lasting.groups![0].groups![0]].map((part) => part.daily_average)).toEqual([five, five, five]);
    const ahead = await analyze({ filter: { date_from: '2026-06-06', date_to: '2026-06-07' } });
    expect(ahead).toMatchObject({ previous_period: { from: '2026-06-04', to: '2026-06-05' }, total: { daily_average: null } });
  });

  it('divides a bucket, and what is inside it, by its own days passed', async () => {
    pay(CARD, '-10.00 THB 2026-05-30 a');
    pay(CARD, '-30.00 THB 2026-06-05 a');
    const filter = { date_from: '2026-05-28', date_to: '2026-07-31' };
    const [may, june] = [average('0.00', '2.50', '-2.50', 4), average('0.00', '6.00', '-6.00', 5)];
    const months = await analyze({ filter, group_by: ['month', 'currency'], limit: 1 });
    expect(months.total.daily_average).toEqual(average('0.00', '4.44', '-4.44', 9));
    expect(months.groups!.map((group) => group.daily_average)).toEqual([may, june, null]);
    expect(months.groups!.map(({ groups }) => groups![0].daily_average)).toEqual([may, june, null]);
    const [thb] = (await analyze({ filter, group_by: ['currency', 'month'] })).groups!;
    expect([thb, ...thb.groups!].map((group) => group.daily_average)).toEqual([months.total.daily_average, may, june, null]);
  });

  it('starts an open period with the first transaction that counts', async () => {
    expect((await analyze()).total.daily_average).toBeNull();
    pay(CARD, '-3.00 THB 2026-07-01 later');
    expect((await analyze()).total.daily_average).toBeNull();
    // 00:30 on 27 May in Bangkok.
    pay(CARD, '-7.00 THB 2026-05-26T17:30:00Z first');
    pay(CARD, '-10.00 THB 2026-06-01 second');
    const open = await analyze({ group_by: ['month'] });
    expect(open.total.daily_average).toEqual(average('0.00', '2.00', '-2.00', 10));
    expect(open.groups!.map(({ daily_average: own }) => own)).toEqual([average('0.00', '1.40', '-1.40', 5), average('0.00', '2.00', '-2.00', 5), null]);
    expect((await analyze({ filter: { date_to: '2026-05-30' } })).total.daily_average).toEqual(average('0.00', '1.75', '-1.75', 4));
    expect((await analyze({ filter: { date_from: '2026-05-31' } })).total.daily_average!.days).toBe(6);
    // What does not count starts no period, and a day without an instant does.
    const { transactions } = await ok<Listed>('list_transactions');
    const first = transactions.find((row) => row.merchant_code === 'first')!;
    await ok('classify_transactions', { answers: [{ transaction_id: first.id, refunded: true }] });
    expect((await analyze()).total.daily_average!.days).toBe(5);
  });

  it('starts an open period with a day without an instant that is earlier than every instant', async () => {
    pay(CARD, '-1.00 THB 2026-05-20 day');
    pay(CARD, '-1.00 THB 2026-05-26T17:30:00Z instant');
    expect((await analyze()).total.daily_average!.days).toBe(17);
  });

  it('rounds to a base currency without decimals', async () => {
    owner = 'u-bob';
    addSource(CARD, 'JPY');
    pay(CARD, '-5 JPY 2026-06-01 a');
    pay(CARD, '+2 JPY 2026-06-02 a');
    const { total } = await analyze({ filter: { date_from: '2026-06-01', date_to: '2026-06-02' } });
    expect(total.daily_average).toEqual(average('1', '3', '-2', 2));
  });
});

describe('analyze_transactions size of an answer', () => {
  const TOO_MANY = 'This would give more than 1000 groups. What helps: ';

  it('gives 1000 groups and refuses more, saying what helps', async () => {
    const filter = { date_from: '2023-01-01', date_to: '2025-09-26' };
    expect((await analyze({ filter, group_by: ['day'] })).groups).toHaveLength(1000);
    expect(await refused({ filter: { ...filter, date_to: '2025-09-27' }, group_by: ['day'] })).toEqual({
      code: 'invalid_argument', message: `${TOO_MANY}a longer time bucket, a shorter period.`, details: { field: 'group_by' },
    });
    // From the first day a filter can name to the last one: refused, not computed.
    expect(await refused({ filter: { date_from: '0001-01-01', date_to: '9999-12-31' }, group_by: ['day'] })).toMatchObject({ code: 'invalid_argument' });
  });

  it('counts the groups of both levels', async () => {
    for (const currency of ['THB', 'USD', 'EUR']) pay(CARD, `-1.00 ${currency} 2026-06-05 shop`);
    // 250 days with 3 currencies each are 1000 groups.
    const filter = { date_from: '2025-10-01', date_to: '2026-06-07' };
    expect((await analyze({ filter, group_by: ['day', 'currency'] })).groups).toHaveLength(250);
    const longer = { ...filter, date_to: '2026-06-08' };
    // The other way round they are 3 and 753.
    expect((await analyze({ filter: longer, group_by: ['currency', 'day'] })).groups).toHaveLength(3);
    expect((await refused({ filter: longer, group_by: ['day', 'currency'] }))!.message)
      .toBe(`${TOO_MANY}a longer time bucket, a shorter period, a lower limit.`);
  });

  it('names no longer bucket for two breakdowns that are not time', async () => {
    const currencies = 'THB USD EUR GBP JPY CHF AUD CAD NZD SEK NOK DKK PLN CZK HUF SGD HKD KRW INR IDR MYR'.split(' ');
    // A transaction can carry 20 tags, so three of each currency carry 17 tags each.
    const days = ['2026-06-01', '2026-06-02', '2026-06-03'];
    for (const day of days) for (const currency of currencies) pay(CARD, `-1.00 ${currency} ${day} shop`);
    await analyze();
    for (const day of days) {
      const add = Array.from({ length: 17 }, (_, index) => `${day} ${index}`);
      for (const name of add) await ok('manage_categories', { action: 'add_tag', name });
      await ok('classify_transactions', { tags: [{ add, filter: { date_from: day, date_to: day } }] });
    }
    // 21 currencies with 51 tags each are 1092 groups.
    expect((await refused({ group_by: ['currency', 'tag'], limit: 100 }))!.message).toBe(`${TOO_MANY}a shorter period, a lower limit.`);
    expect((await analyze({ group_by: ['currency', 'tag'], limit: 21 })).groups).toHaveLength(21);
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
      expect([base, alone(total)], breakdown).toEqual(['JPY', figures('0', '5', '-5', 1)]);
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
    ['group_by', { group_by: ['shop'] }],
    ['group_by', { group_by: ['month', 'day'] }],
    ['group_by', { group_by: ['tag', 'tag'] }],
    ['group_by', { group_by: ['week', 'week'] }],
    ['group_by', { group_by: ['category', 'tag', 'month'] }],
    ['group_by', { group_by: ['category', null] }],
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
    expect(description('analyze_transactions')).toContain('The bucket before is the comparison');
    for (const field of ['previous_period', 'previous_same_span', 'daily_average']) expect(description('analyze_transactions')).toContain(field);
    expect(description('list_transactions')).toContain('analyze_transactions answers every question about how much');
    for (const name of ['analyze_transactions', 'list_transactions']) expect(description(name)).toContain('Never add amounts up');
  });
});
