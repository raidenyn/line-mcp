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
/** The first rows of these shops, marked duplicates included. */
const named = async (...found: string[]): Promise<Row[]> => (await list({ transaction_ids: found.map((shop) => ids[shop]) })).transactions;
const shops = async (filter: Args): Promise<string[]> => (await list({ filter, limit: 200 })).transactions.map((row) => row.merchant_code);
/** Marks each shop as a duplicate of another one, or unmarks it, as `duplicates` takes it. */
const marks = (wanted: Record<string, string | null>): Args[] => Object.entries(wanted)
  .map(([shop, of]) => ({ transaction_id: ids[shop], duplicate_of: of === null ? null : ids[of] }));
const mark = (wanted: Record<string, string | null>, args: Args = {}): Promise<Body> => classify({ duplicates: marks(wanted), ...args });

/** Every page of a list, three rows each. */
async function pages(filter: Args = REVIEW, limit = 3): Promise<Body[]> {
  const found = [await list({ filter, limit })];
  // An error has no cursor, so the loop ends with it.
  while (found[found.length - 1].next_cursor) {
    found.push(await list({ filter, limit, cursor: found[found.length - 1].next_cursor }));
  }
  return found;
}
const tokens = (shown: readonly Body[]): string[] => shown.map(({ ack_token: token }) => token!);

function pay(text: string): void {
  messages.push({ id: `m${messages.length}`, createdAtMs: NOW - 1000 + messages.length, text: `PAY ${text}`, imported: false });
}

/** Everything a call may change, over all owners. */
const written = (): unknown[] => [
  'ledger_transactions', 'ledger_classification_trace', 'ledger_owners', 'ledger_changes', 'ledger_transaction_tags',
].map((table) => database().prepare(`SELECT * FROM ${table}`).all());
const trace = (shop: string): unknown[] => database().prepare(`
  SELECT set_by, at, state, category, refunded, duplicate_of FROM ledger_classification_trace WHERE transaction_id = ? ORDER BY id
`).all(ids[shop]);

async function refused(args: Args, error: Args): Promise<void> {
  const before = written();
  expect((await classify(args)).error, JSON.stringify(args)).toMatchObject(error);
  expect(written(), JSON.stringify(args)).toEqual(before);
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'duplicates-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  messages = [];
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
  rmSync(root, { recursive: true, force: true });
});

