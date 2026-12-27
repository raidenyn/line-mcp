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
  correction: { id: string } | null;
}
interface Body extends Args {
  transactions: Row[];
  ack_token?: string;
  classification_revision: number;
  error?: { code: string; message: string; details?: Args };
}

const NOW = Date.parse('2026-06-05T16:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';
const CHAT = 'c-bank';
const REVIEW = { needs_review: true };
const SCHOOL = 'оплата школы Ники, разбили на два перевода: банк не пропускает больше 50 000 за раз';
const CASH = 'снятие нала';

let root: string;
let now: number;
let owner: string;
let fetches: number;
let messages: SourceMessage[];
/** The THB rate of each currency that the bank of the rates quotes. */
let quotes: Record<string, number>;
let store: LedgerStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
/** The transactions of Alice by their shop: one `auto`, one `suggested`, one without a rate, one `checked`. */
let ids: Record<string, string>;

const database = (): Database => (store as unknown as { db: Database }).db;

async function call(tool: string, args: Args = {}): Promise<Body> {
  const result = await client.callTool({ name: tool, arguments: args });
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent as Body;
}
const list = (args: Args = {}): Promise<Body> => call('list_transactions', args);
const classify = (args: Args): Promise<Body> => call('classify_transactions', args);
const rows = async (): Promise<Record<string, Row>> => Object.fromEntries((await list()).transactions.map((row) => [row.merchant_code, row]));
/** Entries of `comments` by the shop. */
const entries = (texts: Record<string, unknown>): Args[] => Object.entries(texts).map(([shop, text]) => ({ transaction_id: ids[shop], text }));
const comment = (texts: Record<string, unknown>, rest: Args = {}): Promise<Body> => classify({ comments: entries(texts), ...rest });
const comments = async (): Promise<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(await rows()).map(([shop, row]) => [shop, row.comment]));

const pay = (text: string): void => {
  messages.push({ id: `m${messages.length}`, createdAtMs: NOW - 1000 + messages.length, text: `PAY ${text}`, imported: false });
};
/** The bank's text of a message changes. */
const rewrite = (from: string, to: string): void => {
  messages = messages.map((message) => ({ ...message, text: message.text.replace(from, to) }));
};

/** Everything a call may change, over all owners. */
const written = (): unknown[] => [
  'ledger_transactions', 'ledger_classification_trace', 'ledger_owners', 'ledger_changes', 'ledger_transaction_tags',
].map((table) => database().prepare(`SELECT * FROM ${table}`).all());

async function refused(args: Args, error: Args): Promise<Body> {
  const before = written();
  const answer = await classify(args);
  expect(answer.error, JSON.stringify(args)).toMatchObject(error);
  expect(written(), JSON.stringify(args)).toEqual(before);
  return answer;
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'comments-'));
  now = NOW;
  owner = ALICE;
  fetches = 0;
  messages = [];
  quotes = {};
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
      rates: async (_date, currency) => quotes[currency] ?? null,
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
    owner = subject;
    for (const name of ['Food', 'Travel']) await call('manage_categories', { action: 'add_category', name });
    await call('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['cafe'], categories: ['Food'] });
    await call('manage_merchants', { action: 'add_merchant', name: 'Grab', patterns: ['grab'], categories: ['Food', 'Travel'] });
  }
  owner = ALICE;
  pay('100.00 THB 2026-06-05 cafe');
  pay('200.00 THB 2026-06-05 grab');
  pay('10.00 USD 2026-06-05 hotel');
  pay('50000.00 THB 2026-06-05 school');
  ids = Object.fromEntries(Object.entries(await rows()).map(([shop, { id }]) => [shop, id]));
  await classify({ answers: [{ transaction_id: ids.school, category: 'Food' }] });
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

