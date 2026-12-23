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
const classify = (answers: unknown, keys: Args = {}): Promise<Body> => call('classify_transactions', { answers, ...keys });
const rows = async (filter: Args = {}): Promise<Row[]> => (await call('list_transactions', { filter })).transactions;
const shops = async (filter: Args): Promise<string[]> => (await rows(filter)).map((row) => row.merchant_code);
const row = async (shop: string): Promise<Row> => (await rows()).find((entry) => entry.merchant_code === shop)!;
const addCategory = (name: string): Promise<Body> => call('manage_categories', { action: 'add_category', name });

/** Everything an answer may change, over all owners. */
const written = (): unknown[] => [
  database().prepare('SELECT * FROM ledger_transactions ORDER BY id').all(),
  database().prepare('SELECT * FROM ledger_classification_trace ORDER BY id').all(),
  database().prepare('SELECT owner, revision, classification_revision FROM ledger_owners ORDER BY owner').all(),
  database().prepare('SELECT * FROM ledger_changes ORDER BY id').all(),
];
const trace = (shop: string): unknown[] => database().prepare(`
  SELECT set_by, at, state, merchant, category, reversal, refunded, duplicate_of
  FROM ledger_classification_trace WHERE transaction_id = ? ORDER BY id
`).all(ids[shop]);
/** What the ingest wrote: these shops have no merchant. */
const INGESTED = {
  set_by: 'auto', at: NOW, state: 'unidentified', merchant: null, category: null, reversal: 0, refunded: 0, duplicate_of: null,
};
const entry = (category: string | null, refunded: 0 | 1, at = NOW): unknown =>
  ({ set_by: 'owner', at, state: 'checked', merchant: null, category, reversal: 0, refunded, duplicate_of: null });

