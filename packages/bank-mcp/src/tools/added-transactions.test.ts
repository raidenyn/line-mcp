import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { LedgerStore, type LedgerStoreOptions } from '../ledger/ledger-store';
import { FINISHED_SCHEMA } from '../ledger/schema-test-support';
import type { SourceMessage, SourcePort } from '../ledger/source-port';
import { LEDGER_SCHEMA_STEPS, applySchemaSteps } from '../ledger/schema';
import { type Override, writeOverride } from '../ledger/overrides';
import { TemplateStore } from '../template-store';
import { PresetStore } from '../preset-store';
import { RegexExecutor } from '../regex-executor';

type Args = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

const NOW = Date.parse('2026-05-31T12:00:00Z');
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
/** What the fake source holds of the LINE chat. */
let lineMessages: SourceMessage[];

const context: RequestContext<Principal> = {
  get principal(): Principal {
    return principal;
  },
  get request(): RequestContext<Principal>['request'] {
    return {} as RequestContext<Principal>['request'];
  },
};

function port(): SourcePort {
  const failed = { ok: false, error: { code: 'unavailable', message: 'LINE is down' } } as const;
  return {
    catchUp: (source) => {
      asked.push(source.source_id);
      return Promise.resolve(lineDown ? failed : { ok: true, messages: [], caughtUpAt: now });
    },
    fetchRange: (source) => {
      asked.push(source.source_id);
      return Promise.resolve(lineDown ? failed : { ok: true, messages: lineMessages, reachedStart: true });
    },
    read: (source) => {
      asked.push(source.source_id);
      return source.source_id === BANK ? lineMessages : [];
    },
  };
}

async function open(options: LedgerStoreOptions = {}): Promise<void> {
  store = new LedgerStore(dbPath, { steps: FINISHED_SCHEMA, now: () => now, ...options });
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

async function restart(options: { reconciliationWrites?: boolean } = {}): Promise<void> {
  await close();
  await open(options);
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

async function addLineSource(sourceId = BANK): Promise<Body> {
  return accounts({
    action: 'add_source', provider: 'line', source_id: sourceId, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
  });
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

const SETUP = { base_currency: 'THB', owner_timezone: 'Asia/Bangkok' };
const WALLET = { action: 'add_account', provider: 'standalone', name: 'Cash' };

async function addWallet(args: Args = {}): Promise<{ sourceId: string; accountId: string; body: Body }> {
  const body = await accounts({ ...WALLET, ...args });
  return { sourceId: body.source.source_id, accountId: body.account.id, body };
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'standalone-'));
  dbPath = join(root, 'bank.db');
  asOwner('u-alice');
  asked = [];
  lineDown = false;
  now = NOW;
  rates = vi.fn<() => Promise<number | null>>().mockResolvedValue(null);
  lineMessages = [];
  await open();
});

afterEach(async () => {
  vi.useRealTimers();
  await close();
  rmSync(root, { recursive: true, force: true });
});

async function addCard(accountId: string, args: Args = {}): Promise<Body> {
  return (await accounts({ action: 'add_card', provider: 'standalone', account_id: accountId, name: 'Prepaid', ...args })).card;
}

const TEMPLATE = {
  name: 'pay',
  pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)(?: at (?<merchant>[^|]+))?(?:\\| (?<account>\\S+))?',
  amount_sign: 'debit' as const,
};
const HALF_HOUR = 31 * 60 * 1000;

/** The bank sends one message per entry; the same id again gives the message a new text. */
function hold(id: string, text: string): void {
  lineMessages = [...lineMessages.filter((held) => held.id !== id), { id, text, createdAtMs: NOW - 1000, imported: false }];
}

async function addBank(): Promise<void> {
  await addLineSource();
  templates.upsert(BANK, TEMPLATE);
}

async function list(args: Args = {}): Promise<Body[]> {
  return (await ok('list_transactions', args)).transactions as Body[];
}

const ids = async (filter?: Args, args: Args = {}): Promise<string[]> =>
  (await list({ ...args, ...(filter ? { filter } : {}) })).map((row) => row.id as string);

async function one(id: string, args: Args = {}): Promise<Body> {
  return (await list({ ...args, transaction_ids: [id] }))[0];
}

/** A row of an added payment, as `add_transactions` stores it, with its direct account. */
function insertRow(sourceId: string, account: string, values: { date?: string; amount?: number; state?: string } = {}): string {
  const id = randomUUID();
  const row = { date: '2026-05-30', amount: 500, state: 'unidentified', ...values };
  sql((db) => {
    db.prepare(`
      INSERT INTO ledger_transactions
        (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount, origin, direct_account)
      SELECT @id, s.owner, s.id, (SELECT COALESCE(MAX(seq), 0) + 1 FROM ledger_transactions WHERE owner = s.owner),
             @now, @amount, 'THB', 'out', @date, @state, @amount, 'manual', @account
      FROM ledger_sources s WHERE s.owner = @owner AND s.source_id = @sourceId
    `).run({ ...row, id, account, sourceId, owner: principal.subject, now });
  });
  return id;
}

function hide(id: string, hidden = 1): void {
  sql((db) => db.prepare('UPDATE ledger_transactions SET hidden = ? WHERE id = ?').run(hidden, id));
}

function mark(id: string, duplicateOf: string): void {
  sql((db) => db.prepare('UPDATE ledger_transactions SET duplicate_of = ? WHERE id = ?').run(duplicateOf, id));
}

function adjusted(id: string, operation: 'hide' | 'restore', at: number, revision: number): void {
  sql((db) => {
    db.prepare(`
      INSERT INTO ledger_adjustments (owner, transaction_id, operation, actor, reason, evidence, at, revision, old_values, new_values)
      VALUES (@owner, @id, @operation, 'owner', 'why', 'proof', @at, @revision, @before, @after)
    `).run({
      owner: principal.subject, id, operation, at, revision,
      before: JSON.stringify({ hidden: operation === 'restore' }), after: JSON.stringify({ hidden: operation === 'hide' }),
    });
  });
}

/** A wallet with one added row. */
async function walletRow(): Promise<{ sourceId: string; accountId: string; id: string }> {
  const wallet = await addWallet(SETUP);
  return { ...wallet, id: insertRow(wallet.sourceId, wallet.accountId) };
}

