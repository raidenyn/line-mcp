// The four contracts of the expense ledger RFC in their complete M3 shape
// (openspec/archived/design/expense-ledger/rfc-expense-ledger.md, Contracts), and
// those that the tasks of a milestone share: the one call of classify_transactions (Classify request) and
// the figures of analyze_transactions (Analytics request, Analytics result, Rows behind a group).
// M4 builds on them: a later milestone adds to these lists and changes or removes nothing.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { LineNotAuthenticatedError, type LineReadResult, type Message } from '@raidenyn/line-client';
import { confirmWrite } from '../../../tests/support/confirm-write';
import { parseStatement } from './ledger/statements';
import { LedgerStore } from './ledger/ledger-store';
import { FINISHED_SCHEMA } from './ledger/schema-test-support';
import { LedgerRefresher } from './ledger/refresh';
import type { SourcePort } from './ledger/source-port';
import { createLineSourcePort } from './line-source-port';
import { PresetStore } from './preset-store';
import { RegexExecutor } from './regex-executor';
import { TemplateStore } from './template-store';
import { registerBankTools } from './tools';
import { toRow } from './tools/transaction-row';
import type { LedgerTransaction } from './ledger/ledger-store';

type Args = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

// Friday 2026-06-05, 23:00 in Bangkok.
const NOW = Date.parse('2026-06-05T16:00:00Z');
/** Inside the ten minutes that a later catch-up reads again. */
const SENT = NOW - 300_000;
const OWNER = 'u-owner';
const BANK = 'c-bank';
const OTHER = 'c-other';
const PAY = {
  name: 'pay',
  pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) (?<date>\\S+) (?<merchant>\\S+)(?: FROM (?<account>\\S+))?',
};
const BANK_REF = { provider: 'line', native_id: BANK, source_id: BANK } as const;

let root: string;
let store: LedgerStore;
let regex: RegexExecutor;
let templates: TemplateStore;
let port: SourcePort;
let server: McpServer;
let client: Client;
/** What LINE holds, what the cache holds, and the error LINE answers with instead. */
let line: Message[];
let cached: Message[];
let failure: Extract<LineReadResult, { ok: false }>['error'] | null;

const message = (id: string, chat: string, text: string, createdAtMs: number): Message => ({
  id, from: 'bank', to: chat, toType: 2, createdTime: String(createdAtMs), contentType: 0, hasContent: false, text,
});

/** A bank message that LINE serves from now on. */
function pay(chat: string, text: string): void {
  line.push(message(`m${line.length}`, chat, `PAY ${text}`, SENT + line.length));
}

const call = (name: string, args: Args = {}): Promise<CallToolResult> =>
  client.callTool({ name, arguments: args }) as Promise<CallToolResult>;

async function ok(name: string, args: Args = {}): Promise<Body> {
  const result = await call(name, args);
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent as Body;
}

const accounts = (args: Args): Promise<Body> => ok('manage_accounts', args);
const saveTemplates = (args: Args): Promise<Body> =>
  confirmWrite(async (input) => ({ structuredContent: await ok('manage_templates', input) }), args)
    .then((result) => result.structuredContent);

/** The ledger of `root` and a server with a client on it; also again, with the writes turned off. */
async function connect(options: { reconciliationWrites?: boolean } = {}): Promise<void> {
  store = new LedgerStore(join(root, 'bank.db'), { steps: FINISHED_SCHEMA, now: () => NOW, ...options });
  const readChat = (chat: string): Promise<Message[]> => failure
    ? Promise.reject(new LineNotAuthenticatedError('no session'))
    : Promise.resolve(line.filter((held) => held.to === chat));
  server = new McpServer({ name: 'test', version: '0.0.0' });
  const context = { principal: { subject: OWNER, scopes: [] }, request: {} } as unknown as RequestContext<Principal>;
  registerBankTools(server, context, {
    createMessageReader: () => Promise.resolve({ getMessages: readChat, getMessagesInRange: readChat }),
    refresher: new LedgerRefresher({ store, templates, regex, rates: () => Promise.resolve(2), openPort: () => port }),
    templates,
    presets: new PresetStore(join(root, 'presets')),
    regex,
    ledger: store,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

async function openLedger(): Promise<void> {
  root = mkdtempSync(join(tmpdir(), 'bank-contracts-'));
  line = [];
  cached = [];
  failure = null;
  templates = new TemplateStore(join(root, 'templates'));
  const presets = join(root, 'presets');
  mkdirSync(presets);
  for (const name of ['first', 'second']) {
    writeFileSync(join(presets, `${name}.json`), JSON.stringify({
      description: name, templates: [{ ...PAY, name, pattern: `${name} ${PAY.pattern}` }], currency_aliases: {},
    }));
  }
  port = createLineSourcePort({
    ownerMid: OWNER,
    cache: {
      getMessages: (_owner, chat, sinceMs = 0, untilMs = Infinity) => cached.filter((held) =>
        held.to === chat && Number(held.createdTime) >= sinceMs && Number(held.createdTime) <= untilMs),
      upsertMessages: (_owner, _chat, fetched) => {
        cached.push(...fetched.filter(({ id }) => !cached.some((held) => held.id === id)));
      },
    },
    openClient: () => Promise.resolve({
      getMessagesBetween: (chat, sinceMs, untilMs) => Promise.resolve(failure ? { ok: false, error: failure } : {
        ok: true,
        value: {
          messages: line.filter((held) => held.to === chat && Number(held.createdTime) >= sinceMs && Number(held.createdTime) <= untilMs),
          coverage: 'complete', oldestReachedMs: null,
        },
      }),
    }),
    now: () => NOW,
  });
  await connect();
}

async function closeLedger(): Promise<void> {
  await client.close();
  await server.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
}

/** A new ledger for each test of the `describe` that calls this. */
function newLedgerForEach(): void {
  beforeEach(openLedger);
  afterEach(closeLedger);
}

/** Two sources, their templates, and two transactions of the first one. */
async function setUp(): Promise<void> {
  for (const source of [BANK, OTHER]) {
    await accounts({
      action: 'add_source', provider: 'line', source_id: source, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      review_from: '2026-05-01',
    });
    await saveTemplates({ chatMid: source, action: 'upsert', template: PAY });
  }
  pay(BANK, '-100.00 THB 2026-06-01 lunch FROM x1');
  pay(BANK, '-20.50 USD 2026-06-02 book FROM x2');
}

describe('contract: Source port', () => {
  newLedgerForEach();

  const FETCHES = {
    catchUp: () => port.catchUp({ ...BANK_REF, last_caught_up_at: null }, null),
    fetchRange: () => port.fetchRange(BANK_REF, 0, NOW, null),
  };

  it('has the members catchUp, fetchRange and read', () => {
    expect(Object.keys(port).sort()).toEqual(['catchUp', 'fetchRange', 'read']);
  });

  it('returns messages from both fetches, and what is stored from read', async () => {
    pay(BANK, 'one');
    cached.push(message('export-1', BANK, 'imported', 5));
    const fetched = { id: 'm0', createdAtMs: SENT, text: 'PAY one', imported: false };
    expect(await FETCHES.catchUp()).toEqual({ ok: true, messages: [fetched], caughtUpAt: NOW });
    expect(await FETCHES.fetchRange()).toEqual({ ok: true, messages: [fetched], reachedStart: true });
    expect(port.read(BANK_REF, {})).toEqual([{ id: 'export-1', createdAtMs: 5, text: 'imported', imported: true }, fetched]);
  });

  it('keeps each member to its range', async () => {
    const hour = 3_600_000;
    line.push(message('old', BANK, 'old', NOW - 3 * hour), message('new', BANK, 'new', NOW - hour));
    const ids = (messages: Array<{ id: string }>): string[] => messages.map(({ id }) => id);
    const range = await port.fetchRange(BANK_REF, NOW - 4 * hour, NOW - 2 * hour, null);
    expect(range.ok && ids(range.messages)).toEqual(['old']);
    const later = await port.catchUp({ ...BANK_REF, last_caught_up_at: NOW - 2 * hour }, null);
    expect(later.ok && ids(later.messages)).toEqual(['new']);
    expect(ids(port.read(BANK_REF, {}))).toEqual(['old', 'new']);
    expect(ids(port.read(BANK_REF, { sinceMs: NOW - 2 * hour }))).toEqual(['new']);
    expect(ids(port.read(BANK_REF, { untilMs: NOW - 2 * hour }))).toEqual(['old']);
  });

  it.each(['session_expired', 'unavailable'] as const)('answers %s as a typed error of both fetches', async (kind) => {
    failure = { kind, message: 'no LINE' };
    for (const fetch of Object.values(FETCHES)) {
      expect(await fetch()).toEqual({ ok: false, error: { code: kind, message: 'no LINE' } });
    }
  });

  it('names a source by its provider, native_id and source_id, which no write changes', async () => {
    await setUp();
    const { source } = await accounts({
      action: 'update_source', provider: 'line', source_id: BANK, label: 'Bank', timezone: 'Asia/Tokyo', review_from: '2026-01-01',
    });
    expect(source).toMatchObject({ ...BANK_REF, label: 'Bank' });
  });
});

describe('contract: Tool envelope', () => {
  newLedgerForEach();

  const TOOLS: Record<string, Args> = {
    // Their arguments name stored records, so the test fills them in.
    add_transactions: {},
    adjust_transactions: {},
    analyze_transactions: { group_by: ['category'] },
    // Its arguments name a stored transaction, so the test fills them in.
    classify_transactions: {},
    ledger_health: {},
    ledger_status: {},
    list_transactions: {},
    manage_accounts: { action: 'get_settings' },
    manage_categories: { action: 'list_categories' },
    manage_merchants: { action: 'list_merchants' },
    manage_templates: { chatMid: BANK, action: 'list' },
    reconcile_transactions: { action: 'list' },
    sample_messages: { chatMid: BANK },
  };

  it('answers every bank tool with structured content, and an error with the typed form', async () => {
    await setUp();
    expect((await client.listTools()).tools.map(({ name }) => name).sort()).toEqual(Object.keys(TOOLS));
    const [{ id }] = (await ok('list_transactions')).transactions;
    TOOLS.classify_transactions = { answers: [{ transaction_id: id, refunded: true }] };
    const { account } = await accounts({ action: 'add_account', provider: 'standalone', name: 'Cash' });
    TOOLS.add_transactions = {
      transactions: [{ account_id: account.id, date: '2026-06-01', description: 'Lunch', direction: 'out', amount: '1.00', currency: 'THB' }],
      idempotency_key: 'add-1',
    };
    for (const [name, args] of Object.entries(TOOLS)) {
      if (name === 'adjust_transactions') {
        const [added] = (await ok('list_transactions')).transactions.slice(-1) as Body[];
        args.adjustments = [{ transaction_id: added.id, expected_revision: 1, operation: 'hide', reason: 'r', evidence: 'e' }];
        args.idempotency_key = 'adjust-1';
      }
      const good = await call(name, args);
      expect(good.isError, name).toBeFalsy();
      expect(good.content, name).toEqual([{ type: 'text', text: JSON.stringify(good.structuredContent) }]);
      const bad = await call(name, { ...args, cursor: 5 });
      expect(bad.isError, name).toBe(true);
      expect(bad.content, name).toEqual([{ type: 'text', text: JSON.stringify(bad.structuredContent) }]);
      expect(bad.structuredContent, name).toEqual({
        error: { code: 'invalid_argument', message: expect.any(String) as string, details: { field: 'cursor' } },
      });
    }
  });

  it('gives adjust_transactions the operations and fields of a settlement', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'adjust_transactions')!;
    const { adjustments } = tool.inputSchema.properties as Record<string, { items: { properties: Record<string, Body> } }>;
    const { properties } = adjustments.items;
    expect(properties.operation.enum).toEqual([
      'hide', 'restore', 'assign', 'revert', 'pair_refund', 'unpair_refund', 'set_settlement', 'unset_settlement', 'accept_evidence', 'correct',
    ]);
    expect(properties).toMatchObject({ link_id: { type: 'string' }, owner_confirmed: { type: 'boolean' }, adopt_original: { type: 'boolean' } });
    expect(Object.keys(properties)).not.toContain('billed_amount');
  });

  it('names the settlement wherever revert and has_override are described', async () => {
    const { tools } = await client.listTools();
    const adjust = tools.find(({ name }) => name === 'adjust_transactions')!;
    const { adjustments } = adjust.inputSchema.properties as Record<string, { items: { properties: Record<string, Body> } }>;
    expect(adjust.description).toMatch(/operation "revert" takes away [^.]*settlement/);
    expect(adjustments.items.properties.operation.description).toMatch(/"revert" takes away [^.]*settlement/);
    const list = tools.find(({ name }) => name === 'list_transactions')!;
    const { filter } = list.inputSchema.properties as Record<string, { properties: Record<string, Body> }>;
    expect(filter.properties.has_override.description).toContain('settlement');
  });

  it('uses each of the six codes', async () => {
    const error = async (name: string, args: Args = {}): Promise<Body> => ((await call(name, args)).structuredContent as Body).error;
    expect(await error('ledger_status')).toMatchObject({ code: 'setup_required', action: expect.stringContaining('add_source') as string });
    await setUp();
    const source = { provider: 'line', source_id: BANK };
    expect(await error('manage_accounts', { action: 'nothing' })).toMatchObject({ code: 'invalid_argument' });
    expect(await error('manage_accounts', { action: 'get_source', ...source, source_id: 'c-none' })).toMatchObject({ code: 'not_found' });
    expect(await error('manage_accounts', { action: 'add_source', ...source })).toMatchObject({ code: 'conflict' });
    failure = { kind: 'session_expired', message: 'no LINE' };
    expect(await error('sample_messages', { chatMid: BANK })).toMatchObject({ code: 'line_session_expired' });
    store.close();
    expect(await error('ledger_status')).toMatchObject({ code: 'internal_error' });
  });

  /** Every action of the five tools that have them, by what the contract asks of it. */
  const ACTIONS = {
    manage_accounts: {
      reads: ['get_source', 'get_settings', 'request_range'],
      lists: ['list_sources', 'list_accounts', 'list_cards'],
      writes: ['add_source', 'update_source', 'update_settings', 'add_account', 'update_account', 'add_card', 'update_card'],
    },
    manage_categories: {
      reads: [],
      lists: ['list_categories', 'list_tags'],
      writes: ['add_category', 'rename_category', 'delete_category', 'add_tag', 'rename_tag', 'delete_tag'],
    },
    manage_merchants: {
      reads: [],
      lists: ['list_merchants'],
      writes: ['add_merchant', 'update_merchant', 'delete_merchant'],
    },
    manage_templates: {
      reads: [],
      lists: ['list', 'list_aliases', 'list_presets'],
      writes: ['upsert', 'deactivate', 'reactivate', 'delete', 'upsert_alias', 'delete_alias', 'apply_preset'],
    },
    reconcile_transactions: {
      reads: ['preview', 'compare', 'get'],
      lists: ['list'],
      writes: ['link', 'unlink', 'save', 'delete', 'stage', 'activate', 'discard', 'confirm_overlap', 'investigate', 'resolve', 'close', 'defer', 'undefer'],
    },
  };

  it('sorts every action into reads, lists and writes', async () => {
    const { tools } = await client.listTools();
    for (const [name, { reads, lists, writes }] of Object.entries(ACTIONS)) {
      const action = tools.find((tool) => tool.name === name)!.inputSchema.properties!.action as { description: string };
      const named = /One of ([a-z_, ]+)\./.exec(action.description)![1].split(', ');
      expect(named.sort(), name).toEqual([...reads, ...lists, ...writes].sort());
    }
  });

  /** Two statements of one account with two entries each; the id of the first. */
  async function saveTwoStatements(): Promise<string> {
    const [{ id: accountId }] = (await accounts({ action: 'list_accounts' })).accounts as Body[];
    const entry = { page: 1, posting_date: '2026-05-01', description: 'Shop', direction: 'debit', billed_amount: '1.00' };
    const ids: string[] = [];
    for (const date of ['2026-05-02', '2026-05-03']) {
      const statement = {
        account_id: accountId as string, statement_date: date, currency: 'THB', page_count: 1, pages: [1], sections: [{ entries: [entry, entry] }],
      };
      const { validation_token } = await ok('reconcile_transactions', { action: 'preview', statement });
      const saved = await ok('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: date });
      ids.push(saved.statement_id as string);
    }
    return ids[0];
  }

  it('gives every list a cursor that continues after the last row', async () => {
    await setUp();
    for (const [name, identifier] of [['Savings', 'x1'], ['Daily', 'x3']]) {
      const { account } = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name });
      await accounts({ action: 'add_card', account_id: account.id, name: `${name} card`, identifier });
    }
    for (const alias of ['baht', 'dollar']) await saveTemplates({ chatMid: BANK, action: 'upsert_alias', alias, canonical: 'THB' });
    await saveTemplates({ chatMid: BANK, action: 'upsert', template: { ...PAY, name: 'spare', pattern: `spare ${PAY.pattern}` } });
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    for (const name of ['Cafe', 'Grab']) {
      await ok('manage_merchants', { action: 'add_merchant', name, patterns: [`${name}*`], categories: ['Food'] });
    }
    for (const name of ['Trip', 'AI']) await ok('manage_categories', { action: 'add_tag', name });
    const effect = { chatMid: BANK, action: 'upsert', template: { ...PAY, amount_sign: 'credit', pattern: PAY.pattern.replace('PAY ', 'PAY -') } };
    const statementId = await saveTwoStatements();

    const lists: Array<[string, Args, (body: Body) => Body, string]> = [
      ['ledger_status', {}, (body) => body, 'sources'],
      ['list_transactions', {}, (body) => body, 'transactions'],
      ['list_transactions', { order: 'date' }, (body) => body, 'transactions'],
      ['manage_accounts', { action: 'list_sources' }, (body) => body, 'sources'],
      ['manage_accounts', { action: 'list_accounts' }, (body) => body, 'accounts'],
      ['manage_accounts', { action: 'list_cards' }, (body) => body, 'cards'],
      ['manage_categories', { action: 'list_categories' }, (body) => body, 'categories'],
      ['manage_categories', { action: 'list_tags' }, (body) => body, 'tags'],
      ['manage_merchants', { action: 'list_merchants' }, (body) => body, 'merchants'],
      ['manage_templates', { action: 'list', chatMid: BANK }, (body) => body, 'templates'],
      ['manage_templates', { action: 'list_aliases', chatMid: BANK }, (body) => body, 'aliases'],
      ['manage_templates', { action: 'list_presets' }, (body) => body, 'presets'],
      ['manage_templates', effect, (body) => body.effect.changed_transactions, 'items'],
      ['sample_messages', { chatMid: BANK, since: '2026-01-01' }, (body) => body, 'messages'],
      ['reconcile_transactions', { action: 'list' }, (body) => body, 'statements'],
      ['reconcile_transactions', { action: 'get', statement_id: statementId }, (body) => body, 'entries'],
    ];
    expect(lists.filter(([name]) => name === 'manage_accounts').map(([, { action }]) => action)).toEqual(ACTIONS.manage_accounts.lists);
    for (const [name, args, pick, rows] of lists) {
      const label = `${name} ${JSON.stringify(args)}`;
      const size = name === 'sample_messages' ? 'count' : 'limit';
      const whole = pick(await ok(name, args));
      expect(whole.next_cursor, label).toBeNull();
      expect(whole[rows], label).toHaveLength(2);
      const first = pick(await ok(name, { ...args, [size]: 1 }));
      const second = pick(await ok(name, { ...args, [size]: 1, cursor: first.next_cursor }));
      expect([...first[rows], ...second[rows]], label).toEqual(whole[rows]);
      expect(second.next_cursor, label).toBeNull();
    }
  });

  it('lists in ingest order unless date order is asked for, and new rows do not break a cursor', async () => {
    await setUp();
    pay(BANK, '-5.00 THB 2026-05-31 early');
    const codes = ({ transactions }: Body): string[] => transactions.map((row: Body) => row.merchant_code);
    expect(codes(await ok('list_transactions'))).toEqual(['lunch', 'book', 'early']);
    expect(codes(await ok('list_transactions', { order: 'date' }))).toEqual(['early', 'lunch', 'book']);

    const first = await ok('list_transactions', { limit: 1 });
    pay(BANK, '-6.00 THB 2026-05-30 late');
    expect((await ok('ledger_status')).sources).toMatchObject([{ transactions: { open: 4 } }, {}]);
    const rest = await ok('list_transactions', { cursor: first.next_cursor });
    expect([...codes(first), ...codes(rest)]).toEqual(['lunch', 'book', 'early', 'late']);
  });

  it('takes both write keys on every write', async () => {
    await setUp();
    const source = { provider: 'line', source_id: BANK };
    const { account } = await accounts({ action: 'add_account', ...source, name: 'Savings' });
    const { card } = await accounts({ action: 'add_card', account_id: account.id, name: 'Visa', identifier: 'x1' });
    const accountWrites: Args[] = [
      { action: 'add_source', provider: 'line', source_id: 'c-third' },
      { action: 'update_source', ...source, label: 'Bank' },
      { action: 'update_settings', timezone: 'Asia/Tokyo' },
      { action: 'add_account', ...source, name: 'Daily' },
      { action: 'update_account', account_id: account.id, name: 'Reserve' },
      { action: 'add_card', account_id: account.id, name: 'Master', identifier: 'x2' },
      { action: 'update_card', card_id: card.id, name: 'Visa Gold' },
    ];
    const categoryWrites: Args[] = [
      { action: 'add_category', name: 'Food' },
      { action: 'rename_category', name: 'Food', new_name: 'Meals' },
      { action: 'delete_category', name: 'Meals' },
      { action: 'add_tag', name: 'Trip' },
      { action: 'rename_tag', name: 'Trip', new_name: 'Japan' },
      { action: 'delete_tag', name: 'Japan' },
    ];
    const merchantWrites: Args[] = [
      { action: 'add_merchant', name: 'Cafe', patterns: ['cafe*'], categories: ['internal transfer'] },
      { action: 'update_merchant', name: 'Cafe', new_name: 'Bistro' },
      { action: 'delete_merchant', name: 'Bistro' },
    ];
    const templateWrites: Args[] = [
      { action: 'upsert', template: { ...PAY, name: 'spare', pattern: `spare ${PAY.pattern}` } },
      { action: 'deactivate', name: 'spare' },
      { action: 'reactivate', name: 'spare' },
      { action: 'delete', name: 'spare' },
      { action: 'upsert_alias', alias: 'baht', canonical: 'THB' },
      { action: 'delete_alias', alias: 'baht' },
      { action: 'apply_preset', preset_name: 'first' },
    ].map((args) => ({ ...args, chatMid: BANK }));
    expect(accountWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_accounts.writes);
    expect(categoryWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_categories.writes);
    expect(merchantWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_merchants.writes);
    expect(templateWrites.map(({ action }) => action)).toEqual(ACTIONS.manage_templates.writes);

    const check = async (name: string, args: Args, stale: unknown): Promise<void> => {
      const label = `${name} ${String(args.action)}`;
      const refused = await call(name, { ...args, expected_revision: stale });
      expect(refused.structuredContent, label).toMatchObject({ error: { code: 'conflict' } });
      const keyed = { ...args, idempotency_key: label };
      const answer = await ok(name, keyed);
      expect(await ok(name, keyed), label).toEqual(answer);
    };
    for (const args of accountWrites) await check('manage_accounts', args, 999);
    for (const args of categoryWrites) await check('manage_categories', args, 999);
    for (const args of merchantWrites) await check('manage_merchants', args, 999);
    const [{ id }] = (await ok('list_transactions')).transactions;
    await check('classify_transactions', { answers: [{ transaction_id: id, category: 'internal transfer' }] }, 999);
    for (const args of templateWrites) {
      const { confirm_token } = await ok('manage_templates', args);
      await check('manage_templates', { ...args, confirm_token }, 'another');
    }
    // Each repeated write was applied once.
    expect((await ok('list_transactions')).classification_revision).toBe(2);
    expect((await accounts({ action: 'list_accounts' })).accounts).toMatchObject([{ revision: 2 }, { revision: 1 }]);
    expect((await accounts({ action: 'list_cards' })).cards).toMatchObject([{ revision: 2 }, { revision: 1 }]);
    expect((await accounts({ action: 'list_sources' })).sources).toMatchObject([{ revision: 2 }, { revision: 1 }, { revision: 1 }]);
    expect((await ok('manage_templates', { chatMid: BANK, action: 'list' })).templates).toMatchObject([{ name: 'pay' }, { name: 'first' }]);
  });
});

