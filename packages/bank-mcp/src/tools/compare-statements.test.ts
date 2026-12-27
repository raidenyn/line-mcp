import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { MessageReader } from '@raidenyn/line-client';
import { registerBankTools, type BankToolDeps } from './index';
import { LedgerRefresher } from '../ledger/refresh';
import { LedgerStore } from '../ledger/ledger-store';
import type { SourceMessage, SourcePort } from '../ledger/source-port';
import { TemplateStore } from '../template-store';
import { PresetStore } from '../preset-store';
import { RegexExecutionError, RegexExecutor } from '../regex-executor';

type Args = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

const NOW = Date.parse('2027-01-10T05:00:00Z');
const BANK = 'c-bank';

let root: string;
let dbPath: string;
let store: LedgerStore;
let refresher: LedgerRefresher;
let templates: TemplateStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
let principal: Principal;
/** The `source_id` of every call of the source port. */
let asked: string[];
let lineDown: boolean;
let now: number;
let rates: ReturnType<typeof vi.fn<() => Promise<number | null>>>;
/** What the fake source holds of the LINE chat, by owner. */
let held: Map<string, SourceMessage[]>;

const context: RequestContext<Principal> = {
  get principal(): Principal {
    return principal;
  },
  get request(): RequestContext<Principal>['request'] {
    return {} as RequestContext<Principal>['request'];
  },
};

function port(owner: string): SourcePort {
  const lineMessages = (): SourceMessage[] => held.get(owner) ?? [];
  const failed = { ok: false, error: { code: 'unavailable', message: 'LINE is down' } } as const;
  return {
    catchUp: (source) => {
      asked.push(source.source_id);
      return Promise.resolve(lineDown ? failed : { ok: true, messages: [], caughtUpAt: now });
    },
    fetchRange: (source) => {
      asked.push(source.source_id);
      return Promise.resolve(lineDown ? failed : { ok: true, messages: lineMessages(), reachedStart: true });
    },
    read: (source) => {
      asked.push(source.source_id);
      return source.source_id === BANK ? lineMessages() : [];
    },
  };
}

async function open(options: { reconciliationWrites?: boolean } = {}): Promise<void> {
  store = new LedgerStore(dbPath, { now: () => now, ...options });
  templates = new TemplateStore(join(root, 'templates'));
  refresher = new LedgerRefresher({ store, openPort: port, templates, regex, rates });
  const createMessageReader = async (): Promise<MessageReader> => {
    return { getMessages: async () => [], getMessagesInRange: async () => [] };
  };
  const deps: BankToolDeps<Principal> = {
    createMessageReader, refresher, templates, regex,
    presets: new PresetStore(join(root, 'presets')), ledger: store,
  };
  server = new McpServer({ name: 'standalone-test', version: '0.0.0' });
  registerBankTools(server, context, deps);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: 'standalone-client', version: '0.0.0' });
  await client.connect(clientTransport);
}

async function close(): Promise<void> {
  await client.close().catch(() => {});
  await server.close().catch(() => {});
  await refresher.close();
  store.close();
}

const call = (name: string, args: Args = {}): Promise<CallToolResult> =>
  client.callTool({ name, arguments: args }) as Promise<CallToolResult>;

async function ok(name: string, args: Args = {}): Promise<Body> {
  const result = await call(name, args);
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent as Body;
}

async function refused(name: string, args: Args = {}): Promise<Body> {
  const result = await call(name, args);
  expect(result.isError).toBe(true);
  return (result.structuredContent as Body).error;
}

const accounts = (args: Args): Promise<Body> => ok('manage_accounts', args);

function asOwner(owner: string): void {
  principal = { subject: owner, scopes: [] };
}

/** Runs statements on the ledger file beside the open store. */
function sql<T>(work: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  try {
    return work(db);
  } finally {
    db.close();
  }
}