describe('added transaction rows', () => {
  it('shows a row of a bank message as it was, with the new fields', async () => {
    await addBank();
    hold('m1', 'PAY 10 THB');
    const [row] = await list();
    expect(row).toMatchObject({ origin: 'line', revision: 1, statement_links: [], hidden: false });
    expect(row).not.toHaveProperty('adjustment_history');
    expect((await list({ include_adjustment_history: true }))[0].adjustment_history).toEqual([]);
  });

  it('finds the account by the direct reference', async () => {
    await addBank();
    const wallet = await addWallet();
    const card = await addCard(wallet.accountId);
    const bank = (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank' })).account;
    const visa = (await accounts({ action: 'add_card', provider: 'line', account_id: bank.id, name: 'Visa', identifier: 'x5678' })).card;
    const rows = [
      insertRow(wallet.sourceId, wallet.accountId), insertRow(wallet.sourceId, card.id), insertRow(BANK, visa.id),
    ];
    const read = async (): Promise<Body[]> => list();
    const before = await read();
    expect(before.map((row) => [row.account?.id, row.card?.id ?? null, row.account_identifier])).toEqual([
      [wallet.accountId, null, null], [wallet.accountId, card.id, null], [bank.id, visa.id, null],
    ]);
    expect(await ids({ accounts: [wallet.accountId] })).toEqual([rows[0], rows[1]]);
    expect(await ids({ accounts: [bank.id] })).toEqual([rows[2]]);
    expect(await ids({ cards: [card.id] })).toEqual([rows[1]]);
    expect(await ids({ has_account: true })).toEqual(rows);
    expect(await ids({ has_card: true })).toEqual([rows[1], rows[2]]);
    for (const group of ['account', 'card']) {
      const figures = await ok('analyze_transactions', { group_by: [group] });
      expect(figures.total.count).toBe(3);
      const counts = (figures.groups as Body[]).map((entry) => entry.count as number);
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(3);
    }

    await accounts({ action: 'update_account', account_id: wallet.accountId, identifier: 'x1' });
    await accounts({ action: 'update_card', card_id: card.id, identifier: 'x2' });
    await accounts({ action: 'update_account', account_id: bank.id, identifier: 'x3' });
    await accounts({ action: 'update_card', card_id: visa.id, identifier: 'x4' });
    expect(await read()).toEqual(before);
  });

  it('leaves a hidden row out unless asked for', async () => {
    const { sourceId, accountId, id } = await walletRow();
    const figures = async (): Promise<Body[]> => {
      const status = await ok('ledger_status');
      const counts = (status.sources as Body[]).map(({ transactions }) => (
        { open: transactions.open as number, needs_review: transactions.needs_review as number }
      ));
      return [
        (await ok('list_transactions', { include_summary: true })).summary,
        (await ok('analyze_transactions')).total,
        (await ok('list_transactions')).unvalued,
        counts,
      ] as Body[];
    };
    const without = await figures();
    const other = insertRow(sourceId, accountId, { amount: 900 });
    sql((db) => db.prepare('UPDATE ledger_transactions SET base_amount = NULL WHERE id = ?').run(other));
    const day = '2026-05-31';
    sql((db) => db.prepare("INSERT INTO ledger_changes (owner, transaction_id, kind, at) VALUES ('u-alice', ?, 'new', ?)").run(other, NOW));
    const lists: Array<Args | undefined> = [
      undefined, { state: 'unidentified' }, { accounts: [accountId] }, { counts_in_totals: false }, { changed_since: day },
      { hidden: false },
    ];
    const listed = await Promise.all(lists.map((filter) => ids(filter)));
    expect(listed[0]).toContain(other);
    hide(other);
    for (const [index, filter] of lists.entries()) {
      expect(await ids(filter), JSON.stringify(filter)).toEqual(listed[index].filter((entry) => entry !== other));
    }
    expect(await ids({ hidden: true })).toEqual([other]);
    expect(await one(other)).toMatchObject({ hidden: true, needs_review: false, counts_in_totals: false });
    expect(await ids({ needs_review: true })).not.toContain(other);
    expect(await figures()).toEqual(without);
    expect(without[1]).toMatchObject({ count: 1 });
    expect(id).not.toBe(other);
  });

  it('names hidden as the reason', async () => {
    const { id } = await walletRow();
    hide(id);
    const expected = [{ reason: 'hidden', income: '0.00', outcome: '5.00', net: '-5.00', count: 1 }];
    const check = async (): Promise<void> => {
      const figures = await ok('analyze_transactions', { filter: { hidden: true } });
      expect(figures.left_out).toEqual(expected);
      expect(figures.total.count).toBe(0);
      const { summary } = await ok('list_transactions', { filter: { hidden: true }, include_summary: true });
      expect(summary.left_out).toEqual(expected);
      expect(summary.total.count).toBe(0);
    };
    await check();
    sql((db) => db.prepare('UPDATE ledger_transactions SET refunded = 1 WHERE id = ?').run(id));
    await check();
  });

  it('keeps hidden and marked apart', async () => {
    const { sourceId, accountId, id } = await walletRow();
    const marked = insertRow(sourceId, accountId);
    const unmarked = insertRow(sourceId, accountId);
    mark(marked, id);
    hide(marked);
    hide(unmarked);
    expect(await ids({ hidden: true })).toEqual([marked, unmarked]);
    expect(await ids({ marked_duplicate: true })).toEqual([]);
    expect(await ids({ marked_duplicate: true, hidden: true })).toEqual([marked]);
    expect(await ids({ hidden: true, marked_duplicate: false })).toEqual([unmarked]);
    expect(await ids()).toEqual([id]);
  });

  it('tags hidden rows only when the filter asks', async () => {
    const { sourceId, accountId, id } = await walletRow();
    const hidden = insertRow(sourceId, accountId);
    hide(hidden);
    await ok('manage_categories', { action: 'add_tag', name: 'A' });
    await ok('manage_categories', { action: 'add_tag', name: 'B' });
    await ok('classify_transactions', { tags: [{ add: ['A'], filter: {} }] });
    await ok('classify_transactions', { tags: [{ add: ['B'], filter: { hidden: true } }] });
    expect((await one(id)).tags).toEqual(['A']);
    expect((await one(hidden)).tags).toEqual(['B']);
  });

  it('makes the token of a page stale', async () => {
    await addBank();
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['cafe*'], categories: ['Food'] });
    hold('m1', 'PAY 10 THB at cafe');
    const page = await ok('list_transactions', { filter: { needs_review: true } });
    const [row] = page.transactions as Body[];
    expect(row.state).toBe('auto');
    hide(row.id);
    const error = await refused('classify_transactions', { acknowledge: [page.ack_token] });
    expect(error.code).toBe('conflict');
    expect(JSON.stringify(error)).toContain('stale');
  });

  it('raises the revision with each change of the facts', async () => {
    await addBank();
    hold('m1', 'PAY 10 USD');
    const [first] = await list();
    expect(first.revision).toBe(1);
    hold('m1', 'PAY 20 USD');
    expect((await one(first.id)).revision).toBe(2);
    rates.mockResolvedValue(35);
    now += HALF_HOUR;
    const [valued] = await list();
    expect(valued).toMatchObject({ base_amount: '700.00', revision: 3 });
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
    await ok('classify_transactions', {
      answers: [{ transaction_id: first.id, category: 'Food' }], tags: [{ add: ['Trip'], transaction_ids: [first.id] }],
      comments: [{ transaction_id: first.id, text: 'lunch' }],
    });
    expect((await one(first.id)).revision).toBe(3);
  });

  it('raises the revision when a correction is accepted, and not when it is rejected', async () => {
    await addBank();
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    hold('m1', 'PAY 10 THB');
    hold('m2', 'PAY 11 THB');
    const rows = await list();
    await ok('classify_transactions', { answers: rows.map((row) => ({ transaction_id: row.id, category: 'Food' })) });
    hold('m1', 'PAY 12 THB');
    hold('m2', 'PAY 13 THB');
    const proposed = await list();
    expect(proposed.map((row) => row.revision)).toEqual([1, 1]);
    await ok('classify_transactions', {
      corrections: [
        { correction_id: proposed[0].correction.id, decision: 'accept' }, { correction_id: proposed[1].correction.id, decision: 'reject' },
      ],
    });
    expect((await list()).map((row) => row.revision)).toEqual([2, 1]);
  });

  it('reads the adjustments', async () => {
    const { sourceId, accountId, id } = await walletRow();
    const day = Date.parse('2026-06-10T03:00:00Z');
    adjusted(id, 'hide', day, 2);
    adjusted(id, 'restore', day + 1000, 3);
    const hidden = insertRow(sourceId, accountId);
    adjusted(hidden, 'hide', day, 2);
    hide(hidden);
    expect((await one(id, { include_adjustment_history: true })).adjustment_history).toEqual([
      { operation: 'hide', actor: 'owner', reason: 'why', evidence: 'proof', at: day, revision: 2, old_values: { hidden: false }, new_values: { hidden: true } },
      { operation: 'restore', actor: 'owner', reason: 'why', evidence: 'proof', at: day + 1000, revision: 3, old_values: { hidden: true }, new_values: { hidden: false } },
    ]);
    expect(await ids({ changed_since: '2026-06-10' })).toEqual([id]);
    expect(await ids({ changed_since: '2026-06-11' })).toEqual([]);
    expect(await ids({ changed_since: '2026-06-10', hidden: true })).toEqual([hidden]);
  });

  it('lets the history change between pages', async () => {
    const { sourceId, accountId, id } = await walletRow();
    const second = insertRow(sourceId, accountId);
    adjusted(second, 'hide', NOW, 2);
    const page = await ok('list_transactions', { limit: 1 });
    expect((page.transactions as Body[])[0].id).toBe(id);
    const [next] = await list({ limit: 1, cursor: page.next_cursor, include_adjustment_history: true });
    expect(next.adjustment_history).toHaveLength(1);
  });
});