describe('classify_transactions duplicates', () => {
  it.each([['auto', 'cafe_1'], ['unidentified', 'misc'], ['checked', 'grab']])('hides an %s row, and brings it back as it was', async (state, shop) => {
    await classify({ answers: [{ transaction_id: ids.grab, category: 'Food' }] });
    const before = await rows();
    const summary = async (): Promise<unknown> => (await list({ include_summary: true })).summary;
    const [figures, reviewed] = [await summary(), await shops(REVIEW)];
    expect(before[shop]).toMatchObject({ state, needs_review: state !== 'checked', counts_in_totals: true, duplicate_of: null });
    now += 1000;
    fetches = 0;
    const open = state === 'checked' ? 6 : 5;
    expect(await mark({ [shop]: 'kiosk' })).toEqual({
      checked: 0, changed: 0, open, duplicates: { marked: 1, unmarked: 0 }, classification_revision: 3,
    });
    expect(fetches).toBe(0);

    const { [shop]: row, ...others } = before;
    expect(await rows()).toEqual(others);
    expect(await shops(REVIEW)).toEqual(reviewed.filter((name) => name !== shop));
    for (const filter of [{ counts_in_totals: false }, { state }, { needs_review: false }, { changed_since: '2026-06-01' }, { marked_duplicate: false }]) {
      expect(await shops(filter), JSON.stringify(filter)).not.toContain(shop);
    }
    const marked = { ...row, needs_review: false, counts_in_totals: false, duplicate_of: ids.kiosk };
    expect((await list({ filter: { marked_duplicate: true } })).transactions).toEqual([marked]);
    expect(await named(shop)).toEqual([marked]);
    expect(await summary()).not.toEqual(figures);
    expect((await list({ transaction_ids: [ids[shop]], include_changes: true })).transactions[0].changes).toMatchObject([{ kind: 'new' }]);

    expect(await mark({ [shop]: null })).toMatchObject({ checked: 0, open: 6, duplicates: { marked: 0, unmarked: 1 } });
    expect(await rows()).toEqual(before);
    expect(await summary()).toEqual(figures);
    expect(await shops(REVIEW)).toEqual(reviewed);
    const kept = { set_by: 'owner', at: now, state, category: row.category, refunded: 0 };
    expect(trace(shop).slice(-2)).toEqual([{ ...kept, duplicate_of: ids.kiosk }, { ...kept, duplicate_of: null }]);
  });

  it('settles a flagged pair, whose flag stays', async () => {
    const copy = (id: string, imported: boolean): SourceMessage => ({ id, createdAtMs: NOW - 60_000, text: 'PAY 9.00 THB 2026-06-05 coffee', imported });
    messages.push(copy('export-a', true), copy('export-b', true));
    await list();
    messages.splice(-2, 2, copy('export-b', true), copy('f1', false));
    const flagged = (await list({ filter: REVIEW })).transactions.filter(({ merchant_code: shop }) => shop === 'coffee');
    expect(flagged).toHaveLength(3);
    const [kept, ...copies] = flagged.map(({ id }) => id);
    await classify({ duplicates: copies.map((id) => ({ transaction_id: id, duplicate_of: kept })) });
    expect((await list()).transactions.filter(({ merchant_code: shop }) => shop === 'coffee')).toEqual([flagged[0]]);
    expect(flagged[0].possible_duplicates).toEqual(copies);
  });

  it('changes nothing for an entry that repeats what is stored, and points a marked row elsewhere', async () => {
    await mark({ misc: 'cafe_1' });
    const before = written();
    expect(await mark({ misc: 'cafe_1', kiosk: null })).toMatchObject({ duplicates: { marked: 0, unmarked: 0 }, classification_revision: 2 });
    expect(written()).toEqual(before);
    expect(await mark({ misc: 'cafe_2' })).toMatchObject({ duplicates: { marked: 1, unmarked: 0 }, classification_revision: 3 });
    expect(await named('misc')).toMatchObject([{ duplicate_of: ids.cafe_2 }]);
  });

  it('applies a repeated call once with a key, and compares the classification revision', async () => {
    await refused({ duplicates: marks({ misc: 'cafe_1' }), expected_revision: 2 }, { code: 'conflict', details: { current_revision: 1 } });
    const first = await mark({ misc: 'cafe_1' }, { idempotency_key: 'k1' });
    await mark({ misc: null });
    expect(await mark({ misc: 'cafe_1' }, { idempotency_key: 'k1' })).toEqual(first);
    expect(await named('misc')).toMatchObject([{ duplicate_of: null }]);
  });

  it('stores an answer and a mark of one row together, with one entry in the trace', async () => {
    expect(await mark({ grab: 'misc' }, { answers: [{ transaction_id: ids.grab, category: 'Travel', refunded: true }] }))
      .toMatchObject({ checked: 1, open: 6, duplicates: { marked: 1, unmarked: 0 } });
    expect(await named('grab')).toMatchObject([{ state: 'checked', category: 'Travel', refunded: true, duplicate_of: ids.misc }]);
    expect(trace('grab').slice(1)).toEqual([
      { set_by: 'owner', at: now, state: 'checked', category: 'Travel', refunded: 1, duplicate_of: ids.misc },
    ]);
  });
});