const TOOL = 'reconcile_transactions';
const SENT = Date.parse('2026-12-10T05:00:00Z');
const TEMPLATE = {
  name: 'pay', amount_sign: 'debit' as const,
  pattern: '<(?<account>\\S+)> PAY (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+?) on (?<date>[0-9-]+)',
};
const TEXTS = ['Starbucks', 'Tops', 'Netflix', 'Coffee', 'Rent', 'Kiosk', '120.00', '500.00'];

let bank: string;
let cardA: string;
let cardB: string;

/** Adds a message to what LINE holds of the owner. */
function say(text: string, sentAt = SENT, id = randomUUID(), owner = principal.subject): string {
  held.set(owner, [...held.get(owner) ?? [], { id, createdAtMs: sentAt, text, imported: false }]);
  return text;
}

interface Alert { date?: string; merchant?: string; account?: string; currency?: string; before?: string; after?: string; sentAt?: number }

/** An alert that the template reads. */
function alert(amount: string, more: Alert = {}): string {
  const { date = '2026-12-10', merchant = 'Starbucks', account = 'x1111', currency = 'THB', before = '', after = '' } = more;
  return say(`${before}<${account}> PAY ${amount} ${currency} at ${merchant} on ${date}${after}`,
    more.sentAt ?? Date.parse(`${date}T05:00:00Z`));
}

async function setUp(): Promise<void> {
  const source = { provider: 'line', source_id: BANK };
  await ok('manage_accounts', {
    action: 'add_source', ...source, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
  });
  templates.upsert(BANK, TEMPLATE);
  bank = (await accounts({ action: 'add_account', ...source, name: 'Bank' })).account.id as string;
  const card = async (name: string, identifier: string): Promise<string> =>
    (await accounts({ action: 'add_card', provider: 'line', account_id: bank, name, identifier })).card.id as string;
  cardA = await card('A', 'x1111');
  cardB = await card('B', 'x2222');
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'compare-'));
  dbPath = join(root, 'bank.db');
  regex = new RegexExecutor();
  asOwner('u-alice');
  asked = [];
  lineDown = false;
  now = NOW;
  rates = vi.fn<() => Promise<number | null>>().mockResolvedValue(null);
  held = new Map();
  await open();
  await setUp();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

const line = (amount: string, description = 'Starbucks Silom', more: Body = {}): Body => ({
  page: 1, transaction_date: '2026-12-10', posting_date: '2026-12-11', description, direction: 'debit', billed_amount: amount, ...more,
});

const sum = (entries: Body[]): string => entries
  .reduce((total, e) => total + (e.direction === 'debit' ? 1 : -1) * Number(e.billed_amount), 0).toFixed(2);

/** Saves a complete bill of the sections and returns its id. */
async function saved(sections: Array<[string | null, Body[]]>, more: Body = {}): Promise<string> {
  const parts = sections.map(([cardId, entries]) => ({
    ...(cardId === null ? {} : { card_id: cardId }), opening_balance: '0.00', closing_balance: sum(entries), entries,
  }));
  const statement = {
    account_id: bank, statement_date: '2027-01-05', currency: 'THB', period_from: '2026-12-06', period_to: '2027-01-05',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00',
    closing_balance: sum(sections.flatMap(([, entries]) => entries)), sections: parts, ...more,
  };
  const { validation_token } = await ok(TOOL, { action: 'preview', statement });
  const answer = await ok(TOOL, { action: 'save', statement, validation_token, idempotency_key: randomUUID() });
  return answer.statement_id as string;
}

const ofA = (...entries: Body[]): Promise<string> => saved([[cardA, entries]]);
const compare = (statementId: string, args: Args = {}): Promise<Body> =>
  ok(TOOL, { action: 'compare', statement_id: statementId, ...args });
const itemsOf = async (statementId: string): Promise<Body[]> => (await compare(statementId)).items as Body[];
const described = (items: Body[], description: string): Body => items.find((item) => item.entry?.description === description)!;
const amounts = (item: Body): string[] => (item.transactions as Body[]).map((row) => row.amount as string);

/** The transactions that LINE's alerts give, by amount and day. */
async function fetched(): Promise<Body[]> {
  await refresher.refresh(principal.subject, store.listSources(principal.subject).sources);
  return sql((db) => db.prepare('SELECT id, amount, date FROM ledger_transactions ORDER BY seq').all() as Body[]);
}