describe('contract: Classify request', () => {
  newLedgerForEach();

  const TABLES = `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger\\_%' ESCAPE '\\' ORDER BY name`;
  /** Every row of every ledger table. */
  const dump = (): Record<string, unknown[]> => {
    const db = new Database(join(root, 'bank.db'), { readonly: true });
    try {
      const names = db.prepare(TABLES).pluck().all() as string[];
      return Object.fromEntries(names.map((name) => [name, db.prepare(`SELECT * FROM ${name}`).all()]));
    } finally {
      db.close();
    }
  };
  let ids: Record<string, string>;
  /** One call with every argument, all of them good. */
  let whole: Args & { answers: Args[]; tags: Args[]; acknowledge: string[]; corrections: Args[]; duplicates: Args[]; comments: Args[] };

  const rows = async (args: Args = {}): Promise<Record<string, Body>> => Object.fromEntries(
    ((await ok('list_transactions', args)).transactions as Body[]).map((row) => [row.merchant_code, row]),
  );

  beforeEach(async () => {
    await setUp();
    for (const text of [
      '-30.00 THB 2026-06-03 cafe1', '-31.00 THB 2026-06-03 cafe2', '-40.00 THB 2026-06-03 gift', '-40.00 THB 2026-06-03 copy',
      '-50.00 THB 2026-06-04 first', '-60.00 THB 2026-06-04 second',
    ]) pay(BANK, text);
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    for (const name of ['Trip', 'AI']) await ok('manage_categories', { action: 'add_tag', name });
    await ok('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['cafe*'], categories: ['Food'] });
    ids = Object.fromEntries(Object.entries(await rows()).map(([code, row]) => [code, row.id]));
    await ok('classify_transactions', { answers: ['first', 'second'].map((code) => ({ transaction_id: ids[code], category: 'Food' })) });
    // The bank's messages of two checked transactions change, so both get a proposed correction.
    for (const held of cached) held.text = held.text!.replace(/-([56])0\.00/, '-$15.00');

    const review = { filter: { needs_review: true }, limit: 5 };
    const page = await ok('list_transactions', review);
    const next = await ok('list_transactions', { ...review, cursor: page.next_cursor });
    expect(next.next_cursor).toBeNull();
    const { first, second } = await rows();
    whole = {
      answers: [{ transaction_id: ids.lunch, category: 'food' }, { transaction_id: ids.book, refunded: true }],
      tags: [{ add: ['trip'], transaction_ids: [ids.lunch] }, { add: ['AI'], filter: { merchants: ['cafe'], state: 'auto' } }],
      acknowledge: [page.ack_token, next.ack_token],
      corrections: [{ correction_id: first.correction.id, decision: 'accept' }, { correction_id: second.correction.id, decision: 'reject' }],
      duplicates: [{ transaction_id: ids.copy, duplicate_of: ids.gift }],
      comments: [{ transaction_id: ids.gift, text: 'подарок маме' }, { transaction_id: ids.lunch, text: 'обед с Никой' }],
      idempotency_key: 'whole',
      expected_revision: next.classification_revision,
    };
  });

  it('declares every argument', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'classify_transactions')!;
    expect(Object.keys(tool.inputSchema.properties!).sort()).toEqual(Object.keys(whole).sort());
  });

  it('applies every argument of one call together, and once', async () => {
    const answer = await ok('classify_transactions', whole);
    expect(answer).toEqual({
      // lunch and book by their answers, both cafes by the tokens
      checked: 4, changed: 0, open: 1, open_on_pages: 1,
      corrections: { accepted: 1, rejected: 1 }, duplicates: { marked: 1, unmarked: 0 }, comments: { set: 2, removed: 0 },
      tags: [{ matched: 1, changed: 1 }, { matched: 2, changed: 2 }],
      classification_revision: (whole.expected_revision as number) + 1,
    });
    const after = await rows({ transaction_ids: Object.values(ids) });
    expect(after).toMatchObject({
      lunch: { state: 'checked', category: 'Food', tags: ['Trip'], comment: 'обед с Никой' },
      book: { state: 'checked', category: null, refunded: true, counts_in_totals: false },
      cafe1: { state: 'checked', category: 'Food', merchant: 'Cafe', tags: ['AI'] },
      cafe2: { state: 'checked', category: 'Food', merchant: 'Cafe', tags: ['AI'] },
      gift: { state: 'unidentified', needs_review: true, duplicate_of: null, comment: 'подарок маме' },
      copy: { state: 'unidentified', needs_review: false, duplicate_of: ids.gift, counts_in_totals: false },
      first: { state: 'checked', amount: '55.00', correction: null },
      second: { state: 'checked', amount: '60.00', correction: null },
    });
    const written = dump();
    expect(await ok('classify_transactions', whole)).toEqual(answer);
    expect(dump()).toEqual(written);
  });

  const BAD: Array<[string, () => Args, string]> = [
    ['answers', () => ({ answers: [...whole.answers, { transaction_id: ids.gift, category: 'Nothing' }] }), 'not_found'],
    ['tags', () => ({ tags: [...whole.tags, { add: ['Nothing'], filter: {} }] }), 'not_found'],
    ['corrections', () => ({ corrections: [...whole.corrections, { correction_id: 'c-none', decision: 'accept' }] }), 'not_found'],
    ['duplicates', () => ({ duplicates: [...whole.duplicates, { transaction_id: ids.gift, duplicate_of: ids.copy }] }), 'conflict'],
    ['comments', () => ({ comments: [...whole.comments, { transaction_id: 't-none', text: 'x' }] }), 'not_found'],
    ['expected_revision', () => ({ expected_revision: 999 }), 'conflict'],
    ['idempotency_key', () => ({ idempotency_key: '' }), 'invalid_argument'],
  ];
  it.each(BAD)('writes nothing when a part of %s is bad', async (_part, change, code) => {
    const before = dump();
    expect((await call('classify_transactions', { ...whole, ...change() })).structuredContent).toMatchObject({ error: { code } });
    expect(dump()).toEqual(before);
    // The same call without the bad part is accepted, so nothing else refused it.
    await ok('classify_transactions', whole);
  });

  it('writes nothing when one of the pages changed', async () => {
    await ok('manage_merchants', { action: 'update_merchant', name: 'Cafe', categories: ['Food', 'internal transfer'] });
    const before = dump();
    expect((await call('classify_transactions', { ...whole, expected_revision: undefined })).structuredContent).toMatchObject({
      error: { code: 'conflict', details: { stale_tokens: [{ field: 'acknowledge[0]' }] } },
    });
    expect(dump()).toEqual(before);
  });
});