describe('classify_transactions comments', () => {
  it('keeps a comment on a row of every state as it was written, and changes nothing else', async () => {
    const shown = await list({ include_summary: true, include_changes: true });
    expect(shown.transactions.map(({ state, comment: text }) => [state, text])).toEqual(
      ['auto', 'suggested', 'unidentified', 'checked'].map((state) => [state, null]),
    );
    const [transactions, ...others] = written() as Args[][];
    fetches = 0;
    const texts = { cafe: ' первая строка\n  вторая «строка» 🏠 \n', grab: CASH, hotel: 'it\'s "50%" \\ <b>', school: SCHOOL };
    expect(await comment(texts)).toEqual({ checked: 0, changed: 0, open: 3, comments: { set: 4, removed: 0 }, classification_revision: 3 });
    expect(fetches).toBe(0);

    const kept: Record<string, string> = { ...texts, cafe: 'первая строка\n  вторая «строка» 🏠' };
    const after = await list({ include_summary: true, include_changes: true });
    expect(after).toEqual({
      ...shown, classification_revision: 3,
      transactions: shown.transactions.map((row) => ({ ...row, comment: kept[row.merchant_code] })),
    });
    const [stored, trace, owners, ...rest] = written() as Args[][];
    expect(stored).toEqual(transactions.map((row) => ({ ...row, comment: kept[row.merchant_code as string] })));
    expect([trace, ...rest]).toEqual([others[0], ...others.slice(2)]);
    expect(owners).toEqual((others[1]).map((row) => (row.owner === ALICE ? { ...row, classification_revision: 3 } : row)));
  });

  it('replaces and removes a comment, and counts only what changed', async () => {
    await comment({ cafe: CASH, grab: SCHOOL });
    expect(await comment({ cafe: 'возврат страховки', grab: ` ${SCHOOL}\n`, hotel: '' }))
      .toMatchObject({ comments: { set: 1, removed: 0 }, classification_revision: 4 });
    expect(await comments()).toEqual({ cafe: 'возврат страховки', grab: SCHOOL, hotel: null, school: null });
    const before = written();
    expect(await comment({ cafe: 'возврат страховки', hotel: ' \n' })).toMatchObject({ comments: { set: 0, removed: 0 }, classification_revision: 4 });
    expect(written()).toEqual(before);
    expect(await comment({ cafe: '  ', hotel: CASH })).toMatchObject({ comments: { set: 1, removed: 1 }, classification_revision: 5 });
    expect(await comments()).toEqual({ cafe: null, grab: SCHOOL, hotel: CASH, school: null });
    expect(await classify({ answers: [{ transaction_id: ids.hotel, category: 'Travel' }] })).not.toHaveProperty('comments');
  });

  it('takes a comment beside every other list, and an acknowledged page stays valid', async () => {
    const page = await list({ filter: REVIEW });
    // Written after the page was read, and again in the call of its token.
    await comment({ cafe: CASH });
    expect(await comment({ cafe: SCHOOL, grab: CASH }, {
      acknowledge: [page.ack_token], answers: [{ transaction_id: ids.grab, category: 'Travel' }],
      duplicates: [{ transaction_id: ids.hotel, duplicate_of: ids.grab }],
    })).toMatchObject({ checked: 2, open: 0, comments: { set: 2, removed: 0 }, duplicates: { marked: 1 } });
    expect(await rows()).toMatchObject({ cafe: { state: 'checked', comment: SCHOOL }, grab: { state: 'checked', category: 'Travel', comment: CASH } });
  });

  it('applies a repeated call once, keeps no text with the key, and compares the classification revision', async () => {
    const keys = { idempotency_key: 'k1', expected_revision: 2 };
    const first = await comment({ cafe: CASH }, keys);
    await comment({ cafe: '' });
    expect(await comment({ cafe: CASH }, keys)).toEqual(first);
    expect((await comments()).cafe).toBeNull();
    expect(JSON.stringify(database().prepare('SELECT * FROM ledger_idempotency').all())).not.toContain(CASH);
    await refused({ comments: entries({ cafe: SCHOOL }), idempotency_key: 'k1' }, { code: 'conflict' });
    await refused({ comments: entries({ cafe: SCHOOL }), expected_revision: 2 }, { code: 'conflict', details: { current_revision: 4 } });
  });
});

describe('classify_transactions comments refusals', () => {
  const answers = (): Args[] => [{ transaction_id: ids.grab, category: 'Travel' }];

  it('stores nothing of a call with one bad entry, and does not repeat a text', async () => {
    const good = entries({ cafe: CASH })[0];
    for (const [entry, field] of [
      ['text', 'comments[1]'],
      [null, 'comments[1]'],
      [{ text: SCHOOL }, 'comments[1].transaction_id'],
      [{ transaction_id: ids.grab }, 'comments[1].text'],
      [{ transaction_id: ids.grab, text: null }, 'comments[1].text'],
      [{ transaction_id: ids.grab, text: 7 }, 'comments[1].text'],
      [{ transaction_id: ids.grab, text: 'half \ud83c' }, 'comments[1].text'],
      [{ transaction_id: ids.grab, text: SCHOOL, comment: SCHOOL }, 'comments[1].comment'],
      [{ transaction_id: ` ${ids.cafe}`, text: SCHOOL }, 'comments[1].transaction_id'],
    ] as const) {
      const { error } = await refused({ comments: [good, entry], answers: answers() }, { code: 'invalid_argument', details: { field } });
      expect(JSON.stringify(error)).not.toContain(SCHOOL);
    }
    for (const list of [[], {}, null, 'x']) await refused({ comments: list }, { code: 'invalid_argument', details: { field: 'comments' } });
  });

  it('takes 500 characters without outer white space and refuses 501, uncut', async () => {
    const full = 'ж'.repeat(500);
    expect(await comment({ cafe: `\n ${full} ` })).toMatchObject({ comments: { set: 1 } });
    expect((await comments()).cafe).toBe(full);
    const { error } = await refused({ comments: entries({ cafe: `${full}ж` }) }, { code: 'invalid_argument', details: { field: 'comments[0].text' } });
    expect(error!.message).toContain('500');
    expect(error!.message).not.toContain('ж');
    // Counted as the other limits of the ledger: an emoji has two units.
    expect(await comment({ cafe: '🏠'.repeat(250) })).toMatchObject({ comments: { set: 1 } });
    await refused({ comments: entries({ cafe: `${'🏠'.repeat(250)}a` }) }, { code: 'invalid_argument', details: { field: 'comments[0].text' } });
  });

  it('answers a transaction of another owner like one that nobody has', async () => {
    owner = BOB;
    const [bobs] = (await list()).transactions;
    owner = ALICE;
    for (const id of [bobs.id, 'nope']) {
      await refused({ comments: [...entries({ cafe: CASH }), { transaction_id: id, text: SCHOOL }], answers: answers() }, {
        code: 'not_found', details: { transaction_id: id },
      });
    }
    // A bad entry of another list stores no comment.
    await refused({ comments: entries({ cafe: CASH }), answers: [{ transaction_id: 'nope', category: 'Food' }] }, { code: 'not_found' });
    await comment({ cafe: CASH });
    owner = BOB;
    expect((await list()).transactions.map((row) => row.comment)).toEqual([null, null, null, null]);
  });

  it('checks the arguments before the setup', async () => {
    owner = 'u-fresh';
    await refused({ comments: [] }, { code: 'invalid_argument', details: { field: 'comments' } });
    await refused({}, { code: 'invalid_argument', details: { field: 'answers' } });
    await refused({ comments: [{ transaction_id: 'x', text: 'x' }] }, { code: 'setup_required' });
  });

  it('shows the shape of an entry in tools/list', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'classify_transactions')!;
    expect(tool.inputSchema.properties).toMatchObject({
      comments: { type: 'array', items: { required: ['transaction_id', 'text'], properties: { transaction_id: { type: 'string' }, text: { type: 'string' } } } },
    });
  });
});