describe('classify_transactions duplicates refusals', () => {
  const conflict = (details: Args): Args => ({ code: 'conflict', details: { field: 'duplicates', marked: [], pointed_to: [], ...details } });

  it('refuses a mark on itself and a malformed list', async () => {
    const good = marks({ misc: 'cafe_1' })[0];
    for (const [entry, field] of [
      [{ transaction_id: ids.grab, duplicate_of: ids.grab }, 'duplicates[1].duplicate_of'],
      [{ transaction_id: ids.grab, duplicate_of: ` ${ids.grab} ` }, 'duplicates[1].duplicate_of'],
      [{ transaction_id: ids.grab }, 'duplicates[1].duplicate_of'],
      [{ transaction_id: ids.grab, duplicate_of: '' }, 'duplicates[1].duplicate_of'],
      [{ duplicate_of: ids.grab }, 'duplicates[1].transaction_id'],
      [{ transaction_id: ids.misc, duplicate_of: null }, 'duplicates[1].transaction_id'],
      [{ transaction_id: ids.grab, duplicate_of: null, reason: 'x' }, 'duplicates[1].reason'],
      [ids.grab, 'duplicates[1]'],
    ] as const) await refused({ duplicates: [good, entry] }, { code: 'invalid_argument', details: { field } });
    for (const none of [[], {}, null, ids.grab]) {
      await refused({ duplicates: none, answers: [{ transaction_id: ids.grab, category: 'Food' }] }, {
        code: 'invalid_argument', details: { field: 'duplicates' },
      });
    }
    owner = 'u-fresh';
    await refused({ duplicates: [good] }, { code: 'setup_required' });
  });

  it('answers a transaction of another owner like one that nobody has, on both sides', async () => {
    const alices = ids;
    owner = BOB;
    const bobs = (await rows()).misc.id;
    owner = ALICE;
    for (const id of [bobs, 'nope']) {
      for (const entry of [
        { transaction_id: id, duplicate_of: alices.misc }, { transaction_id: id, duplicate_of: null }, { transaction_id: alices.misc, duplicate_of: id },
      ]) {
        await refused({ duplicates: [...marks({ grab: 'kiosk' }), entry], answers: [{ transaction_id: ids.cafe_1, category: 'Food' }] }, {
          code: 'not_found', details: { transaction_id: id },
        });
      }
    }
  });

  it('refuses a duplicate of a marked transaction, stored or marked by the call', async () => {
    await mark({ misc: 'cafe_1' });
    await refused({ duplicates: marks({ kiosk: 'grab', cafe_2: 'misc' }) }, conflict({
      marked: [{ field: 'duplicates[1].duplicate_of', transaction_id: ids.misc, duplicate_of: ids.cafe_1 }],
    }));
    await refused({ duplicates: marks({ kiosk: 'grab', grab: 'hotel' }) }, conflict({
      marked: [{ field: 'duplicates[0].duplicate_of', transaction_id: ids.grab, duplicate_of: ids.hotel }],
    }));
    // Two that name each other.
    await refused({ duplicates: marks({ kiosk: 'grab', grab: 'kiosk' }) }, conflict({
      marked: [
        { field: 'duplicates[0].duplicate_of', transaction_id: ids.grab, duplicate_of: ids.kiosk },
        { field: 'duplicates[1].duplicate_of', transaction_id: ids.kiosk, duplicate_of: ids.grab },
      ],
    }));
  });

  it('refuses a mark on a transaction that others point to, and accepts it once they point elsewhere, also in the same call', async () => {
    await mark({ misc: 'cafe_1', kiosk: 'cafe_1' });
    const wanted = marks({ cafe_1: 'cafe_2' });
    await refused({ duplicates: wanted }, conflict({
      pointed_to: [{ field: 'duplicates[0].transaction_id', transaction_id: ids.cafe_1, duplicates: [ids.misc, ids.kiosk] }],
    }));
    await mark({ misc: 'cafe_2' });
    await refused({ duplicates: wanted }, conflict({
      pointed_to: [{ field: 'duplicates[0].transaction_id', transaction_id: ids.cafe_1, duplicates: [ids.kiosk] }],
    }));
    // The entries are judged together, whatever their order.
    expect(await mark({ cafe_1: 'cafe_2', kiosk: null })).toMatchObject({ duplicates: { marked: 1, unmarked: 1 } });
    expect(await named('cafe_1', 'misc', 'kiosk', 'cafe_2')).toMatchObject([
      { duplicate_of: ids.cafe_2 }, { duplicate_of: ids.cafe_2 }, { duplicate_of: null }, { duplicate_of: null },
    ]);
    // The other one stays instead: one call turns the group around.
    expect(await mark({ cafe_1: null, misc: 'cafe_1', cafe_2: 'cafe_1' })).toMatchObject({ duplicates: { marked: 2, unmarked: 1 } });
    expect(await shops({ marked_duplicate: true })).toEqual(['misc', 'cafe_2']);
  });
});