/** A saved statement of one entry; its id. */
async function savedStatement(accountId: string): Promise<string> {
  const statement = {
    account_id: accountId, statement_date: '2026-05-02', currency: 'THB', page_count: 1, pages: [1],
    sections: [{ entries: [{ page: 1, posting_date: '2026-05-01', description: 'Shop', direction: 'debit', billed_amount: '1.00' }] }],
  };
  const { validation_token } = await ok('reconcile_transactions', { action: 'preview', statement });
  const saved = await ok('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: 'statement' });
  return saved.statement_id as string;
}

describe('contract: Filter set', () => {
  newLedgerForEach();

  it('declares every field', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'list_transactions')!;
    const { filter } = tool.inputSchema.properties as Record<string, { properties: Record<string, { enum?: string[] }> }>;
    expect(Object.keys(filter.properties)).toEqual(expect.arrayContaining([
      'period', 'date_from', 'date_to', 'sources', 'accounts', 'cards', 'categories', 'state', 'needs_review', 'changed_since',
      'merchants', 'tags', 'currency', 'direction', 'amount_min', 'amount_max', 'counts_in_totals', 'marked_duplicate',
      // M3
      'has_account', 'has_card', 'has_merchant', 'has_tag',
      // Added after M4
      'has_comment',
      // Manual ledger entries
      'hidden',
      // Links of statement entries
      'has_statement_link', 'statements', 'evidence_changed', 'has_override',
      // Investigations
      'under_investigation',
    ]));
    const figures = (await client.listTools()).tools.find(({ name }) => name === 'analyze_transactions')!;
    expect((figures.inputSchema.properties as Record<string, { properties: unknown }>).filter.properties).toEqual(filter.properties);
    expect(filter.properties.state.enum).toEqual(expect.arrayContaining(['open', 'auto', 'suggested', 'unidentified', 'checked']));
  });

  it('combines every M1 filter, and each of them narrows', async () => {
    await setUp();
    const add = async (name: string, identifier: string): Promise<{ account: string; card: string }> => {
      const { account } = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name });
      const { card } = await accounts({ action: 'add_card', account_id: account.id, name, identifier });
      return { account: account.id, card: card.id };
    };
    const own = await add('Savings', 'x1');
    const other = await add('Daily', 'x9');
    const shops = async (filter: Args): Promise<string[]> =>
      (await ok('list_transactions', { filter })).transactions.map((row: Body) => row.merchant_code);

    const dated = {
      sources: [BANK], accounts: [own.account], cards: [own.card], categories: ['uncategorised'],
      state: 'unidentified', needs_review: true, changed_since: '2026-06-05', currency: 'THB', direction: 'out',
      amount_min: 99, amount_max: '100.00', counts_in_totals: true,
    };
    const all = { ...dated, period: 'this_week' };
    expect(await shops(all)).toEqual(['lunch']);
    expect(await shops({ ...dated, date_from: '2026-06-01', date_to: '2026-06-01' })).toEqual(['lunch']);
    for (const change of [
      { period: 'previous_week' }, { sources: [OTHER] }, { accounts: [other.account] }, { cards: [other.card] }, { state: 'checked' },
      { needs_review: false }, { changed_since: '2026-06-06' }, { currency: 'USD' }, { direction: 'in' },
      { amount_min: 100.01, amount_max: 200 }, { amount_max: 99.99 }, { counts_in_totals: false },
    ]) {
      expect(await shops({ ...all, ...change }), JSON.stringify(change)).toEqual([]);
    }
    expect(await shops({ ...dated, date_from: '2026-06-02' })).toEqual([]);
    expect(await shops({ ...dated, date_to: '2026-05-31' })).toEqual([]);
    // M1 gives no transaction a category, so one is written past the tools.
    const db = new Database(join(root, 'bank.db'));
    db.exec('UPDATE ledger_transactions SET category_id = 1');
    db.close();
    expect(await shops(all)).toEqual([]);
  });

  /** The lunch with a name in every field, the book with none, and filters that name every field. */
  async function named(): Promise<{ found(filter: Args): Promise<string[]>; dated: Args; all: Args; others: Args }> {
    await setUp();
    const add = async (name: string, identifier: string): Promise<{ account: string; card: string }> => {
      const { account } = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name });
      const { card } = await accounts({ action: 'add_card', account_id: account.id, name, identifier });
      return { account: account.id, card: card.id };
    };
    const own = await add('Savings', 'x1');
    const other = await add('Daily', 'x9');
    const statementId = await savedStatement(own.account);
    for (const name of ['Food', 'Books']) {
      await ok('manage_categories', { action: 'add_category', name });
      await ok('manage_categories', { action: 'add_tag', name: `${name} tag` });
      await ok('manage_merchants', {
        action: 'add_merchant', name: `${name} shop`, patterns: [name === 'Food' ? 'lunch' : 'book'], categories: [name],
      });
    }
    await ok('manage_categories', { action: 'add_tag', name: 'Seen' });
    const [lunch] = (await ok('list_transactions')).transactions as Body[];
    await ok('classify_transactions', {
      tags: [{ add: ['Food tag'], transaction_ids: [lunch.id] }], comments: [{ transaction_id: lunch.id, text: 'обед' }],
    });

    /** What the list, the summary, the figures and tagging find for one filter; they must agree. */
    const found = async (filter: Args): Promise<string[]> => {
      const { transactions, summary } = await ok('list_transactions', { filter, include_summary: true });
      expect(await ok('analyze_transactions', { filter }), JSON.stringify(filter)).toMatchObject({ total: summary.total, left_out: summary.left_out });
      const { tags } = await ok('classify_transactions', { tags: [{ add: ['Seen'], filter }] });
      const leftOut = summary.left_out.reduce((sum: number, { count }: Body) => sum + count, 0);
      expect([summary.total.count + leftOut, tags[0].matched], JSON.stringify(filter)).toEqual([transactions.length, transactions.length]);
      return transactions.map((row: Body) => row.merchant_code);
    };

    const dated = {
      sources: [BANK], accounts: [own.account], cards: [own.card], categories: ['food'], state: 'auto', needs_review: true,
      changed_since: '2026-06-05', merchants: ['FOOD SHOP'], tags: ['food TAG'], currency: 'THB', direction: 'out',
      amount_min: 99, amount_max: '100.00', counts_in_totals: true, marked_duplicate: false,
      has_account: true, has_card: true, has_merchant: true, has_tag: true, has_comment: true, hidden: false,
      has_statement_link: false, evidence_changed: false, has_override: false, under_investigation: false, report_period: { from: '2026-01-01', to: null },
    };
    /** Another value of each field, that the lunch does not have. */
    const others: Args = {
      period: 'previous_week', sources: [OTHER], accounts: [other.account], cards: [other.card], categories: ['Books'], state: 'checked',
      needs_review: false, changed_since: '2026-06-06', merchants: ['Books shop'], tags: ['Books tag'], currency: 'USD', direction: 'in',
      amount_max: 99.99, counts_in_totals: false, marked_duplicate: true,
      has_account: false, has_card: false, has_merchant: false, has_tag: false, has_comment: false, hidden: true,
      has_statement_link: true, statements: [statementId], evidence_changed: true, has_override: true, under_investigation: true,
    };
    return { found, dated, all: { ...dated, period: 'this_week' }, others };
  }

  it('combines every field with real names, alike for the list, the summary, the figures and tagging', async () => {
    const { found, dated, all, others } = await named();
    expect(await found(all)).toEqual(['lunch']);
    expect(await found({ ...dated, date_from: '2026-06-01', date_to: '2026-06-01' })).toEqual(['lunch']);
    expect((await ok('list_transactions', { filter: all, include_summary: true })).summary).toEqual({
      total: { income: '0.00', outcome: '100.00', net: '-100.00', count: 1 },
      groups: [{ category: 'Food', income: '0.00', outcome: '100.00', net: '-100.00', count: 1 }],
      other: null, left_out: [],
    });

    // A field added later must join these tests.
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'list_transactions')!;
    const { filter } = tool.inputSchema.properties as Record<string, { properties: Args }>;
    expect(Object.keys(filter.properties).sort()).toEqual([...Object.keys(others), 'amount_min', 'date_from', 'date_to', 'report_period'].sort());
  });

  it.each(['odd', 'even'])('finds nothing when one field of the filter has another value (%s fields)', async (which) => {
    const { found, all, others } = await named();
    const fields = Object.entries(others).filter((_, index) => index % 2 === (which === 'odd' ? 0 : 1));
    for (const [field, value] of fields) expect(await found({ ...all, [field]: value }), field).toEqual([]);
  });

  it('finds nothing outside the amounts or the days of the filter', async () => {
    const { found, dated, all } = await named();
    expect(await found({ ...all, amount_min: 100.01, amount_max: 200 })).toEqual([]);
    expect(await found({ ...dated, date_from: '2026-06-02' })).toEqual([]);
    expect(await found({ ...dated, date_to: '2026-05-31' })).toEqual([]);
  });

  it('finds what has no name to filter by', async () => {
    const { found } = await named();
    // Only the lunch is tagged so far, and each call tags what it finds.
    expect(await found({ has_tag: false })).toEqual(['book']);
    expect(await found({ has_tag: false })).toEqual([]);
    expect(await found({ has_account: false })).toEqual(['book']);
    expect(await found({ has_card: false })).toEqual(['book']);
    expect(await found({ has_merchant: false })).toEqual([]);
    expect(await found({ has_comment: false })).toEqual(['book']);
    expect(await found({ has_comment: true })).toEqual(['lunch']);
  });

  it.each(['merchants', 'tags'])('refuses a name in %s that the owner does not have', async (field) => {
    await setUp();
    const result = await call('list_transactions', { filter: { [field]: ['any'] } });
    expect(result.structuredContent).toMatchObject({ error: { code: 'not_found', details: { field: `filter.${field}` } } });
  });
});

