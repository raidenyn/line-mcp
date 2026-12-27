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
import type { SourcePort } from '../ledger/source-port';
import { LEDGER_SCHEMA_STEPS, applySchemaSteps } from '../ledger/schema';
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

async function open(options: LedgerStoreOptions = {}): Promise<void> {
  store = new LedgerStore(dbPath, { steps: FINISHED_SCHEMA, now: () => NOW, ...options });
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

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'standalone-'));
  dbPath = join(root, 'bank.db');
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
  rmSync(root, { recursive: true, force: true });
});

describe('standalone source 2: refresh and LINE-only operations', () => {
  it('fetches only the LINE source', async () => {
    await addLineSource();
    const { sourceId } = await addWallet();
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
    const { sourceId } = await addWallet();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    refresher.start(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.waitFor(() => expect(asked).toContain(BANK));
    await refresher.close();
    expect(asked).not.toContain(sourceId);
  });

  it('asks nothing for a standalone source alone', async () => {
    await addLineSource();
    const { sourceId, accountId } = await addWallet();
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
    const { sourceId } = await addWallet();
    const rows = [insertTransaction(BANK), insertTransaction(sourceId)];
    lineDown = true;
    const list = await ok('list_transactions', { filter: { sources: [BANK, sourceId] } });
    expect(list.transactions.map((row: Body) => row.id)).toEqual(rows);
    expect(list.incomplete.map((entry: Body) => entry.source_id)).toEqual([BANK]);
  });

  it('values a transaction of a standalone source late', async () => {
    await addLineSource();
    const { sourceId } = await addWallet();
    insertTransaction(sourceId, 'USD', null);
    rate = 30;
    const list = await ok('list_transactions', { filter: { sources: [sourceId] }, include_changes: true });
    expect(list.transactions[0]).toMatchObject({ base_amount: '30.00' });
    expect(list.transactions[0].changes.map((change: Body) => change.kind)).toEqual(['valued']);
    expect(asked).toEqual([]);
  });

  it('refuses a standalone source where a chat is needed', async () => {
    await addLineSource();
    const { sourceId } = await addWallet();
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

  it('refuses a range', async () => {
    await addLineSource();
    const { sourceId } = await addWallet();
    const error = await refused('manage_accounts', {
      action: 'request_range', provider: 'standalone', source_id: sourceId, date_from: '2026-05-01', date_to: '2026-05-02',
    });
    expect(error).toMatchObject({ code: 'invalid_argument', details: { field: 'provider' } });
    expect(asked).toEqual([]);
  });

  it('treats another owner\'s standalone source as an unknown chat', async () => {
    await addLineSource();
    const { sourceId } = await addWallet();
    asOwner('u-bob');
    await addLineSource('c-bob');
    expect((await ok('sample_messages', { chatMid: sourceId })).messages).toEqual([]);
    for (const id of [sourceId, 'c-unknown']) {
      expect((await refused('list_transactions', { filter: { sources: [id] } })).code).toBe('not_found');
    }
  });
});

const writesDisabled = {
  code: 'conflict',
  message: 'New writes for accounts without LINE are turned off on this server; everything can still be read.',
  action: 'Tell the owner that the operator of the server has turned them off. Do not retry.',
  details: { reason: 'writes_disabled' },
};

async function addCard(accountId: string, args: Args = {}): Promise<Body> {
  return (await accounts({ action: 'add_card', provider: 'standalone', account_id: accountId, name: 'Prepaid', ...args })).card;
}

/** Every read of the standalone records, to compare before and after. */
async function readAll(sourceId: string): Promise<Body> {
  const of = { provider: 'standalone', source_id: sourceId };
  return {
    source: await accounts({ action: 'get_source', ...of }),
    sources: await accounts({ action: 'list_sources' }),
    all: await accounts({ action: 'list_accounts' }),
    named: await accounts({ action: 'list_accounts', ...of }),
    cards: await accounts({ action: 'list_cards' }),
    status: await ok('ledger_status'),
  };
}

describe('standalone source 1: accounts and cards', () => {
  it('keeps a wallet and its card over a restart', async () => {
    const { sourceId, accountId, body } = await addWallet(SETUP);
    expect(body.settings).toEqual({ base_currency: 'THB', timezone: 'Asia/Bangkok', revision: 1 });
    expect(body.source).toMatchObject({
      provider: 'standalone', source_id: body.source.native_id, timezone: 'Asia/Bangkok', own_timezone: null,
      review_from: '2026-02-28', revision: 1,
    });
    expect(sourceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.account).toMatchObject({ source_id: sourceId, identifier: null });
    expect(accountId).not.toBe(sourceId);
    const card = await addCard(accountId);
    expect(card).toMatchObject({ identifier: null, account_id: accountId, source_id: sourceId });
    const before = await readAll(sourceId);
    await restart();
    expect(await readAll(sourceId)).toEqual(before);
    expect(before.named.accounts).toEqual([body.account]);
    expect(before.cards.cards).toEqual([card]);
    expect(asked).toEqual([]);
  });

  it('gives each account a source of its own', async () => {
    const first = await addWallet(SETUP);
    const second = await addWallet({ name: 'Bank B' });
    expect(second.sourceId).not.toBe(first.sourceId);
  });

  it('changes the review start', async () => {
    const { sourceId } = await addWallet(SETUP);
    const change = { action: 'update_source', provider: 'standalone', source_id: sourceId, review_from: '2026-01-01' };
    expect((await refused('manage_accounts', { ...change, expected_revision: 7 })).code).toBe('conflict');
    await accounts(change);
    await restart();
    const { source } = await accounts({ action: 'get_source', provider: 'standalone', source_id: sourceId });
    expect(source).toMatchObject({ review_from: '2026-01-01', revision: 2 });
  });

  it('follows the owner timezone', async () => {
    const { sourceId } = await addWallet({ ...SETUP, timezone: 'UTC' });
    const of = { provider: 'standalone', source_id: sourceId };
    expect((await accounts({ action: 'get_source', ...of })).source.own_timezone).toBe('UTC');
    await accounts({ action: 'update_source', ...of, timezone: null });
    await accounts({ action: 'update_settings', timezone: 'Asia/Tokyo' });
    expect((await accounts({ action: 'get_source', ...of })).source)
      .toMatchObject({ own_timezone: null, timezone: 'Asia/Tokyo' });
  });

  it('needs the setup fields first', async () => {
    for (const field of ['base_currency', 'owner_timezone'] as const) {
      const given: Args = { ...SETUP };
      delete given[field];
      expect(await refused('manage_accounts', { ...WALLET, ...given }))
        .toMatchObject({ code: 'invalid_argument', details: { field } });
    }
    const error = await refused('ledger_status');
    expect(error.code).toBe('setup_required');
    expect(error.action).toMatch(/add_source.*standalone/s);
    await addWallet(SETUP);
    expect((await refused('manage_accounts', { ...WALLET, name: 'B', base_currency: 'USD' })).code).toBe('conflict');
    await addWallet({ name: 'B', base_currency: 'THB' });
    expect((await accounts({ action: 'list_sources' })).sources).toHaveLength(2);
  });

  it('refuses the fields of the other provider', async () => {
    await addLineSource();
    const line = { action: 'add_account', provider: 'line', source_id: BANK, name: 'Main' };
    const cases: Array<[Args, string]> = [
      [{ ...WALLET, source_id: 'c-x' }, 'source_id'],
      [{ ...line, timezone: 'UTC' }, 'timezone'],
      [{ ...line, review_from: '2026-01-01' }, 'review_from'],
      [{ ...line, base_currency: 'THB' }, 'base_currency'],
      [{ ...line, owner_timezone: 'UTC' }, 'owner_timezone'],
      [{ action: 'add_source', provider: 'standalone', source_id: 'c-x' }, 'provider'],
    ];
    for (const [args, field] of cases) {
      expect(await refused('manage_accounts', args)).toMatchObject({ code: 'invalid_argument', details: { field } });
    }
    expect((await accounts({ action: 'list_sources' })).sources).toHaveLength(1);
    expect((await accounts({ action: 'list_accounts' })).accounts).toEqual([]);
  });

  it('renames an account and gives it an identifier', async () => {
    const { accountId } = await addWallet(SETUP);
    const change = { action: 'update_account', account_id: accountId, name: 'Bank B', identifier: 'x1111' };
    expect((await accounts(change)).account).toMatchObject({ name: 'Bank B', identifier: 'x1111', revision: 2 });
    expect((await accounts(change)).account.revision).toBe(2);
  });
});

/** Every action of manage_accounts that takes one of A's ids, made by another owner. */
function foreignCalls(ids: { sourceId: string; accountId: string; cardId: string }, own: string): Args[] {
  const of = { provider: 'standalone', source_id: ids.sourceId };
  return [
    { action: 'get_source', ...of },
    { action: 'update_source', ...of, label: 'x' },
    { action: 'list_accounts', ...of },
    { action: 'update_account', account_id: ids.accountId, name: 'x' },
    { action: 'add_card', provider: 'standalone', account_id: ids.accountId, name: 'x' },
    { action: 'list_cards', account_id: ids.accountId },
    { action: 'update_card', card_id: ids.cardId, name: 'x' },
    { action: 'update_card', card_id: own, account_id: ids.accountId },
  ];
}

/** An error with the ids it names blanked, so that answers for two ids compare. */
function withoutIds(error: Body, ids: Record<string, string>): string {
  return Object.values(ids).reduce((text, id) => text.split(id).join('?'), JSON.stringify(error));
}

describe('standalone source 3: parents, retries and upgrade', () => {
  it('answers another owner like an unknown id', async () => {
    const a = await addWallet(SETUP);
    const card = await addCard(a.accountId);
    const before = await readAll(a.sourceId);
    asOwner('u-bob');
    const b = await addWallet(SETUP);
    const bCard = await addCard(b.accountId);
    const known = { sourceId: a.sourceId, accountId: a.accountId, cardId: card.id as string };
    const unknown = { sourceId: randomUUID(), accountId: randomUUID(), cardId: randomUUID() };
    const others = foreignCalls(unknown, bCard.id);
    for (const [index, args] of foreignCalls(known, bCard.id).entries()) {
      const error = await refused('manage_accounts', args);
      expect(error.code).toBe('not_found');
      expect(withoutIds(error, known)).toBe(withoutIds(await refused('manage_accounts', others[index]), unknown));
    }
    asOwner('u-alice');
    expect(await readAll(a.sourceId)).toEqual(before);
  });

  it('refuses a parent that does not fit', async () => {
    await addLineSource();
    const bank = (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank' })).account;
    const lineCard = (await accounts({ action: 'add_card', account_id: bank.id, name: 'Visa', identifier: 'x1' })).card;
    const wallet = await addWallet();
    const other = await addWallet({ name: 'Other' });
    const card = await addCard(wallet.accountId);
    const onAccount: Args[] = [
      { action: 'add_card', provider: 'standalone', account_id: card.id, name: 'x' },
      { action: 'update_card', card_id: card.id, account_id: other.accountId },
      { action: 'update_card', card_id: card.id, account_id: bank.id },
      { action: 'update_card', card_id: lineCard.id, account_id: wallet.accountId },
    ];
    for (const args of onAccount) {
      expect(await refused('manage_accounts', args)).toMatchObject({ code: 'invalid_argument', details: { field: 'account_id' } });
    }
    for (const [provider, id] of [['standalone', bank.id], ['line', wallet.accountId]]) {
      expect(await refused('manage_accounts', { action: 'add_card', provider, account_id: id, name: 'x', identifier: 'x2' }))
        .toMatchObject({ code: 'invalid_argument', details: { field: 'provider' } });
    }
    expect(await refused('manage_accounts', { action: 'add_card', account_id: wallet.accountId, name: 'x' }))
      .toMatchObject({ code: 'invalid_argument', details: { field: 'identifier' } });
  });

  it('stores a retry once', async () => {
    const add = { ...WALLET, ...SETUP, idempotency_key: 'k1' };
    const first = await accounts(add);
    expect(await accounts(add)).toEqual(first);
    expect(await refused('manage_accounts', { ...add, name: 'Other' }))
      .toMatchObject({ code: 'conflict', details: { reason: 'idempotency_key_reused' } });
    const again = await refused('manage_accounts', WALLET);
    expect(again).toMatchObject({ code: 'conflict', details: { account: { id: first.account.id } } });
    const card = await addCard(first.account.id);
    const twice = await refused('manage_accounts', {
      action: 'add_card', provider: 'standalone', account_id: first.account.id, name: 'Prepaid',
    });
    expect(twice).toMatchObject({ code: 'conflict', details: { card: { id: card.id } } });
    expect((await accounts({ action: 'list_sources' })).sources).toHaveLength(1);
    expect((await accounts({ action: 'list_accounts' })).accounts).toHaveLength(1);
  });

  it('refuses a name that only looks different', async () => {
    const { accountId } = await addWallet({ ...SETUP, name: 'Café' });
    const other = await addWallet({ name: 'Other' });
    for (const name of [' CAFÉ ', 'cafe\u0301']) {
      expect((await refused('manage_accounts', { ...WALLET, name })).code).toBe('conflict');
      expect((await refused('manage_accounts', { action: 'update_account', account_id: other.accountId, name })).code)
        .toBe('conflict');
    }
    await accounts({ action: 'update_account', account_id: accountId, name: 'CAFÉ' });
    await addCard(accountId, { name: 'Main' });
    await addCard(other.accountId, { name: 'Main' });
    await addLineSource();
    await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Café' });
    await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Cash' });
    await addWallet();
    asOwner('u-bob');
    await addWallet(SETUP);
  });

  it('refuses a full card number', async () => {
    const { sourceId, accountId } = await addWallet(SETUP);
    const card = await addCard(accountId);
    const number = '4111 1111 1111 1111';
    const cases: Array<[Args, string]> = [
      [{ ...WALLET, name: number }, 'name'],
      [{ ...WALLET, name: 'B', identifier: number }, 'identifier'],
      [{ action: 'add_card', provider: 'standalone', account_id: accountId, name: number }, 'name'],
      [{ action: 'add_card', provider: 'standalone', account_id: accountId, name: 'B', identifier: number }, 'identifier'],
      [{ action: 'update_account', account_id: accountId, name: number }, 'name'],
      [{ action: 'update_card', card_id: card.id, identifier: number }, 'identifier'],
      [{ action: 'update_source', provider: 'standalone', source_id: sourceId, label: number }, 'label'],
    ];
    for (const [args, field] of cases) {
      const error = await refused('manage_accounts', args);
      expect(error).toMatchObject({ code: 'invalid_argument', details: { field } });
      expect(JSON.stringify(error)).not.toContain('4111');
    }
    await addLineSource();
    await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank', identifier: number });
  });

  it('refuses a LINE source under the id of a standalone one', async () => {
    const { sourceId } = await addWallet(SETUP);
    expect((await refused('manage_accounts', { action: 'add_source', provider: 'line', source_id: sourceId })).code)
      .toBe('conflict');
  });

  it('keeps a ledger of the previous release as it was', async () => {
    await close();
    writePreviousLedger();
    await open({ steps: LEDGER_SCHEMA_STEPS });
    const read = async (): Promise<Body> => ({
      source: await accounts({ action: 'get_source', provider: 'line', source_id: BANK }),
      accounts: (await accounts({ action: 'list_accounts', provider: 'line', source_id: BANK })).accounts,
      cards: (await accounts({ action: 'list_cards', account_id: 'acc-1' })).cards,
      bySource: (await ok('list_transactions', { filter: { sources: [BANK] } })).transactions,
      byAccount: (await ok('list_transactions', { filter: { accounts: ['acc-1'] } })).transactions,
      byCard: (await ok('list_transactions', { filter: { cards: ['card-1'] } })).transactions,
    });
    const before = await read();
    expect(before.byCard).toHaveLength(1);
    const wallet = await addWallet({ identifier: 'x1234' });
    const newCard = await addCard(wallet.accountId, { identifier: 'x5678' });
    expect(await read()).toEqual(before);
    expect((await ok('list_transactions', { filter: { cards: [newCard.id] } })).transactions).toEqual([]);
  });
});

/** A ledger with a LINE source, an account, a card and one transaction of the card, as the release before stores it. */
function writePreviousLedger(): void {
  dbPath = join(root, 'previous.db');
  const db = new Database(dbPath);
  applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 13), NOW);
  db.exec(`
    INSERT INTO ledger_owners (owner, base_currency, timezone, revision, created_at, updated_at)
    VALUES ('u-alice', 'THB', 'Asia/Bangkok', 1, ${NOW}, ${NOW});
    INSERT INTO ledger_categories (owner, name, name_key, built_in, revision, created_at, updated_at)
    VALUES ('u-alice', 'internal transfer', 'internal transfer', 1, 1, ${NOW}, ${NOW});
    INSERT INTO ledger_sources
      (id, owner, provider, native_id, source_id, review_from, last_caught_up_at, revision, created_at, updated_at)
    VALUES (1, 'u-alice', 'line', '${BANK}', '${BANK}', '2026-02-28', ${NOW}, 1, ${NOW}, ${NOW});
    INSERT INTO ledger_accounts (id, owner, source, parent, name, identifier, revision, created_at, updated_at)
    VALUES ('acc-1', 'u-alice', 1, NULL, 'Bank', 'x1234', 1, ${NOW}, ${NOW});
    INSERT INTO ledger_accounts (id, owner, source, parent, name, identifier, revision, created_at, updated_at)
    VALUES ('card-1', 'u-alice', 1, 'acc-1', 'Visa', 'x5678', 1, ${NOW}, ${NOW});
    INSERT INTO ledger_transactions
      (id, owner, source, seq, first_seen_at, amount, currency, direction, date, account_identifier, state, base_amount)
    VALUES ('t-1', 'u-alice', 1, 1, ${NOW}, 100, 'THB', 'out', '2026-05-30', 'x5678', 'unidentified', 100);
  `);
  db.close();
}

describe('standalone source 4: rollback guard', () => {
  it('refuses the first write', async () => {
    await restart({ reconciliationWrites: false });
    expect(await refused('manage_accounts', { ...WALLET, ...SETUP })).toEqual(writesDisabled);
    expect((await refused('manage_accounts', { action: 'get_settings' })).code).toBe('setup_required');
  });

  it('keeps every read and refuses every change', async () => {
    const keyed = { ...WALLET, ...SETUP, idempotency_key: 'k1' };
    const first = await accounts(keyed);
    const sourceId = first.source.source_id;
    const card = await addCard(first.account.id);
    const lists = async (): Promise<Body> => ({
      ...await readAll(sourceId),
      byAccount: await ok('list_transactions', { filter: { accounts: [first.account.id] } }),
      byCard: await ok('list_transactions', { filter: { cards: [card.id] } }),
    });
    const before = await lists();
    await restart({ reconciliationWrites: false });
    expect(await lists()).toEqual(before);
    const changes: Args[] = [
      { action: 'update_source', provider: 'standalone', source_id: sourceId, label: 'x' },
      { action: 'update_account', account_id: first.account.id, name: 'x' },
      { action: 'add_card', provider: 'standalone', account_id: first.account.id, name: 'x' },
      { action: 'update_card', card_id: card.id, name: 'x' },
      { ...WALLET, name: 'Second' },
    ];
    for (const args of changes) expect(await refused('manage_accounts', args)).toEqual(writesDisabled);
    expect(await accounts(keyed)).toEqual(first);
    expect((await refused('manage_accounts', { action: 'update_card', card_id: randomUUID(), name: 'x' })).code)
      .toBe('not_found');
  });

  it('stores LINE writes', async () => {
    await restart({ reconciliationWrites: false });
    await addLineSource();
    const bank = (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'Bank' })).account;
    const card = (await accounts({ action: 'add_card', account_id: bank.id, name: 'Visa', identifier: 'x1' })).card;
    await accounts({ action: 'update_source', provider: 'line', source_id: BANK, label: 'Bank' });
    await accounts({ action: 'update_account', account_id: bank.id, name: 'Main' });
    await accounts({ action: 'update_card', card_id: card.id, name: 'Gold' });
    await accounts({ action: 'update_settings', timezone: 'UTC' });
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
  });

  it('stores a refused call once writes are on', async () => {
    const add = { ...WALLET, ...SETUP, idempotency_key: 'k2' };
    await restart({ reconciliationWrites: false });
    expect(await refused('manage_accounts', add)).toEqual(writesDisabled);
    await restart();
    expect((await accounts(add)).account.name).toBe('Cash');
  });
});