interface Accounts { cash: string; prepaid: string; bank: string; visa: string; wallet: string }

/** A standalone account with a card, and a LINE source with an account and a card. */
async function setUpAccounts(args: Args = SETUP): Promise<Accounts> {
  const wallet = await addWallet(args);
  const card = await addCard(wallet.accountId);
  await addBank();
  const bank = (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank' })).account;
  const visa = (await accounts({ action: 'add_card', provider: 'line', account_id: bank.id, name: 'Visa', identifier: 'x5678' })).card;
  return { cash: wallet.accountId, prepaid: card.id, bank: bank.id, visa: visa.id, wallet: wallet.sourceId };
}

/** An entry of a payment of 350.00 THB; `changes` replaces fields. */
const entry = (accountId: string, changes: Args = {}): Args => ({
  account_id: accountId, date: '2026-05-30', description: 'Lunch', direction: 'out', amount: '350.00', currency: 'THB', ...changes,
});

const addArgs = (transactions: Args[], key: string = randomUUID()): Args => ({ transactions, idempotency_key: key });
const add = (transactions: Args[], key?: string): Promise<Body> => ok('add_transactions', addArgs(transactions, key));
const addRefused = (transactions: Args[], key?: string): Promise<Body> => refused('add_transactions', addArgs(transactions, key));

async function addOne(accountId: string, changes: Args = {}): Promise<Body> {
  return (await add([entry(accountId, changes)])).transactions[0] as Body;
}

const count = (table: string): number => sql((db) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number);
const total = async (filter: Args = {}): Promise<Body> => (await ok('analyze_transactions', { filter })).total as Body;
const changeKinds = (id: string): string[] =>
  sql((db) => db.prepare('SELECT kind FROM ledger_changes WHERE transaction_id = ? ORDER BY id').pluck().all(id) as string[]);

/** A ledger as the release before stores it: a checked, a marked, a converted and a card transaction of a LINE source. */
function writeRelease13(): void {
  dbPath = join(root, 'previous.db');
  const db = new Database(dbPath);
  applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 13), NOW);
  db.exec(`
    INSERT INTO ledger_owners (owner, base_currency, timezone, revision, created_at, updated_at)
    VALUES ('u-alice', 'THB', 'Asia/Bangkok', 1, ${NOW}, ${NOW});
    INSERT INTO ledger_categories (owner, name, name_key, built_in, revision, created_at, updated_at)
    VALUES ('u-alice', 'internal transfer', 'internal transfer', 1, 1, ${NOW}, ${NOW});
    INSERT INTO ledger_tags (owner, name, name_key, revision, created_at, updated_at) VALUES ('u-alice', 'Trip', 'trip', 1, ${NOW}, ${NOW});
    INSERT INTO ledger_sources
      (id, owner, provider, native_id, source_id, review_from, last_caught_up_at, revision, created_at, updated_at)
    VALUES (1, 'u-alice', 'line', '${BANK}', '${BANK}', '2026-02-28', ${NOW}, 1, ${NOW}, ${NOW});
    INSERT INTO ledger_accounts (id, owner, source, parent, name, identifier, revision, created_at, updated_at)
    VALUES ('acc-1', 'u-alice', 1, NULL, 'Bank', 'x1234', 1, ${NOW}, ${NOW});
    INSERT INTO ledger_accounts (id, owner, source, parent, name, identifier, revision, created_at, updated_at)
    VALUES ('card-1', 'u-alice', 1, 'acc-1', 'Visa', 'x5678', 1, ${NOW}, ${NOW});
    INSERT INTO ledger_transactions
      (id, owner, source, seq, first_seen_at, amount, currency, direction, date, account_identifier, state, comment, base_amount, fx_rate, duplicate_of)
    VALUES ('t-checked', 'u-alice', 1, 1, ${NOW}, 100, 'THB', 'out', '2026-05-30', 'x1234', 'checked', 'lunch', 100, NULL, NULL),
           ('t-marked', 'u-alice', 1, 2, ${NOW}, 100, 'THB', 'out', '2026-05-30', 'x1234', 'unidentified', NULL, 100, NULL, 't-checked'),
           ('t-usd', 'u-alice', 1, 3, ${NOW}, 1000, 'USD', 'out', '2026-05-30', NULL, 'unidentified', NULL, 33835, 33.835, NULL),
           ('t-card', 'u-alice', 1, 4, ${NOW}, 200, 'THB', 'out', '2026-05-30', 'x5678', 'unidentified', NULL, 200, NULL, NULL);
    INSERT INTO ledger_transaction_tags VALUES ('u-alice', 't-checked', 1);
  `);
  db.close();
}