describe('contract: Analytics', () => {
  // These tests only read, so they share one ledger.
  beforeAll(openLedger);
  afterAll(closeLedger);

  const TIME = ['day', 'week', 'month', 'quarter', 'year'];
  const BREAKDOWNS = ['category', 'source', 'account', 'card', 'merchant', 'currency', 'tag', ...TIME];
  const FIGURES = ['income', 'outcome', 'net', 'count', 'daily_average'];
  const figures = (args: Args): Promise<Body> => ok('analyze_transactions', args);
  const keys = (body: Body): string[] => Object.keys(body).sort();
  let ids: Record<string, string>;
  let account: string;
  let card: string;
  let statement: string;
  /** How many transactions the list has without a filter. */
  let unfiltered: number;

  /** Two sources, an account with a card, merchants, categories, tags, and every reason to leave a transaction out. */
  beforeAll(async () => {
    await setUp();
    // Beside the lunch by card x1 and the book by x2, which nothing holds.
    for (const text of [
      '-30.00 THB 2026-05-28 lunch FROM x1', '-40.00 THB 2026-05-29 book FROM a1', '700.00 THB 2026-06-03 salary FROM a1',
      '-7.77 JPY 2026-06-04 market', '-25.00 THB 2026-06-04 returned FROM x1', '-60.00 THB 2026-06-04 moved FROM a1',
      '-100.00 THB 2026-06-01 copy FROM x1',
    ]) pay(BANK, text);
    pay(OTHER, '-12.00 THB 2026-06-05 lunch');
    const added = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Savings', identifier: 'a1' });
    account = added.account.id;
    card = (await accounts({ action: 'add_card', account_id: account, name: 'Visa', identifier: 'x1' })).card.id;
    for (const [name, pattern] of [['Food', 'lunch'], ['Books', 'book']]) {
      await ok('manage_categories', { action: 'add_category', name });
      await ok('manage_merchants', { action: 'add_merchant', name: `${name} shop`, patterns: [pattern], categories: [name] });
    }
    for (const name of ['Trip', 'AI']) await ok('manage_categories', { action: 'add_tag', name });
    const { transactions } = await ok('list_transactions');
    ids = Object.fromEntries((transactions as Body[]).map(({ merchant_code: code, id }) => [code, id]));
    await ok('classify_transactions', {
      answers: [
        { transaction_id: ids.returned, refunded: true }, { transaction_id: ids.moved, category: 'internal transfer' },
        { transaction_id: ids.salary, category: 'Books' },
      ],
      duplicates: [{ transaction_id: ids.copy, duplicate_of: ids.lunch }],
      tags: [{ add: ['Trip'], filter: { merchants: ['Food shop'] } }, { add: ['AI'], filter: { sources: [OTHER] } }],
      comments: [ids.lunch, ids.salary].map((id) => ({ transaction_id: id, text: 'за июнь' })),
    });
    // The clock stands still here, so the book of June is made a day older past the tools.
    const db = new Database(join(root, 'bank.db'));
    db.prepare(`UPDATE ledger_changes SET at = at - 86400000 WHERE transaction_id =
      (SELECT id FROM ledger_transactions WHERE merchant_code = 'book' AND currency = 'USD')`).run();
    db.close();
    statement = await savedStatement(account);
    layOver(ids.lunch, ids.book);
    investigated(ids.lunch);
    unfiltered = (await ok('list_transactions')).transactions.length as number;
  });

  /** A link to the entry of the statement, and over another row a day of its own with evidence that no longer fits. */
  function layOver(linked: string, decided: string): void {
    const db = new Database(join(root, 'bank.db'));
    db.prepare(`
      INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at, link_id)
      SELECT t.owner, e.id, t.id, 'active', 1, 1, 'l-1' FROM ledger_transactions t, ledger_statement_entries e
        JOIN ledger_statement_versions v ON v.id = e.version
      WHERE t.id = ? AND v.statement = ?
    `).run(linked, statement);
    db.prepare('UPDATE ledger_transactions SET purchase_date = date, purchase_at = occurred_at WHERE id = ?').run(decided);
    db.prepare(`
      INSERT INTO ledger_decided_evidence (transaction_id, owner, account, amount, currency, direction, date)
      SELECT id, owner, ?, amount + 1, currency, direction, date FROM ledger_transactions WHERE id = ?
    `).run(account, decided);
    db.close();
  }

  function investigated(id: string): void {
    const db = new Database(join(root, 'bank.db'));
    db.prepare(`
      INSERT INTO ledger_investigations (id, owner, transaction_id, reason, evidence, opened_at, opened_by)
      SELECT 'i-1', owner, id, 'r', 'e', 1, 'agent' FROM ledger_transactions WHERE id = ?
    `).run(id);
    db.close();
  }

  /** One value of each field that finds some transactions and not all. `counts_in_totals: false` is the case Nothing counts, tested by itself. */
  const FILTERS: Record<string, () => Args> = {
    period: () => ({ period: 'this_month' }), date_from: () => ({ date_from: '2026-05-29' }), date_to: () => ({ date_to: '2026-06-02' }),
    sources: () => ({ sources: [BANK] }), accounts: () => ({ accounts: [account] }), cards: () => ({ cards: [card] }),
    categories: () => ({ categories: ['Food', 'uncategorised'] }), state: () => ({ state: 'open' }), needs_review: () => ({ needs_review: true }),
    changed_since: () => ({ changed_since: '2026-06-05' }), merchants: () => ({ merchants: ['Food shop'] }), tags: () => ({ tags: ['Trip', 'AI'] }),
    currency: () => ({ currency: 'THB' }), direction: () => ({ direction: 'out' }), amount_min: () => ({ amount_min: 30 }),
    amount_max: () => ({ amount_max: '40.00' }), counts_in_totals: () => ({ counts_in_totals: true }), marked_duplicate: () => ({ marked_duplicate: false }),
    has_account: () => ({ has_account: false }), has_card: () => ({ has_card: false }), has_merchant: () => ({ has_merchant: false }),
    has_tag: () => ({ has_tag: false }), has_comment: () => ({ has_comment: true }),
    hidden: () => ({ hidden: false }),
    has_statement_link: () => ({ has_statement_link: true }), statements: () => ({ statements: [statement] }),
    evidence_changed: () => ({ evidence_changed: true }), has_override: () => ({ has_override: true }),
    under_investigation: () => ({ under_investigation: true }),
    report_period: () => ({ report_period: { from: '2026-05-01', to: null } }),
  };

  it('declares every argument, every breakdown and the filter of list_transactions', async () => {
    const { tools } = await client.listTools();
    const inputOf = (name: string): Record<string, Body> => tools.find((tool) => tool.name === name)!.inputSchema.properties as Record<string, Body>;
    const input = inputOf('analyze_transactions');
    expect(keys(input)).toEqual(['filter', 'group_by', 'limit']);
    expect(input.group_by).toMatchObject({ maxItems: 2, items: { enum: BREAKDOWNS } });
    expect(input.filter.properties).toEqual(inputOf('list_transactions').filter.properties);
    // A field added later must join the test below.
    expect(keys(FILTERS)).toEqual(keys(input.filter.properties as Body));
  });

  /** Every group of an answer lists, with its own fields in the filter of the answer, as many transactions as it counts. */
  async function expectRowsBehind(filter: Args, groups: Body[], label: string): Promise<void> {
    for (const group of groups) {
      const { transactions } = await ok('list_transactions', { filter: { ...filter, ...group.filter } });
      expect(transactions, `${label} ${JSON.stringify(group.filter)}`).toHaveLength(group.count as number);
      await expectRowsBehind(filter, (group.groups ?? []) as Body[], label);
    }
  }

  const NAMES = ['category', 'merchant', 'tag'];
  const REQUESTS = {
    'a time': [...TIME.map((breakdown) => [breakdown]), ['month', 'category']],
    'a name': [...NAMES.map((breakdown) => [breakdown]), ['tag', 'merchant']],
    'anything else': BREAKDOWNS.filter((breakdown) => ![...TIME, ...NAMES].includes(breakdown)).map((breakdown) => [breakdown]),
  };

  it.each(Object.keys(FILTERS).flatMap((field) =>
    Object.entries(REQUESTS).map(([by, requests]) => ({ field, by, requests }))),
  )('combines the filter field $field with a breakdown by $by', async ({ field, requests }) => {
    const filter = FILTERS[field]();
    const { transactions, summary } = await ok('list_transactions', { filter, include_summary: true });
    expect(summary.total.count).toBeGreaterThan(0);
    // Without the field marked duplicates and hidden rows are left out too, so `false` finds what no filter finds; `true` has its own test.
    // report_period narrows nothing: it only says which refund pairs cancel.
    if (field !== 'marked_duplicate' && field !== 'hidden' && field !== 'report_period') {
      expect(transactions.length).toBeLessThan(unfiltered);
    }
    expect(transactions.filter((row: Body) => row.counts_in_totals)).toHaveLength(summary.total.count as number);
    for (const group_by of requests) {
      const label = group_by.join(' and ');
      const answer = await figures({ filter, group_by, limit: 100 });
      expect(answer, label).toMatchObject({ total: summary.total, left_out: summary.left_out, other: null });
      expect(answer.groups.length, label).toBeGreaterThan(0);
      await expectRowsBehind(answer.filter as Args, answer.groups as Body[], label);
    }
  });

  it('counts a marked duplicate nowhere, and names it when the filter asks for it', async () => {
    const answer = await figures({ filter: { marked_duplicate: true }, group_by: ['category'] });
    expect(answer).toMatchObject({ total: { outcome: '0.00', count: 0 }, groups: [], left_out: [{ reason: 'duplicate', outcome: '100.00', count: 1 }] });
  });

  it.each(BREAKDOWNS)('counts nothing by %s when the filter asks for what is left out', async (breakdown) => {
    const filter = { counts_in_totals: false };
    const { summary } = await ok('list_transactions', { filter, include_summary: true });
    expect(summary.left_out.map(({ reason }: Body) => reason)).toEqual(['refunded', 'internal_transfer']);
    const zero = { income: '0.00', outcome: '0.00', net: '0.00', count: 0 };
    const answer = await figures({ filter: { ...filter, period: 'this_month' }, group_by: [breakdown] });
    expect(answer).toMatchObject({ filter: null, total: zero, left_out: summary.left_out, other: null });
    expect(answer.groups.length > 0).toBe(TIME.includes(breakdown));
    for (const group of answer.groups) expect(group).toMatchObject({ ...zero, filter: null, share: { income: null, outcome: null } });
  });

  it('answers with the fields of the contract', async () => {
    const plain = ['base_currency', 'filter', 'left_out', 'period', 'previous_same_span', 'sources', 'total', 'unvalued'];
    const filter = { period: 'this_month' };
    const totals = await figures({ filter });
    expect(keys(totals)).toEqual([...plain, 'previous_period'].sort());
    expect(keys(totals.total as Body)).toEqual([...FIGURES, 'previous'].sort());
    expect(keys(totals.total.daily_average as Body)).toEqual(['days', 'income', 'net', 'outcome']);
    expect(keys(totals.previous_period as Body)).toEqual(['from', 'timezone', 'to', 'unvalued']);
    expect(keys(totals.previous_same_span as Body)).toEqual(['from', 'timezone', 'to', 'total', 'unvalued']);
    expect(keys(totals.left_out[0] as Body)).toEqual(['count', 'income', 'net', 'outcome', 'reason']);
    expect(totals.filter).toEqual({ date_from: '2026-06-01', date_to: '2026-06-30', counts_in_totals: true });

    const named = await figures({ filter, group_by: ['currency'], limit: 1 });
    expect(keys(named)).toEqual([...plain, 'previous_period', 'groups', 'other'].sort());
    expect(keys(named.groups[0] as Body)).toEqual([...FIGURES, 'previous', 'share', 'filter', 'currency'].sort());
    expect(keys(named.groups[0].share as Body)).toEqual(['income', 'outcome']);
    expect(keys(named.other as Body)).toEqual([...FIGURES, 'previous', 'share', 'group_count'].sort());

    // Over time the bucket before is the comparison.
    const timed = await figures({ filter, group_by: ['month', 'currency'], limit: 1 });
    expect(keys(timed)).toEqual([...plain, 'groups', 'other'].sort());
    const [month] = timed.groups as Body[];
    expect(keys(month)).toEqual([...FIGURES, 'share', 'filter', 'month', 'groups', 'other'].sort());
    expect(month.month).toEqual({ from: '2026-06-01', to: '2026-06-30' });
    expect(keys(month.groups[0] as Body)).toEqual([...FIGURES, 'share', 'filter', 'currency'].sort());
    expect(keys(month.other as Body)).toEqual([...FIGURES, 'share', 'group_count'].sort());

    failure = { kind: 'unavailable', message: 'no LINE' };
    onTestFinished(() => { failure = null; });
    expect(keys(await figures({ filter }))).toEqual([...plain, 'previous_period', 'incomplete'].sort());
  });
});

describe('contract: Ledger data model', () => {
  newLedgerForEach();

  it('gives a row with every field of M1 and M2', async () => {
    await setUp();
    const [row] = (await ok('list_transactions', { include_changes: true, include_raw_text: true, include_adjustment_history: true })).transactions;
    expect(Object.keys(row as Body)).toEqual(expect.arrayContaining([
      'id', 'provider', 'source_id', 'date', 'occurred_at', 'first_seen_at', 'amount', 'currency', 'direction', 'base_amount', 'rate',
      'converted', 'balance_mismatch', 'merchant_code', 'account_identifier', 'account', 'card', 'state', 'needs_review',
      'counts_in_totals', 'possible_duplicates', 'changes', 'raw_text',
      // M2
      'merchant', 'category', 'suggested_categories', 'reversal', 'refunded', 'tags', 'duplicate_of', 'correction',
      // Added after M4
      'comment',
      // Manual ledger entries
      'origin', 'revision', 'statement_links', 'hidden', 'adjustment_history',
    ]));
    const fields = Object.keys(row as Body);
    expect(fields[fields.indexOf('converted') + 1]).toBe('settlement');
    expect((row as Body).settlement).toBeNull();
    expect(fields[fields.indexOf('settlement') + 1]).toBe('corrected');
    expect((row as Body).corrected).toBeNull();
    expect(fields[fields.indexOf('corrected') + 1]).toBe('investigation');
    expect(fields[fields.indexOf('investigation') + 1]).toBe('deferrals');
    expect((row as Body).deferrals).toEqual([]);
    expect((row as Body).investigation).toBeNull();
  });

  it('gives the billed amount of a settled row with the valuation under it', () => {
    const stored = {
      amount: 1000, currency: 'USD', base_amount: 33990, fx_rate: null, changes: [], correction: null,
      settlement: { billed_amount: 33990, valuation: { base_amount: 33835, fx_rate: 33.835 }, original: null },
    } as unknown as LedgerTransaction;
    expect(toRow(stored, 'THB')).toMatchObject({
      base_amount: '339.90', rate: null, converted: false,
      settlement: { billed_amount: '339.90', valuation: { base_amount: '338.35', rate: '33.835' }, original: null },
    });
  });

  /** The tables Appendix D assigns to M1 and those M2 adds, under their names in `bank/bank.db`, with the columns that hold what it lists. */
  const TABLES: Record<string, string[]> = {
    ledger_sources: [
      'provider', 'native_id', 'source_id', 'timezone', 'last_caught_up_at', 'last_error', 'template_revision', 'review_from', 'unread_since',
    ],
    ledger_messages: ['source', 'message_id', 'created_at_ms', 'text', 'imported', 'transaction_id'],
    ledger_accounts: ['source', 'parent', 'name', 'identifier'],
    ledger_categories: ['name', 'built_in', 'revision'],
    ledger_merchants: ['name', 'revision'],
    ledger_merchant_patterns: ['merchant_id', 'pattern'],
    ledger_merchant_categories: ['merchant_id', 'category_id'],
    ledger_tags: ['name', 'revision'],
    ledger_transaction_tags: ['transaction_id', 'tag_id'],
    ledger_transactions: [
      'id', 'source', 'seq', 'first_seen_at', 'amount', 'currency', 'direction', 'date', 'account_identifier', 'merchant_code',
      'base_amount', 'fx_rate', 'state', 'merchant_id', 'category_id', 'reversal', 'refunded', 'duplicate_of', 'comment',
      'origin', 'direct_account', 'revision', 'hidden', 'purchase_date', 'purchase_at',
      'corrected_amount', 'corrected_currency', 'corrected_value_date', 'corrected_base', 'corrected_rate', 'corrected_date', 'corrected_at',
    ],
    ledger_statements: [
      'seq', 'id', 'account', 'statement_date', 'cards', 'bank_reference', 'current_version', 'state', 'revision', 'created_at', 'updated_at',
      'staged_version', 'closed_at', 'closed_as', 'reopened_at', 'reopened_for',
    ],
    ledger_statement_deferrals: [
      'statement', 'transaction_id', 'kind', 'reason', 'deferred_at', 'amount', 'currency', 'direction', 'date', 'account', 'card',
    ],
    ledger_statement_versions: [
      'id', 'statement', 'version', 'statement_date', 'bank_reference', 'currency', 'period_from', 'period_to', 'period_basis',
      'page_count', 'pages', 'opening_balance', 'closing_balance', 'state', 'problems', 'warnings', 'content_hash', 'created_at',
    ],
    ledger_statement_sections: ['version', 'position', 'card', 'opening_balance', 'closing_balance'],
    ledger_statement_entries: [
      'seq', 'id', 'version', 'section', 'position', 'page', 'transaction_date', 'transaction_time', 'posting_date', 'description',
      'direction', 'billed_amount', 'original_amount', 'original_currency', 'informational',
    ],
    ledger_statement_matches: ['entry', 'transaction_id', 'state', 'created_at', 'updated_at', 'link_id', 'revision', 'replaced', 'added'],
    ledger_investigations: [
      'id', 'transaction_id', 'entry', 'revision', 'reason', 'evidence', 'message_id', 'opened_at', 'opened_by', 'outcome', 'resolved_at',
      'resolved_amount', 'resolved_currency',
    ],
    ledger_distinct_payments: ['added', 'other'],
    ledger_decided_evidence: [
      'transaction_id', 'account', 'amount', 'currency', 'direction', 'date', 'day_from', 'day_to',
      'accepted', 'accepted_identifier', 'accepted_record',
    ],
    ledger_message_evidence: ['transaction_id', 'decision', 'amount', 'currency', 'direction', 'date', 'identifier', 'record'],
    ledger_refund_pairs: ['purchase', 'credit', 'paired_at'],
    ledger_statement_overlap_reviews: ['one', 'other', 'one_coverage', 'other_coverage', 'reason', 'reviewed_at'],
    ledger_adjustments: ['transaction_id', 'operation', 'actor', 'reason', 'evidence', 'at', 'revision', 'old_values', 'new_values'],
    ledger_owners: ['base_currency', 'timezone', 'revision', 'classification_revision'],
    ledger_classification_trace: [
      'transaction_id', 'set_by', 'at', 'state', 'merchant', 'category', 'reversal', 'refunded', 'duplicate_of',
    ],
    ledger_corrections: [
      'id', 'transaction_id', 'proposed_at', 'amount', 'currency', 'direction', 'date', 'occurred_at', 'account_identifier', 'merchant_code',
      'stated_base_amount', 'decision', 'decided_at',
    ],
    ledger_changes: ['transaction_id', 'kind', 'at', 'old_values', 'new_values'],
    ledger_fx_rates: ['date', 'from_currency', 'to_currency', 'rate'],
  };

  it('has the tables, every row with its owner', async () => {
    await setUp();
    await ok('ledger_status');
    const db = new Database(join(root, 'bank.db'), { readonly: true });
    try {
      const columns = (table: string): string[] => db.prepare('SELECT name FROM pragma_table_info(?)').pluck().all(table) as string[];
      for (const [table, expected] of Object.entries(TABLES)) {
        expect(columns(table), table).toEqual(expect.arrayContaining(['owner', ...expected]));
      }
      const all = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger\\_%' ESCAPE '\\'`).pluck().all() as string[];
      for (const table of all) if (table !== 'ledger_schema_steps') expect(columns(table), table).toContain('owner');

      // Whole numbers in the minor unit: 20.50 USD at the rate 2 is 41.00 THB.
      expect(db.prepare('SELECT owner, seq, amount, currency, base_amount, fx_rate, state, typeof(amount) AS type FROM ledger_transactions ORDER BY seq').all())
        .toEqual([
          { owner: OWNER, seq: 1, amount: 10_000, currency: 'THB', base_amount: 10_000, fx_rate: null, state: 'unidentified', type: 'integer' },
          { owner: OWNER, seq: 2, amount: 2050, currency: 'USD', base_amount: 4100, fx_rate: 2, state: 'unidentified', type: 'integer' },
        ]);
    } finally {
      db.close();
    }
  });
});

