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
interface Row extends Args {
  id: string;
  merchant_code: string;
}
interface Body extends Args {
  transactions: Row[];
  classification_revision: number;
  error?: { code: string; message: string; details?: Args };
}

const NOW = Date.parse('2026-06-05T16:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';
const CHAT = 'c-bank';

let root: string;
let now: number;
let owner: string;
let fetches: number;
let store: LedgerStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
/** The transactions of the caller by their shop, as first listed. */
let ids: Record<string, string>;

const database = (): Database => (store as unknown as { db: Database }).db;

async function call(tool: string, args: Args = {}): Promise<Body> {
  const result = await client.callTool({ name: tool, arguments: args });
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent as Body;
}
const classify = (answers: unknown): Promise<Body> => call('classify_transactions', { answers });
const rows = async (filter: Args = {}): Promise<Row[]> => (await call('list_transactions', { filter })).transactions;
const shops = async (filter: Args): Promise<string[]> => (await rows(filter)).map((row) => row.merchant_code);
const row = async (shop: string): Promise<Row> => (await rows()).find((entry) => entry.merchant_code === shop)!;
const addCategory = (name: string): Promise<Body> => call('manage_categories', { action: 'add_category', name });

const manage = (action: string, args: Args = {}): Promise<Body> => call('manage_merchants', { action, ...args });
const GRAB = { name: 'Grab', patterns: ['grab*'], categories: ['Taxi', 'Food'] };
const CAFE = { name: 'Cafe', patterns: ['cafe'], categories: ['Food'] };
const none = { changed: 0, auto: 0, suggested: 0, unidentified: 0 };

/** Everything a merchant write may change, over all owners. */
const written = (): unknown[] => [
  'ledger_merchants', 'ledger_merchant_patterns', 'ledger_merchant_categories', 'ledger_transactions', 'ledger_classification_trace',
].map((table) => database().prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());

async function refused(action: string, args: Args, error: Args): Promise<void> {
  const before = written();
  expect((await manage(action, args)).error, JSON.stringify([action, args])).toMatchObject(error);
  expect(written(), JSON.stringify([action, args])).toEqual(before);
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'manage-merchants-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
  // These tests do not test the time limit, so load must not reach it.
  const templates = new TemplateStore(join(root, 'templates'));
  const messages: SourceMessage[] = ['cafe', 'card-bill', 'grab_1', 'grab_2'].map((shop, index) => (
    { id: `m${index}`, createdAtMs: NOW - 1000 + index, text: `PAY ${index + 1}00.00 THB 2026-06-05 ${shop}`, imported: false }
  ));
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

  templates.upsert(CHAT, {
    name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)', amount_sign: 'debit',
  });
  for (const subject of [ALICE, BOB]) {
    store.addSource(subject, {
      provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
    }, {});
  }
  ids = Object.fromEntries((await rows()).map(({ id, merchant_code: shop }) => [shop, id]));
  for (const name of ['Food', 'Taxi']) await addCategory(name);
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe('manage_merchants', () => {
  it('classifies the stored transactions at once and shows it on the rows', async () => {
    fetches = 0;
    expect(await manage('add_merchant', { name: ' Grab ', patterns: ['GRAB*', 'grab*', ' my  grab '], categories: ['taxi', 'FOOD', 'Taxi'] })).toEqual({
      merchant: { name: 'Grab', patterns: ['GRAB*', 'my  grab'], categories: ['Taxi', 'Food'], revision: 1, created_at: NOW, updated_at: NOW },
      transactions: { changed: 2, auto: 0, suggested: 2, unidentified: 0 },
    });
    expect(await manage('add_merchant', CAFE)).toMatchObject({ transactions: { ...none, changed: 1, auto: 1 } });
    expect(await manage('add_merchant', { name: 'Card bill', patterns: ['card-*'], categories: ['Internal Transfer'] }))
      .toMatchObject({ merchant: { categories: ['internal transfer'] }, transactions: { changed: 1, auto: 1 } });
    expect(fetches).toBe(0);

    const suggested = { state: 'suggested', merchant: 'Grab', category: null, suggested_categories: ['Taxi', 'Food'], counts_in_totals: true };
    expect(await rows()).toMatchObject([
      { state: 'auto', merchant: 'Cafe', category: 'Food', suggested_categories: [], counts_in_totals: true, needs_review: true },
      { state: 'auto', merchant: 'Card bill', category: 'internal transfer', suggested_categories: [], counts_in_totals: false },
      suggested, suggested,
    ]);
    expect(await shops({ state: 'auto' })).toEqual(['cafe', 'card-bill']);
    expect(await shops({ categories: ['uncategorised'] })).toEqual(['grab_1', 'grab_2']);
    // The classification revision belongs to the owner's answers.
    expect((await call('list_transactions')).classification_revision).toBe(1);
  });

  it('keeps the merchant of an answered transaction and shows no suggestion on it', async () => {
    await manage('add_merchant', GRAB);
    await classify([{ transaction_id: ids.grab_1, category: 'internal transfer' }, { transaction_id: ids.grab_2, refunded: true }]);
    const answered = [
      { state: 'checked', merchant: 'Grab', category: 'internal transfer', suggested_categories: [] },
      { state: 'checked', merchant: 'Grab', category: null, refunded: true, suggested_categories: [] },
    ];
    expect(await rows({ merchants: ['Grab'] })).toMatchObject(answered);
    expect(await manage('update_merchant', { name: 'Grab', categories: ['Food'] })).toMatchObject({ transactions: none });
    await manage('update_merchant', { name: 'Grab', new_name: 'Grab TH' });
    expect(await rows({ merchants: ['grab th'] })).toMatchObject(answered.map((row) => ({ ...row, merchant: 'Grab TH' })));
    await refused('delete_merchant', { name: 'Grab TH' }, { code: 'conflict', details: { uses: { transactions: 2 } } });
    expect(database().prepare("SELECT merchant FROM ledger_classification_trace WHERE set_by = 'owner'").pluck().all()).toEqual(['Grab', 'Grab']);
  });

  it('filters by one or several merchants, in any case, checked transactions included', async () => {
    await manage('add_merchant', GRAB);
    await manage('add_merchant', CAFE);
    await classify([{ transaction_id: ids.grab_1, category: 'Taxi' }]);
    expect(await shops({ merchants: ['GRAB'] })).toEqual(['grab_1', 'grab_2']);
    expect(await shops({ merchants: ['cafe'] })).toEqual(['cafe']);
    expect(await shops({ merchants: ['Cafe', 'Grab'] })).toEqual(['cafe', 'grab_1', 'grab_2']);
    expect(await shops({ merchants: ['Grab'], state: 'open' })).toEqual(['grab_2']);
    const first = await call('list_transactions', { limit: 2, filter: { merchants: ['Cafe', 'Grab'] } });
    const second = await call('list_transactions', { limit: 2, cursor: first.next_cursor, filter: { merchants: ['grab', 'CAFE', 'Grab'] } });
    expect(second.transactions.map(({ id }) => id)).toEqual([ids.grab_2]);
    fetches = 0;
    expect((await call('list_transactions', { filter: { merchants: ['Cafe', 'Nobody'] } })).error)
      .toMatchObject({ code: 'not_found', details: { field: 'filter.merchants', value: 'Nobody' } });
    expect(fetches).toBe(0);
  });

  it('keeps a category that a merchant uses', async () => {
    await manage('add_merchant', GRAB);
    const drop = (name: string): Promise<Body> => call('manage_categories', { action: 'delete_category', name });
    expect((await drop('Taxi')).error).toMatchObject({ code: 'conflict', details: { uses: { merchants: 1 } } });
    await manage('add_merchant', CAFE);
    expect((await drop('Food')).error).toMatchObject({ code: 'conflict', details: { uses: { merchants: 2, transactions: 1 } } });
    await call('manage_categories', { action: 'rename_category', name: 'Food', new_name: 'Meals' });
    expect((await row('grab_1')).suggested_categories).toEqual(['Taxi', 'Meals']);
    expect((await row('cafe')).category).toBe('Meals');
    await manage('update_merchant', { name: 'Grab', categories: ['Meals'] });
    expect(await drop('Taxi')).toEqual({ deleted: 'Taxi' });
  });

  it('lists the merchants in pages, in the order they were added', async () => {
    const added = Array.from({ length: 51 }, (_, index) => `m${index}`);
    for (const name of added) await manage('add_merchant', { ...CAFE, name, patterns: [name, 'x'] });
    const first = await manage('list_merchants');
    const second = await manage('list_merchants', { cursor: first.next_cursor });
    const merchants = [...first.merchants as Args[], ...second.merchants as Args[]];
    expect(merchants.map(({ name, patterns, categories }) => [name, patterns, categories])).toEqual(added.map((name) => [name, [name, 'x'], ['Food']]));
    expect(first.merchants).toHaveLength(50);
    expect(second.next_cursor).toBeNull();
    expect((await call('manage_categories', { action: 'list_categories', cursor: first.next_cursor })).error)
      .toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
  });

  it('applies a repeated write once and refuses a stale revision', async () => {
    const writes: Array<[string, Args]> = [
      ['add_merchant', { ...GRAB, idempotency_key: 'a', expected_revision: 1 }],
      ['update_merchant', { name: 'Grab', categories: ['Taxi'], idempotency_key: 'b', expected_revision: 1 }],
      ['delete_merchant', { name: 'Grab', idempotency_key: 'c', expected_revision: 2 }],
    ];
    for (const [action, args] of writes) {
      await refused(action, { ...args, idempotency_key: undefined, expected_revision: 9 }, {
        code: 'conflict', details: { current_revision: args.expected_revision },
      });
      const answer = await manage(action, args);
      expect(answer).toMatchObject({ transactions: { changed: 2 } });
      const before = written();
      expect(await manage(action, args)).toEqual(answer);
      expect(written()).toEqual(before);
    }
    await refused('add_merchant', { ...CAFE, idempotency_key: 'a' }, { code: 'conflict', details: { reason: 'idempotency_key_reused' } });
  });

  it('refuses names that are taken or reserved, and names the merchant that has one', async () => {
    await manage('add_merchant', GRAB);
    await manage('add_merchant', CAFE);
    const taken = { code: 'conflict', details: { merchant: { name: 'Grab', patterns: ['grab*'], categories: ['Taxi', 'Food'] } } };
    await refused('add_merchant', { ...CAFE, name: ' GRAB ' }, taken);
    await refused('update_merchant', { name: 'Cafe', new_name: 'grab' }, taken);
    await refused('add_merchant', { ...CAFE, name: 'Uncategorised' }, { code: 'invalid_argument', details: { field: 'name' } });
    await refused('update_merchant', { name: 'Cafe', new_name: 'uncategorised' }, { code: 'invalid_argument', details: { field: 'new_name' } });
  });

  it('answers another owner\'s merchant and category like unknown ones', async () => {
    await manage('add_merchant', GRAB);
    owner = BOB;
    for (const name of ['Grab', 'Nobody']) {
      const missing = { code: 'not_found', details: { field: 'name', value: name } };
      await refused('update_merchant', { name, new_name: 'Mine' }, missing);
      await refused('delete_merchant', { name }, missing);
      expect((await call('list_transactions', { filter: { merchants: [name] } })).error)
        .toMatchObject({ code: 'not_found', details: { field: 'filter.merchants', value: name } });
    }
    await addCategory('Own');
    for (const name of ['Taxi', 'Nowhere']) {
      const missing = { code: 'not_found', details: { field: 'categories', value: name } };
      await refused('add_merchant', { ...GRAB, categories: ['Own', name] }, missing);
    }
    expect(await manage('list_merchants')).toEqual({ merchants: [], next_cursor: null });
    expect((await rows()).map(({ state }) => state)).toEqual(Array(4).fill('unidentified'));
    expect(await manage('add_merchant', { ...GRAB, categories: ['Own'] })).toMatchObject({ transactions: { changed: 2, auto: 2 } });
    await refused('update_merchant', { name: 'Grab', categories: ['Food'] }, { code: 'not_found', details: { field: 'categories', value: 'Food' } });
    owner = ALICE;
    expect(await rows({ merchants: ['Grab'] })).toMatchObject([{ state: 'suggested' }, { state: 'suggested' }]);
  });

  it('checks every argument first, also before the setup', async () => {
    const bad: Array<[string, string, Args]> = [
      ['name', 'add_merchant', { ...GRAB, name: undefined }], ['name', 'add_merchant', { ...GRAB, name: ' ' }],
      ['patterns', 'add_merchant', { ...GRAB, patterns: undefined }], ['patterns', 'add_merchant', { ...GRAB, patterns: [] }],
      ['patterns', 'add_merchant', { ...GRAB, patterns: 'grab*' }], ['patterns', 'add_merchant', { ...GRAB, patterns: ['grab', ' * *'] }],
      ['patterns', 'add_merchant', { ...GRAB, patterns: ['x'.repeat(201)] }],
      ['patterns', 'update_merchant', { name: 'Grab', patterns: Array.from({ length: 101 }, (_, index) => `p${index}`) }],
      ['categories', 'add_merchant', { ...GRAB, categories: [] }], ['categories', 'add_merchant', { ...GRAB, categories: [5] }],
      ['categories', 'update_merchant', { name: 'Grab', categories: ['Food', 'Uncategorised'] }],
      ['action', 'update_merchant', { name: 'Grab' }], ['action', 'add', {}], ['new_name', 'add_merchant', { ...GRAB, new_name: 'x' }],
      ['name', 'list_merchants', { name: 'Grab' }], ['patterns', 'delete_merchant', { name: 'Grab', patterns: ['x'] }],
      ['idempotency_key', 'list_merchants', { idempotency_key: 'k' }], ['category', 'add_merchant', { ...GRAB, category: 'Food' }],
      ['expected_revision', 'delete_merchant', { name: 'Grab', expected_revision: 0 }],
    ];
    for (const subject of [ALICE, 'u-nobody']) {
      owner = subject;
      for (const [field, action, args] of bad) await refused(action, args, { code: 'invalid_argument', details: { field } });
    }
    for (const [action, args] of [
      ['add_merchant', GRAB], ['list_merchants', {}], ['update_merchant', { name: 'a', new_name: 'b' }], ['delete_merchant', { name: 'a' }],
    ] as const) await refused(action, args, { code: 'setup_required' });
  });
});