describe('added transaction scenario 1: upgrade and batch', () => {
  it('keeps the rows of the previous release', async () => {
    await close();
    writeRelease13();
    await open({ steps: LEDGER_SCHEMA_STEPS });
    const shown = async (id: string): Promise<Body> => one(id);
    const old = (id: string, amount: string, currency: string, base: string, rest: Args): Args => ({
      id, amount, currency, base_amount: base, date: '2026-05-30', origin: 'line', revision: 1, hidden: false, ...rest,
    });
    const bank = { account: { id: 'acc-1', name: 'Bank' }, card: null };
    const expected = [
      old('t-checked', '1.00', 'THB', '1.00', { ...bank, state: 'checked', comment: 'lunch', tags: ['Trip'], duplicate_of: null }),
      old('t-marked', '1.00', 'THB', '1.00', { ...bank, duplicate_of: 't-checked', counts_in_totals: false }),
      old('t-usd', '10.00', 'USD', '338.35', { account: null, card: null, rate: '33.835', converted: true }),
      old('t-card', '2.00', 'THB', '2.00', { account: bank.account, card: { id: 'card-1', name: 'Visa' } }),
    ];
    const figures = { income: '0.00', outcome: '341.35', net: '-341.35', count: 3 };
    expect(await total({ sources: [BANK] })).toMatchObject(figures);
    const wallet = await addWallet();
    await addOne(wallet.accountId);
    for (const row of expected) expect(await shown(row.id as string)).toMatchObject(row);
    expect(await total({ sources: [BANK] })).toMatchObject(figures);
  });

  it('stores a batch for both kinds of account', async () => {
    const { cash, prepaid, bank, wallet } = await setUpAccounts();
    const messages = count('ledger_messages');
    asked = [];
    const { transactions } = await add([
      entry(cash, { time: '12:30' }),
      entry(cash, { card_id: prepaid, amount: '20.50' }),
      entry(bank, { direction: 'in', amount: '1000' }),
    ]);
    expect(asked).toEqual([]);
    expect(count('ledger_messages')).toBe(messages);
    const rows = await list();
    expect(rows).toEqual(transactions);
    expect(rows.map((row) => [row.account.id, row.card?.id ?? null, row.date, row.direction, row.amount, row.occurred_at])).toEqual([
      [cash, null, '2026-05-30', 'out', '350.00', Date.parse('2026-05-30T05:30:00Z')],
      [cash, prepaid, '2026-05-30', 'out', '20.50', null],
      [bank, null, '2026-05-30', 'in', '1000.00', null],
    ]);
    expect(rows.map((row) => row.source_id)).toEqual([wallet, wallet, BANK]);
    expect(changeKinds(rows[0].id)).toEqual(['new']);
    await restart();
    expect(await list()).toEqual(rows);
  });

  it('reads a time in the timezone of the source', async () => {
    const { accountId } = await addWallet({ ...SETUP, timezone: 'Asia/Tokyo' });
    expect(await addOne(accountId, { time: '13:05' })).toMatchObject({
      date: '2026-05-30', occurred_at: Date.parse('2026-05-30T04:05:00Z'),
    });
  });

  it('stores two equal payments', async () => {
    const { accountId } = await addWallet(SETUP);
    const { transactions } = await add([entry(accountId), entry(accountId)]);
    expect(new Set((transactions as Body[]).map((row) => row.id)).size).toBe(2);
    expect(await total()).toMatchObject({ outcome: '700.00', count: 2 });
  });

  it('answers with the rows in the order of the entries', async () => {
    const { accountId } = await addWallet(SETUP);
    const answer = await add([
      entry(accountId, { date: '2026-05-30' }), entry(accountId, { date: '2026-05-29', amount: '7', currency: 'JPY' }),
      entry(accountId, { amount: '1.250', currency: 'KWD', description: '  Lunch   at  Som Tam ' }),
    ]);
    expect(Object.keys(answer)).toEqual(['base_currency', 'unvalued', 'transactions']);
    expect(answer.base_currency).toBe('THB');
    expect(answer.unvalued.count).toBe(2);
    expect(answer.transactions[2]).toMatchObject({
      origin: 'manual', revision: 1, statement_links: [], hidden: false, comment: null, state: 'unidentified',
      amount: '1.250', merchant_code: 'Lunch at Som Tam', account_identifier: null,
    });
    expect((answer.transactions as Body[]).map((row) => row.amount)).toEqual(['350.00', '7', '1.250']);
    for (const row of answer.transactions as Body[]) expect(await one(row.id)).toEqual(row);
  });
});