async function refused(answers: unknown, error: Args, keys: Args = {}): Promise<void> {
  const before = written();
  expect((await classify(answers, keys)).error, JSON.stringify(answers)).toMatchObject(error);
  expect(written(), JSON.stringify(answers)).toEqual(before);
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'classify-transactions-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  store = new LedgerStore(':memory:', { now: () => now });
  // These tests do not test the time limit, so load must not reach it.
  regex = new RegexExecutor({ timeoutMs: 1000 });
  const templates = new TemplateStore(join(root, 'templates'));
  const messages: SourceMessage[] = ['lunch', 'card-bill', 'shoes', 'taxi'].map((shop, index) => (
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
  await addCategory('Food');
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

describe('classify_transactions answers', () => {
  it('checks a category, an internal transfer and a refund in one call, and leaves the last two out of the totals', async () => {
    const before = await rows();
    expect((await call('list_transactions')).classification_revision).toBe(1);
    fetches = 0;
    expect(await classify([
      { transaction_id: ids.lunch, category: 'food' },
      { transaction_id: ids['card-bill'], category: 'Internal Transfer' },
      { transaction_id: ids.shoes, refunded: true },
    ])).toEqual({ checked: 3, changed: 0, open: 1, classification_revision: 2 });
    expect(fetches).toBe(0);

    const checked = { state: 'checked', needs_review: false };
    expect(await rows()).toEqual([
      { ...before[0], ...checked, category: 'Food', refunded: false, counts_in_totals: true },
      { ...before[1], ...checked, category: 'internal transfer', refunded: false, counts_in_totals: false },
      { ...before[2], ...checked, category: null, refunded: true, counts_in_totals: false },
      { ...before[3], state: 'unidentified', needs_review: true, category: null, refunded: false, counts_in_totals: true },
    ]);
    expect(await shops({ needs_review: true })).toEqual(['taxi']);
    expect(await shops({ state: 'open' })).toEqual(['taxi']);
    expect(await shops({ counts_in_totals: false })).toEqual(['card-bill', 'shoes']);
    expect(await shops({ counts_in_totals: true })).toEqual(['lunch', 'taxi']);
    expect((await call('list_transactions', { limit: 1 })).classification_revision).toBe(2);
    expect(await call('ledger_status')).toMatchObject({ sources: [{ transactions: { open: 1, needs_review: 1 } }] });
    expect([trace('lunch'), trace('card-bill'), trace('shoes'), trace('taxi')])
      .toEqual([
        [INGESTED, entry('Food', 0)], [INGESTED, entry('internal transfer', 0)], [INGESTED, entry(null, 1)], [INGESTED],
      ]);
    // An answer is no change of the facts: the change log keeps its one entry.
    expect((await call('list_transactions', { include_changes: true })).transactions.map(({ changes }) => (changes as Args[]).length))
      .toEqual([1, 1, 1, 1]);
  });

  it('takes a category together with the refunded mark, and a category that is used cannot be deleted', async () => {
    expect(await classify([{ transaction_id: ids.shoes, category: 'Food', refunded: true }])).toMatchObject({ checked: 1, open: 3 });
    expect(await row('shoes')).toMatchObject({ state: 'checked', category: 'Food', refunded: true, counts_in_totals: false });
    expect(await call('manage_categories', { action: 'delete_category', name: 'Food' }))
      .toMatchObject({ error: { code: 'conflict', details: { uses: { transactions: 1 } } } });
  });

  it('takes more answers than any list argument of the other tools', async () => {
    const add = database().prepare(`
      INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount)
      VALUES (?, ?, 1, ?, 1, 100, 'THB', 'out', '2026-06-05', 'unidentified', 100)`);
    const many = Array.from({ length: 1000 }, (_value, index) => `t-${index}`);
    many.forEach((id, index) => add.run(id, ALICE, 100 + index));
    expect(await classify(many.map((id) => ({ transaction_id: id, category: 'Food' }))))
      .toEqual({ checked: 1000, changed: 0, open: 4, classification_revision: 2 });
  });

  it('does not count a marked duplicate as open', async () => {
    database().prepare('UPDATE ledger_transactions SET duplicate_of = ? WHERE id = ?').run(ids.lunch, ids.taxi);
    expect(await classify([{ transaction_id: ids.lunch, category: 'Food' }])).toMatchObject({ checked: 1, open: 2 });
  });
});

describe('classify_transactions refusals', () => {
  it('stores nothing of a call with one bad entry', async () => {
    const good = { transaction_id: ids.lunch, category: 'Food' };
    owner = BOB;
    const [bobs] = await rows();
    await addCategory('Travel');
    owner = ALICE;
    // What Bob has is answered like what nobody has.
    for (const id of [bobs.id, 'nope']) {
      await refused([good, { transaction_id: id, category: 'Food' }], { code: 'not_found', details: { transaction_id: id } });
    }
    for (const category of ['Travel', 'Nothing']) {
      await refused([good, { transaction_id: ids.taxi, category }], {
        code: 'not_found', message: 'No such category.', details: { field: 'answers[1].category', value: category },
      });
    }
    for (const [answer, field] of [
      [{ transaction_id: ids.lunch, refunded: true }, 'answers[1].transaction_id'],
      [{ transaction_id: ` ${ids.lunch} `, refunded: true }, 'answers[1].transaction_id'],
      [{ transaction_id: ids.taxi }, 'answers[1]'],
      [{ transaction_id: ids.taxi, refunded: false }, 'answers[1].category'],
      [{ transaction_id: ids.taxi, category: 'Uncategorised' }, 'answers[1].category'],
      [{ transaction_id: ids.taxi, category: null }, 'answers[1].category'],
      [{ transaction_id: ids.taxi, category: ' ' }, 'answers[1].category'],
      [{ transaction_id: ids.taxi, refunded: 'yes' }, 'answers[1].refunded'],
      [{ transaction_id: ids.taxi, category: 'Food', tags: ['x'] }, 'answers[1].tags'],
      [{ category: 'Food' }, 'answers[1].transaction_id'],
      ['nope', 'answers[1]'],
    ] as const) {
      await refused([good, answer], { code: 'invalid_argument', details: { field } });
    }
    expect(await classify([good])).toMatchObject({ checked: 1 });
  });

  it('refuses a missing list, an empty one and arguments it does not have, also before setup', async () => {
    const good = [{ transaction_id: ids.lunch, category: 'Food' }];
    for (const subject of [ALICE, 'u-fresh']) {
      owner = subject;
      for (const answers of [undefined, [], {}, null]) await refused(answers, { code: 'invalid_argument', details: { field: 'answers' } });
      for (const name of ['tags', 'acknowledge', 'corrections', 'duplicates', 'filter']) {
        await refused(good, { code: 'invalid_argument', details: { field: name } }, { [name]: [] });
      }
      await refused(good, { code: 'invalid_argument', details: { field: 'expected_revision' } }, { expected_revision: '1' });
      await refused(good, { code: 'invalid_argument', details: { field: 'idempotency_key' } }, { idempotency_key: '' });
    }
    await refused(good, { code: 'setup_required' });
  });

  it('shows the shape of an answer in tools/list', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'classify_transactions')!;
    expect(tool.inputSchema.properties).toMatchObject({
      answers: {
        type: 'array',
        items: { properties: { transaction_id: { type: 'string' }, category: { type: 'string' }, refunded: { type: 'boolean' } } },
      },
      idempotency_key: { type: 'string' },
      expected_revision: { type: 'integer' },
    });
  });
});

describe('classify_transactions on a checked transaction', () => {
  beforeEach(async () => {
    await addCategory('Travel');
    await classify([
      { transaction_id: ids.lunch, category: 'Food' },
      { transaction_id: ids.taxi, category: 'Food' },
      { transaction_id: ids.shoes, refunded: true },
    ]);
    now += 1000;
  });

  it('changes one answer per call, beside new ones and repeated ones', async () => {
    const lunch = { transaction_id: ids.lunch, category: 'Travel' };
    await refused([lunch, { transaction_id: ids.taxi, refunded: true }], {
      code: 'invalid_argument', details: { field: 'answers', transaction_ids: [ids.lunch, ids.taxi] },
    });
    expect(await classify([
      lunch, { transaction_id: ids.taxi, category: 'FOOD', refunded: false }, { transaction_id: ids['card-bill'], category: 'internal transfer' },
    ])).toEqual({ checked: 1, changed: 1, open: 0, classification_revision: 3 });
    expect(await row('lunch')).toMatchObject({ state: 'checked', category: 'Travel', refunded: false });
    expect(trace('lunch')).toEqual([INGESTED, entry('Food', 0), entry('Travel', 0, now)]);
    expect(trace('taxi')).toEqual([INGESTED, entry('Food', 0)]);
  });

  it('writes nothing when every answer is the stored one', async () => {
    const before = written();
    expect(await classify([{ transaction_id: ids.lunch, category: 'food' }, { transaction_id: ids.shoes, refunded: true }]))
      .toEqual({ checked: 0, changed: 0, open: 1, classification_revision: 2 });
    expect(written()).toEqual(before);
  });

  it('takes the refunded mark off only when a category is left', async () => {
    await refused([{ transaction_id: ids.shoes, refunded: false }], { code: 'invalid_argument', details: { field: 'answers[0].category' } });
    expect(await classify([{ transaction_id: ids.shoes, refunded: false, category: 'Travel' }])).toMatchObject({ checked: 0, changed: 1 });
    expect(await row('shoes')).toMatchObject({ state: 'checked', category: 'Travel', refunded: false, counts_in_totals: true });
    // Each half of an answer is kept while the other changes.
    expect(await classify([{ transaction_id: ids.shoes, refunded: true }])).toMatchObject({ changed: 1 });
    expect(await classify([{ transaction_id: ids.shoes, category: 'Food' }])).toMatchObject({ changed: 1 });
    expect(await row('shoes')).toMatchObject({ category: 'Food', refunded: true });
    expect(await classify([{ transaction_id: ids.shoes, refunded: false }])).toMatchObject({ changed: 1 });
    expect(trace('shoes')).toEqual([
      INGESTED, entry(null, 1), entry('Travel', 0, now), entry('Travel', 1, now), entry('Food', 1, now), entry('Food', 0, now),
    ]);
  });
});

describe('classify_transactions on a reversal', () => {
  const mark = (...marked: string[]): void => {
    for (const shop of marked) database().prepare('UPDATE ledger_transactions SET reversal = 1 WHERE id = ?').run(ids[shop]);
  };
  const reversed = (category: string | null, refunded: 0 | 1, at = NOW): unknown => ({ ...(entry(category, refunded, at) as Args), reversal: 1 });

  it('checks an open one by its id alone, and refuses that for any other transaction', async () => {
    mark('shoes', 'taxi');
    await refused([{ transaction_id: ids.shoes }, { transaction_id: ids.lunch }], { code: 'invalid_argument', details: { field: 'answers[1]' } });
    expect(await classify([{ transaction_id: ids.shoes }, { transaction_id: ids.taxi, category: 'Food' }]))
      .toEqual({ checked: 2, changed: 0, open: 2, classification_revision: 2 });
    expect(await row('shoes')).toMatchObject({
      state: 'checked', reversal: true, category: null, refunded: false, needs_review: false, counts_in_totals: false,
    });
    expect(await row('taxi')).toMatchObject({ state: 'checked', reversal: true, category: 'Food', counts_in_totals: false });
    expect([trace('shoes'), trace('taxi')]).toEqual([[INGESTED, reversed(null, 0)], [INGESTED, reversed('Food', 0)]]);
  });

  it('keeps the category of its merchant when it is answered by its id alone', async () => {
    mark('lunch');
    await call('manage_merchants', { action: 'add_merchant', name: 'Lunch', patterns: ['lunch'], categories: ['Food'] });
    expect(await classify([{ transaction_id: ids.lunch }])).toMatchObject({ checked: 1 });
    expect(await row('lunch')).toMatchObject({ state: 'checked', merchant: 'Lunch', category: 'Food', reversal: true });
  });

  it('changes nothing when a checked one is named by its id alone, and refuses that for a checked one without the mark', async () => {
    mark('shoes');
    await classify([{ transaction_id: ids.shoes }, { transaction_id: ids.lunch, category: 'Food' }]);
    const before = written();
    expect(await classify([{ transaction_id: ids.shoes }])).toEqual({ checked: 0, changed: 0, open: 2, classification_revision: 2 });
    expect(written()).toEqual(before);
    await refused([{ transaction_id: ids.lunch }], { code: 'invalid_argument', details: { field: 'answers[0]' } });
  });

  it('checks an open one with refunded: false alone, and leaves both marks as they are', async () => {
    mark('shoes');
    expect(await classify([{ transaction_id: ids.shoes, refunded: false }])).toMatchObject({ checked: 1, changed: 0 });
    expect(await row('shoes')).toMatchObject({ state: 'checked', category: null, refunded: false, reversal: true });
  });

  it('lets the refunded mark go without a category, because the reversal mark stays as the answer', async () => {
    mark('shoes');
    await classify([{ transaction_id: ids.shoes, refunded: true }]);
    expect(await classify([{ transaction_id: ids.shoes, refunded: false }])).toMatchObject({ changed: 1 });
    expect(await row('shoes')).toMatchObject({ state: 'checked', category: null, refunded: false, reversal: true, counts_in_totals: false });
  });

  it('answers an id alone that this owner does not have with not_found', async () => {
    owner = BOB;
    const [bobs] = await rows();
    owner = ALICE;
    for (const id of [bobs.id, 'nope']) await refused([{ transaction_id: id }], { code: 'not_found', details: { transaction_id: id } });
  });
});

describe('classify_transactions write keys', () => {
  it('applies a repeated call once, also after a later change', async () => {
    const answers = [{ transaction_id: ids.lunch, category: 'Food' }];
    const keys = { idempotency_key: 'k1', expected_revision: 1 };
    const first = await classify(answers, keys);
    expect(first).toEqual({ checked: 1, changed: 0, open: 3, classification_revision: 2 });
    await classify([{ transaction_id: ids.lunch, category: 'internal transfer' }]);
    const before = written();
    expect(await classify(answers, keys)).toEqual(first);
    expect(written()).toEqual(before);
    await refused([{ transaction_id: ids.taxi, category: 'Food' }], { code: 'conflict' }, keys);
  });

  it('refuses a stale expected_revision, which is one per owner', async () => {
    await classify([{ transaction_id: ids.lunch, category: 'Food' }], { expected_revision: 1 });
    await refused([{ transaction_id: ids.taxi, category: 'Food' }], { code: 'conflict', details: { current_revision: 2 } }, { expected_revision: 1 });
    owner = BOB;
    const listed = await call('list_transactions');
    expect(listed.classification_revision).toBe(1);
    expect(listed.transactions.map(({ state }) => state)).toEqual(Array(4).fill('unidentified'));
    expect(await classify([{ transaction_id: listed.transactions[0].id, refunded: true }], { expected_revision: 1 }))
      .toEqual({ checked: 1, changed: 0, open: 3, classification_revision: 2 });
  });
});
