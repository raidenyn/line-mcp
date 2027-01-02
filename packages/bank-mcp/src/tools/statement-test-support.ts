// Shared setup of the tool tests of statements: one owner at a time with a LINE bank account and two cards, a fake
// source port and an MCP client on the real tools. Test-only; production code never imports it.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'crypto';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { MessageReader } from '@raidenyn/line-client';
import { registerBankTools, type BankToolDeps } from './index';
import { LedgerRefresher } from '../ledger/refresh';
import { LedgerStore } from '../ledger/ledger-store';
import { FINISHED_SCHEMA } from '../ledger/schema-test-support';
import type { SourceMessage, SourcePort } from '../ledger/source-port';
import { TemplateStore } from '../template-store';
import { PresetStore } from '../preset-store';
import { RegexExecutor } from '../regex-executor';

export type Args = Record<string, unknown>;
export type Body = Record<string, unknown>;

export const NOW = Date.parse('2027-01-10T05:00:00Z');
export const BANK = 'c-bank';
export const TOOL = 'reconcile_transactions';
export const SENT = Date.parse('2026-12-10T05:00:00Z');
export const TEMPLATE = {
  name: 'pay', amount_sign: 'debit' as const,
  pattern: '<(?<account>\\S+)> PAY (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+?) on (?<date>[0-9-]+)',
};

interface State {
  root: string;
  dbPath: string;
  store: LedgerStore;
  refresher: LedgerRefresher;
  templates: TemplateStore;
  regex: RegexExecutor;
  server: McpServer;
  client: Client;
  principal: Principal;
  /** The `source_id` of every call of the source port. */
  asked: string[];
  lineDown: boolean;
  now: number;
  /** The test file fills it with its mock. */
  rates: () => Promise<number | null>;
  /** What the fake source holds of the LINE chat, by owner. */
  held: Map<string, SourceMessage[]>;
  bank: string;
  cardA: string;
  cardB: string;
}

export const state = {} as State;

const context: RequestContext<Principal> = {
  get principal(): Principal {
    return state.principal;
  },
  get request(): RequestContext<Principal>['request'] {
    return {} as RequestContext<Principal>['request'];
  },
};

function port(owner: string): SourcePort {
  const lineMessages = (): SourceMessage[] => state.held.get(owner) ?? [];
  const failed = { ok: false, error: { code: 'unavailable', message: 'LINE is down' } } as const;
  return {
    catchUp: (source) => {
      state.asked.push(source.source_id);
      return Promise.resolve(state.lineDown ? failed : { ok: true, messages: [], caughtUpAt: state.now });
    },
    fetchRange: (source) => {
      state.asked.push(source.source_id);
      return Promise.resolve(state.lineDown ? failed : { ok: true, messages: lineMessages(), reachedStart: true });
    },
    read: (source) => {
      state.asked.push(source.source_id);
      return source.source_id === BANK ? lineMessages() : [];
    },
  };
}

export async function open(options: { reconciliationWrites?: boolean } = {}): Promise<void> {
  state.store = new LedgerStore(state.dbPath, { steps: FINISHED_SCHEMA, now: () => state.now, ...options });
  state.templates = new TemplateStore(join(state.root, 'templates'));
  state.refresher = new LedgerRefresher({
    store: state.store, openPort: port, templates: state.templates, regex: state.regex, rates: () => state.rates(),
  });
  const createMessageReader = (): Promise<MessageReader> => Promise.resolve({
    getMessages: () => Promise.resolve([]), getMessagesInRange: () => Promise.resolve([]),
  });
  const deps: BankToolDeps<Principal> = {
    createMessageReader, checkLineAuth: () => Promise.resolve('alive'), refresher: state.refresher, templates: state.templates, regex: state.regex,
    presets: new PresetStore(join(state.root, 'presets')), ledger: state.store,
  };
  state.server = new McpServer({ name: 'standalone-test', version: '0.0.0' });
  registerBankTools(state.server, context, deps);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await state.server.connect(serverTransport);
  state.client = new Client({ name: 'standalone-client', version: '0.0.0' });
  await state.client.connect(clientTransport);
}

export async function close(): Promise<void> {
  await state.client.close().catch(() => {});
  await state.server.close().catch(() => {});
  await state.refresher.close();
  state.store.close();
}

export const call = (name: string, args: Args = {}): Promise<CallToolResult> =>
  state.client.callTool({ name, arguments: args }) as Promise<CallToolResult>;

export async function ok(name: string, args: Args = {}): Promise<Body> {
  const result = await call(name, args);
  assert.ok(!result.isError, JSON.stringify(result.content));
  return result.structuredContent as unknown as Body;
}

export async function refused(name: string, args: Args = {}): Promise<Body> {
  const result = await call(name, args);
  assert.equal(result.isError, true, JSON.stringify(result.content));
  return (result.structuredContent as unknown as { error: Body }).error;
}

export const accounts = (args: Args): Promise<Body> => ok('manage_accounts', args);

export function asOwner(owner: string): void {
  state.principal = { subject: owner, scopes: [] };
}

/** Runs statements on the ledger file beside the open store. */
export function sql<T>(work: (db: Database.Database) => T): T {
  const db = new Database(state.dbPath);
  try {
    return work(db);
  } finally {
    db.close();
  }
}