function match(entry: string, transaction: string): void {
  sql((db) => db.prepare(`
    INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
    VALUES (?, ?, ?, 'active', 1, 1)
  `).run(principal.subject, entry, transaction));
}

const change = (statement: string, ...values: unknown[]): void => { sql((db) => db.prepare(statement).run(...values)); };

async function added(amount: string, description: string): Promise<string> {
  const body = await ok('add_transactions', {
    transactions: [{ account_id: bank, card_id: cardA, date: '2026-12-10', description, direction: 'out', amount, currency: 'THB' }],
    idempotency_key: randomUUID(),
  });
  return (body.transactions as Body[])[0].id as string;
}

describe('comparison scenario 1: scope and candidates', () => {
  it('finds what may be added and what stands in the way', async () => {
    alert('50.00', { date: '2026-12-03', merchant: 'Early', sentAt: Date.parse('2026-12-03T05:00:00Z') });
    alert('61.00', { merchant: 'Hidden' });
    alert('72.00', { merchant: 'Marked' });
    alert('83.00', { merchant: 'Nowhere', account: 'x0000' });
    alert('96.00', { merchant: 'Linked' });
    const rows = await fetched();
    const idOf = (amount: number): string => rows.find((one) => one.amount === amount)!.id as string;
    change('UPDATE ledger_transactions SET hidden = 1 WHERE id = ?', idOf(6100));
    change('UPDATE ledger_transactions SET duplicate_of = ? WHERE id = ?', idOf(5000), idOf(7200));
    await added('115.00', 'By hand');
    const statementId = await saved([
      [cardA, [
        line('50.00', 'Early', { transaction_date: '2026-12-03', posting_date: '2026-12-06' }),
        line('61.00', 'Hidden'), line('72.00', 'Marked'), line('83.00', 'Nowhere'), line('96.00', 'Linked'),
        line('115.00', 'By hand'), line('300.00', 'Missing'),
        line('400.00', 'Old', { transaction_date: '2026-12-01', posting_date: '2026-12-02' }),
      ]],
      [cardB, [line('200.00', 'Missing on B')]],
    ]);
    const first = await itemsOf(statementId);
    match(described(first, 'Linked').entry.entry_id, idOf(9600));
    const answer = await compare(statementId);
    const items = answer.items as Body[];
    expect(answer.scope).toEqual({ account_id: bank, cards: [cardA, cardB], covers_account: false, from: '2026-11-26', to: '2027-01-05' });
    expect(Object.fromEntries(items.map((item) => [item.entry.description, [item.result, item.reasons]]))).toEqual({
      Early: ['matched', []], Hidden: ['prior_decision', ['hidden']], Marked: ['prior_decision', ['marked_duplicate']],
      Nowhere: ['ambiguous', ['unassigned']], Linked: ['prior_decision', ['linked']], 'By hand': ['matched', []],
      Missing: ['statement_only', []], Old: ['statement_only', []], 'Missing on B': ['statement_only', []],
    });
    expect(described(items, 'Missing').automatic_action).toEqual({ action: 'add', allowed: true, blocked_by: [] });
    expect(described(items, 'Old').automatic_action.blocked_by).toEqual(['outside_period']);
    expect(described(items, 'Nowhere').automatic_action).toEqual({ action: null, allowed: false, blocked_by: [] });
    await accounts({ action: 'update_card', card_id: cardB, identifier: null });
    expect(described(await itemsOf(statementId), 'Missing on B').automatic_action.blocked_by).toEqual(['card_unidentified']);
  });

  it('allows no action on a statement with an overlap', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    await saved([[cardA, [line('1.00', 'Other')]]], { statement_date: '2027-01-04' });
    const answer = await compare(statementId);
    expect(answer.automatic_actions).toEqual({ allowed: false, blocked_by: ['overlap'] });
    expect((answer.items as Body[])[0].automatic_action).toEqual({ action: 'add', allowed: false, blocked_by: ['overlap'] });
  });
});