describe('added transaction scenario 2: refusals, retries and lists', () => {
  it('stores nothing of a call with one bad entry', async () => {
    const { cash, bank, visa } = await setUpAccounts();
    const changes = count('ledger_changes');
    const bad: Array<[Args, string]> = [
      [entry(cash, { amount: '10.005' }), 'transactions[1].amount'],
      [entry(cash, { amount: 350 }), 'transactions[1].amount'],
      [entry(cash, { date: '1999-12-31' }), 'transactions[1].date'],
      [entry(cash, { date: '2026-06-02' }), 'transactions[1].date'],
      [entry(cash, { card_id: visa }), 'transactions[1].card_id'],
      [entry(visa), 'transactions[1].account_id'],
      [entry(cash, { entry_id: 'e-1' }), 'transactions[1].entry_id'],
    ];
    for (const [second, field] of bad) {
      const error = await addRefused([entry(cash, { amount: '1.00', currency: 'USD' }), second, entry(bank)]);
      expect(error, field).toMatchObject({ code: 'invalid_argument', details: { field } });
    }
    expect((await addRefused([entry(visa)])).message).toContain('card_id');
    expect([count('ledger_transactions'), count('ledger_fx_rates'), count('ledger_changes')]).toEqual([0, 0, changes]);
    expect(rates).not.toHaveBeenCalled();
    await add([entry(cash, { date: '2000-01-01' }), entry(cash, { date: '2026-06-01' })]);
    expect(count('ledger_transactions')).toBe(2);
  });

  it('takes tomorrow from the timezone of the source', async () => {
    const { accountId } = await addWallet({ ...SETUP, timezone: 'Pacific/Kiritimati' });
    await add([entry(accountId, { date: '2026-06-02' })]);
    expect(await addRefused([entry(accountId, { date: '2026-06-03' })])).toMatchObject({ details: { field: 'transactions[0].date' } });
  });

  it('answers another owner like an unknown id', async () => {
    const theirs = await setUpAccounts();
    asOwner('u-bob');
    const own = await addWallet(SETUP);
    for (const field of ['account_id', 'card_id']) {
      const stolen = field === 'account_id' ? theirs.cash : theirs.prepaid;
      const unknown = randomUUID();
      const refusedWith = (id: string): Promise<Body> =>
        addRefused([entry(own.accountId), entry(own.accountId, { [field]: id })]);
      const answer = await refusedWith(stolen);
      expect(answer).toMatchObject({ code: 'not_found', details: { field: `transactions[1].${field}`, value: stolen } });
      expect(JSON.stringify(answer)).toBe(JSON.stringify(await refusedWith(unknown)).replace(unknown, stolen));
    }
    expect(count('ledger_transactions')).toBe(0);
  });

  it('needs the setup', async () => {
    expect(await addRefused([entry('a-1')])).toMatchObject({ code: 'setup_required' });
    expect(rates).not.toHaveBeenCalled();
  });

  it('returns the stored answer', async () => {
    const { accountId } = await addWallet(SETUP);
    const first = await add([entry(accountId)], 'k-1');
    expect(await add([entry(accountId)], 'k-1')).toEqual(first);
    expect(count('ledger_transactions')).toBe(1);
    expect(await addRefused([entry(accountId, { amount: '1.00' })], 'k-1'))
      .toMatchObject({ code: 'conflict', details: { reason: 'idempotency_key_reused' } });
    expect(await refused('add_transactions', { transactions: [entry(accountId)] }))
      .toMatchObject({ code: 'invalid_argument', details: { field: 'idempotency_key' } });
  });

  it('stores a call sent twice at once only once', async () => {
    const { accountId } = await addWallet(SETUP);
    let release = (): void => undefined;
    const answered = new Promise<number>((resolve) => { release = () => resolve(35); });
    rates.mockImplementation(() => answered);
    const args = addArgs([entry(accountId, { currency: 'USD' })], 'k-2');
    const both = Promise.all([ok('add_transactions', args), ok('add_transactions', args)]);
    await vi.waitFor(() => expect(rates).toHaveBeenCalledTimes(2));
    release();
    const [first, second] = await both;
    expect(second).toEqual(first);
    expect(count('ledger_transactions')).toBe(1);
  });

  it('shows each row once', async () => {
    const { cash, prepaid, wallet } = await setUpAccounts();
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    const row = await addOne(cash, { card_id: prepaid });
    await ok('classify_transactions', { answers: [{ transaction_id: row.id, category: 'Food' }] });
    for (const group of ['account', 'card', 'source', 'category', 'day']) {
      const figures = await ok('analyze_transactions', { group_by: [group] });
      expect((figures.groups as Body[]).map((found) => found.count).filter((found) => found > 0), group).toEqual([1]);
      expect(figures.total).toMatchObject({ outcome: '350.00', count: 1 });
    }
    for (const filter of [{ accounts: [cash] }, { cards: [prepaid] }, { sources: [wallet] }, { amount_min: '350', amount_max: '350' }, { has_card: true }]) {
      expect(await ids(filter), JSON.stringify(filter)).toEqual([row.id]);
    }
    hold('m1', 'PAY 10 THB');
    await list();
    templates.upsert(BANK, { ...TEMPLATE, pattern: `${TEMPLATE.pattern} ?` });
    hold('m2', 'PAY 11 THB');
    await list();
    expect(await one(row.id)).toMatchObject({ revision: 1, amount: '350.00', date: '2026-05-30', account: { id: cash } });
  });

  it('keeps the day of a time that a clock change skips', async () => {
    const { accountId } = await addWallet({ ...SETUP, timezone: 'Europe/Berlin' });
    const change = { date: '2026-03-29', time: '02:30' };
    const first = await addOne(accountId, change);
    expect(first.date).toBe('2026-03-29');
    expect((await addOne(accountId, change)).occurred_at).toBe(first.occurred_at);
  });

  it('follows a card to another account', async () => {
    const { bank, visa } = await setUpAccounts();
    const savings = (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Savings' })).account;
    const row = await addOne(bank, { card_id: visa });
    await accounts({ action: 'update_card', card_id: visa, account_id: savings.id });
    expect(await one(row.id)).toMatchObject({ account: { id: savings.id }, card: { id: visa }, revision: 1 });
    expect(await ids({ accounts: [savings.id] })).toEqual([row.id]);
    expect(await ids({ accounts: [bank] })).toEqual([]);
  });

  it('refuses while the writes are off', async () => {
    const { cash, bank } = await setUpAccounts();
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
    const stored = await add([entry(cash)], 'k-3');
    const [{ id }] = stored.transactions as Body[];
    await restart({ reconciliationWrites: false });
    for (const account of [cash, bank]) {
      const error = await addRefused([entry(account)]);
      expect(error).toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
      expect(error.message).toMatch(/^Adding and adjusting transactions are turned off/);
    }
    await ok('classify_transactions', {
      answers: [{ transaction_id: id, category: 'Food' }], tags: [{ add: ['Trip'], transaction_ids: [id] }],
      comments: [{ transaction_id: id, text: 'обед' }],
    });
    expect(await one(id)).toMatchObject({ category: 'Food', tags: ['Trip'], comment: 'обед' });
    expect(await add([entry(cash)], 'k-3')).toEqual(stored);
  });
});

describe('added transaction scenario 3: classification and value', () => {
  it('classifies by the merchants of the owner', async () => {
    const { accountId } = await addWallet(SETUP);
    for (const name of ['Food', 'Fun']) await ok('manage_categories', { action: 'add_category', name });
    await ok('manage_merchants', { action: 'add_merchant', name: 'Som Tam', patterns: ['som tam*'], categories: ['Food'] });
    await ok('manage_merchants', { action: 'add_merchant', name: 'Mall', patterns: ['mall*'], categories: ['Food', 'Fun'] });
    const { transactions } = await add([
      entry(accountId, { description: 'Som Tam Nua' }), entry(accountId, { description: 'Mall 1' }), entry(accountId, { description: 'Other' }),
    ]);
    expect((transactions as Body[]).map((row) => [row.state, row.merchant, row.category, row.suggested_categories])).toEqual([
      ['auto', 'Som Tam', 'Food', []], ['suggested', 'Mall', null, ['Food', 'Fun']], ['unidentified', null, null, []],
    ]);
    await ok('manage_merchants', { action: 'update_merchant', name: 'Som Tam', categories: ['Fun'] });
    expect((await one(transactions[0].id)).category).toBe('Fun');
  });

  it('is answered by its id before the review start', async () => {
    const { accountId } = await addWallet({ ...SETUP, review_from: '2026-05-01' });
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    const row = await addOne(accountId, { date: '2026-01-05' });
    expect(await ids({ needs_review: true })).toEqual([]);
    await ok('classify_transactions', { answers: [{ transaction_id: row.id, category: 'Food' }] });
    expect(await one(row.id)).toMatchObject({ state: 'checked', category: 'Food', needs_review: false });
    expect(await total({ date_from: '2026-01-05', date_to: '2026-01-05' })).toMatchObject({ outcome: '350.00', count: 1 });
  });

  it('is valued at once', async () => {
    const { accountId } = await addWallet(SETUP);
    rates.mockResolvedValue(33.835);
    expect(await addOne(accountId, { amount: '10.00', currency: 'USD' }))
      .toMatchObject({ base_amount: '338.35', rate: '33.835', converted: true });
  });

  it('asks for no rate that is stored or in the base currency', async () => {
    const { accountId } = await addWallet(SETUP);
    await addOne(accountId);
    expect(rates).not.toHaveBeenCalled();
    rates.mockResolvedValue(35);
    await addOne(accountId, { currency: 'USD' });
    await addOne(accountId, { currency: 'USD', amount: '1.00' });
    expect(rates).toHaveBeenCalledTimes(1);
  });

  it('asks for no rate when the call is refused', async () => {
    await addWallet(SETUP);
    await addRefused([entry(randomUUID(), { currency: 'USD' })]);
    expect(rates).not.toHaveBeenCalled();
  });

  it.each(['cash', 'bank'] as const)('is valued late on the %s account', async (kind) => {
    const all = await setUpAccounts();
    const { transactions, unvalued } = await add([entry(all[kind], { amount: '10.00', currency: 'USD' })]);
    const [row] = transactions as Body[];
    expect(row).toMatchObject({ base_amount: null, revision: 1 });
    expect(unvalued.count).toBe(1);
    expect((await ok('list_transactions')).unvalued.count).toBe(1);
    now += HALF_HOUR;
    rates.mockResolvedValue(35);
    expect(await one(row.id)).toMatchObject({ base_amount: '350.00', revision: 2 });
    expect(changeKinds(row.id)).toEqual(['new', 'valued']);
  });

  it('stores the payment when the server stops during a lookup', async () => {
    const { accountId } = await addWallet(SETUP);
    rates.mockImplementation(() => new Promise<number>(() => {}));
    const pending = ok('add_transactions', addArgs([entry(accountId, { currency: 'USD' })]));
    await vi.waitFor(() => expect(rates).toHaveBeenCalled());
    await refresher.close();
    const answer = await pending;
    expect(answer.transactions[0]).toMatchObject({ base_amount: null });
    expect(count('ledger_transactions')).toBe(1);
  });
});

const adjustment = (operation: string, row: Body, more: Args = {}): Args => ({
  transaction_id: row.id, expected_revision: row.revision, operation, reason: 'entered twice', evidence: 'the owner said so', ...more,
});
const adjustArgs = (adjustments: Args[], key: string = randomUUID()): Args => ({ adjustments, idempotency_key: key });
const adjust = (operation: string, row: Body, more?: Args): Promise<Body> =>
  ok('adjust_transactions', adjustArgs([adjustment(operation, row, more)]));
const adjustRefused = (adjustments: Args[]): Promise<Body> => refused('adjust_transactions', adjustArgs(adjustments));
const historyOf = async (id: string): Promise<Body[]> => (await one(id, { include_adjustment_history: true })).adjustment_history as Body[];
const mark_ = (id: string, of: string | null): Promise<Body> =>
  ok('classify_transactions', { duplicates: [{ transaction_id: id, duplicate_of: of }] });

describe('added transaction scenario 4: hide, restore and history', () => {
  const views = async (): Promise<Body[]> => [
    (await ok('list_transactions', { include_summary: true })).summary,
    { rows: await list({ filter: { needs_review: true } }) },
    { rows: await list({ filter: { state: 'open' } }) },
    { counts: ((await ok('ledger_status')).sources as Body[]).map(({ transactions }) => transactions as Body) },
    (await ok('analyze_transactions')).total,
    { rows: await list() },
  ];

  it('hides and restores', async () => {
    const { accountId } = await addWallet(SETUP);
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
    const kept = await addOne(accountId, { amount: '1.00' });
    const empty = await views();
    const { id } = await addOne(accountId);
    await ok('classify_transactions', {
      answers: [{ transaction_id: id, category: 'Food' }], tags: [{ add: ['Trip'], transaction_ids: [id] }],
      comments: [{ transaction_id: id, text: 'обед' }],
    });
    const row = await one(id);
    const before = await views();

    expect(await adjust('hide', row)).toEqual({ adjusted: [{ transaction_id: id, revision: 2, hidden: true }] });
    const hidden = await views();
    expect(hidden).toEqual(empty);
    expect(await ids({ hidden: true })).toEqual([id]);

    expect(await adjust('restore', await one(id))).toEqual({ adjusted: [{ transaction_id: id, revision: 3, hidden: false }] });
    expect(await one(id)).toEqual({ ...row, revision: 3 });
    const after = await views();
    expect([after[0], after[3], after[4]]).toEqual([before[0], before[3], before[4]]);
    expect(kept.id).not.toBe(id);

    await restart();
    const entry = { actor: 'owner', reason: 'entered twice', evidence: 'the owner said so', at: NOW };
    expect(await historyOf(id)).toEqual([
      { operation: 'hide', ...entry, revision: 2, old_values: { hidden: false }, new_values: { hidden: true } },
      { operation: 'restore', ...entry, revision: 3, old_values: { hidden: true }, new_values: { hidden: false } },
    ]);
    expect(changeKinds(id)).toEqual(['new']);
  });

  it('hides one and restores another in one call', async () => {
    const { accountId } = await addWallet(SETUP);
    const first = await addOne(accountId);
    const second = await addOne(accountId);
    await adjust('hide', second);
    const answer = await ok('adjust_transactions', adjustArgs([adjustment('hide', first), adjustment('restore', await one(second.id))]));
    expect(answer).toEqual({
      adjusted: [{ transaction_id: first.id, revision: 2, hidden: true }, { transaction_id: second.id, revision: 3, hidden: false }],
    });
  });

  it('keeps the comment out of the answer and the record', async () => {
    const { accountId } = await addWallet(SETUP);
    const { id } = await addOne(accountId);
    await ok('classify_transactions', { comments: [{ transaction_id: id, text: 'secret words' }] });
    const answer = await ok('adjust_transactions', adjustArgs([adjustment('hide', await one(id))], 'k-comment'));
    expect(JSON.stringify(answer)).not.toContain('secret words');
    const stored = sql((db) => db.prepare("SELECT response FROM ledger_idempotency WHERE key = 'k-comment'").pluck().get() as string);
    expect(stored).not.toContain('secret words');
    await adjust('restore', await one(id));
    expect((await one(id)).comment).toBe('secret words');
  });

  it('returns the stored answer', async () => {
    const { accountId } = await addWallet(SETUP);
    const row = await addOne(accountId);
    const args = adjustArgs([adjustment('hide', row)], 'k-hide');
    const first = await ok('adjust_transactions', args);
    await adjust('restore', await one(row.id));
    expect(await ok('adjust_transactions', args)).toEqual(first);
    expect(await one(row.id)).toMatchObject({ hidden: false, revision: 3 });
    expect(await historyOf(row.id)).toHaveLength(2);
  });

  it('refuses what does not fit', async () => {
    const { cash, bank } = await setUpAccounts();
    hold('m1', 'PAY 10 THB');
    const [line] = await list();
    const stale = await addOne(cash);
    const hidden = await addOne(cash);
    const pointed = await addOne(cash);
    const pointer = await addOne(cash);
    const valid = await addOne(bank);
    await adjust('hide', hidden);
    await adjust('hide', stale);
    await adjust('restore', await one(stale.id));
    await mark_(pointer.id, pointed.id);
    const before = await list({ include_adjustment_history: true, filter: { hidden: false } });
    const error = await adjustRefused([
      adjustment('hide', valid), adjustment('hide', stale), adjustment('hide', line, { expected_revision: 9 }),
      adjustment('hide', await one(hidden.id)),
      adjustment('hide', pointed),
    ]);
    expect(error.code).toBe('conflict');
    expect(error.action).toContain('list_transactions');
    expect(error.details).toEqual({
      stale: [
        { field: 'adjustments[1]', transaction_id: stale.id, current_revision: 3 },
        { field: 'adjustments[2]', transaction_id: line.id, current_revision: 1 },
      ],
      no_change: [{ field: 'adjustments[3]', transaction_id: hidden.id, hidden: true }],
      pointed_to: [{ field: 'adjustments[4]', transaction_id: pointed.id, duplicates: [pointer.id] }],
    });
    expect(await list({ include_adjustment_history: true, filter: { hidden: false } })).toEqual(before);
    expect((await adjustRefused([adjustment('hide', line, { expected_revision: 9 })])).details)
      .toEqual({ stale: [{ field: 'adjustments[0]', transaction_id: line.id, current_revision: 1 }] });
    expect((await adjustRefused([adjustment('hide', hidden)])).details)
      .toEqual({ stale: [{ field: 'adjustments[0]', transaction_id: hidden.id, current_revision: 2 }] });
  });

  it('hides after the mark was taken off', async () => {
    const { bank } = await setUpAccounts();
    hold('m1', 'PAY 10 THB');
    const [line] = await list();
    const added = await addOne(bank);
    await mark_(line.id, added.id);
    expect((await adjustRefused([adjustment('hide', added)])).details)
      .toEqual({ pointed_to: [{ field: 'adjustments[0]', transaction_id: added.id, duplicates: [line.id] }] });
    await mark_(line.id, null);
    await adjust('hide', added);
    expect((await one(added.id)).hidden).toBe(true);
  });

  it.each<[string, unknown, string]>([
    ['no entry', [], 'adjustments'],
    ['101 entries', Array(101).fill({}), 'adjustments'],
    ['an entry that is no object', [null], 'adjustments[0]'],
    ['a missing id', [{ transaction_id: undefined }], 'adjustments[0].transaction_id'],
    ['an unknown field', [{ extra: 1 }], 'adjustments[0].extra'],
    ['assign without a target', [{ operation: 'assign' }], 'adjustments[0].account_id'],
    ['assign with both targets', [{ operation: 'assign', account_id: 'a', card_id: 'c' }], 'adjustments[0].card_id'],
    ['hide with account_id', [{ account_id: 'a' }], 'adjustments[0].account_id'],
    ['revert with card_id', [{ operation: 'revert', card_id: 'c' }], 'adjustments[0].card_id'],
    ['set_settlement without link_id', [{ operation: 'set_settlement' }], 'adjustments[0].link_id'],
    ['hide with link_id', [{ link_id: 'l' }], 'adjustments[0].link_id'],
    ['unset_settlement with owner_confirmed', [{ operation: 'unset_settlement', owner_confirmed: true }], 'adjustments[0].owner_confirmed'],
    ['owner_confirmed that is a text', [{ operation: 'set_settlement', link_id: 'l', owner_confirmed: 'yes' }], 'adjustments[0].owner_confirmed'],
    ['the operation investigate', [{ operation: 'investigate' }], 'adjustments[0].operation'],
    ['a revision 0', [{ expected_revision: 0 }], 'adjustments[0].expected_revision'],
    ['a revision that is a text', [{ expected_revision: '1' }], 'adjustments[0].expected_revision'],
    ['a blank reason', [{ reason: '   ' }], 'adjustments[0].reason'],
    ['a long reason', [{ reason: 'x'.repeat(501) }], 'adjustments[0].reason'],
    ['no evidence', [{ evidence: undefined }], 'adjustments[0].evidence'],
    ['one transaction twice', [{}, {}], 'adjustments[1].transaction_id'],
    ['a card number in the reason', [{ reason: 'card 4111 1111 1111 1111' }], 'adjustments[0].reason'],
    ['a card number in the evidence', [{ evidence: '4111111111111111' }], 'adjustments[0].evidence'],
    ['pair_refund without refund_id', [{ operation: 'pair_refund', refund_revision: 1 }], 'adjustments[0].refund_id'],
    ['pair_refund without refund_revision', [{ operation: 'pair_refund', refund_id: 'x' }], 'adjustments[0].refund_revision'],
    ['a refund_revision 0', [{ operation: 'pair_refund', refund_id: 'x', refund_revision: 0 }], 'adjustments[0].refund_revision'],
    ['hide with refund_id', [{ refund_id: 'x' }], 'adjustments[0].refund_id'],
    ['unpair_refund with refund_revision', [{ operation: 'unpair_refund', refund_revision: 1 }], 'adjustments[0].refund_revision'],
  ])('refuses %s', async (_name, changes, field) => {
    const { accountId } = await addWallet(SETUP);
    const row = await addOne(accountId);
    const entries = (changes as Array<Args | null>).map((change) => (
      change === null || field === 'adjustments' ? change : adjustment('hide', row, change)
    ));
    const error = await adjustRefused(entries as Args[]);
    expect(error).toMatchObject({ code: 'invalid_argument', details: { field } });
    expect(JSON.stringify(error)).not.toContain('4111');
    expect(await one(row.id)).toMatchObject({ hidden: false, revision: 1 });
  });

  it('refuses a purchase as its own refund, and one credit twice', async () => {
    const { accountId } = await addWallet(SETUP);
    const row = await addOne(accountId);
    const pairing = (id: unknown, refund: unknown): Args => ({
      ...adjustment('pair_refund', row, { refund_id: refund, refund_revision: 1 }), transaction_id: id,
    });
    expect(await adjustRefused([pairing(row.id, row.id)]))
      .toMatchObject({ code: 'invalid_argument', details: { field: 'adjustments[0].refund_id' } });
    expect(await adjustRefused([pairing('a', 'c'), pairing('b', 'c')]))
      .toMatchObject({ code: 'invalid_argument', details: { field: 'adjustments[1].refund_id' } });
  });

  it('requires a key and shows ten operations', async () => {
    const { accountId } = await addWallet(SETUP);
    const row = await addOne(accountId);
    expect(await refused('adjust_transactions', { adjustments: [adjustment('hide', row)] }))
      .toMatchObject({ code: 'invalid_argument', details: { field: 'idempotency_key' } });
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'adjust_transactions')!;
    const { adjustments } = tool.inputSchema.properties as Record<string, { items: { properties: Record<string, Args> } }>;
    expect(adjustments.items.properties.operation.enum).toEqual(['hide', 'restore', 'assign', 'revert', 'pair_refund', 'unpair_refund', 'set_settlement', 'unset_settlement', 'accept_evidence', 'correct']);
  });

  it('answers another owner like an unknown id', async () => {
    const { accountId } = await addWallet(SETUP);
    const row = await addOne(accountId);
    asOwner('u-bob');
    expect(await adjustRefused([adjustment('hide', row)])).toMatchObject({ code: 'setup_required' });
    await addWallet(SETUP);
    expect(await adjustRefused([adjustment('hide', row)])).toMatchObject({ code: 'not_found', details: { transaction_id: row.id } });
    asOwner('u-alice');
    expect(await one(row.id)).toMatchObject({ hidden: false, revision: 1 });
  });

  it('marks no duplicate of a hidden one', async () => {
    const { accountId } = await addWallet(SETUP);
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    const [shown, hidden, other] = [await addOne(accountId), await addOne(accountId), await addOne(accountId)];
    await adjust('hide', hidden);
    const error = await refused('classify_transactions', {
      answers: [{ transaction_id: other.id, category: 'Food' }], duplicates: [{ transaction_id: shown.id, duplicate_of: hidden.id }],
    });
    expect(error.code).toBe('conflict');
    expect(error.details.hidden).toEqual([{ field: 'duplicates[0].duplicate_of', transaction_id: hidden.id }]);
    expect(await one(shown.id)).toMatchObject({ duplicate_of: null });
    expect((await one(other.id)).category).toBeNull();

    await mark_(hidden.id, shown.id);
    await adjust('restore', await one(hidden.id));
    expect(await one(hidden.id)).toMatchObject({ duplicate_of: shown.id, counts_in_totals: false });

    await mark_(other.id, shown.id);
    const marked = await refused('classify_transactions', { duplicates: [{ transaction_id: shown.id, duplicate_of: other.id }] });
    expect(Object.keys(marked.details as Body).sort()).toEqual(['field', 'marked', 'pointed_to']);
  });

  it('frees a tag that a hidden row carries', async () => {
    const { accountId } = await addWallet(SETUP);
    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
    const [shown, hidden, marked] = [await addOne(accountId), await addOne(accountId), await addOne(accountId)];
    await mark_(marked.id, shown.id);
    await ok('classify_transactions', { tags: [{ add: ['Trip'], transaction_ids: [shown.id, hidden.id, marked.id] }] });
    await adjust('hide', hidden);
    await adjust('hide', marked);
    const refusal = await refused('manage_categories', { action: 'delete_tag', name: 'Trip' });
    expect(refusal.code).toBe('conflict');
    expect(refusal.action).toContain('"hidden": true');
    for (const more of [{}, { marked_duplicate: true }, { hidden: true }]) {
      await ok('classify_transactions', { tags: [{ remove: ['Trip'], filter: { tags: ['Trip'], ...more } }] });
    }
    await ok('manage_categories', { action: 'delete_tag', name: 'Trip' });
  });

  it('refuses while the writes are off', async () => {
    const { accountId } = await addWallet(SETUP);
    const row = await addOne(accountId);
    const args = adjustArgs([adjustment('hide', row)], 'k-off');
    const stored = await ok('adjust_transactions', args);
    await restart({ reconciliationWrites: false });
    const error = await adjustRefused([adjustment('restore', await one(row.id))]);
    expect(error).toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    expect(await ids({ hidden: true })).toEqual([row.id]);
    expect(await historyOf(row.id)).toHaveLength(1);
    expect(await ok('adjust_transactions', args)).toEqual(stored);
  });
});