/** Adds a message to what LINE holds of the owner. */
export function say(text: string, sentAt = SENT, id: string = randomUUID(), owner = state.principal.subject): string {
  state.held.set(owner, [...state.held.get(owner) ?? [], { id, createdAtMs: sentAt, text, imported: false }]);
  return text;
}

export interface Alert {
  date?: string; merchant?: string; account?: string; currency?: string; before?: string; after?: string; sentAt?: number;
}

/** An alert that the template reads. */
export function alert(amount: string, more: Alert = {}): string {
  const { date = '2026-12-10', merchant = 'Starbucks', account = 'x1111', currency = 'THB', before = '', after = '' } = more;
  return say(`${before}<${account}> PAY ${amount} ${currency} at ${merchant} on ${date}${after}`,
    more.sentAt ?? Date.parse(`${date}T05:00:00Z`));
}

export async function setUp(): Promise<void> {
  const source = { provider: 'line', source_id: BANK };
  await ok('manage_accounts', {
    action: 'add_source', ...source, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
  });
  state.templates.upsert(BANK, TEMPLATE);
  const made = await accounts({ action: 'add_account', ...source, name: 'Bank' });
  state.bank = (made.account as Body).id as string;
  const card = async (name: string, identifier: string): Promise<string> => {
    const added = await accounts({ action: 'add_card', provider: 'line', account_id: state.bank, name, identifier });
    return (added.card as Body).id as string;
  };
  state.cardA = await card('A', 'x1111');
  state.cardB = await card('B', 'x2222');
}

/** Starts the regex workers, for `beforeAll`: it takes longer than most tests, and they keep nothing between them. */
export function startRegex(): void {
  state.regex = new RegexExecutor({ timeoutMs: 1000 });
}

/** Stops the regex workers, for `afterAll`. */
export const stopRegex = (): Promise<void> => state.regex.close();

/** A new ledger of the owner `u-alice` with the account and cards, for `beforeEach`. */
export async function start(rates: State['rates']): Promise<void> {
  state.root = mkdtempSync(join(tmpdir(), 'statements-'));
  state.dbPath = join(state.root, 'bank.db');
  asOwner('u-alice');
  state.asked = [];
  state.lineDown = false;
  state.now = NOW;
  state.rates = rates;
  state.held = new Map();
  await open();
  await setUp();
}

/** Takes down what `start` made, for `afterEach`. */
export async function stop(): Promise<void> {
  await close();
  rmSync(state.root, { recursive: true, force: true });
}

export const line = (amount: string, description = 'Starbucks Silom', more: Body = {}): Body => ({
  page: 1, transaction_date: '2026-12-10', posting_date: '2026-12-11', description, direction: 'debit', billed_amount: amount, ...more,
});

const sum = (entries: Body[]): string => entries.filter((e) => e.informational !== true)
  .reduce((total, e) => total + (e.direction === 'debit' ? 1 : -1) * Number(e.billed_amount), 0).toFixed(2);

/** Saves a complete bill of the sections and returns its id. */
export async function saved(sections: Array<[string | null, Body[]]>, more: Body = {}): Promise<string> {
  const parts = sections.map(([cardId, entries]) => ({
    ...(cardId === null ? {} : { card_id: cardId }), opening_balance: '0.00', closing_balance: sum(entries), entries,
  }));
  const statement = {
    account_id: state.bank, statement_date: '2027-01-05', currency: 'THB', period_from: '2026-12-06', period_to: '2027-01-05',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00',
    closing_balance: sum(sections.flatMap(([, entries]) => entries)), sections: parts, ...more,
  };
  const { validation_token } = await ok(TOOL, { action: 'preview', statement });
  const answer = await ok(TOOL, { action: 'save', statement, validation_token, idempotency_key: randomUUID() });
  return answer.statement_id as string;
}

export const ofA = (...entries: Body[]): Promise<string> => saved([[state.cardA, entries]]);
export const compare = (statementId: string, args: Args = {}): Promise<Body> =>
  ok(TOOL, { action: 'compare', statement_id: statementId, ...args });

/** The transactions that LINE's alerts give, by amount and day. */
export async function fetched(): Promise<Body[]> {
  await state.refresher.refresh(state.principal.subject, state.store.listSources(state.principal.subject).sources);
  return sql((db) => db.prepare('SELECT id, amount, date FROM ledger_transactions ORDER BY seq').all() as Body[]);
}

/** A match of the ledger file as a link that laid nothing over its transaction. */
export function match(entry: string, transaction: string): void {
  sql((db) => db.prepare(`
    INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
    VALUES (?, ?, ?, 'active', 1, 1)
  `).run(state.principal.subject, entry, transaction));
}

/** A payment added by hand to card A; returns its id. */
export async function added(amount: string, description: string): Promise<string> {
  const body = await ok('add_transactions', {
    transactions: [{
      account_id: state.bank, card_id: state.cardA, date: '2026-12-10', description, direction: 'out', amount, currency: 'THB',
    }],
    idempotency_key: randomUUID(),
  });
  return (body.transactions as Body[])[0].id as string;
}