describe('comparison scenario 2: results', () => {
  it('gives every entry and every transaction left one of the eight results', async () => {
    rates.mockResolvedValue(34.5);
    alert('100.00', { date: '2026-12-11', merchant: 'Starbucks Coffee' });
    alert('10.00', { currency: 'USD', merchant: 'Abroad' });
    alert('130.00', { merchant: 'Tops' });
    alert('250.00', { merchant: 'Netflix' });
    alert('80.00', { merchant: 'Coffee' });
    alert('80.00', { merchant: 'Coffee' });
    alert('900.00', { merchant: 'Later', date: '2026-12-20' });
    alert('60.00', { merchant: 'Rent' });
    alert('40.00', { merchant: 'Refund' });
    for (let index = 0; index < 12; index += 1) alert('15.00', { merchant: 'Bus' });
    const rows = await fetched();
    change('UPDATE ledger_transactions SET hidden = 1 WHERE id = ?', rows.find((one) => one.amount === 6000)!.id);
    const statementId = await ofA(
      line('100.00', 'STARBUCKS SILOM BANGKOK'),
      line('350.00', 'Abroad', { original_amount: '10.00', original_currency: 'USD' }),
      line('130.00', 'Amazon Books'), line('200.00', 'Netflix'), line('80.00', 'Coffee'), line('80.00', 'Coffee'),
      line('777.00', 'Kiosk'), line('60.00', 'Rent'), line('40.00', 'Refund', { direction: 'credit' }), line('15.00', 'Bus'),
    );
    const answer = await compare(statementId);
    const items = answer.items as Body[];
    const brief = items.map((item) => [item.entry?.description ?? (item.transactions as Body[])[0].merchant_code, item.result, item.reasons]);
    expect(brief).toEqual([
      ['STARBUCKS SILOM BANGKOK', 'matched', []], ['Abroad', 'settlement_difference', ['settlement_differs']],
      ['Amazon Books', 'description_difference', ['merchant_differs']], ['Netflix', 'amount_difference', ['amount_differs']],
      ['Coffee', 'ambiguous', ['several_candidates']], ['Coffee', 'ambiguous', ['several_candidates']],
      ['Kiosk', 'statement_only', []], ['Rent', 'prior_decision', ['hidden']], ['Refund', 'statement_only', []],
      ['Bus', 'ambiguous', ['several_candidates']], ['Refund', 'ledger_only', []], ['Later', 'ledger_only', []],
    ]);
    expect(answer.counts).toEqual({
      matched: 1, settlement_difference: 1, description_difference: 1, amount_difference: 1, ambiguous: 3, statement_only: 2,
      ledger_only: 2, prior_decision: 1,
    });
    expect(items[0].transactions).toEqual([expect.objectContaining({ date: '2026-12-11', merchant_code: 'Starbucks Coffee' })]);
    expect(items[1].settlement).toEqual({ billed_amount: '350.00', base_amount: '345.00', difference: '-5.00' });
    expect(amounts(items[4])).toEqual(['80.00', '80.00']);
    expect(items[9].transactions).toHaveLength(10);
    expect(items[9].transactions_total).toBe(12);
    expect(items[10].automatic_action).toBeNull();
  });
});

