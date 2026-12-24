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
import { TemplateStore, type NamedTemplate } from '../template-store';

type Args = Record<string, unknown>;
interface Correction { id: string; at: number; old_values: Args; new_values: Args }
interface Row extends Args {
  id: string;
  merchant_code: string;
  correction: Correction | null;
}
interface Body extends Args {
  transactions: Row[];
  ack_token?: string;
  sources: Array<{ source_id: string; transactions: Record<string, number> }>;
}

// Friday 2026-06-05, 23:00 in Bangkok.
const NOW = Date.parse('2026-06-05T16:00:00Z');
const DAY_MS = 86_400_000;
const ALICE = 'u-alice';
const BOB = 'u-bob';
const BANK = 'c-bank';
const CARD = 'c-card';
const REVIEW = { needs_review: true };
const PAY: NamedTemplate = {
  name: 'pay',
  pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)(?: AS (?<amount>\\S+) (?<currency>\\S+))?(?: NOT \\S+)?',
  type: 'purchase',
  amount_sign: 'debit',
};

let root: string;
let now: number;
let owner: string;
let messages: Record<string, SourceMessage[]>;
let store: LedgerStore;
let templates: TemplateStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;

const database = (): Database => (store as unknown as { db: Database }).db;

async function call(tool: string, args: Args = {}): Promise<Body> {
  const result = await client.callTool({ name: tool, arguments: args });
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  expect(result.isError, JSON.stringify(result.structuredContent)).not.toBe(true);
  return result.structuredContent as Body;
}
const list = (args: Args = {}): Promise<Body> => call('list_transactions', args);
const shops = async (filter: Args): Promise<string[]> => (await list({ filter })).transactions.map((row) => row.merchant_code);
const row = async (shop: string): Promise<Row> => (await list()).transactions.find((found) => found.merchant_code === shop)!;
const answer = async (...found: string[]): Promise<Body> => call('classify_transactions', {
  answers: (await list()).transactions.filter((entry) => found.includes(entry.merchant_code))
    .map(({ id }) => ({ transaction_id: id, category: 'Food' })),
});
/** Everything about a transaction that no proposal may move. */
const stored = (): unknown[] => database().prepare('SELECT * FROM ledger_transactions ORDER BY owner, seq').all();
const figures = async (): Promise<unknown> => {
  const { summary, unvalued } = await list({ include_summary: true });
  return { summary, unvalued };
};