// Contract "standalone source" (statement reconciliation RFC, M1): later tasks add entries to these records.
describe('contract: standalone source', () => {
  newLedgerForEach();

  const SOURCE_KEYS = [
    'provider', 'source_id', 'native_id', 'label', 'timezone', 'own_timezone', 'review_from', 'last_caught_up_at', 'last_error',
    'revision', 'created_at', 'updated_at',
  ];
  const ACCOUNT_KEYS = ['id', 'provider', 'source_id', 'name', 'identifier', 'revision', 'created_at', 'updated_at'];

  it('has stable account and card ids under a source with a review start and a timezone', async () => {
    const added = await accounts({
      action: 'add_account', provider: 'standalone', name: 'Cash', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    const { card } = await accounts({ action: 'add_card', provider: 'standalone', account_id: added.account.id, name: 'Prepaid' });
    expect(Object.keys(added.source).sort()).toEqual([...SOURCE_KEYS].sort());
    expect(Object.keys(added.account).sort()).toEqual([...ACCOUNT_KEYS].sort());
    expect(Object.keys(card as Body).sort()).toEqual([...ACCOUNT_KEYS, 'account_id'].sort());
    for (const record of [added.source, added.account, card]) expect((record as Body).provider).toBe('standalone');
    expect(added.source).toMatchObject({ review_from: expect.any(String), timezone: 'Asia/Bangkok' });

    const { account } = await accounts({ action: 'update_account', account_id: added.account.id, name: 'Wallet' });
    const renamed = await accounts({ action: 'update_card', card_id: (card as Body).id, name: 'Other' });
    const { source } = await accounts({
      action: 'update_source', provider: 'standalone', source_id: added.source.source_id, label: 'Home',
    });
    expect([account.id, renamed.card.id, source.source_id])
      .toEqual([added.account.id, (card as Body).id, added.source.source_id]);
  });

  it('refuses each new write while the writes are off', async () => {
    const added = await accounts({
      action: 'add_account', provider: 'standalone', name: 'Cash', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    const { card } = await accounts({ action: 'add_card', provider: 'standalone', account_id: added.account.id, name: 'Prepaid' });
    const off = new LedgerStore(join(root, 'bank.db'), { steps: FINISHED_SCHEMA, now: () => NOW, reconciliationWrites: false });
    // A later task adds each of its writes for accounts without LINE to this list.
    const entry = {
      account_id: added.account.id as string, card_id: null, date: '2026-06-01', time: null, description: 'Lunch', direction: 'out' as const,
      amount: 100, currency: 'THB',
    };
    const hide = { transaction_id: 't', expected_revision: 1, operation: 'hide' as const, target: null, reason: 'r', evidence: 'e' };
    const writes = [
      () => off.addTransactions(OWNER, [entry], [], {}),
      () => off.adjustTransactions(OWNER, [hide], {}),
      () => off.adjustTransactions(OWNER, [{ ...hide, operation: 'assign', target: { kind: 'account', id: added.account.id as string } }], {}),
      () => off.adjustTransactions(OWNER, [{ ...hide, operation: 'revert' }], {}),
      () => off.addStandaloneAccount(OWNER, { name: 'Safe', identifier: null }, {}),
      () => off.updateSource(OWNER, 'standalone', added.source.source_id, { label: 'Home' }, {}),
      () => off.updateAccount(OWNER, added.account.id, { name: 'Wallet' }, {}),
      () => off.addCard(OWNER, { provider: 'standalone', account_id: added.account.id, name: 'Gift', identifier: null }, {}),
      () => off.updateCard(OWNER, (card as Body).id, { name: 'Other' }, {}),
      () => off.bankStatements.save(OWNER, parseStatement({
        account_id: added.account.id as string, statement_date: '2026-06-01', currency: 'THB', page_count: 1, pages: [1], sections: [{ entries: [] }],
      }), { validationToken: 't' }, {}),
      () => off.bankStatements.planDeletion(OWNER, 's'),
      () => off.bankStatements.delete(OWNER, 's', { token: 't', expectedRevision: 1 }, {}),
    ];
    for (const write of writes) {
      expect(write).toThrow(expect.objectContaining({ code: 'conflict', details: { reason: 'writes_disabled' } }));
    }
    off.close();
  });

  it.each(['account_id', 'card_id'])('answers the %s of another owner like one that nobody has', async (name) => {
    await setUp();
    const [{ id }] = (await ok('list_transactions')).transactions as Body[];
    store.addSource('u-bob', { provider: 'line', source_id: BANK, base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }, {});
    const account = store.addAccount('u-bob', { source_id: BANK, name: 'Bank', identifier: null }, {}).account.id;
    const card = store.addCard('u-bob', { account_id: account, name: 'Card', identifier: 'x7' }, {}).card.id;
    const answer = async (target: string): Promise<unknown> => (await call('adjust_transactions', {
      adjustments: [{ transaction_id: id, expected_revision: 1, operation: 'assign', [name]: target, reason: 'r', evidence: 'e' }],
      idempotency_key: target,
    })).structuredContent;
    const theirs = await answer(name === 'card_id' ? card : account);
    expect(theirs).toEqual(await answer('nobody'));
    expect(theirs).toMatchObject({ error: { code: 'not_found', details: { field: `adjustments[0].${name}` } } });
  });

  it('leaves a LINE row with the account of its identifier', async () => {
    await setUp();
    const { account } = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank', identifier: 'x1' });
    await accounts({ action: 'add_account', provider: 'standalone', name: 'Cash', identifier: 'x1' });
    const { transactions } = await ok('list_transactions');
    const row = (transactions as Body[]).find((entry) => entry.account_identifier === 'x1')!;
    expect(row.account).toMatchObject({ id: account.id, name: 'Bank' });
  });
});

// Contract "added transaction" (statement reconciliation RFC, M1): later tasks match and adjust these rows.
describe('contract: added transaction', () => {
  newLedgerForEach();

  it('has the fields of a row, its account by direct reference and an adjustment history', async () => {
    await setUp();
    const { account } = await accounts({ action: 'add_account', provider: 'standalone', name: 'Cash' });
    const { card } = await accounts({ action: 'add_card', provider: 'standalone', account_id: account.id, name: 'Prepaid' });
    const entry = {
      account_id: account.id, card_id: (card as Body).id, date: '2026-06-01', description: 'Lunch', direction: 'out', amount: '1.00',
      currency: 'THB',
    };
    expect(await call('add_transactions', { transactions: [entry] })).toMatchObject({ isError: true });
    const [added] = (await ok('add_transactions', { transactions: [entry], idempotency_key: 'k' })).transactions as Body[];
    const rows = (await ok('list_transactions')).transactions as Body[];
    const bankRow = rows.find((row) => row.origin === 'line')!;
    expect(Object.keys(added).sort()).toEqual(Object.keys(bankRow).sort());
    expect(added).toMatchObject({
      origin: 'manual', revision: 1, account: { id: account.id }, card: { id: (card as Body).id }, account_identifier: null,
    });

    const adjust = (operation: string, revision: number): Promise<Body> => ok('adjust_transactions', {
      adjustments: [{ transaction_id: added.id, expected_revision: revision, operation, reason: 'r', evidence: 'e' }],
      idempotency_key: `${operation}-${revision}`,
    });
    await adjust('hide', 1);
    await adjust('restore', 2);
    expect(await call('adjust_transactions', { adjustments: [] })).toMatchObject({ isError: true });
    const [row] = (await ok('list_transactions', { transaction_ids: [added.id], include_adjustment_history: true })).transactions as Body[];
    expect(row.revision).toBe(3);
    for (const step of row.adjustment_history as Body[]) {
      expect(Object.keys(step).sort()).toEqual(['actor', 'at', 'evidence', 'new_values', 'old_values', 'operation', 'reason', 'revision']);
      expect(step.actor).toBe('owner');
    }
  });
});

// The acceptance of changed evidence: what later operations of a correction extend.
describe('contract: accepted evidence', () => {
  newLedgerForEach();

  const entry = (id: string, more: Args = {}): Args =>
    ({ transaction_id: id, expected_revision: 2, operation: 'accept_evidence', reason: 'r', evidence: 'e', ...more });
  const adjust = (adjustment: Args, key: string): Promise<CallToolResult> =>
    call('adjust_transactions', { adjustments: [adjustment], idempotency_key: key });

  /** The first bank row of the ledger, hidden, with a message that then says another amount. */
  async function changedRow(): Promise<string> {
    await setUp();
    const [found] = (await ok('list_transactions')).transactions as Body[];
    await ok('adjust_transactions', {
      adjustments: [entry(found.id as string, { expected_revision: 1, operation: 'hide' })], idempotency_key: 'hide',
    });
    const db = new Database(join(root, 'bank.db'));
    db.prepare('UPDATE ledger_message_evidence SET amount = amount + 1').run();
    db.close();
    return found.id as string;
  }

  it('answers with the row and keeps the step in the history', async () => {
    const id = await changedRow();
    const answer = await ok('adjust_transactions', { adjustments: [entry(id)], idempotency_key: 'accept' });
    expect(answer.adjusted).toEqual([{ transaction_id: id, revision: 3, hidden: true, evidence_changed: false }]);
    const [row] = (await ok('list_transactions', { transaction_ids: [id], include_adjustment_history: true })).transactions as Body[];
    expect((row.adjustment_history as Body[]).at(-1)).toEqual({
      operation: 'accept_evidence', actor: 'owner', reason: 'r', evidence: 'e', at: expect.any(Number) as number, revision: 3,
      old_values: { evidence_changed: true }, new_values: { evidence_changed: false },
    });
  });

  it.each<[string, unknown]>([['account_id', 'a'], ['link_id', 'l'], ['owner_confirmed', true]])('takes no %s', async (field, value) => {
    const result = await adjust(entry('t', { [field]: value }), 'k');
    expect(result.structuredContent).toMatchObject({ error: { code: 'invalid_argument', details: { field: `adjustments[0].${field}` } } });
  });

  it('has no operation investigate', async () => {
    const result = await adjust(entry('t', { operation: 'investigate' }), 'k');
    expect(result.structuredContent).toMatchObject({ error: { code: 'invalid_argument', details: { field: 'adjustments[0].operation' } } });
  });
});

describe('contract: correction of a payment', () => {
  newLedgerForEach();

  const entry = (id: string, more: Args = {}): Args =>
    ({ transaction_id: id, expected_revision: 1, operation: 'correct', reason: 'r', evidence: 'e', correction: { amount: '1.00' }, ...more });
  const keys = (value: unknown): string[] => Object.keys(value as Body).sort();

  async function firstRow(): Promise<string> {
    await setUp();
    return ((await ok('list_transactions')).transactions as Body[])[0].id as string;
  }

  it('answers with exactly these fields, and the history with these', async () => {
    const id = await firstRow();
    const answer = await ok('adjust_transactions', { adjustments: [entry(id)], idempotency_key: 'c' });
    expect(keys((answer.adjusted as Body[])[0])).toEqual([
      'account_id', 'amount', 'base_amount', 'card_id', 'converted', 'corrected', 'currency', 'date', 'hidden', 'occurred_at', 'rate',
      'revision', 'settlement', 'transaction_id',
    ]);
    await ok('adjust_transactions', { adjustments: [entry(id, { operation: 'revert', correction: undefined, expected_revision: 2 })], idempotency_key: 'r' });
    const [row] = (await ok('list_transactions', { transaction_ids: [id], include_adjustment_history: true })).transactions as Body[];
    const values = ['account_id', 'amount', 'base_amount', 'card_id', 'currency', 'date', 'occurred_at', 'rate'];
    const [corrected, reverted] = row.adjustment_history as Body[];
    expect(keys(corrected.old_values)).toEqual(values);
    expect(keys(reverted.new_values)).toEqual([...values, 'settled_entry'].sort());
  });

  it('gives the details of a refusal', async () => {
    const id = await firstRow();
    const result = await call('adjust_transactions', { adjustments: [entry(id, { expected_revision: 7 })], idempotency_key: 's' });
    expect(result.structuredContent).toMatchObject({
      error: { code: 'conflict', details: { stale: [{ field: 'adjustments[0]', transaction_id: id, current_revision: 1 }] } },
    });
  });

  it.each<[string, Args, string]>([
    ['a correct without correction', { correction: undefined }, 'correction'],
    ['correction with hide', { operation: 'hide' }, 'correction'],
    ['a currency without an amount', { correction: { currency: 'USD' } }, 'correction.currency'],
  ])('names the field of %s', async (_name, more, field) => {
    const result = await call('adjust_transactions', { adjustments: [entry('t', more)], idempotency_key: 'f' });
    expect(result.structuredContent).toMatchObject({ error: { code: 'invalid_argument', details: { field: `adjustments[0].${field}` } } });
  });
});

// Contract "saved version" (statement reconciliation RFC, M1): later tasks read these ids and keys.
describe('contract: saved version', () => {
  newLedgerForEach();

  const keys = (value: Body): string[] => Object.keys(value).sort();
  const tool = (args: Args): Promise<Body> => ok('reconcile_transactions', args);

  it('keeps the ids of a version and refuses a save that names too little', async () => {
    await setUp();
    const [{ id }] = (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank' }).then((body) => [body.account])) as Body[];
    const entry = { page: 1, posting_date: '2026-05-01', description: 'Shop', direction: 'debit', billed_amount: '1.00' };
    const statement = {
      account_id: id as string, statement_date: '2026-05-02', currency: 'THB', page_count: 2, pages: [1], sections: [{ entries: [entry] }],
    };
    const preview = await tool({ action: 'preview', statement });
    expect(keys(preview)).toEqual([
      'automatic_actions', 'checks', 'current_revision', 'entries', 'overlaps', 'problems', 'replacement', 'save_as', 'state', 'statement_id',
      'validation_token', 'warnings',
    ]);
    const args = { action: 'save', statement, validation_token: preview.validation_token as string };
    expect(await call('reconcile_transactions', args)).toMatchObject({ isError: true });
    expect(await call('reconcile_transactions', { action: 'save', statement, idempotency_key: 'k' })).toMatchObject({ isError: true });
    const saved = await tool({ ...args, idempotency_key: 'k' });
    expect(keys(saved)).toEqual(['overlaps', 'problems', 'reused', 'revision', 'state', 'statement_id', 'version', 'version_id']);

    const read = await tool({ action: 'get', statement_id: saved.statement_id as string });
    expect(keys(read.statement as Body)).toEqual([
      'account', 'automatic_actions', 'bank_reference', 'cards', 'closed_at', 'covers_account', 'created_at', 'currency', 'entries',
      'overlaps', 'period_basis', 'period_from', 'period_to', 'problems', 'reopened', 'revision', 'state', 'statement_date', 'statement_id', 'updated_at',
      'version', 'version_id',
    ]);
    expect(keys(read.version as Body)).toEqual([
      'bank_reference', 'checks', 'created_at', 'currency', 'page_count', 'pages', 'period_basis', 'period_from', 'period_to',
      'problems', 'state', 'statement_date', 'version', 'version_id', 'warnings',
    ]);
    expect(keys((read.entries as Body[])[0])).toEqual([
      'billed_amount', 'card_id', 'description', 'direction', 'entry_id', 'original_amount', 'original_currency', 'page', 'posting_date',
      'section', 'transaction_date', 'transaction_time',
    ]);

    const whole = { ...statement, pages: [1, 2] };
    const correction = { action: 'preview', statement: whole, statement_id: saved.statement_id as string };
    const { validation_token } = await tool(correction);
    const named = { action: 'save', statement: whole, statement_id: saved.statement_id as string, validation_token: validation_token as string };
    expect(await call('reconcile_transactions', { ...named, idempotency_key: 'k2' })).toMatchObject({ isError: true });
    await tool({ ...named, expected_revision: 1, idempotency_key: 'k3' });
    const older = await tool({ action: 'get', statement_id: saved.statement_id as string, version_id: saved.version_id as string });
    expect(older.entries).toEqual(read.entries);

    const other = { ...whole, statement_date: '2026-05-02', bank_reference: 'second' };
    expect((await tool({ action: 'preview', statement: other })).automatic_actions).toEqual({ allowed: false, blocked_by: ['draft', 'overlap'] });
  });
});

// Contract "links" (statement reconciliation RFC, M2): later tasks read these keys.
describe('contract: links', () => {
  newLedgerForEach();

  const keys = (value: Body): string[] => Object.keys(value).sort();
  const error = async (args: Args): Promise<Body> => ((await call('reconcile_transactions', args)).structuredContent as Body).error;

  /** A payment of the bank chat and a saved bill with its entry; the arguments that link the two. */
  async function billOfPayment(): Promise<Args> {
    await setUp();
    const { account } = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank', identifier: 'x1' });
    pay(BANK, '-100.00 THB 2026-06-01 lunch');
    const entry = { page: 1, transaction_date: '2026-06-01', description: 'lunch', direction: 'debit', billed_amount: '100.00' };
    const statement = {
      account_id: account.id as string, statement_date: '2026-06-05', currency: 'THB', period_from: '2026-05-06', period_to: '2026-06-05',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '100.00',
      sections: [{ opening_balance: '0.00', closing_balance: '100.00', entries: [entry] }],
    };
    const { validation_token } = await ok('reconcile_transactions', { action: 'preview', statement });
    const { statement_id } = await ok('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: 'l' });
    const compared = await ok('reconcile_transactions', { action: 'compare', statement_id });
    const [item] = (compared.items as Body[]).filter((one) => one.entry !== null);
    const [row] = (await ok('list_transactions')).transactions as Body[];
    return {
      action: 'link', statement_id: statement_id as string, comparison_token: compared.comparison_token as string,
      links: [{ entry_id: item.entry.entry_id as string, transaction_id: row.id as string, owner_confirmed: true, reason: 'Mine.' }],
      idempotency_key: 'link',
    };
  }

  const token = async (statementId: unknown): Promise<string> =>
    (await ok('reconcile_transactions', { action: 'compare', statement_id: statementId })).comparison_token as string;

  const pairKeys = [
    'account_id', 'card_id', 'date', 'entry_id', 'link_id', 'link_revision', 'occurred_at', 'revision', 'transaction_id',
  ];

  it('keeps the shapes of both answers, of a refused pair and of a row', async () => {
    const args = await billOfPayment();
    const linked = await ok('reconcile_transactions', args);
    expect(keys(linked)).toEqual(['linked', 'statement_id']);
    const [pair] = linked.linked as Body[];
    expect(keys(pair)).toEqual(pairKeys);
    const [{ statement_links: [link] }] = (await ok('list_transactions')).transactions as Body[];
    expect(keys(link as Body)).toEqual(['entry_id', 'link_id', 'linked_at', 'revision', 'statement_date', 'statement_id']);

    const again = { ...args, comparison_token: await token(args.statement_id), idempotency_key: 'again' };
    const refused = await error(again);
    expect(refused.code).toBe('conflict');
    expect(keys((refused.details.refused as Body[])[0])).toEqual(['entry_id', 'field', 'link_id', 'reason', 'transaction_id']);

    const unlinked = await ok('reconcile_transactions', {
      action: 'unlink', statement_id: args.statement_id, comparison_token: await token(args.statement_id), link_id: pair.link_id,
      expected_revision: 1, reason: 'Wrong.', idempotency_key: 'unlink',
    });
    expect(keys(unlinked)).toEqual([...pairKeys, 'statement_id'].sort());
  });

  it('refuses both while the writes are off', async () => {
    const args = await billOfPayment();
    await client.close();
    await server.close();
    store.close();
    await connect({ reconciliationWrites: false });
    const off = { code: 'conflict', details: { reason: 'writes_disabled' } };
    expect(await error(args)).toMatchObject(off);
    expect(await error({
      action: 'unlink', statement_id: args.statement_id, comparison_token: 't', link_id: 'l', expected_revision: 1, reason: 'r',
      idempotency_key: 'u',
    })).toMatchObject(off);
  });
});

// Contract "comparison" (statement reconciliation RFC, M1): later tasks read these keys and the token.
describe('contract: comparison', () => {
  newLedgerForEach();

  const keys = (value: Body): string[] => Object.keys(value).sort();

  it('keeps the shape of an answer and refuses an old token inside a write', async () => {
    await setUp();
    const [{ id }] = (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank', identifier: 'x1' })
      .then((body) => [body.account])) as Body[];
    const entry = { page: 1, posting_date: '2026-06-01', description: 'lunch', direction: 'debit', billed_amount: '100.00' };
    const statement = {
      account_id: id as string, statement_date: '2026-06-05', currency: 'THB', period_from: '2026-05-06', period_to: '2026-06-05',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '100.00',
      sections: [{ opening_balance: '0.00', closing_balance: '100.00', entries: [entry] }],
    };
    const { validation_token } = await ok('reconcile_transactions', { action: 'preview', statement });
    const { statement_id } = await ok('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: 'c' });
    const answer = await ok('reconcile_transactions', { action: 'compare', statement_id });
    expect(keys(answer)).toEqual([
      'arithmetic', 'automatic_actions', 'base_currency', 'closure', 'comparison_token', 'counts', 'gaps', 'items', 'next_cursor', 'scope', 'sources',
      'statement',
    ]);
    const items = answer.items as Body[];
    const [own] = items.filter((item) => item.entry !== null);
    const itemKeys = [
      'automatic_action', 'entry', 'link', 'messages', 'messages_total', 'reasons', 'resolved', 'result', 'settlement', 'transactions',
      'transactions_total',
    ];
    expect([keys(own), keys(items.at(-1)!)]).toEqual([itemKeys, itemKeys]);
    expect(keys((own.transactions as Body[])[0])).toEqual([
      'account_id', 'amount', 'base_amount', 'card_id', 'currency', 'date', 'direction', 'duplicate_of', 'evidence_changed', 'hidden', 'id',
      'merchant_code', 'occurred_at', 'origin', 'possible_duplicates', 'revision',
    ]);
    expect(keys(own.automatic_action as Body)).toEqual(['action', 'allowed', 'blocked_by']);
    for (const item of items.filter((one) => one.entry !== null)) {
      expect([typeof item.result, typeof (item.automatic_action as Body).allowed]).toEqual(['string', 'boolean']);
    }
    const current = (token: string) => () => store.write(OWNER, {}, () =>
      store.bankStatements.comparison.requireCurrent(OWNER, statement_id as string, token));
    expect(current(answer.comparison_token as string)).not.toThrow();
    expect(current('old')).toThrow(expect.objectContaining({ code: 'conflict', details: { reason: 'stale_comparison' } }));
  });
});

// Contract "entries of a statement" (statement reconciliation RFC, M1): later tasks read these keys.
describe('contract: entries of a statement', () => {
  newLedgerForEach();

  const keys = (value: Body): string[] => Object.keys(value).sort();
  const error = async (args: Args): Promise<Body> => ((await call('add_transactions', args)).structuredContent as Body).error;

  /** A saved bill of two entries, one without a purchase day; the arguments that add the first. */
  async function billOfMissing(): Promise<Args> {
    await setUp();
    const { account } = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank', identifier: 'x1' });
    const entries = [
      { page: 1, transaction_date: '2026-05-20', description: 'bookshop', direction: 'debit', billed_amount: '777.00' },
      { page: 1, posting_date: '2026-06-02', description: 'fee', direction: 'debit', billed_amount: '5.00' },
    ];
    const statement = {
      account_id: account.id as string, statement_date: '2026-06-05', currency: 'THB', period_from: '2026-05-06', period_to: '2026-06-05',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '782.00',
      sections: [{ opening_balance: '0.00', closing_balance: '782.00', entries }],
    };
    const { validation_token } = await ok('reconcile_transactions', { action: 'preview', statement });
    const { statement_id } = await ok('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: 'e' });
    const compared = await ok('reconcile_transactions', { action: 'compare', statement_id });
    const [item] = (compared.items as Body[]).filter((one) => one.entry !== null);
    return {
      statement_id: statement_id as string, comparison_token: compared.comparison_token as string,
      entries: [{ entry_id: item.entry.entry_id as string }], idempotency_key: 'add',
    };
  }

  const one = { transactions: [{ account_id: 'a', date: '2026-06-01', description: 'd', direction: 'out', amount: '1.00', currency: 'THB' }] };
  const named = { entry_id: 'e' };
  const good = { statement_id: 's', comparison_token: 't', entries: [named], idempotency_key: 'k' };
  const without = (name: string): Args => Object.fromEntries(Object.entries(good).filter(([key]) => key !== name));

  it.each<[string, Args, string]>([
    ['both forms', { ...good, ...one }, 'transactions'],
    ['transactions with a token', { ...one, comparison_token: 't', idempotency_key: 'k' }, 'transactions'],
    ['neither form', { idempotency_key: 'k' }, 'transactions'],
    ['no statement', without('statement_id'), 'statement_id'],
    ['no token', without('comparison_token'), 'comparison_token'],
    ['no entries', without('entries'), 'entries'],
    ['an empty list', { ...good, entries: [] }, 'entries'],
    ['101 entries', { ...good, entries: Array.from({ length: 101 }, (_, index) => ({ entry_id: `e${index}` })) }, 'entries'],
    ['an entry named twice', { ...good, entries: [named, named] }, 'entries[1].entry_id'],
    ['no day', { ...good, entries: [{ ...named, date: '2026-02-30' }] }, 'entries[0].date'],
    ['a fact beside an entry', { ...good, entries: [{ ...named, amount: '1.00' }] }, 'entries[0].amount'],
    ['no key', without('idempotency_key'), 'idempotency_key'],
  ])('refuses %s before any fetch', async (_, args, field) => {
    await setUp();
    const asked = [vi.spyOn(port, 'catchUp'), vi.spyOn(port, 'fetchRange')];
    expect(await error(args)).toMatchObject({ code: 'invalid_argument', details: { field } });
    for (const fetch of asked) expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the shapes of an answer and of a refused entry', async () => {
    const args = await billOfMissing();
    const answer = await ok('add_transactions', args);
    const rows = (await ok('list_transactions')).transactions as Body[];
    expect(keys(answer)).toEqual(['base_currency', 'transactions', 'unvalued']);
    expect(keys((answer.transactions as Body[])[0])).toEqual(keys(rows[0]));

    const compared = await ok('reconcile_transactions', { action: 'compare', statement_id: args.statement_id });
    const entries = (compared.items as Body[]).filter((item) => item.entry !== null).map((item) => ({ entry_id: item.entry.entry_id }));
    const refused = await error({ ...args, comparison_token: compared.comparison_token, entries, idempotency_key: 'two' });
    expect(refused.code).toBe('conflict');
    expect((refused.details.refused as Body[]).map(keys)).toEqual([
      ['entry_id', 'field', 'link_id', 'reason', 'transaction_id'], ['entry_id', 'field', 'reason'],
    ]);
  });

  it('refuses while the writes are off, before setup, and for an entry of another owner', async () => {
    expect(await error(good)).toMatchObject({ code: 'setup_required' });
    const args = await billOfMissing();
    expect(await error({ ...args, entries: [{ entry_id: 'nobody' }] })).toMatchObject({
      code: 'not_found', details: { field: 'entries[0].entry_id' },
    });
    await client.close();
    await server.close();
    store.close();
    await connect({ reconciliationWrites: false });
    expect(await error(args)).toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
  });

  it('gives an element of transactions no entry', async () => {
    const { tools } = await client.listTools();
    const schema = tools.find((tool) => tool.name === 'add_transactions')!.inputSchema.properties as Body;
    expect(Object.keys(schema.transactions.items.properties)).not.toContain('entry_id');
    expect(Object.keys(schema.entries.items.properties)).toEqual(['entry_id', 'date', 'owner_confirmed', 'reason']);
  });
});

// Contract "refund pairs" (statement reconciliation RFC, M1): later tasks read these keys.
describe('contract: refund pairs', () => {
  newLedgerForEach();

  const keys = (value: Body): string[] => Object.keys(value).sort();

  /** A purchase and a credit of one amount in a wallet; the arguments that pair the two. */
  async function twoOfOneAmount(): Promise<Args> {
    await setUp();
    const { account } = await accounts({ action: 'add_account', provider: 'standalone', name: 'Cash' });
    const entry = { account_id: account.id, date: '2026-06-01', description: 'Lunch', amount: '1.00', currency: 'THB' };
    const added = await ok('add_transactions', {
      transactions: [{ ...entry, direction: 'out' }, { ...entry, direction: 'in' }], idempotency_key: 'two',
    });
    const [purchase, credit] = added.transactions as Body[];
    return {
      adjustments: [{
        transaction_id: purchase.id, expected_revision: 1, operation: 'pair_refund', refund_id: credit.id, refund_revision: 1,
        reason: 'r', evidence: 'e',
      }],
      idempotency_key: 'pair',
    };
  }

  const error = async (args: Args): Promise<Body> => ((await call('adjust_transactions', args)).structuredContent as Body).error;

  it('keeps the shapes of an answer and of a paired row', async () => {
    const args = await twoOfOneAmount();
    const answer = await ok('adjust_transactions', args);
    const [adjusted] = answer.adjusted as Body[];
    expect(keys(adjusted)).toEqual(['hidden', 'refund', 'revision', 'transaction_id']);
    expect(keys(adjusted.refund as Body)).toEqual(['revision', 'transaction_id']);
    const [row] = (await ok('list_transactions')).transactions as Body[];
    expect(keys(row.refund_pair as Body)).toEqual(['date', 'fits', 'transaction_id']);
  });

  it('knows no refund of another owner, and refuses both operations while the writes are off', async () => {
    const args = await twoOfOneAmount();
    const [entry] = args.adjustments as Body[];
    expect(await error({ ...args, adjustments: [{ ...entry, refund_id: 'nobody' }] })).toMatchObject({
      code: 'not_found', details: { field: 'adjustments[0].refund_id' },
    });
    await client.close();
    await server.close();
    store.close();
    await connect({ reconciliationWrites: false });
    const off = { code: 'conflict', details: { reason: 'writes_disabled' } };
    expect(await error(args)).toMatchObject(off);
    const { transaction_id, expected_revision, reason, evidence } = entry;
    const undo = { transaction_id, expected_revision, reason, evidence };
    expect(await error({ adjustments: [{ ...undo, operation: 'unpair_refund' }], idempotency_key: 'un' })).toMatchObject(off);
  });
});

// Contract "replacing a statement" (statement reconciliation RFC, M1): later tasks read these keys.
describe('contract: replacing a statement', () => {
  newLedgerForEach();

  const keys = (value: Body): string[] => Object.keys(value).sort();
  const error = async (args: Args): Promise<Body> => ((await call('reconcile_transactions', args)).structuredContent as Body).error as Body;
  const tool = (args: Args): Promise<Body> => ok('reconcile_transactions', args);

  const entry = (amount: string, day = '2026-06-01') => ({
    page: 1, transaction_date: day, description: 'lunch', direction: 'debit', billed_amount: amount,
  });
  const billOf = (account: string, entries: Body[]): Body => {
    const total = entries.reduce((sum, one) => sum + Number(one.billed_amount), 0).toFixed(2);
    return {
      account_id: account, statement_date: '2026-06-05', currency: 'THB', period_from: '2026-05-06', period_to: '2026-06-05',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: total,
      sections: [{ opening_balance: '0.00', closing_balance: total, entries }],
    };
  };

  async function stageOf(statementId: string, statement: Body, key: string): Promise<Body> {
    const preview = await tool({ action: 'preview', statement, statement_id: statementId });
    return tool({
      action: 'stage', statement, statement_id: statementId, expected_revision: preview.current_revision as number,
      validation_token: (preview.replacement as Body).validation_token as string, idempotency_key: key,
    });
  }

  let accountId: string;

  /** A payment linked to a saved bill, and a changed bill staged beside it; the statement id. */
  async function staged(): Promise<string> {
    await setUp();
    const { account } = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank', identifier: 'x1' });
    pay(BANK, '-100.00 THB 2026-06-01 lunch');
    accountId = account.id as string;
    const statement = billOf(account.id as string, [entry('100.00')]);
    const { validation_token } = await tool({ action: 'preview', statement });
    const { statement_id } = await tool({ action: 'save', statement, validation_token, idempotency_key: 'r-save' });
    const compared = await tool({ action: 'compare', statement_id });
    const [item] = (compared.items as Body[]).filter((one) => one.entry !== null);
    const [row] = (await ok('list_transactions')).transactions as Body[];
    await tool({
      action: 'link', statement_id, comparison_token: compared.comparison_token, idempotency_key: 'r-link',
      links: [{ entry_id: (item.entry as Body).entry_id as string, transaction_id: row.id as string, owner_confirmed: true, reason: 'Mine.' }],
    });
    await stageOf(statement_id as string, billOf(account.id as string, [entry('100.00', '2026-06-02'), entry('7.00')]), 'r-stage');
    return statement_id as string;
  }

  const reviewOf = (statementId: string): Promise<Body> => tool({ action: 'activate', statement_id: statementId });
  const confirming = (found: Body, more: Args = {}): Args => ({
    action: 'activate', statement_id: found.statement_id as string, confirm_token: found.confirm_token as string,
    expected_revision: found.current_revision as number, reason: 'A corrected bill.', idempotency_key: 'r-activate', ...more,
  });
  const movedTo = (found: Body): Args => {
    const [item] = found.items as Body[];
    return { decisions: [{ link_id: item.link_id as string, entry_id: (item.candidates as Body[])[0].entry_id as string }] };
  };

  it('keeps the shapes of the review, of each item and of the answer', async () => {
    const found = await reviewOf(await staged());
    expect(keys(found)).toEqual([
      'active', 'automatic', 'blocked_by', 'changes', 'confirm_token', 'current_revision', 'items', 'links', 'next_cursor', 'overlaps', 'sources',
      'staged', 'statement_id',
    ]);
    const versionKeys = [
      'bank_reference', 'cards', 'entries', 'period_from', 'period_to', 'problems', 'state', 'statement_date', 'version', 'version_id',
    ];
    expect([keys(found.active as Body), keys(found.staged as Body)]).toEqual([versionKeys, versionKeys]);
    const [link, ...others] = found.items as Body[];
    expect(keys(link)).toEqual([
      'added_from_statement', 'candidates', 'candidates_total', 'entry', 'kind', 'link_id', 'reasons', 'transaction',
    ]);
    expect(others.map(keys)).toEqual([['entry', 'kind'], ['entry', 'kind']]);

    const answer = await tool(confirming(found, movedTo(found)));
    expect(keys(answer)).toEqual([
      'dropped', 'kept', 'moved', 'overlaps_confirmed', 'previous_version_id', 'revision', 'statement_id', 'version', 'version_id',
    ]);
    expect(keys((answer.moved as Body[])[0])).toEqual([
      'account_id', 'card_id', 'date', 'entry_id', 'kind', 'link_id', 'link_revision', 'occurred_at', 'old_link_id', 'revision',
      'transaction_id',
    ]);
    const [row] = (await ok('list_transactions', { include_adjustment_history: true })).transactions as Body[];
    expect((row.adjustment_history as Body[]).map(({ operation }) => operation)).toEqual(['link', 'relink']);
  });

  it('shows the transaction of a link to review as the list does, with decimal amounts', async () => {
    const statementId = await staged();
    const [row] = (await ok('list_transactions')).transactions as Body[];
    const [link] = (await reviewOf(statementId)).items as Body[];
    expect(link.transaction).toEqual(row);
    expect(link.transaction).toMatchObject({ amount: '100.00', base_amount: '100.00' });
  });

  it('keeps the shape of a dropped link', async () => {
    const found = await reviewOf(await staged());
    const [item] = found.items as Body[];
    const answer = await tool(confirming(found, { decisions: [{ link_id: item.link_id as string, drop: true }] }));
    expect(keys((answer.dropped as Body[])[0])).toEqual(['kind', 'link_id', 'revision', 'still_counted', 'transaction_id']);
  });

  const confirmation = { confirm_token: 't', expected_revision: 1, reason: 'r', idempotency_key: 'k' };
  const activating = (more: Args): Args => ({ action: 'activate', statement_id: 's', ...confirmation, ...more });
  const decisions = (...list: unknown[]): Args => activating({ decisions: list });

  it.each<[Args, string]>([
    [{ action: 'activate' }, 'statement_id'],
    [{ action: 'activate', statement_id: 's', confirm_token: 't' }, 'expected_revision'],
    [activating({ reason: undefined }), 'reason'],
    [activating({ idempotency_key: undefined }), 'idempotency_key'],
    [activating({ confirm_token: undefined }), 'confirm_token'],
    [activating({ limit: 5 }), 'limit'],
    [activating({ cursor: 'c' }), 'cursor'],
    [{ action: 'activate', statement_id: 's', automatic: true }, 'automatic'],
    [{ action: 'activate', statement_id: 's', order_basis: 'printed' }, 'order_basis'],
    [activating({ automatic: false }), 'automatic'],
    [activating({ automatic: 'true' }), 'automatic'],
    [activating({ automatic: 1 }), 'automatic'],
    [activating({ automatic: null }), 'automatic'],
    [activating({ automatic: true, order_basis: 'printed', decisions: [] }), 'decisions'],
    [activating({ automatic: true, order_basis: 'printed', overlap_ids: ['o'] }), 'overlap_ids'],
    [activating({ automatic: true, decisions: [], overlap_ids: ['o'] }), 'decisions'],
    [activating({ automatic: true }), 'order_basis'],
    [activating({ automatic: true, order_basis: 'bank' }), 'order_basis'],
    [activating({ automatic: true, order_basis: true }), 'order_basis'],
    [activating({ order_basis: 'owner' }), 'order_basis'],
    [{ action: 'activate', statement_id: 's', decisions: [] }, 'decisions'],
    [{ action: 'activate', statement_id: 's', overlap_ids: ['o'] }, 'overlap_ids'],
    [activating({ comparison_token: 't' }), 'comparison_token'],
    [activating({ reason: ' ' }), 'reason'],
    [activating({ reason: 'r'.repeat(501) }), 'reason'],
    [activating({ reason: '4111 1111 1111 1111' }), 'reason'],
    [activating({ decisions: {} }), 'decisions'],
    [decisions(), 'decisions'],
    [decisions(...Array.from({ length: 501 }, (_, at) => ({ link_id: `l${at}`, drop: true }))), 'decisions'],
    [decisions('l'), 'decisions[0]'],
    [decisions({ drop: true }), 'decisions[0].link_id'],
    [decisions({ link_id: 'l' }), 'decisions[0].entry_id'],
    [decisions({ link_id: 'l', drop: false }), 'decisions[0].drop'],
    [decisions({ link_id: 'l', drop: true }, { link_id: 'm', entry_id: 'e', drop: true }), 'decisions[1].drop'],
    [decisions({ link_id: 'l', drop: true, note: 'x' }), 'decisions[0].note'],
    [decisions({ link_id: 'l', drop: true }, { link_id: 'l', drop: true }), 'decisions[1].link_id'],
    [decisions({ link_id: 'l', entry_id: 'e' }, { link_id: 'm', entry_id: 'e' }), 'decisions[1].entry_id'],
    [activating({ overlap_ids: [] }), 'overlap_ids'],
    [activating({ overlap_ids: Array.from({ length: 101 }, (_, at) => `o${at}`) }), 'overlap_ids'],
    [activating({ overlap_ids: ['o', 'o'] }), 'overlap_ids[1]'],
  ])('refuses the arguments %j before any fetch and stores nothing', async (args, field) => {
    await setUp();
    const fetches = [vi.spyOn(port, 'catchUp'), vi.spyOn(port, 'fetchRange')];
    const found = await error(args);
    expect([found.code, found.details]).toEqual(['invalid_argument', { field }]);
    for (const fetch of fetches) expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps a text of the owner and of the bill out of the answer, the file and the log', async () => {
    const found = await reviewOf(await staged());
    const written: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void written.push(args));
    const refused = await error(confirming(found, { reason: 'card 4111 1111 1111 1111' }));
    spy.mockRestore();
    expect(JSON.stringify([refused, written])).not.toContain('4111');
    const db = new Database(join(root, 'bank.db'), { readonly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
    expect(JSON.stringify(tables.map((name) => db.prepare(`SELECT * FROM "${name}"`).all()))).not.toContain('4111');
    db.close();
  });

  it('answers a retried switch the same, and nothing while the writes are off', async () => {
    const found = await reviewOf(await staged());
    const args = confirming(found, movedTo(found));
    const answer = await tool(args);
    expect(await tool(args)).toEqual(answer);
    const statementId = found.statement_id as string;
    await stageOf(statementId, billOf(accountId, [entry('100.00', '2026-06-03'), entry('7.00')]), 'r-stage-2');
    const readable = async (): Promise<Body> => {
      // The times of the fetch move with the clock.
      return { ...await reviewOf(statementId), sources: undefined };
    };
    const before = await readable();
    await client.close();
    await server.close();
    store.close();
    await connect({ reconciliationWrites: false });
    expect(await tool(args)).toEqual(answer);
    const off = { code: 'conflict', details: { reason: 'writes_disabled' } };
    expect(await error({ ...args, idempotency_key: 'other' })).toMatchObject(off);
    expect(await readable()).toEqual(before);
  });
});

// Contract "settlements" (statement reconciliation RFC, M2): later tasks read these keys.
describe('contract: settlements', () => {
  newLedgerForEach();

  const tool = (args: Args): Promise<Body> => ok('reconcile_transactions', args);
  const error = async (args: Args): Promise<Body> => ((await call('adjust_transactions', args)).structuredContent as Body).error as Body;
  const rowOf = async (id: string): Promise<Body> => ((await ok('list_transactions', { transaction_ids: [id] })).transactions as Body[])[0];

  /** A purchase of 100.00 USD in a wallet, valued at 2, or of another amount, linked to an entry billed at 250.00 THB. */
  async function linkedPurchase(amount = '100.00', currency = 'USD'): Promise<{ id: string; linkId: string }> {
    await setUp();
    const { account } = await accounts({ action: 'add_account', provider: 'standalone', name: 'Cash' });
    const [{ id }] = (await ok('add_transactions', {
      transactions: [{ account_id: account.id, date: '2026-06-01', description: 'Lunch', direction: 'out', amount, currency }],
      idempotency_key: 'lunch',
    })).transactions as Body[];
    const entry = {
      page: 1, transaction_date: '2026-06-01', description: 'lunch', direction: 'debit', billed_amount: '250.00',
      original_amount: '100.00', original_currency: 'USD',
    };
    const statement = {
      account_id: account.id, statement_date: '2026-06-03', currency: 'THB', period_from: '2026-06-01', period_to: '2026-06-03',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '250.00',
      sections: [{ opening_balance: '0.00', closing_balance: '250.00', entries: [entry] }],
    };
    const { validation_token } = await tool({ action: 'preview', statement });
    const { statement_id } = await tool({ action: 'save', statement, validation_token, idempotency_key: 'bill' });
    const compared = await tool({ action: 'compare', statement_id });
    const linked = await tool({
      action: 'link', statement_id, comparison_token: compared.comparison_token, idempotency_key: 'link',
      links: [{ entry_id: (compared.items as Body[])[0].entry.entry_id, transaction_id: id, owner_confirmed: true, reason: 'mine' }],
    });
    return { id: id as string, linkId: (linked.linked as Body[])[0].link_id as string };
  }

  /** Changes a fact of the purchase after it was linked, as a new reading of its message does. */
  const change = (id: string, set: string): void => {
    const db = new Database(join(root, 'bank.db'));
    db.prepare(`UPDATE ledger_transactions SET ${set} WHERE id = ?`).run(id);
    db.close();
  };

  const settlementOf = async (id: string, operation: string, more: Args = {}): Promise<Args> => ({
    adjustments: [{ transaction_id: id, expected_revision: (await rowOf(id)).revision, operation, reason: 'r', evidence: 'e', ...more }],
    idempotency_key: operation,
  });

  it('keeps the shapes of an answer and of a settled row', async () => {
    const { id, linkId } = await linkedPurchase();
    const settlement = { billed_amount: '250.00', valuation: { base_amount: '200.00', rate: '2' }, original: null };
    const [adjusted] = (await ok('adjust_transactions', await settlementOf(id, 'set_settlement', { link_id: linkId, owner_confirmed: true })))
      .adjusted as Body[];
    expect(adjusted).toEqual({
      transaction_id: id, revision: expect.any(Number), hidden: false, base_amount: '250.00', rate: null, converted: false, settlement,
    });
    expect(await rowOf(id)).toMatchObject({
      amount: '100.00', currency: 'USD', base_amount: '250.00', rate: null, converted: false, settlement,
    });
  });

  const ADOPT = { adopt_original: true, owner_confirmed: true };
  const OWN = { amount: '240.00', currency: 'THB' };
  /** A purchase of 240.00 THB of the owner's hand, linked to the entry of 100.00 USD. */
  const bahtPurchase = (): Promise<{ id: string; linkId: string }> => linkedPurchase('240.00', 'THB');
  const adoptionOf = (made: { id: string; linkId: string }): Promise<Args> =>
    settlementOf(made.id, 'set_settlement', { link_id: made.linkId, ...ADOPT });

  it('keeps the shapes of an adoption', async () => {
    const made = await bahtPurchase();
    const settlement = { billed_amount: '250.00', valuation: { base_amount: '240.00', rate: null }, original: OWN };
    const [adjusted] = (await ok('adjust_transactions', await adoptionOf(made))).adjusted as Body[];
    expect(adjusted).toEqual({
      transaction_id: made.id, revision: expect.any(Number), hidden: false, amount: '100.00', currency: 'USD',
      base_amount: '250.00', rate: null, converted: false, settlement,
    });
    expect(await rowOf(made.id)).toMatchObject({
      amount: '100.00', currency: 'USD', base_amount: '250.00', rate: null, converted: false, settlement,
    });
  });

  it('says why an original cannot be adopted', async () => {
    const made = await linkedPurchase();
    expect(await error(await adoptionOf(made))).toMatchObject({
      code: 'conflict', details: { not_adoptable: [{ field: 'adjustments[0]', transaction_id: made.id, because: 'payment_foreign' }] },
    });
  });

  it('names the other side of a pair that stands in the way of an adoption', async () => {
    const made = await bahtPurchase();
    const { account } = await accounts({ action: 'add_account', provider: 'standalone', name: 'Wallet' });
    const [{ id: credit }] = (await ok('add_transactions', {
      transactions: [{ account_id: account.id, date: '2026-06-02', description: 'Back', direction: 'in', ...OWN }],
      idempotency_key: 'back',
    })).transactions as Body[];
    await ok('adjust_transactions', await settlementOf(made.id, 'pair_refund', {
      refund_id: credit, refund_revision: (await rowOf(credit as string)).revision,
    }));
    expect(await error(await adoptionOf(made))).toMatchObject({
      code: 'conflict', details: { paired: [{ field: 'adjustments[0]', transaction_id: made.id, refund_pair: credit }] },
    });
  });

  it('adopts nothing while the writes are off, but answers a stored key', async () => {
    const made = await bahtPurchase();
    const args = await adoptionOf(made);
    const answer = await ok('adjust_transactions', args);
    const read = async (): Promise<unknown> => [await rowOf(made.id), await ok('analyze_transactions', {})];
    const before = await read();
    await client.close();
    await server.close();
    store.close();
    await connect({ reconciliationWrites: false });
    expect(await ok('adjust_transactions', args)).toEqual(answer);
    const off = await error({ ...args, idempotency_key: 'other' });
    expect(off).toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    expect(await read()).toEqual(before);
  });

  it('adopts nothing for another owner who knows the link and the revision', async () => {
    const made = await bahtPurchase();
    const { revision } = await rowOf(made.id);
    store.addSource('u-bob', { provider: 'line', source_id: BANK, base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }, {});
    expect(() => store.adjustTransactions('u-bob', [{
      transaction_id: made.id, expected_revision: revision as number, operation: 'set_settlement', target: null, refund: null,
      link_id: made.linkId, owner_confirmed: true, adopt_original: true, reason: 'r', evidence: 'e',
    }], {})).toThrow(expect.objectContaining({ code: 'not_found' }));
    expect(await rowOf(made.id)).toMatchObject({ ...OWN, revision, settlement: null });
  });

  it('names what only the owner can settle, and why a pair does not fit', async () => {
    const { id, linkId } = await linkedPurchase();
    change(id, 'amount = 10100');
    expect(await error(await settlementOf(id, 'set_settlement', { link_id: linkId }))).toMatchObject({
      code: 'conflict', details: { not_settleable: [{ field: 'adjustments[0]', transaction_id: id, because: 'amount_differs' }] },
    });
  });

  it('names the blocks that only the yes of the owner lifts', async () => {
    const { id, linkId } = await linkedPurchase();
    change(id, "date = '2026-05-01'");
    expect(await error(await settlementOf(id, 'set_settlement', { link_id: linkId }))).toMatchObject({
      code: 'conflict', details: { needs_owner: [{ field: 'adjustments[0]', transaction_id: id, blocked_by: ['near_cutoff', 'evidence_changed'] }] },
    });
  });

  it('knows no purchase of another owner, and refuses both operations while the writes are off', async () => {
    const { id, linkId } = await linkedPurchase();
    const settle = await settlementOf(id, 'set_settlement', { link_id: linkId });
    const unsettle = await settlementOf(id, 'unset_settlement');
    const [entry] = settle.adjustments as Body[];
    expect(await error({ ...settle, adjustments: [{ ...entry, transaction_id: 'nobody' }] })).toMatchObject({ code: 'not_found' });
    await client.close();
    await server.close();
    store.close();
    await connect({ reconciliationWrites: false });
    const off = { code: 'conflict', details: { reason: 'writes_disabled' } };
    expect(await error(settle)).toMatchObject(off);
    expect(await error(unsettle)).toMatchObject(off);
  });

  describe('contract: automatic replacement', () => {
    const keysOf = (value: Body): string[] => Object.keys(value).sort();
    const SETTLED = [
      'base_amount', 'converted', 'entry_id', 'link_id', 'link_revision', 'old_base_amount', 'old_link_id', 'rate', 'revision',
      'settlement', 'transaction_id',
    ];
    const ANSWER = [
      'dropped', 'kept', 'moved', 'order_basis', 'overlaps_confirmed', 'previous_version_id', 'revision', 'settled', 'statement_id',
      'version', 'version_id',
    ];

    /** Stages the saved bill of the one linked purchase with another billed amount, and reviews it. */
    async function billedAnew(): Promise<Body> {
      const [saved] = (await tool({ action: 'list' })).statements as Body[];
      const statement_id = saved.statement_id as string;
      const [account] = ((await ok('manage_accounts', { action: 'list_accounts' })).accounts as Body[])
        .filter((one) => one.name === 'Cash');
      const statement = {
        account_id: account.id, statement_date: '2026-06-03', currency: 'THB', period_from: '2026-06-01', period_to: '2026-06-03',
        period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '260.00',
        sections: [{ opening_balance: '0.00', closing_balance: '260.00', entries: [{
          page: 1, transaction_date: '2026-06-01', description: 'lunch', direction: 'debit', billed_amount: '260.00',
          original_amount: '100.00', original_currency: 'USD',
        }] }],
      };
      const preview = await tool({ action: 'preview', statement, statement_id });
      await tool({
        action: 'stage', statement, statement_id, expected_revision: preview.current_revision,
        validation_token: (preview.replacement as Body).validation_token, idempotency_key: 'anew',
      });
      return tool({ action: 'activate', statement_id });
    }

    const accepting = (found: Body, key = 'accept'): Args => ({
      action: 'activate', statement_id: found.statement_id as string, confirm_token: found.confirm_token as string,
      expected_revision: found.current_revision as number, reason: 'Billed again.', automatic: true, order_basis: 'printed',
      idempotency_key: key,
    });

    it('keeps the shapes of the judgement, the answer, a settled purchase and its history', async () => {
      const made = await linkedPurchase();
      await ok('adjust_transactions', await settlementOf(made.id, 'set_settlement', { link_id: made.linkId, owner_confirmed: true }));
      const found = await billedAnew();
      expect(found.automatic).toEqual({ allowed: true, blocked_by: [] });
      const answer = await tool(accepting(found));
      expect(keysOf(answer)).toEqual(ANSWER);
      expect(answer).toMatchObject({ order_basis: 'printed', moved: [], dropped: [], overlaps_confirmed: [] });
      const [settled] = answer.settled as Body[];
      expect(keysOf(settled)).toEqual(SETTLED);
      const [row] = (await ok('list_transactions', { transaction_ids: [made.id], include_adjustment_history: true }))
        .transactions as Body[];
      const last = (row.adjustment_history as Body[]).at(-1)!;
      expect(keysOf(last)).toEqual([
        'actor', 'at', 'evidence', 'new_values', 'old_values', 'operation', 'order_basis', 'reason', 'revision',
      ]);
      expect(keysOf(last.new_values as Body)).toEqual(['base_amount', 'rate', 'settled_entry']);
    });

    it('keeps the shape of an adopted purchase', async () => {
      const made = await bahtPurchase();
      await ok('adjust_transactions', await adoptionOf(made));
      const answer = await tool(accepting(await billedAnew()));
      const [settled] = answer.settled as Body[];
      expect(keysOf(settled)).toEqual([...SETTLED, 'amount', 'currency'].sort());
    });

    it('keeps the refusal of a bill that needs the owner', async () => {
      const made = await linkedPurchase();
      change(made.id, 'hidden = 1');
      const found = await billedAnew();
      expect(found.automatic).toEqual({ allowed: false, blocked_by: ['hidden'] });
      const refusal = ((await call('reconcile_transactions', accepting(found))).structuredContent as Body).error as Body;
      expect(keysOf(refusal)).toEqual(['action', 'code', 'details', 'message']);
      expect(refusal).toMatchObject({ code: 'conflict', details: { reason: 'not_automatic', blocked_by: ['hidden'] } });
    });

    it('gives the answer of the activation by the owner neither key', async () => {
      await linkedPurchase();
      const found = await billedAnew();
      const [item] = (found.items as Body[]).filter((one) => one.link_id !== undefined);
      const answer = await tool({
        action: 'activate', statement_id: found.statement_id, confirm_token: found.confirm_token,
        expected_revision: found.current_revision, reason: 'mine', idempotency_key: 'by-owner',
        decisions: [{ link_id: item.link_id, drop: true }],
      });
      expect(answer).not.toHaveProperty('order_basis');
      expect(answer).not.toHaveProperty('settled');
    });
  });

  it('keeps the keys of the element of adjusted for every other operation', async () => {
    const made = await linkedPurchase();
    const run = async (id: string, operation: string, more: Args = {}): Promise<string[]> => {
      const [adjusted] = (await ok('adjust_transactions', await settlementOf(id, operation, more))).adjusted as Body[];
      return Object.keys(adjusted).sort();
    };
    await run(made.id, 'set_settlement', { link_id: made.linkId, owner_confirmed: true });
    expect(await run(made.id, 'unset_settlement'))
      .toEqual(['base_amount', 'converted', 'hidden', 'rate', 'revision', 'settlement', 'transaction_id']);
    const added = (await ok('add_transactions', {
      transactions: [{ account_id: (((await ok('manage_accounts', { action: 'list_accounts' })).accounts as Body[])[0]).id,
        date: '2026-06-02', description: 'Tea', direction: 'out', amount: '3.00', currency: 'THB' },
      { account_id: (((await ok('manage_accounts', { action: 'list_accounts' })).accounts as Body[])[0]).id,
        date: '2026-06-02', description: 'Back', direction: 'in', amount: '3.00', currency: 'THB' }],
      idempotency_key: 'more',
    })).transactions as Body[];
    const [tea, back] = added.map((one) => one.id as string);
    const PLAIN = ['hidden', 'revision', 'transaction_id'];
    expect(await run(tea, 'hide')).toEqual(PLAIN);
    expect(await run(tea, 'restore')).toEqual(PLAIN);
    await run(tea, 'pair_refund', { refund_id: back, refund_revision: (await rowOf(back)).revision });
    expect(await run(tea, 'unpair_refund')).toEqual(['hidden', 'refund', 'revision', 'transaction_id']);
    pay(BANK, '-10.00 THB 2026-06-03 bus FROM x9');
    const [loose] = ((await ok('list_transactions', {})).transactions as Body[])
      .filter((one) => JSON.stringify(one).includes('bus'));
    const bank = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank', identifier: 'x1' });
    const MOVED = ['account_id', 'card_id', 'date', 'hidden', 'occurred_at', 'revision', 'transaction_id'];
    expect(await run(loose.id as string, 'assign', { account_id: (bank.account as Body).id })).toEqual(MOVED);
    expect(await run(loose.id as string, 'revert')).toEqual(MOVED);
  });
});