describe('comparison scenario 3: gaps', () => {
  const gapCodes = (answer: Body): string[] => (answer.gaps as Body[]).map((gap) => gap.code as string);

  it('says when the fetch failed', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    lineDown = true;
    const answer = await compare(statementId);
    expect(answer.incomplete).toEqual([expect.objectContaining({ source_id: BANK })]);
    expect(answer.automatic_actions.blocked_by).toContain('refresh_failed');
  });

  it('names a read that timed out, and one that waits', async () => {
    const statementId = await ofA(line('300.00', 'Missing'));
    alert('3.00', { merchant: 'Read' });
    await fetched();
    const slow = alert('1.00', { merchant: 'Slow' });
    const real = regex.exec.bind(regex);
    vi.spyOn(regex, 'exec').mockImplementation((pattern, flags, subject) => (subject.includes('Slow') || subject.startsWith('stuck')
      ? Promise.reject(new RegexExecutionError('timeout', 'ledger', 'pay', 'slow')) : real(pattern, flags, subject)));
    const answer = await compare(statementId);
    expect((answer.items as Body[])[0].automatic_action.blocked_by).toEqual(['failed_read']);
    expect((answer.items as Body[])[0].messages).toEqual([expect.objectContaining({ read: 'failed', raw_text: slow })]);
    // Five failures in a row stop a re-read after a template change, so the last message stays due.
    templates.upsert(BANK, { ...TEMPLATE, name: 'other' });
    for (let index = 0; index < 5; index += 1) say(`stuck ${index}`, Date.parse('2026-12-07T05:00:00Z'));
    alert('2.00', { merchant: 'Slower', date: '2026-12-12' });
    const later = await compare(statementId);
    expect(gapCodes(later)).toEqual(expect.arrayContaining(['unread_messages', 'failed_read', 'deferred_read']));
  });

  it('shows an unread message with the amount, a hold and a foreign alert without a rate', async () => {
    say('ใช้จ่าย 120.00 บาท');
    alert('80.00', { merchant: 'Hotel', before: 'Authorization hold ' });
    alert('10.00', { currency: 'USD', merchant: 'Kiosk' });
    const statementId = await ofA(line('120.00', 'Missing'), line('80.00', 'Hotel'),
      line('345.00', 'Kiosk', { original_amount: '10.00', original_currency: 'USD' }));
    const items = await itemsOf(statementId);
    expect(described(items, 'Missing')).toMatchObject({
      result: 'statement_only', automatic_action: { blocked_by: ['unparsed_message'] },
      messages: [{ read: 'unparsed', raw_text: 'ใช้จ่าย 120.00 บาท' }], messages_total: 1,
    });
    expect(described(items, 'Hotel')).toMatchObject({ result: 'ambiguous', reasons: ['authorization_hold'] });
    expect(described(items, 'Kiosk')).toMatchObject({ result: 'settlement_difference', reasons: ['not_valued'] });
  });

  it('does not name a transfer on another account of the chat', async () => {
    await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Savings', identifier: 'x9999' });
    alert('500.00', { account: 'x9999', merchant: 'Transfer' });
    const answer = await compare(await ofA(line('500.00', 'Payment', { direction: 'credit' }), line('500.00', 'Transfer')));
    expect((answer.items as Body[]).map((item) => [item.result, item.transactions_total])).toEqual([
      ['statement_only', 0], ['statement_only', 0],
    ]);
  });
});

