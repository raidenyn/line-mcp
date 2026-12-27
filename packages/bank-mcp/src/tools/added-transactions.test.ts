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

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'standalone-'));
  dbPath = join(root, 'bank.db');
  regex = new RegexExecutor();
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
  await regex.close();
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
