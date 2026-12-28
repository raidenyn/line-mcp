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
import { LedgerStore, RATE_RETRY_MS } from '../ledger/ledger-store';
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

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'acknowledge-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  rate = null;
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
    // An open list shows the marked duplicate only when asked for it, and neither number counts it.
    const [open] = await pages({ state: 'open' });
    const [marked] = await pages({ state: 'open', marked_duplicate: true });
    expect([open, marked].map(({ transactions }) => transactions.map(({ merchant_code: shop }) => shop)))
      .toEqual([['market', 'hotel', 'kiosk'], ['misc']]);
    expect(await classify({ acknowledge: tokens([open, marked]) })).toMatchObject({ checked: 2, open: 2, open_on_pages: 1 });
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

  /** A link over the first auto row, by SQL: its account, its day and the facts it was decided on. */
  function linked(shop: string): void {
    const account = store.addAccount(ALICE, { source_id: CHAT, name: 'Bank', identifier: null }, {}).account.id;
    database().prepare('UPDATE ledger_transactions SET direct_account = ?, purchase_date = date WHERE id = ?').run(account, ids[shop]);
    database().prepare(`
      INSERT INTO ledger_decided_evidence (transaction_id, owner, account, amount, currency, direction, date, day_from, day_to)
      SELECT id, owner, ?, amount, currency, direction, date, date, date FROM ledger_transactions WHERE id = ?
    `).run(account, ids[shop]);
  }

  it('refuses a page whose linked row has changed evidence since, although it shows the same day', async () => {
    linked('cafe_1');
    const [first, second, third] = await pages();
    rewrite('cafe_1', '2026-06-05', '2026-06-04');
    await call('ledger_status');
    expect((await rows()).cafe_1).toMatchObject({ date: '2026-06-05', evidence_changed: true });
    await refused({ acknowledge: tokens([first, second, third]) }, {
      code: 'conflict', details: { field: 'acknowledge', stale_tokens: [{ field: 'acknowledge[0]', ack_token: first.ack_token }] },
    });
  });

  async function adjust(shop: string, operation: 'hide' | 'restore'): Promise<void> {
    const revision = database().prepare('SELECT revision FROM ledger_transactions WHERE id = ?').pluck().get(ids[shop]) as number;
    const answer = await call('adjust_transactions', {
      adjustments: [{ transaction_id: ids[shop], expected_revision: revision, operation, reason: 'r', evidence: 'e' }],
      idempotency_key: `${operation}-${shop}-${revision}`,
    });
    expect(answer.error).toBeUndefined();
  }

  /** The pages of the review with a hidden auto row that its changed message brought back. */
  async function withHidden(): Promise<{ shown: Body[]; place: number }> {
    await adjust('cafe_1', 'hide');
    rewrite('cafe_1', '2026-06-05', '2026-06-04');
    await call('ledger_status');
    const shown = await pages();
    const place = shown.findIndex((page) => page.transactions.some(({ id }) => id === ids.cafe_1));
    expect(shown[place].transactions.find(({ id }) => id === ids.cafe_1)).toMatchObject({ hidden: true, state: 'auto' });
    return { shown, place };
  }

  it('checks a hidden auto row of an acknowledged page', async () => {
    const { shown } = await withHidden();
    expect((await classify({ acknowledge: tokens(shown) })).error).toBeUndefined();
    expect((await list({ transaction_ids: [ids.cafe_1] })).transactions[0]).toMatchObject({ state: 'checked', hidden: true });
  });

  it.each<[string, () => Promise<{ shown: Body[]; place: number }>]>([
    ['its hidden row is restored', async () => {
      const found = await withHidden();
      await adjust('cafe_1', 'restore');
      return found;
    }],
    ['an auto row of it is hidden', async () => {
      const shown = await pages();
      await adjust('cafe_1', 'hide');
      return { shown, place: shown.findIndex((page) => page.transactions.some(({ id }) => id === ids.cafe_1)) };
    }],
  ])('refuses a page after %s', async (_cause, read) => {
    const { shown, place } = await read();
    await refused({ acknowledge: tokens(shown) }, {
      code: 'conflict',
      details: { field: 'acknowledge', stale_tokens: [{ field: `acknowledge[${place}]`, ack_token: shown[place].ack_token }] },
    });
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