describe('the message of a marked duplicate', () => {
  const change = (shop: string, column: string, value: unknown): void => {
    database().prepare(`UPDATE ledger_transactions SET ${column} = ? WHERE id = ?`).run(value, ids[shop]);
  };
  const remembered = (): unknown[] => database().prepare('SELECT * FROM ledger_message_evidence').all();
  const copy = async (): Promise<Row> => (await named('cafe_1'))[0];

  it.each<[string, unknown]>([
    ['amount', 1], ['currency', 'USD'], ['direction', 'in'], ['date', '2026-06-04'], ['account_identifier', 'x9999'],
  ])('is reported when its %s changes, and no longer once the mark is taken off', async (column, value) => {
    await mark({ cafe_1: 'kiosk' });
    expect(await copy()).toMatchObject({ evidence_changed: false, needs_review: false });

    change('cafe_1', column, value);
    expect(await copy()).toMatchObject({ evidence_changed: true, needs_review: true, duplicate_of: ids.kiosk });
    expect(await shops(REVIEW)).toContain('cafe_1');

    await mark({ cafe_1: null });
    expect(await copy()).toMatchObject({ evidence_changed: false });
    expect(remembered()).toEqual([]);
  });

  it('stays reported when the same mark is sent again, and is taken anew by a mark that points elsewhere', async () => {
    await mark({ cafe_1: 'kiosk' });
    change('cafe_1', 'amount', 1);
    expect(await mark({ cafe_1: 'kiosk' })).toMatchObject({ duplicates: { marked: 0, unmarked: 0 } });
    expect(await copy()).toMatchObject({ evidence_changed: true });

    await mark({ cafe_1: 'misc' });
    expect(await copy()).toMatchObject({ evidence_changed: false, duplicate_of: ids.misc });
  });

  it('is remembered for no payment that was added by hand', async () => {
    const account = (await call('manage_accounts', { action: 'add_account', provider: 'line', source_id: CHAT, name: 'Bank' })).account as Args;
    const added = await call('add_transactions', {
      transactions: [{ account_id: account.id, date: '2026-06-05', description: 'Lunch', direction: 'out', amount: '100.00', currency: 'THB' }],
      idempotency_key: 'add',
    }) as unknown as { transactions: Row[] };
    ids.lunch = added.transactions[0].id;
    await mark({ lunch: 'kiosk' });
    expect(remembered()).toEqual([]);
  });

  it('is what it says after the correction that the same call accepts', async () => {
    database().prepare("UPDATE ledger_transactions SET state = 'checked' WHERE id = ?").run(ids.cafe_1);
    database().prepare(`
      INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, account_identifier, merchant_code)
      SELECT 'p-1', owner, id, 1, 1, currency, direction, date, account_identifier, merchant_code FROM ledger_transactions WHERE id = ?
    `).run(ids.cafe_1);

    await classify({ corrections: [{ correction_id: 'p-1', decision: 'accept' }], duplicates: marks({ cafe_1: 'kiosk' }) });

    expect(await copy()).toMatchObject({ amount: '0.01', evidence_changed: false, duplicate_of: ids.kiosk });
  });
});