describe('comparison scenario 4: token and arithmetic', () => {
  const spending = async (): Promise<unknown[]> => [
    (await ok('list_transactions')).transactions, (await ok('analyze_transactions', { group_by: ['category'] })).groups,
    (await ok('ledger_status')).settings,
  ];
  const ledger = (): unknown[] => sql((db) => (db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' AND name <> 'ledger_sources' ORDER BY name",
  ).pluck().all() as string[]).map((name) => db.prepare(`SELECT * FROM ${name}`).all()));

  it('changes the token with what it covers, and not with a comment', async () => {
    const statementId = await ofA(line('120.00'));
    const token = async (): Promise<string> => (await compare(statementId)).comparison_token as string;
    const none = await token();
    alert('120.00');
    const one = await token();
    expect(one).not.toBe(none);
    change("UPDATE ledger_transactions SET comment = 'mine'");
    expect(await token()).toBe(one);
    await saved([[cardA, [line('1.00', 'Other')]]], { statement_date: '2027-01-04' });
    expect(await token()).not.toBe(one);
  });

  it('shows the arithmetic of the bill beside that of the links', async () => {
    alert('115.00');
    const [{ id }] = await fetched();
    const statementId = await ofA(line('120.00'));
    const before = (await compare(statementId)).arithmetic;
    expect([before.linked_entries, before.linked[0].debits, before.extracted[0].debits]).toEqual([0, '0.00', '120.00']);
    match((await itemsOf(statementId))[0].entry.entry_id, id as string);
    const after = (await compare(statementId)).arithmetic;
    expect([after.linked_entries, after.linked[0].debits, after.extracted]).toEqual([1, '115.00', before.extracted]);
  });

  it('changes no transaction and no figure', async () => {
    alert('120.00');
    say('ใช้จ่าย 300.00 บาท');
    const statementId = await ofA(line('120.00'), line('300.00', 'Missing'));
    await fetched();
    const [figures, tables] = [await spending(), ledger()];
    await compare(statementId);
    await compare(statementId);
    expect(ledger()).toEqual(tables);
    expect(await spending()).toEqual(figures);
  });

  it('pages one comparison with one token and no further fetch', async () => {
    alert('120.00');
    const statementId = await ofA(line('1.00', 'a'), line('2.00', 'b'), line('3.00', 'c'), line('120.00'), line('5.00', 'e'));
    const first = await compare(statementId, { limit: 2 });
    expect([first.sources, first.items.length]).toEqual([expect.any(Array), 2]);
    asked.length = 0;
    const second = await compare(statementId, { limit: 2, cursor: first.next_cursor });
    const third = await compare(statementId, { limit: 2, cursor: second.next_cursor });
    expect([asked, second.sources, third.next_cursor]).toEqual([[], undefined, null]);
    expect(new Set([first, second, third].map((page) => page.comparison_token)).size).toBe(1);
    expect([first, second, third].flatMap((page) => (page.items as Body[]).map((item) => item.entry.description)))
      .toEqual(['a', 'b', 'c', 'Starbucks Silom', 'e']);
    change('UPDATE ledger_transactions SET hidden = 1');
    const error = await refused(TOOL, { action: 'compare', statement_id: statementId, limit: 2, cursor: first.next_cursor });
    expect([error.code, error.details]).toEqual(['conflict', { reason: 'stale_comparison' }]);
  });

  it('refuses a cursor of another list or other arguments', async () => {
    const statementId = await ofA(line('1.00', 'a'), line('2.00', 'b'));
    const other = await saved([[cardB, [line('3.00', 'c')]]], { statement_date: '2027-01-04' });
    const { next_cursor: cursor } = await compare(statementId, { limit: 1 });
    const listCursor = (await ok(TOOL, { action: 'list', limit: 1 })).next_cursor as string;
    for (const args of [
      { statement_id: other, cursor }, { statement_id: statementId, cursor: listCursor },
      { statement_id: statementId, cursor, include_raw_text: true },
    ]) {
      const error = await refused(TOOL, { action: 'compare', ...args });
      expect([error.code, error.details]).toEqual(['invalid_argument', { field: 'cursor' }]);
    }
  });
});

describe('comparison: texts and owners', () => {
  it('shows text only when asked', async () => {
    const long = alert('120.00', { after: ` ${'x'.repeat(600)}` });
    const statementId = await ofA(line('120.00'));
    expect((await itemsOf(statementId))[0].transactions[0]).not.toHaveProperty('raw_text');
    const [item] = (await compare(statementId, { include_raw_text: true })).items as Body[];
    expect(item.transactions[0].raw_text).toBe(`${long.slice(0, 499)}…`);
    expect(item.transactions[0]).not.toHaveProperty('correction_id');
  });

  it('keeps two owners apart and logs no text', async () => {
    const logged = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    for (const text of TEXTS.slice(0, 2)) alert('120.00', { merchant: text });
    const statementId = await ofA(line('120.00'));
    await compare(statementId);
    asOwner('u-bob');
    await setUp();
    asked.length = 0;
    const error = await refused(TOOL, { action: 'compare', statement_id: statementId });
    expect([error.code, asked]).toEqual(['not_found', []]);
    const items = await itemsOf(await ofA(line('120.00')));
    expect(items.map((item) => [item.result, item.transactions_total])).toEqual([['statement_only', 0]]);
    const output = logged.mock.calls.map(([chunk]) => String(chunk)).join('');
    for (const text of ['Starbucks', 'Tops', '120.00']) expect(output).not.toContain(text);
  });
});