describe('assign and revert', () => {
  let account: string;
  let cardA: string;
  let cardB: string;
  /** An alert of a card that no record holds. */
  let alert: Body;

  beforeEach(async () => {
    await addBank();
    account = (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank' })).account.id as string;
    const card = async (name: string, identifier: string): Promise<string> =>
      (await accounts({ action: 'add_card', provider: 'line', account_id: account, name, identifier })).card.id as string;
    cardA = await card('A', 'x1111');
    cardB = await card('B', 'x2222');
    hold('m1', 'PAY 10 THB at Shop| x9');
    [alert] = await list();
  });

  const assign = (row: Body, target: Args = { card_id: cardA }): Promise<Body> => adjust('assign', row, target);
  const conflict = async (operation: string, row: Body, more?: Args): Promise<Body> =>
    (await adjustRefused([adjustment(operation, row, more)])).details;
  const lay = (id: string, override: Partial<Override>): void => sql((db) => writeOverride((text) => db.prepare(text), principal.subject, id, {
    purchase_date: null, purchase_at: null, direct_account: null, evidence: null, ...override,
  }));
  const evidence = (card: string, row: Body): Override['evidence'] => ({
    account: card, amount: 1000, currency: 'THB', direction: 'out', date: row.date as string, day_from: null, day_to: null,
  });

  it('puts an alert of an unknown card under a card, and keeps who said so', async () => {
    const answer = await assign(alert);
    const values = { date: '2026-05-31', occurred_at: alert.occurred_at, account_id: account, card_id: cardA };
    expect(answer).toEqual({ adjusted: [{ transaction_id: alert.id, revision: 2, hidden: false, ...values }] });
    const row = await one(alert.id, { include_adjustment_history: true });
    expect(row).toMatchObject({
      amount: alert.amount, date: alert.date, category: alert.category, account_identifier: 'x9', account: { id: account }, card: { id: cardA },
      revision: 2, evidence_changed: false, overrides: { purchase: null, assigned: true },
    });
    expect(row.adjustment_history).toEqual([{
      operation: 'assign', actor: 'owner', reason: expect.any(String), evidence: expect.any(String), at: NOW, revision: 2,
      old_values: { ...values, account_id: null, card_id: null }, new_values: values,
    }]);
    expect(await ids({ changed_since: '2026-05-31' })).toContain(alert.id);
    expect(await ids({ cards: [cardA] })).toEqual([alert.id]);
  });

  it('puts it under an account without a card', async () => {
    await assign(alert, { account_id: account });
    expect(await one(alert.id)).toMatchObject({ account: { id: account }, card: null });
  });

  it('keeps the card when another one gets the identifier, and says that the evidence changed', async () => {
    await assign(alert);
    await accounts({ action: 'update_card', card_id: cardB, identifier: 'x9' });
    expect(await one(alert.id)).toMatchObject({ card: { id: cardA }, evidence_changed: true, needs_review: true });
  });

  it('takes the date, the account and the evidence back', async () => {
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('classify_transactions', {
      answers: [{ transaction_id: alert.id, category: 'Food' }], comments: [{ transaction_id: alert.id, text: 'lunch' }],
    });
    lay(alert.id, { purchase_date: '2026-05-20', direct_account: cardA, evidence: evidence(cardB, alert) });
    const before = await one(alert.id);
    expect(before).toMatchObject({ date: '2026-05-20', occurred_at: null, card: { id: cardA }, evidence_changed: true });
    const values = { date: alert.date, occurred_at: alert.occurred_at, account_id: null, card_id: null };
    expect(await adjust('revert', before)).toEqual({
      adjusted: [{ transaction_id: alert.id, revision: before.revision + 1, hidden: false, ...values }],
    });
    expect(await one(alert.id)).toMatchObject({
      date: values.date, occurred_at: values.occurred_at, account: null, card: null, evidence_changed: false,
      overrides: { purchase: null, assigned: false }, category: 'Food', comment: 'lunch',
    });
  });

  it('leaves an added payment its account, with the date it was added with', async () => {
    const { sourceId, accountId, id } = await walletRow();
    lay(id, { purchase_date: '2026-05-20', direct_account: accountId });
    await adjust('revert', await one(id));
    expect(await one(id)).toMatchObject({ date: '2026-05-30', account: { id: accountId }, source_id: sourceId });
  });

  it('refuses both while a link is active', async () => {
    const statement = {
      account_id: account, statement_date: '2026-05-31', currency: 'THB', page_count: 1, pages: [1],
      sections: [{ card_id: cardA, entries: [{ page: 1, posting_date: '2026-05-31', description: 'Shop', direction: 'debit', billed_amount: '10.00' }] }],
    };
    const { validation_token } = await ok('reconcile_transactions', { action: 'preview', statement });
    const saved = await ok('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: 'bill' });
    sql((db) => db.prepare(`
      INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at, link_id)
      SELECT owner, id, ?, 'active', 1, 1, 'l-1' FROM ledger_statement_entries
    `).run(alert.id));
    const linked = { field: 'adjustments[0]', transaction_id: alert.id, link_id: 'l-1', statement_id: saved.statement_id };
    expect(await conflict('assign', alert, { card_id: cardA })).toEqual({ linked: [linked] });
    expect(await conflict('revert', alert)).toEqual({ linked: [linked] });
    expect(await one(alert.id)).toMatchObject({ revision: 1, card: null });
  });

  it('refuses a revert that saw an older revision, or that has nothing to take back', async () => {
    expect(await conflict('revert', alert)).toEqual({ no_change: [{ field: 'adjustments[0]', transaction_id: alert.id }] });
    lay(alert.id, { purchase_date: '2026-05-20' });
    expect(await conflict('revert', alert, { expected_revision: 9 }))
      .toEqual({ stale: [{ field: 'adjustments[0]', transaction_id: alert.id, current_revision: 1 }] });
    expect((await one(alert.id)).date).toBe('2026-05-20');
  });

  it('assigns only an unassigned transaction of a message, within its own source', async () => {
    const { accountId, id } = await walletRow();
    expect(await conflict('assign', await one(id), { account_id: accountId }))
      .toEqual({ not_line: [{ field: 'adjustments[0]', transaction_id: id }] });
    expect(await conflict('assign', alert, { account_id: accountId }))
      .toEqual({ wrong_source: [{ field: 'adjustments[0]', transaction_id: alert.id }] });
    await assign(alert);
    expect(await conflict('assign', await one(alert.id), { card_id: cardB }))
      .toEqual({ has_account: [{ field: 'adjustments[0]', transaction_id: alert.id, account_id: account, card_id: cardA }] });
  });

  it('refuses a target that is not there, without the id', async () => {
    const error = await adjustRefused([adjustment('assign', alert, { card_id: 'nobody' })]);
    expect(error).toMatchObject({ code: 'not_found', details: { field: 'adjustments[0].card_id' } });
    expect(JSON.stringify(error)).not.toContain('nobody');
  });

  it('does all of a call or nothing, and answers a repeated key with the stored answer', async () => {
    const added = await addOne(account);
    const assigning = adjustment('assign', alert, { card_id: cardA });
    const stale = await adjustRefused([adjustment('hide', added, { expected_revision: 9 }), assigning]);
    expect(Object.keys(stale.details)).toEqual(['stale']);
    expect(await one(alert.id)).toMatchObject({ revision: 1, card: null });
    const args = adjustArgs([assigning, adjustment('hide', added)], 'k-both');
    const first = await ok('adjust_transactions', args);
    expect(await ok('adjust_transactions', args)).toEqual(first);
    expect(await historyOf(alert.id)).toHaveLength(1);
  });
});