describe('duplicates beside the other lists', () => {
  it('makes the token of a page with the marked row stale', async () => {
    const [first, second] = await pages();
    await mark({ cafe_1: 'cafe_2' });
    await refused({ acknowledge: tokens([second, first]) }, {
      code: 'conflict', details: { stale_tokens: [{ field: 'acknowledge[1]', ack_token: first.ack_token }] },
    });
    // A page of marked rows shows what they point to, so its token holds that too.
    const [marked] = await pages({ state: 'open', marked_duplicate: true });
    await mark({ cafe_1: 'misc' });
    await refused({ acknowledge: tokens([marked]) }, { code: 'conflict', details: { stale_tokens: [{ field: 'acknowledge[0]' }] } });
  });

  it('leaves a row open that is marked in the call of its token', async () => {
    const [first, second] = await pages();
    expect(await mark({ market: 'cafe_1' }, { acknowledge: tokens([first, second]) })).toEqual({
      checked: 2, changed: 0, open: 4, open_on_pages: 3, duplicates: { marked: 1, unmarked: 0 }, classification_revision: 2,
    });
    expect(await named('cafe_1', 'market', 'hotel')).toMatchObject([
      { state: 'checked' }, { state: 'auto', needs_review: false, duplicate_of: ids.cafe_1 }, { state: 'checked' },
    ]);
    await mark({ market: null });
    expect(await named('market')).toMatchObject([{ state: 'auto', needs_review: true }]);
    // An entry that repeats the mark says the same about the row.
    await mark({ cafe_2: 'cafe_1' });
    const marked = await pages({ state: 'open', marked_duplicate: true });
    expect(await mark({ cafe_2: 'cafe_1' }, { acknowledge: tokens(marked) })).toMatchObject({ checked: 0 });
  });

  it('matches the filters of tags before the marks, and tags and sums up what the list shows', async () => {
    await call('manage_categories', { action: 'add_tag', name: 'Trip' });
    expect(await mark({ misc: 'grab' }, { tags: [{ add: ['Trip'], filter: {} }] })).toMatchObject({ tags: [{ matched: 7, changed: 7 }] });
    await classify({ tags: [{ remove: ['Trip'], filter: { marked_duplicate: true } }], answers: [{ transaction_id: ids.hotel, category: 'Food' }] });
    await mark({ hotel: 'market' });
    for (const [index, filter] of [
      {}, { marked_duplicate: true }, { marked_duplicate: false }, { state: 'open' }, { state: 'open', marked_duplicate: true }, REVIEW,
      { needs_review: false }, { needs_review: false, marked_duplicate: true }, { counts_in_totals: false },
      { counts_in_totals: false, marked_duplicate: true }, { counts_in_totals: true, marked_duplicate: true }, { tags: ['Trip'] },
    ].entries()) {
      const { transactions, summary } = await list({ filter, include_summary: true });
      const { total, left_out: left } = summary as { total: { count: number }; left_out: Array<{ count: number }> };
      expect(total.count + left.reduce((sum, { count }) => sum + count, 0), JSON.stringify(filter)).toBe(transactions.length);
      const name = `T${index}`;
      await call('manage_categories', { action: 'add_tag', name });
      expect(await classify({ tags: [{ add: [name], filter }] })).toMatchObject({ tags: [{ matched: transactions.length }] });
      const tagged = [...await shops({ tags: [name] }), ...await shops({ tags: [name], marked_duplicate: true })];
      expect(tagged.sort(), JSON.stringify(filter)).toEqual(transactions.map(({ merchant_code: shop }) => shop).sort());
    }
    expect(await shops({ marked_duplicate: true })).toEqual(['misc', 'hotel']);
  });

  it('takes a tag off the marked duplicates too, as a refused deletion of the tag says', async () => {
    await call('manage_categories', { action: 'add_tag', name: 'Trip' });
    await classify({ tags: [{ add: ['Trip'], transaction_ids: [ids.misc, ids.grab] }] });
    await mark({ misc: 'grab' });
    await classify({ tags: [{ remove: ['Trip'], filter: { tags: ['Trip'] } }] });
    const refused = await call('manage_categories', { action: 'delete_tag', name: 'Trip' });
    expect(refused.error).toMatchObject({ code: 'conflict', details: { uses: { transactions: 1 } } });
    expect(refused.error?.action).toContain('"marked_duplicate": true');
    await classify({ tags: [{ remove: ['Trip'], filter: { tags: ['Trip'], marked_duplicate: true } }] });
    expect(await call('manage_categories', { action: 'delete_tag', name: 'Trip' })).toEqual({ deleted: 'Trip' });
  });

  it('keeps each count of ledger_status equal to its list', async () => {
    const compare = async (): Promise<unknown> => {
      const [{ transactions }] = (await call('ledger_status')).sources as Array<{ transactions: Record<string, number> }>;
      const sizes = await Promise.all([{ state: 'open' }, REVIEW, { ...REVIEW, state: 'checked' }].map(async (filter) => (await shops(filter)).length));
      expect(Object.values(transactions)).toEqual(sizes);
      return transactions;
    };
    pay('1.00 THB 2026-04-01 old_1');
    pay('1.00 THB 2026-04-01 old_2');
    ids = Object.fromEntries(Object.entries(await rows()).map(([shop, { id }]) => [shop, id]));
    expect(await compare()).toEqual({ open: 9, needs_review: 7, proposed_corrections: 0 });
    await mark({ old_2: 'old_1', misc: 'grab' });
    expect(await compare()).toEqual({ open: 7, needs_review: 6, proposed_corrections: 0 });
    await classify({ answers: [{ transaction_id: ids.misc, category: 'Food' }] });
    messages = messages.map((message) => ({ ...message, text: message.text.replace('300.00', '310.00') }));
    expect(await compare()).toEqual({ open: 7, needs_review: 7, proposed_corrections: 1 });
  });
});
