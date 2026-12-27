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
const classify = (answers: unknown, keys: Args = {}): Promise<Body> => call('classify_transactions', { answers, ...keys });
const rows = async (filter: Args = {}): Promise<Row[]> => (await call('list_transactions', { filter })).transactions;
const shops = async (filter: Args): Promise<string[]> => (await rows(filter)).map((row) => row.merchant_code);
const row = async (shop: string): Promise<Row> => (await rows()).find((entry) => entry.merchant_code === shop)!;
const addTag = (name: string): Promise<Body> => call('manage_categories', { action: 'add_tag', name });
const addCategory = (name: string): Promise<Body> => call('manage_categories', { action: 'add_category', name });

/** Everything an answer may change, over all owners. */
const written = (): unknown[] => [
  database().prepare('SELECT * FROM ledger_transactions ORDER BY id').all(),
  database().prepare('SELECT * FROM ledger_classification_trace ORDER BY id').all(),
  database().prepare('SELECT owner, revision, classification_revision FROM ledger_owners ORDER BY owner').all(),
  database().prepare('SELECT * FROM ledger_changes ORDER BY id').all(),
  database().prepare('SELECT * FROM ledger_transaction_tags ORDER BY transaction_id, tag_id').all(),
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

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'classify-transactions-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
  // These tests do not test the time limit, so load must not reach it.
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
      for (const name of ['duplicate_of', 'filter']) {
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
      duplicates: {
        type: 'array',
        items: {
          required: ['transaction_id', 'duplicate_of'],
          properties: { transaction_id: { type: 'string' }, duplicate_of: { type: ['string', 'null'] } },
        },
      },
      corrections: {
        type: 'array',
        items: { properties: { correction_id: { type: 'string' }, decision: { type: 'string', enum: ['accept', 'reject'] } } },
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

describe('classify_transactions tags', () => {
  const tag = (tags: unknown, rest: Args = {}): Promise<Body> => call('classify_transactions', { tags, ...rest });
  const tagsOf = async (filter: Args = {}): Promise<Record<string, unknown>> =>
    Object.fromEntries((await rows(filter)).map((entry) => [entry.merchant_code, entry.tags]));
  const refusedTags = async (tags: unknown, error: Args, rest: Args = {}): Promise<void> => {
    const before = written();
    expect((await tag(tags, rest)).error, JSON.stringify(tags)).toMatchObject(error);
    expect(written(), JSON.stringify(tags)).toEqual(before);
  };

  beforeEach(async () => {
    for (const name of ['Trip', 'AI']) await addTag(name);
  });

  it('tags exactly what the list returns for a filter, over all its pages, and a second call changes nothing', async () => {
    const add = database().prepare(`
      INSERT INTO ledger_transactions (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount)
      VALUES (?, ?, ?, ?, 1, ?, ?, 'out', ?, 'unidentified', 100)`);
    const source = database().prepare('SELECT id FROM ledger_sources WHERE owner = ?').pluck();
    for (const subject of [ALICE, BOB]) {
      for (let index = 0; index < 900; index += 1) {
        add.run(
          `${subject}-${index}`, subject, source.get(subject), 100 + index, index * 100, index % 2 ? 'THB' : 'JPY',
          index % 3 ? '2026-05-20' : '2026-04-20',
        );
      }
    }
    const listed = async (filter: Args): Promise<string[]> => {
      const found: string[] = [];
      let cursor: unknown;
      do {
        const page = await call('list_transactions', { filter, limit: 50, ...(cursor ? { cursor } : {}) });
        found.push(...page.transactions.map(({ id }) => id));
        cursor = page.next_cursor;
      } while (cursor);
      return found.sort();
    };
    const filter = { period: 'previous_month', currency: 'JPY', amount_min: '50' };
    const expected = await listed(filter);
    expect(expected.length).toBeGreaterThan(200);
    fetches = 0;
    const entries = [{ add: ['trip'], filter }];
    expect(await tag(entries)).toEqual({
      checked: 0, changed: 0, open: 904, tags: [{ matched: expected.length, changed: expected.length }], classification_revision: 2,
    });
    expect(fetches).toBe(0);
    expect(await listed({ tags: ['Trip'] })).toEqual(expected);

    const before = written();
    expect(await tag(entries)).toMatchObject({ tags: [{ matched: expected.length, changed: 0 }], classification_revision: 2 });
    expect(written()).toEqual(before);
    owner = BOB;
    await addTag('Trip');
    expect(await listed({ tags: ['Trip'] })).toEqual([]);
  });

  it('puts several tags on transactions of every state and takes them off, and changes nothing else', async () => {
    await addCategory('Travel');
    await call('manage_merchants', { action: 'add_merchant', name: 'Lunch', patterns: ['lunch'], categories: ['Food'] });
    await call('manage_merchants', { action: 'add_merchant', name: 'Shoes', patterns: ['shoes'], categories: ['Food', 'Travel'] });
    await classify([{ transaction_id: ids.taxi, category: 'Travel', refunded: true }]);
    const before = await rows();
    expect(before.map(({ state }) => state)).toEqual(['auto', 'unidentified', 'suggested', 'checked']);
    const stored = written();
    const all = Object.values(ids);

    // The order of a row is the order in which the owner added the tags.
    expect(await tag([{ add: ['ai', 'TRIP', 'Ai'], transaction_ids: all }])).toMatchObject({
      checked: 0, changed: 0, open: 3, tags: [{ matched: 4, changed: 4 }], classification_revision: 3,
    });
    expect(await rows()).toEqual(before.map((entry) => ({ ...entry, tags: ['Trip', 'AI'] })));
    expect(await tag([{ remove: ['Trip'], transaction_ids: [ids.lunch, ids.taxi] }, { remove: ['trip'], transaction_ids: [ids.lunch] }]))
      .toMatchObject({ tags: [{ matched: 2, changed: 2 }, { matched: 1, changed: 0 }], classification_revision: 4 });
    expect(await tagsOf()).toEqual({ lunch: ['AI'], 'card-bill': ['Trip', 'AI'], shoes: ['Trip', 'AI'], taxi: ['AI'] });
    await tag([{ remove: ['Trip', 'AI'], filter: {} }]);
    expect(await rows()).toEqual(before);
    // Transactions, trace, settings and change log: only the classification revision rose.
    const after = written();
    expect([after[0], after[1], after[3], after[4]]).toEqual([stored[0], stored[1], stored[3], []]);
  });

  it('matches the filters on the state before the call and applies the entries in their order', async () => {
    await tag([{ add: ['Trip'], transaction_ids: [ids.lunch] }]);
    expect(await tag([
      { add: ['AI'], remove: ['Trip'], filter: { tags: ['Trip'] } },
      { add: ['Trip'], filter: { needs_review: true } },
      { remove: ['Trip'], filter: { tags: ['AI'] } },
      { remove: ['AI'], filter: { tags: ['Trip'] } },
    ], { answers: [{ transaction_id: ids.taxi, category: 'Food' }] })).toEqual({
      checked: 1, changed: 0, open: 3, classification_revision: 3,
      tags: [{ matched: 1, changed: 1 }, { matched: 4, changed: 4 }, { matched: 0, changed: 0 }, { matched: 1, changed: 1 }],
    });
    // The answered taxi needed review before the call.
    expect(await tagsOf()).toEqual({ lunch: ['Trip'], 'card-bill': ['Trip'], shoes: ['Trip'], taxi: ['Trip'] });
    // Each entry counts what it changed, also when a later one takes it back.
    const lunch = { transaction_ids: [ids.lunch] };
    expect(await tag([{ add: ['AI'], ...lunch }, { remove: ['AI'], ...lunch }])).toMatchObject({
      tags: [{ matched: 1, changed: 1 }, { matched: 1, changed: 1 }], classification_revision: 4,
    });
    expect((await row('lunch')).tags).toEqual(['Trip']);
    // An entry counts only the transactions it changed.
    await tag([{ add: ['AI'], ...lunch }]);
    expect(await tag([{ add: ['AI'], transaction_ids: [ids.lunch, ids.shoes, ids.taxi] }]))
      .toMatchObject({ checked: 0, changed: 0, tags: [{ matched: 3, changed: 2 }] });
    // A row keeps the order of the tags of the owner, not that in which they were put on.
    await tag([{ remove: ['Trip'], ...lunch }]);
    await tag([{ add: ['Trip'], ...lunch }]);
    expect((await row('lunch')).tags).toEqual(['Trip', 'AI']);
  });

  it('stores nothing of a call with answers when one entry of tags is bad', async () => {
    owner = BOB;
    const [bobs] = await rows();
    await addTag('Secret');
    owner = ALICE;
    const answers = [{ transaction_id: ids.lunch, category: 'Food' }];
    const good = { add: ['Trip'], transaction_ids: [ids.lunch] };
    for (const value of ['Secret', 'Nothing']) {
      await refusedTags([good, { add: ['AI', value], transaction_ids: [ids.taxi] }], {
        code: 'not_found', message: 'No such tag.', details: { field: 'tags[1].add', value },
      }, { answers });
      await refusedTags([good, { remove: [value], filter: {} }], { code: 'not_found', details: { field: 'tags[1].remove', value } }, { answers });
      await refusedTags([good, { add: ['AI'], filter: { tags: [value] } }], {
        code: 'not_found', details: { field: 'tags[1].filter.tags', value },
      }, { answers });
    }
    for (const id of [bobs.id, 'nope']) {
      await refusedTags([good, { add: ['AI'], transaction_ids: [ids.taxi, id] }], { code: 'not_found', details: { transaction_id: id } }, { answers });
    }
    const taxi = { transaction_ids: [ids.taxi] };
    for (const [entry, field] of [
      [{ add: ['AI'], ...taxi, filter: {} }, 'tags[1]'],
      [{ add: ['AI'] }, 'tags[1]'],
      [taxi, 'tags[1]'],
      ['Trip', 'tags[1]'],
      [{ add: [], ...taxi }, 'tags[1].add'],
      [{ add: 'AI', ...taxi }, 'tags[1].add'],
      [{ add: ['AI', ' '], ...taxi }, 'tags[1].add'],
      [{ add: ['AI'], remove: ['Trip', 'ai'], ...taxi }, 'tags[1].remove'],
      [{ add: ['AI'], transaction_ids: [] }, 'tags[1].transaction_ids'],
      [{ add: ['AI'], transaction_ids: [ids.taxi, ` ${ids.taxi}`] }, 'tags[1].transaction_ids'],
      [{ add: ['AI'], filter: null }, 'tags[1].filter'],
      [{ add: ['AI'], filter: { period: 'someday' } }, 'tags[1].filter.period'],
      [{ add: ['AI'], filter: { shop: 'x' } }, 'tags[1].filter.shop'],
      [{ add: ['AI'], period: 'today' }, 'tags[1].period'],
    ] as const) {
      await refusedTags([good, entry], { code: 'invalid_argument', details: { field } }, { answers });
    }
    // And a bad answer stores no tag.
    await refusedTags([good], { code: 'not_found' }, { answers: [{ transaction_id: 'nope', category: 'Food' }] });
    expect(await tag([good], { answers })).toMatchObject({ checked: 1, tags: [{ matched: 1, changed: 1 }] });
  });

  it('checks the arguments before the setup', async () => {
    owner = 'u-fresh';
    for (const tags of [[], {}, null, 'Trip']) await refusedTags(tags, { code: 'invalid_argument', details: { field: 'tags' } });
    await refusedTags(undefined, { code: 'invalid_argument', details: { field: 'answers' } });
    await refusedTags([{ add: ['Trip'], filter: {} }], { code: 'setup_required' });
  });

  it('refuses more tags on a transaction than it can carry, counted after the whole call', async () => {
    const many = Array.from({ length: 21 }, (_value, index) => `t${index}`);
    for (const name of many) await addTag(name);
    const taxi = { transaction_ids: [ids.taxi] };
    await refusedTags([{ add: many, filter: {} }], { code: 'conflict', details: { field: 'tags', limit: 20, transactions: 4 } });
    await tag([{ add: many.slice(1), ...taxi }]);
    await refusedTags([{ add: ['t0'], ...taxi }], { code: 'conflict', details: { transactions: 1 } });
    await tag([{ add: ['t0'], ...taxi }, { remove: ['t20'], ...taxi }]);
    expect((await row('taxi')).tags).toEqual(many.slice(0, 20));
  });

  it('applies a repeated call once and compares the classification revision', async () => {
    const entries = [{ add: ['Trip'], transaction_ids: [ids.lunch] }];
    const keys = { idempotency_key: 'k1', expected_revision: 1 };
    const first = await tag(entries, keys);
    expect(first).toMatchObject({ classification_revision: 2 });
    await tag([{ remove: ['Trip'], transaction_ids: [ids.lunch] }]);
    const before = written();
    expect(await tag(entries, keys)).toEqual(first);
    expect(written()).toEqual(before);
    await refusedTags(entries, { code: 'conflict', details: { current_revision: 3 } }, { expected_revision: 2 });
  });

  it('filters by any of the named tags, shows a new name, and keeps a tag that is in use', async () => {
    await tag([{ add: ['Trip'], transaction_ids: [ids.lunch, ids.taxi] }, { add: ['AI'], transaction_ids: [ids.taxi, ids.shoes] }]);
    expect(await shops({ tags: ['trip'] })).toEqual(['lunch', 'taxi']);
    expect(await shops({ tags: ['Trip', 'AI'] })).toEqual(['lunch', 'shoes', 'taxi']);
    expect(await shops({ tags: ['Trip', 'AI'], amount_min: '400' })).toEqual(['taxi']);
    const first = await call('list_transactions', { filter: { tags: ['Trip', 'AI'] }, limit: 1 });
    const second = await call('list_transactions', { filter: { tags: ['ai', 'TRIP'] }, cursor: first.next_cursor });
    expect(second.transactions.map(({ merchant_code: shop }) => shop)).toEqual(['shoes', 'taxi']);

    await call('manage_categories', { action: 'rename_tag', name: 'Trip', new_name: 'Japan' });
    expect(await tagsOf({ tags: ['japan'] })).toEqual({ lunch: ['Japan'], taxi: ['Japan', 'AI'] });
    expect((await call('list_transactions', {})).classification_revision).toBe(first.classification_revision);
    expect(await call('manage_categories', { action: 'delete_tag', name: 'Japan' }))
      .toMatchObject({ error: { code: 'conflict', details: { uses: { transactions: 2 } } } });
    await tag([{ remove: ['Japan'], filter: { tags: ['Japan'] } }]);
    expect(await call('manage_categories', { action: 'delete_tag', name: 'Japan' })).toEqual({ deleted: 'Japan' });

    owner = BOB;
    expect((await call('list_transactions', { filter: { tags: ['Own'] } })).error).toMatchObject({ code: 'not_found' });
    await addTag('Own');
    expect(await shops({ tags: ['Own'] })).toEqual([]);
    for (const value of ['AI', 'Nothing']) {
      expect((await call('list_transactions', { filter: { tags: ['Own', value] } })).error)
        .toMatchObject({ code: 'not_found', details: { field: 'filter.tags', value } });
    }
  });

  it('shows the shape of an entry in tools/list', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'classify_transactions')!;
    expect(tool.inputSchema.properties).toMatchObject({
      tags: { type: 'array', items: { properties: {
        add: { type: 'array' }, remove: { type: 'array' }, transaction_ids: { type: 'array' },
        filter: { type: 'object', properties: { period: { type: 'string' }, tags: { type: 'array' } } },
      } } },
    });
  });
});
