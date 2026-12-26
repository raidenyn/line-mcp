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
import type { SourcePort } from '../ledger/source-port';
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
let rate: number | null;
let readers: number;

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
      return Promise.resolve(lineDown ? failed : { ok: true, messages: [], caughtUpAt: NOW });
    },
    fetchRange: (source) => {
      asked.push(source.source_id);
      return Promise.resolve(lineDown ? failed : { ok: true, messages: [], reachedStart: true });
    },
    read: (source) => {
      asked.push(source.source_id);
      return [];
    },
  };
}

async function open(): Promise<void> {
  store = new LedgerStore(dbPath, { now: () => NOW });
  templates = new TemplateStore(join(root, 'templates'));
  refresher = new LedgerRefresher({ store, openPort: port, templates, regex, rates: () => Promise.resolve(rate) });
  const createMessageReader = async (): Promise<MessageReader> => {
    readers += 1;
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

/** A standalone source with its account, written as `add_account` will write it. */
function insertStandalone(owner = principal.subject): { sourceId: string; accountId: string } {
  const sourceId = randomUUID();
  const accountId = randomUUID();
  sql((db) => {
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO ledger_sources (owner, provider, native_id, source_id, review_from, revision, created_at, updated_at)
      VALUES (?, 'standalone', ?, ?, '2026-02-28', 1, ?, ?)
    `).run(owner, sourceId, sourceId, NOW, NOW);
    db.prepare(`
      INSERT INTO ledger_accounts (id, owner, source, name, revision, created_at, updated_at)
      VALUES (?, ?, ?, 'Cash', 1, ?, ?)
    `).run(accountId, owner, lastInsertRowid, NOW, NOW);
  });
  return { sourceId, accountId };
}

function insertTransaction(sourceId: string, currency = 'THB', baseAmount: number | null = 100): string {
  const id = randomUUID();
  sql((db) => {
    db.prepare(`
      INSERT INTO ledger_transactions
        (id, owner, source, seq, first_seen_at, amount, currency, direction, date, state, base_amount)
      SELECT @id, s.owner, s.id, (SELECT COALESCE(MAX(seq), 0) + 1 FROM ledger_transactions WHERE owner = s.owner),
             @now, 100, @currency, 'out', '2026-05-30', 'unidentified', @baseAmount
      FROM ledger_sources s WHERE s.owner = @owner AND s.source_id = @sourceId
    `).run({ id, owner: principal.subject, sourceId, now: NOW, currency, baseAmount });
  });
  return id;
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'standalone-'));
  dbPath = join(root, 'bank.db');
  regex = new RegexExecutor();
  asOwner('u-alice');
  asked = [];
  lineDown = false;
  rate = null;
  readers = 0;
  await open();
});

afterEach(async () => {
  vi.useRealTimers();
  await close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

describe('standalone source 2: refresh and LINE-only operations', () => {
  it('fetches only the LINE source', async () => {
    await addLineSource();
    const { sourceId } = insertStandalone();
    const status = await ok('ledger_status');
    expect(asked).toContain(BANK);
    expect(asked).not.toContain(sourceId);
    const wallet = status.sources.find((source: Body) => source.source_id === sourceId);
    expect(status.sources).toHaveLength(2);
    expect(wallet).toMatchObject({ provider: 'standalone', last_caught_up_at: null, last_error: null });
    expect(wallet.transactions).toEqual({ open: 0, needs_review: 0, proposed_corrections: 0 });
    for (const name of ['list_transactions', 'analyze_transactions']) {
      expect((await ok(name)).sources).toEqual([{ provider: 'line', source_id: BANK, last_caught_up_at: NOW }]);
    }
    expect(asked).not.toContain(sourceId);
  });

  it('leaves a standalone source out of the timed refresh', async () => {
    await addLineSource();
    const { sourceId } = insertStandalone();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    refresher.start(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(asked).toContain(BANK));
    await refresher.close();
    expect(asked).not.toContain(sourceId);
  });

  it('asks nothing for a standalone source alone', async () => {
    await addLineSource();
    const { sourceId, accountId } = insertStandalone();
    lineDown = true;
    for (const filter of [{ sources: [sourceId] }, { sources: [sourceId], accounts: [accountId] }]) {
      const list = await ok('list_transactions', { filter });
      expect(list.sources).toEqual([]);
      expect(list.incomplete).toBeUndefined();
    }
    expect(asked).toEqual([]);
  });

  it('lists both when LINE is down', async () => {
    await addLineSource();
    const { sourceId } = insertStandalone();
    const rows = [insertTransaction(BANK), insertTransaction(sourceId)];
    lineDown = true;
    const list = await ok('list_transactions', { filter: { sources: [BANK, sourceId] } });
    expect(list.transactions.map((row: Body) => row.id)).toEqual(rows);
    expect(list.incomplete.map((entry: Body) => entry.source_id)).toEqual([BANK]);
  });

  it('values a transaction of a standalone source late', async () => {
    await addLineSource();
    const { sourceId } = insertStandalone();
    insertTransaction(sourceId, 'USD', null);
    rate = 30;
    const list = await ok('list_transactions', { filter: { sources: [sourceId] }, include_changes: true });
    expect(list.transactions[0]).toMatchObject({ base_amount: '30.00' });
    expect(list.transactions[0].changes.map((change: Body) => change.kind)).toEqual(['valued']);
    expect(asked).toEqual([]);
  });

  it('refuses a standalone source where a chat is needed', async () => {
    await addLineSource();
    const { sourceId } = insertStandalone();
    const template = { name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)' };
    const calls: Array<[string, Args]> = [
      ['sample_messages', {}],
      ['manage_templates', { action: 'list' }],
      ['manage_templates', { action: 'list_aliases' }],
      ['manage_templates', { action: 'upsert', template }],
      ['manage_templates', { action: 'upsert', template, confirm_token: 'x' }],
    ];
    for (const [name, args] of calls) {
      const error = await refused(name, { ...args, chatMid: sourceId });
      expect(error).toMatchObject({ code: 'invalid_argument', details: { field: 'chatMid' } });
    }
    expect(readers).toBe(0);
    expect(asked).toEqual([]);
    expect(templates.load(sourceId).templates).toEqual([]);
  });

  it('treats another owner\'s standalone source as an unknown chat', async () => {
    await addLineSource();
    const { sourceId } = insertStandalone();
    asOwner('u-bob');
    await addLineSource('c-bob');
    expect((await ok('sample_messages', { chatMid: sourceId })).messages).toEqual([]);
    for (const id of [sourceId, 'c-unknown']) {
      expect((await refused('list_transactions', { filter: { sources: [id] } })).code).toBe('not_found');
    }
  });
});