function pay(chat: string, text: string, imported = false): void {
  const held = (messages[chat] ??= []);
  held.push({ id: `${chat}-${held.length}`, createdAtMs: NOW - 60_000 + held.length, text: `PAY ${text}`, imported });
}
function rewrite(from: string, to: string): void {
  for (const held of Object.values(messages)) for (const message of held) message.text = message.text.replace(from, to);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'corrections-'));
  now = NOW;
  owner = ALICE;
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
        catchUp: async () => ({ ok: true, messages: [], caughtUpAt: now }),
        fetchRange: async () => ({ ok: true, messages: [], reachedStart: true }),
        read: (source) => messages[source.source_id] ?? [],
      }),
      templates,
      regex,
      rates: async (_date, currency) => (currency === 'EUR' ? 40 : null),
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
  for (const chat of [BANK, CARD]) templates.upsert(chat, PAY);
  for (const subject of [ALICE, BOB]) {
    owner = subject;
    for (const chat of [BANK, CARD]) {
      store.addSource(subject, {
        provider: 'line', source_id: chat, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-06-01',
      }, {});
    }
    await call('manage_categories', { action: 'add_category', name: 'Food' });
    await call('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['cafe*'], categories: ['Food'] });
  }
  owner = ALICE;
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

describe('a proposed correction in list_transactions', () => {
  it.each<[string, () => void, Args, Args]>([
    ['message with another amount', () => rewrite('10.00 USD', '11.00 USD'), { amount: '10.00' }, { amount: '11.00' }],
    ['message with another date', () => rewrite('2026-05-20', '2026-05-21'), { date: '2026-05-20' }, { date: '2026-05-21' }],
    ['message with another merchant code', () => rewrite('hotel', 'motel'), { merchant_code: 'hotel' }, { merchant_code: 'motel' }],
    ['message with another stated base amount', () => rewrite('352.00', '353.00'), { base_amount: '352.00' }, { base_amount: '353.00' }],
    ['message without a stated base amount', () => rewrite(' AS 352.00 THB', ''), { base_amount: '352.00' }, { base_amount: null }],
    ['message in a currency with a rate', () => rewrite('10.00 USD 2026-05-20 hotel AS 352.00 THB', '10.00 EUR 2026-05-20 hotel'),
      { currency: 'USD', base_amount: '352.00', rate: null }, { currency: 'EUR', base_amount: '400.00', rate: '40' }],
    ['new alias', () => { templates.upsertAlias(BANK, 'USD', 'EUR'); }, { currency: 'USD' }, { currency: 'EUR' }],
    ['template with another sign', () => { templates.upsert(BANK, { ...PAY, amount_sign: 'credit' }); }, { direction: 'out' }, { direction: 'in' }],
  ])('shows both sets of facts after a %s, and changes nothing else', async (_cause, change, before, after) => {
    pay(BANK, '10.00 USD 2026-05-20 hotel AS 352.00 THB', true);
    await answer('hotel');
    const kept = [stored(), await figures()];
    const checked = await row('hotel');
    expect(checked).toMatchObject({ state: 'checked', needs_review: false, correction: null });

    now += DAY_MS;
    change();
    const shown = await row('hotel');
    const facts = {
      amount: '10.00', currency: 'USD', direction: 'out', date: '2026-05-20', occurred_at: null, account_identifier: null, merchant_code: 'hotel',
      base_amount: '352.00', rate: null,
    };
    expect(facts).toMatchObject(before);
    expect(shown).toEqual({
      ...checked, needs_review: true,
      correction: { id: expect.stringMatching(/^[\da-f-]{36}$/) as string, at: now, old_values: facts, new_values: { ...facts, ...after } },
    });
    expect([stored(), await figures()]).toEqual(kept);

    // On the review list although it is dated before review_from, and in the state checked only.
    expect(await shops(REVIEW)).toEqual(['hotel']);
    expect(await shops({ state: 'checked' })).toEqual(['hotel']);
    for (const filter of [{ state: 'open' }, { state: 'auto' }, { state: 'suggested' }, { state: 'unidentified' }, { needs_review: false }]) {
      expect(await shops(filter), JSON.stringify(filter)).toEqual([]);
    }
    expect(await shops({ changed_since: '2026-06-06' })).toEqual(['hotel']);
    const { changes } = (await list({ include_changes: true })).transactions[0] as unknown as { changes: Args[] };
    const classification = { state: 'checked', reversal: false };
    expect(changes.map(({ kind }) => kind)).toEqual(['new', 'correction_proposed']);
    expect(changes[1]).toEqual({
      kind: 'correction_proposed', at: now, old_values: { ...facts, ...classification }, new_values: { ...facts, ...after, ...classification },
    });
  });

  it('shows the more precise time of the fetched copy that replaced an imported message', async () => {
    templates.upsert(BANK, { ...PAY, pattern: PAY.pattern.replace('(?<date>\\S+)', '\\S+') });
    pay(BANK, '10.00 THB 2026-06-05 shop', true);
    await answer('shop');
    const kept = [stored(), await figures()];
    const [imported] = messages[BANK];
    messages[BANK] = [{ ...imported, id: 'fetched', createdAtMs: imported.createdAtMs + 20_000, imported: false }];
    const { transactions } = await list({ filter: { ...REVIEW, state: 'checked' } });
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({
      occurred_at: imported.createdAtMs,
      correction: { old_values: { occurred_at: imported.createdAtMs }, new_values: { occurred_at: imported.createdAtMs + 20_000 } },
    });
    expect([stored(), await figures()]).toEqual(kept);
  });

  it('shows the base amount of the proposed facts once their rate is known, and keeps the proposal', async () => {
    pay(BANK, '10.00 THB 2026-06-05 shop');
    await answer('shop');
    rewrite('10.00 THB', '10.00 USD');
    const first = (await row('shop')).correction!;
    expect(first.new_values).toMatchObject({ currency: 'USD', base_amount: null, rate: null });
    store.publishRefresh(ALICE, [], [], [], [{ date: '2026-06-05', currency: 'USD', rate: 33.5 }]);
    const later = await row('shop');
    expect(later).toMatchObject({ amount: '10.00', currency: 'THB', base_amount: '10.00', rate: null });
    expect(later.correction).toEqual({ ...first, new_values: { ...first.new_values, base_amount: '335.00', rate: '33.5' } });
  });

  it('needs review on a marked duplicate too, and is off the list once withdrawn', async () => {
    pay(BANK, '1.00 THB 2026-06-05 shop');
    pay(BANK, '2.00 THB 2026-06-05 copy');
    await answer('shop', 'copy');
    database().prepare("UPDATE ledger_transactions SET duplicate_of = (SELECT id FROM ledger_transactions WHERE merchant_code = 'shop') WHERE merchant_code = 'copy'").run();
    rewrite('2.00 THB', '3.00 THB');
    expect(await shops(REVIEW)).toEqual(['copy']);
    rewrite('3.00 THB', '2.00 THB');
    expect(await shops(REVIEW)).toEqual([]);
    expect((await row('copy')).correction).toBeNull();
  });

  it('keeps the proposals of two owners of one chat apart', async () => {
    pay(BANK, '1.00 THB 2026-06-05 shop');
    await answer('shop');
    owner = BOB;
    await list();
    rewrite('1.00 THB', '2.00 THB');
    expect(await row('shop')).toMatchObject({ state: 'unidentified', amount: '2.00', correction: null });
    expect((await call('ledger_status')).sources[0].transactions).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
    owner = ALICE;
    expect(await row('shop')).toMatchObject({ state: 'checked', amount: '1.00', correction: { new_values: { amount: '2.00' } } });
    expect(database().prepare('SELECT owner, decision FROM ledger_corrections').all()).toEqual([{ owner: ALICE, decision: 'pending' }]);
  });
});

describe('a proposed correction and an ack_token', () => {
  it('is still pending after its page is acknowledged, and does not make a page read before it stale', async () => {
    for (const text of ['1.00 THB 2026-06-05 cafe_1', '2.00 THB 2026-06-05 shop', '3.00 THB 2026-06-05 cafe_2']) pay(BANK, text);
    await answer('shop');
    const before = await list({ filter: REVIEW });
    expect(before.transactions.map((entry) => entry.merchant_code)).toEqual(['cafe_1', 'cafe_2']);
    rewrite('2.00 THB', '2.50 THB');
    const after = await list({ filter: REVIEW });
    expect(after.transactions.map((entry) => [entry.merchant_code, entry.state])).toEqual([['cafe_1', 'auto'], ['shop', 'checked'], ['cafe_2', 'auto']]);
    const { correction } = after.transactions[1];

    // The proposal came after the first page and is no part of what its token covers.
    expect(after.ack_token).toBe(before.ack_token);
    expect(await call('classify_transactions', { acknowledge: [before.ack_token] }))
      .toMatchObject({ checked: 2, open: 0, open_on_pages: 0 });
    const [left, ...others] = (await list({ filter: REVIEW })).transactions;
    expect(others).toEqual([]);
    expect(left).toMatchObject({ merchant_code: 'shop', state: 'checked', amount: '2.00', correction });
    // Another answer decides nothing about the facts either.
    await call('classify_transactions', { answers: [{ transaction_id: left.id, refunded: true }] });
    expect(await row('shop')).toMatchObject({ refunded: true, needs_review: true, correction });
  });
});

describe('proposed corrections in ledger_status', () => {
  it('are counted per source, like the rows of the matching list, and among those that need review', async () => {
    for (const shop of ['b1', 'b2', 'b3']) pay(BANK, `1.00 THB 2026-05-05 ${shop}`);
    for (const shop of ['k1', 'k2']) pay(CARD, `1.00 THB 2026-06-05 ${shop}`);
    await answer('b1', 'b2', 'k1');
    rewrite('1.00 THB', '4.00 THB');
    const { sources } = await call('ledger_status');
    expect(sources.map(({ source_id, transactions }) => [source_id, transactions])).toEqual([
      [BANK, { open: 1, needs_review: 2, proposed_corrections: 2 }], [CARD, { open: 1, needs_review: 2, proposed_corrections: 1 }],
    ]);
    for (const { source_id: source, transactions } of sources) {
      expect(await shops({ ...REVIEW, state: 'checked', sources: [source] })).toHaveLength(transactions.proposed_corrections);
      expect(await shops({ ...REVIEW, sources: [source] })).toHaveLength(transactions.needs_review);
    }
  });
});