describe('has_comment', () => {
  const shops = async (filter: Args): Promise<string[]> => (await list({ filter })).transactions.map((row) => row.merchant_code);

  it('finds the rows with and without a comment, also for tags and on the state before the call', async () => {
    await comment({ cafe: CASH, school: SCHOOL });
    expect(await shops({ has_comment: true })).toEqual(['cafe', 'school']);
    expect(await shops({ has_comment: false })).toEqual(['grab', 'hotel']);
    expect(await shops({ has_comment: true, state: 'checked' })).toEqual(['school']);
    expect((await list({ filter: { has_comment: 'yes' } })).error).toMatchObject({ code: 'invalid_argument', details: { field: 'filter.has_comment' } });

    await call('manage_categories', { action: 'add_tag', name: 'Told' });
    expect(await comment({ grab: CASH, cafe: '' }, { tags: [{ add: ['Told'], filter: { has_comment: true } }] }))
      .toMatchObject({ comments: { set: 1, removed: 1 }, tags: [{ matched: 2, changed: 2 }], classification_revision: 4 });
    expect(await shops({ tags: ['Told'] })).toEqual(['cafe', 'school']);
    expect(await shops({ has_comment: true })).toEqual(['grab', 'school']);
  });

  it('makes the token of a page stale only when the page was listed with it', async () => {
    const page = await list({ filter: { ...REVIEW, has_comment: false } });
    await comment({ cafe: CASH });
    await refused({ acknowledge: [page.ack_token] }, { code: 'conflict', details: { stale_tokens: [{ field: 'acknowledge[0]' }] } });
    const again = await list({ filter: { ...REVIEW, has_comment: true } });
    expect(await comment({ cafe: '' }, { acknowledge: [again.ack_token] })).toMatchObject({ checked: 1, comments: { removed: 1 } });
  });
});

describe('a comment and its row', () => {
  it('stays when the facts, the rate, the merchant or a mark of the row change', async () => {
    const texts = { cafe: 'обед', grab: 'такси', hotel: 'отель', school: SCHOOL };
    await comment(texts);
    // An open row takes the new amount, a checked one gets a proposal.
    rewrite('200.00', '250.00');
    rewrite('50000.00', '49000.00');
    quotes = { USD: 35 };
    now += 3_600_000;
    const changed = await rows();
    expect(changed).toMatchObject({ grab: { amount: '250.00' }, hotel: { base_amount: '350.00' }, school: { amount: '50000.00' } });
    expect(await comments()).toEqual(texts);
    await classify({ corrections: [{ correction_id: changed.school.correction!.id, decision: 'accept' }] });
    await call('manage_merchants', { action: 'update_merchant', name: 'Cafe', categories: ['Food', 'Travel'] });
    expect(await rows()).toMatchObject({ school: { amount: '49000.00' }, cafe: { state: 'suggested' } });
    expect(await comments()).toEqual(texts);

    await classify({ duplicates: [{ transaction_id: ids.cafe, duplicate_of: ids.grab }] });
    expect((await list({ transaction_ids: [ids.cafe, ids.grab] })).transactions.map((row) => row.comment)).toEqual(['обед', 'такси']);
    await comment({ cafe: 'та же поездка' });
    await classify({ duplicates: [{ transaction_id: ids.cafe, duplicate_of: null }] });
    expect(await comments()).toEqual({ ...texts, cafe: 'та же поездка' });
  });
});
