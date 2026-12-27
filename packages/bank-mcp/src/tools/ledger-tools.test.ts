import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { LineReadResult, Message, MessageReader } from '@raidenyn/line-client';
import { registerBankTools, type BankToolDeps } from './index';
import { registerManageCategories } from './manage-categories';
import { LedgerRefresher } from '../ledger/refresh';
import { LedgerStore } from '../ledger/ledger-store';
import { FINISHED_SCHEMA } from '../ledger/schema-test-support';
import { LEDGER_SCHEMA_STEPS, applySchemaSteps } from '../ledger/schema';
import { TemplateStore } from '../template-store';
import { PresetStore } from '../preset-store';
import { RegexExecutor } from '../regex-executor';
import { createLineSourcePort } from '../line-source-port';

interface ToolBody {
  settings?: {
    base_currency: string;
    timezone: string;
    revision: number;
  };
  sources?: Array<Record<string, unknown>>;
  next_cursor?: string | null;
  source?: Record<string, unknown>;
  account?: Record<string, unknown>;
  accounts?: Array<Record<string, unknown>>;
  card?: Record<string, unknown>;
  cards?: Array<Record<string, unknown>>;
  category?: Record<string, unknown>;
  tag?: Record<string, unknown>;
  tags?: Array<Record<string, unknown>>;
  categories?: Array<Record<string, unknown>>;
  error?: { code: string; message: string; action?: string; details?: Record<string, unknown> };
}

let server: McpServer;
let client: Client;
let store: LedgerStore;
let currentPrincipal: Principal;
let currentNow: number;
let regex: RegexExecutor;
let templatesDir: string;
let presetsDir: string;
let templates: TemplateStore;
let cached: Message[];
let liveFetch: (chatMid: string, sinceMs: number, untilMs: number) => LineReadResult;
let fetches: number;

function emptyReader(): MessageReader {
  return {
    getMessages: async () => [],
    getMessagesInRange: async () => [],
  };
}

/** A LINE text message; the fake LINE below serves it to every chat. */
function lineMessage(id: string, text: string, createdAt: string): Message {
  return {
    id, from: 'bank', to: 'c', toType: 1, createdTime: String(Date.parse(createdAt)), contentType: 0, hasContent: false, text,
  } as Message;
}

function served(messages: Message[]): LineReadResult {
  return { ok: true, value: { messages, coverage: 'complete', oldestReachedMs: null } };
}

function makeContext(): RequestContext<Principal> {
  return {
    get principal(): Principal {
      return currentPrincipal;
    },
    get request(): RequestContext<Principal>['request'] {
      return {} as RequestContext<Principal>['request'];
    },
  };
}

function body(result: CallToolResult): ToolBody {
  return (result.structuredContent ?? {}) as ToolBody;
}

function asOwner(owner: string): void {
  currentPrincipal = { subject: owner, scopes: [] };
}

async function call(args: Record<string, unknown>, tool = 'manage_accounts'): Promise<CallToolResult> {
  return client.callTool({ name: tool, arguments: args }) as Promise<CallToolResult>;
}

async function setupLedger(
  owner: string,
  options: { sourceId?: string; baseCurrency?: string; timezone?: string } = {},
): Promise<ToolBody> {
  asOwner(owner);
  const result = await call({
    action: 'add_source',
    provider: 'line',
    source_id: options.sourceId ?? 'c-primary',
    base_currency: options.baseCurrency ?? 'THB',
    owner_timezone: options.timezone ?? 'Asia/Bangkok',
  });
  expect(result.isError).toBeFalsy();
  return body(result);
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  currentNow = Date.parse('2026-05-31T12:00:00Z');
  currentPrincipal = { subject: 'u-alice', scopes: [] };
  templatesDir = mkdtempSync(join(tmpdir(), 'ledger-tools-tmpl-'));
  presetsDir = mkdtempSync(join(tmpdir(), 'ledger-tools-presets-'));
  store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => currentNow });
  templates = new TemplateStore(templatesDir);
  cached = [];
  fetches = 0;
  liveFetch = () => served([]);
  const deps: BankToolDeps<Principal> = {
    createMessageReader: async () => emptyReader(),
    // The real LINE adapter over a fake client and an in-memory cache.
    refresher: new LedgerRefresher({ store, templates, regex, rates: () => Promise.resolve(null), openPort: (owner) => createLineSourcePort({
      ownerMid: owner,
      cache: {
        getMessages: () => cached,
        upsertMessages: (_owner, _chat, messages) => {
          cached.push(...messages.filter((message) => !cached.some((known) => known.id === message.id)));
        },
      },
      openClient: () => Promise.resolve({
        getMessagesBetween: (chatMid, sinceMs, untilMs) => {
          fetches += 1;
          return Promise.resolve(liveFetch(chatMid, sinceMs, untilMs));
        },
      }),
      now: () => currentNow,
    }) }),
    templates,
    presets: new PresetStore(presetsDir),
    regex,
    ledger: store,
  };
  server = new McpServer({ name: 'ledger-tools-test', version: '0.0.0' });
  registerBankTools(server, makeContext(), deps);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: 'ledger-tools-client', version: '0.0.0' });
  await client.connect(clientTransport);
});

afterEach(async () => {
  await client.close().catch(() => {});
  await server.close().catch(() => {});
  store.close();
  rmSync(templatesDir, { recursive: true, force: true });
  rmSync(presetsDir, { recursive: true, force: true });
});

describe('ledger_status (acceptance criteria 1)', () => {
  it('answers setup_required with an action before the first source', async () => {
    asOwner('u-fresh');
    const result = await call({}, 'ledger_status');
    expect(result.isError).toBe(true);
    expect(body(result).error?.code).toBe('setup_required');
    expect(body(result).error?.action).toMatch(/manage_accounts.*add_source.*base_currency.*owner_timezone/s);
    // The text carries the same structured JSON.
    expect(result.content[0]).toEqual({ type: 'text', text: JSON.stringify(result.structuredContent) });
    expect(fetches).toBe(0);
  });
});

describe('ledger_status ingests', () => {
  const PAY = {
    name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) on (?<date>\\S+)', date_format: 'DD/MM/YYYY',
  };
  const BANK = [
    lineMessage('m1', 'PAY 100.00 THB on 30/05/2026', '2026-05-30T05:00:00Z'),
    lineMessage('m2', 'PAY 200.00 THB on 31/05/2026', '2026-05-31T05:00:00Z'),
    lineMessage('m3', 'PAY 300.00 THB on 31/05/2026', '2026-05-31T06:00:00Z'),
    lineMessage('m4', 'Your statement is ready', '2026-05-31T07:00:00Z'),
  ];
  const recorded = (): Array<{ message_id: string; transaction_id: string | null }> =>
    // The store keeps its connection private; the test reads the same in-memory database.
    (store as unknown as { db: Database }).db
      .prepare('SELECT message_id, transaction_id FROM ledger_messages ORDER BY id')
      .all() as ReturnType<typeof recorded>;

  it('stores three transactions once and records the unread message', async () => {
    await setupLedger('u-alice');
    templates.upsert('c-primary', PAY);
    liveFetch = () => served(BANK);

    const first = body(await call({}, 'ledger_status')).sources?.[0];
    expect(first).toMatchObject({
      last_caught_up_at: currentNow, revision: 1, last_error: null, transactions: { open: 3, needs_review: 3 },
    });
    const rows = recorded();
    expect(rows.map((row) => [row.message_id, row.transaction_id !== null])).toEqual([
      ['m1', true], ['m2', true], ['m3', true], ['m4', false],
    ]);

    currentNow += 60_000;
    const second = body(await call({}, 'ledger_status')).sources?.[0];
    expect(second).toMatchObject({ last_caught_up_at: currentNow, transactions: { open: 3, needs_review: 3 } });
    expect(recorded()).toEqual(rows);

    const update = await call({
      action: 'update_source', provider: 'line', source_id: 'c-primary', label: 'Bank', expected_revision: 1,
    });
    expect(update.isError).toBeFalsy();
  });

  it('counts an open transaction from before review_from, but not for review', async () => {
    await setupLedger('u-alice');
    await call({ action: 'update_source', provider: 'line', source_id: 'c-primary', review_from: '2026-05-31' });
    templates.upsert('c-primary', PAY);
    liveFetch = () => served(BANK.slice(0, 2));
    expect(body(await call({}, 'ledger_status')).sources?.[0]).toMatchObject({ transactions: { open: 2, needs_review: 1 } });
  });

  it('answers from the stored ledger when LINE cannot be read', async () => {
    await setupLedger('u-alice');
    templates.upsert('c-primary', PAY);
    liveFetch = () => served(BANK);
    await call({}, 'ledger_status');
    const caughtUpAt = currentNow;
    currentNow += 60_000;
    liveFetch = () => ({ ok: false, error: { kind: 'session_expired', message: 'expired' } });
    const status = await call({}, 'ledger_status');
    expect(status.isError).toBeFalsy();
    expect(body(status).sources?.[0]).toMatchObject({ last_caught_up_at: caughtUpAt, transactions: { open: 3 } });
    expect(body(status).sources?.[0].last_error).toEqual({ code: 'line_session_expired', message: 'expired', at: currentNow });
    const list = (await call({}, 'list_transactions')).structuredContent;
    expect(list).toMatchObject({ incomplete: [{ error: { code: 'line_session_expired' }, last_caught_up_at: caughtUpAt }] });
    expect(status.structuredContent).not.toHaveProperty('incomplete');
  });
});

describe('validation stays inside the envelope', () => {
  it('answers a wrong type, an unknown or missing action and fields an action does not use', async () => {
    asOwner('u-fresh');
    const cases: Array<Record<string, unknown>> = [
      {},
      { action: 'nope' },
      { action: 'add_source', provider: 5, source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC' },
      { action: 'add_source', provider: 'x', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC' },
      { action: 'add_source', provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', label: null },
      { action: 'add_source', provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', review_from: null },
      { action: 'add_source', provider: 'line', source_id: 'c-one', base_currency: null, owner_timezone: 'UTC' },
      { action: 'add_source', provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'Mars/Base' },
      { action: 'add_source', provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: '+07:00' },
      { action: 'add_source', provider: 'line', source_id: 'c-one', base_currency: 'ABC', owner_timezone: 'UTC' },
      { action: 'add_source', provider: 'line', source_id: 'a/b', base_currency: 'THB', owner_timezone: 'UTC' },
      { action: 'add_source', provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', expected_revision: 0 },
      { action: 'add_source', provider: 'line', source_id: 'c-one', base_currency: 'THB', owner_timezone: 'UTC', idempotency_key: 'x'.repeat(201) },
      { action: 'list_sources', idempotency_key: 'k' },
      { action: 'list_sources', expected_revision: 1 },
      { action: 'get_settings', idempotency_key: 'k' },
      { action: 'update_source', provider: 'line', source_id: 'c-one' },
      { action: 'update_settings' },
      { action: 'update_settings', idempotency_key: 'k' },
      { action: 'add_account', provider: 'line', source_id: 'c-one' },
      { action: 'add_account', provider: 'line', source_id: 'c-one', name: '  ' },
      { action: 'add_account', source_id: 'c-one', name: 'Savings' },
      { action: 'add_account', provider: 'line', source_id: 'c-one', name: 'Savings', identifier: 1234 },
      { action: 'add_account', provider: 'line', source_id: 'c-one', name: 'Savings', account_id: 'a' },
      { action: 'add_card', account_id: 'a', name: 'Visa' },
      { action: 'add_card', account_id: 'a', name: 'Visa', identifier: null },
      { action: 'add_card', account_id: 'a', name: 'Visa', identifier: '  ' },
      { action: 'update_account', account_id: 'a' },
      { action: 'update_account', account_id: 'a', name: null },
      { action: 'update_card', card_id: 'a' },
      { action: 'list_accounts', source_id: 'c-one' },
      { action: 'list_accounts', idempotency_key: 'k' },
      { action: 'list_cards', expected_revision: 1 },
      { action: 'request_range', provider: 'line', source_id: 'c-one', date_from: '2026-01-01' },
      { action: 'request_range', provider: 'line', source_id: 'c-one', date_from: '2026-02-30', date_to: '2026-03-01' },
      { action: 'request_range', provider: 'line', source_id: 'c-one', date_from: '2026-01-02', date_to: '2026-01-01' },
      { action: 'request_range', provider: 'line', source_id: 'c-one', date_from: '2026-01-01', date_to: '2026-01-02', idempotency_key: 'k' },
      { action: 'list_sources', date_from: '2026-01-01' },
    ];
    for (const args of cases) {
      const result = await call(args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
      expect(body(result).error?.code, JSON.stringify(args)).toBe('invalid_argument');
    }
    // A bad argument is invalid_argument even before setup.
    expect(body(await call({ action: 'list_sources', idempotency_key: 'k' })).error?.code).toBe('invalid_argument');
  });

  it('refuses a field the chosen action does not use after setup too', async () => {
    await setupLedger('u-alice');
    const baseCurrencyOnUpdate = await call({
      action: 'update_source', provider: 'line', source_id: 'c-primary', base_currency: 'USD',
    });
    expect(body(baseCurrencyOnUpdate).error?.code).toBe('invalid_argument');
    expect(body(baseCurrencyOnUpdate).error?.details).toMatchObject({ field: 'base_currency' });
  });
});

describe('manage_accounts and ledger_status (acceptance criterion 2)', () => {
  it('lists an added source and refuses another base currency with conflict', async () => {
    asOwner('u-alice');
    const added = await call({
      action: 'add_source', provider: 'line', source_id: 'c-chat', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    expect(added.isError).toBeFalsy();
    expect(body(added).settings).toEqual({ base_currency: 'THB', timezone: 'Asia/Bangkok', revision: 1 });
    expect(body(added).source).toMatchObject({
      provider: 'line', source_id: 'c-chat', native_id: 'c-chat', timezone: 'Asia/Bangkok', own_timezone: null, revision: 1,
    });

    const status = await call({}, 'ledger_status');
    expect(status.isError).toBeFalsy();
    expect(body(status).sources).toHaveLength(1);
    expect(body(status).sources?.[0]).toMatchObject({ source_id: 'c-chat', native_id: 'c-chat' });
    expect(body(status).settings).toMatchObject({ base_currency: 'THB' });

    const conflict = await call({ action: 'update_settings', base_currency: 'USD' });
    expect(conflict.isError).toBe(true);
    expect(body(conflict).error?.code).toBe('conflict');
    expect(body(conflict).error?.details).toMatchObject({ current: 'THB' });

    const listed = await call({ action: 'list_sources' });
    expect(body(listed).settings?.base_currency).toBe('THB');
  });

  it('accepts thb as THB and keeps a label with quotes and emoji unchanged', async () => {
    asOwner('u-alice');
    await setupLedger('u-alice');
    const result = await call({
      action: 'add_source', provider: 'line', source_id: 'c-second', base_currency: 'thb', owner_timezone: 'Asia/Bangkok',
      label: 'Card "gold" 🥇',
    });
    expect(result.isError).toBeFalsy();
    expect(body(result).settings?.base_currency).toBe('THB');
    expect(body(result).source?.label).toBe('Card "gold" 🥇');

    const fetched = await call({ action: 'get_source', provider: 'line', source_id: 'c-second' });
    expect(body(fetched).source?.label).toBe('Card "gold" 🥇');

    const cleared = await call({ action: 'update_source', provider: 'line', source_id: 'c-second', label: null });
    expect(cleared.isError).toBeFalsy();
    expect(body(cleared).source?.label).toBeNull();
  });

  it('answers setup_required for every action except add_source', async () => {
    asOwner('u-fresh');
    const cases: Array<Record<string, unknown>> = [
      { action: 'get_source', provider: 'line', source_id: 'c-one' },
      { action: 'list_sources' },
      { action: 'update_source', provider: 'line', source_id: 'c-one', label: 'x' },
      { action: 'get_settings' },
      { action: 'update_settings', timezone: 'UTC' },
      { action: 'add_account', provider: 'line', source_id: 'c-one', name: 'Savings' },
      { action: 'list_accounts' },
      { action: 'update_account', account_id: 'a', name: 'Savings' },
      { action: 'add_card', account_id: 'a', name: 'Visa', identifier: 'x1' },
      { action: 'list_cards' },
      { action: 'update_card', card_id: 'a', name: 'Visa' },
      { action: 'request_range', provider: 'line', source_id: 'c-one', date_from: '2026-01-01', date_to: '2026-01-31' },
    ];
    for (const args of cases) {
      const result = await call(args);
      expect(body(result).error?.code, JSON.stringify(args)).toBe('setup_required');
      expect(body(result).error?.action).toBeTruthy();
    }
  });
});

describe('idempotency and revisions (acceptance criterion 4)', () => {
  it('applies a repeated update_source once and refuses a stale expected_revision', async () => {
    await setupLedger('u-alice');
    const args = { action: 'update_source', provider: 'line', source_id: 'c-primary', label: 'renamed', idempotency_key: 'once' };
    const first = await call(args);
    expect(first.isError).toBeFalsy();
    currentNow += 60_000;
    const replay = await call(args);
    expect(replay).toEqual(first);
    expect(body(replay).source?.revision).toBe(2);
    expect(body(replay).source?.updated_at).toBe(body(first).source?.updated_at);

    const stale = await call({ action: 'update_source', provider: 'line', source_id: 'c-primary', label: 'stale', expected_revision: 1 });
    expect(body(stale).error?.code).toBe('conflict');
    expect(body(stale).error?.details).toMatchObject({ current_revision: 2 });

    const fetched = await call({ action: 'get_source', provider: 'line', source_id: 'c-primary' });
    expect(body(fetched).source?.label).toBe('renamed');
  });

  it('refuses an idempotency key reused with other arguments', async () => {
    await setupLedger('u-alice');
    await call({ action: 'update_settings', timezone: 'Europe/Berlin', idempotency_key: 'k' });
    const reused = await call({ action: 'update_settings', timezone: 'Asia/Tokyo', idempotency_key: 'k' });
    expect(body(reused).error?.code).toBe('conflict');
    expect(body(reused).error?.details).toMatchObject({ reason: 'idempotency_key_reused' });
  });

  it('replays an add_source retry across midnight in the source timezone', async () => {
    currentNow = Date.parse('2026-05-31T16:59:00Z'); // 23:59 in Bangkok
    asOwner('u-midnight');
    const args = {
      action: 'add_source', provider: 'line', source_id: 'c-midnight',
      base_currency: 'THB', owner_timezone: 'Asia/Bangkok', idempotency_key: 'midnight-retry',
    };
    const first = await call(args);
    expect(first.isError).toBeFalsy();
    expect(body(first).source?.review_from).toBe('2026-02-28');
    currentNow = Date.parse('2026-05-31T17:01:00Z'); // 00:01 in Bangkok
    const replay = await call(args);
    expect(replay).toEqual(first);
  });
});

describe('source lists', () => {
  const page = async (tool: string, args: Record<string, unknown>): Promise<{ ids: unknown[]; next: string | null | undefined }> => {
    const { sources = [], next_cursor: next } = body(await call(args, tool));
    return { ids: sources.map((source) => source.source_id), next };
  };

  it.each([
    ['ledger_status', {}],
    ['manage_accounts', { action: 'list_sources' }],
  ])('%s pages its sources, also with one added in between', async (tool, args) => {
    await setupLedger('u-alice');
    const added = ['c-primary'];
    const add = (id: string): void => {
      store.addSource('u-alice', { provider: 'line', source_id: id }, {});
      added.push(id);
    };
    for (let index = 1; index < 51; index += 1) add(`c-${index}`);
    const first = await page(tool, args);
    expect(first.ids).toHaveLength(50);
    add('c-new');
    const second = await page(tool, { ...args, cursor: first.next });
    expect([...first.ids, ...second.ids]).toEqual(added);
    expect(second.next).toBeNull();

    const small = await page(tool, { ...args, limit: 2 });
    expect(small.ids).toEqual(['c-primary', 'c-1']);
    expect((await page(tool, { ...args, limit: 2, cursor: small.next })).ids).toEqual(['c-2', 'c-3']);
  });

  it.each([
    ['limit', { action: 'get_settings', limit: 5 }, 'manage_accounts'],
    ['limit', { action: 'list_sources', limit: 201 }, 'manage_accounts'],
    ['cursor', { action: 'list_sources', cursor: 'x' }, 'manage_accounts'],
    ['limit', { limit: 0 }, 'ledger_status'],
    ['cursor', { cursor: 5 }, 'ledger_status'],
  ])('refuses %s in %j of %s without a fetch', async (field, args, tool) => {
    await setupLedger('u-alice');
    expect(body(await call(args, tool)).error).toMatchObject({ code: 'invalid_argument', details: { field } });
    expect(fetches).toBe(0);
  });
});

describe('accounts and cards', () => {
  const add = async (args: Record<string, unknown>): Promise<string> => {
    const { account, card, error } = body(await call(args));
    expect(error).toBeUndefined();
    return (account ?? card)!.id as string;
  };
  const addAccount = (name: string, identifier?: string, source = 'c-primary'): Promise<string> =>
    add({ action: 'add_account', provider: 'line', source_id: source, name, identifier });
  const addCard = (account: string, name: string, identifier: string): Promise<string> =>
    add({ action: 'add_card', account_id: account, name, identifier });

  it('creates, changes and lists an account and its cards', async () => {
    await setupLedger('u-alice');
    const account = await addAccount(' Savings ', ' x1000 ');
    const card = await addCard(account, 'Visa', ' x1234 ');
    const { cards } = body(await call({ action: 'list_cards', account_id: account }));
    expect(cards).toEqual([{
      id: card, account_id: account, provider: 'line', source_id: 'c-primary', name: 'Visa', identifier: 'x1234',
      revision: 1, created_at: currentNow, updated_at: currentNow,
    }]);
    const update = { action: 'update_account', account_id: account, identifier: null, idempotency_key: 'k', expected_revision: 1 };
    const changed = body(await call(update));
    expect(changed.account).toMatchObject({ name: 'Savings', identifier: null, revision: 2 });
    expect(body(await call(update))).toEqual(changed);
    expect(body(await call({ action: 'list_accounts' }))).toEqual({ accounts: [changed.account], next_cursor: null });
    expect(body(await call({ action: 'update_card', card_id: card, name: 'Master' })).card).toMatchObject({ name: 'Master', revision: 2 });
  });

  it('lists accounts of a source only with both of its fields, and changes only the identifier of a card', async () => {
    await setupLedger('u-alice');
    const card = await addCard(await addAccount('Savings'), 'Visa', 'x1');
    expect(body(await call({ action: 'list_accounts', provider: 'line' })).error)
      .toMatchObject({ code: 'invalid_argument', details: { field: 'source_id' } });
    expect(body(await call({ action: 'update_card', card_id: card, identifier: 'x2' })).card)
      .toMatchObject({ name: 'Visa', identifier: 'x2', revision: 2 });
  });

  it('refuses a card under a card, in every way to ask for it', async () => {
    await setupLedger('u-alice');
    const account = await addAccount('Savings');
    const [card, other] = [await addCard(account, 'Visa', 'x1'), await addCard(account, 'Master', 'x2')];
    for (const args of [
      { action: 'add_card', account_id: card, name: 'Extra', identifier: 'x3' },
      { action: 'update_card', card_id: other, account_id: card },
      { action: 'list_cards', account_id: card },
    ]) {
      expect(body(await call(args)).error, args.action).toMatchObject({ code: 'invalid_argument', details: { field: 'account_id' } });
    }
    expect(body(await call({ action: 'list_cards' })).cards).toHaveLength(2);
  });

  it('answers what another owner has like what nobody has', async () => {
    await setupLedger('u-alice');
    const account = await addAccount('Savings');
    const card = await addCard(account, 'Visa', 'x1');
    await setupLedger('u-bob');
    const mine = await addCard(await addAccount('Mine'), 'Mine', 'x1');
    const tries = (accountId: string, cardId: string): Array<Record<string, unknown>> => [
      { action: 'update_account', account_id: accountId, name: 'Stolen' },
      { action: 'add_card', account_id: accountId, name: 'Stolen', identifier: 'x9' },
      { action: 'list_cards', account_id: accountId },
      { action: 'update_card', card_id: cardId, name: 'Stolen' },
      { action: 'update_card', card_id: mine, account_id: accountId },
    ];
    const errors = async (accountId: string, cardId: string): Promise<unknown[]> => {
      const answers = [];
      for (const args of tries(accountId, cardId)) {
        const { error } = body(await call(args));
        expect(error?.code, String(args.action)).toBe('not_found');
        answers.push({ ...error, details: { ...error?.details, value: 'the id' } });
      }
      return answers;
    };
    expect(await errors(account, card)).toEqual(await errors('nobody', 'nobody'));
    expect(body(await call({ action: 'list_accounts' })).accounts).toMatchObject([{ name: 'Mine' }]);
    asOwner('u-alice');
    expect(body(await call({ action: 'list_accounts' })).accounts).toMatchObject([{ name: 'Savings', revision: 1 }]);
    expect(body(await call({ action: 'list_cards' })).cards).toMatchObject([{ name: 'Visa', revision: 1 }]);
  });

  it.each(['accounts', 'cards'] as const)('pages %s without repeats, also with one added in between', async (list) => {
    await setupLedger('u-alice');
    await setupLedger('u-alice', { sourceId: 'c-other' });
    const account = await addAccount('Parent', undefined, 'c-other');
    const added: string[] = [];
    const addOne = async (): Promise<void> => {
      const name = `n${added.length}`;
      added.push(list === 'accounts' ? await addAccount(name) : await addCard(account, name, name));
    };
    for (let index = 0; index < 51; index += 1) await addOne();
    const args = list === 'accounts'
      ? { action: 'list_accounts', provider: 'line', source_id: 'c-primary' }
      : { action: 'list_cards', account_id: account };
    const page = async (extra: Record<string, unknown> = {}): Promise<ToolBody> => body(await call({ ...args, ...extra }));
    const ids = (answer: ToolBody): unknown[] => (answer[list] ?? []).map((row) => row.id);
    const first = await page();
    expect(ids(first)).toHaveLength(50);
    await addOne();
    const second = await page({ cursor: first.next_cursor });
    expect([...ids(first), ...ids(second)]).toEqual(added);
    expect(second.next_cursor).toBeNull();
    // The cursor belongs to this list only.
    for (const other of [{ action: 'list_accounts' }, { action: 'list_cards' }, { action: 'list_sources' }]) {
      expect(body(await call({ ...other, cursor: first.next_cursor })).error)
        .toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
    }
  });
});

describe('manage_categories', () => {
  const manage = async (args: Record<string, unknown>): Promise<ToolBody> => body(await call(args, 'manage_categories'));
  const add = async (name: string): Promise<Record<string, unknown>> => {
    const { category, error } = await manage({ action: 'add_category', name });
    expect(error).toBeUndefined();
    return category!;
  };
  const list = async (): Promise<unknown[]> =>
    ((await manage({ action: 'list_categories' })).categories ?? []).map(({ name, built_in: builtIn, revision }) => [name, builtIn, revision]);
  const BUILT_IN = ['internal transfer', true, 1];

  it('gives a new owner the built-in category and refuses to rename or delete it', async () => {
    await setupLedger('u-alice');
    expect(await manage({ action: 'list_categories' })).toEqual({
      categories: [{ name: 'internal transfer', built_in: true, revision: 1, created_at: currentNow, updated_at: currentNow }],
      next_cursor: null,
    });
    for (const args of [
      { action: 'rename_category', name: 'Internal Transfer', new_name: 'Moves' },
      { action: 'delete_category', name: 'internal transfer' },
    ]) {
      expect((await manage(args)).error, args.action).toMatchObject({
        code: 'conflict', details: { category: { name: 'internal transfer', built_in: true } },
      });
    }
    expect(await list()).toEqual([BUILT_IN]);
  });

  it('shows the built-in category to an owner whose ledger was set up in M1', async () => {
    const path = join(templatesDir, 'm1.db');
    const db = new Database(path);
    applySchemaSteps(db, LEDGER_SCHEMA_STEPS.slice(0, 7), 1);
    db.exec("INSERT INTO ledger_owners VALUES ('u-alice', 'THB', 'UTC', 1, 1, 1)");
    db.close();
    const m1 = new LedgerStore(path);
    const m1Server = new McpServer({ name: 'm1', version: '0.0.0' });
    registerManageCategories(m1Server, makeContext(), { ledger: m1 } as unknown as BankToolDeps<Principal>);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const m1Client = new Client({ name: 'm1', version: '0.0.0' });
    try {
      await m1Server.connect(serverSide);
      await m1Client.connect(clientSide);
      const ask = async (args: Record<string, unknown>): Promise<ToolBody> =>
        body(await m1Client.callTool({ name: 'manage_categories', arguments: args }) as CallToolResult);
      expect((await ask({ action: 'list_categories' })).categories).toMatchObject([{ name: 'internal transfer', built_in: true }]);
      expect((await ask({ action: 'delete_category', name: 'internal transfer' })).error?.code).toBe('conflict');
      expect((await ask({ action: 'rename_category', name: 'internal transfer', new_name: 'x' })).error?.code).toBe('conflict');
    } finally {
      await m1Client.close();
      await m1Server.close();
      m1.close();
    }
  });

  it('adds, renames and deletes, and refuses a taken or reserved name', async () => {
    await setupLedger('u-alice');
    expect(await add(' Groceries ')).toMatchObject({ name: 'Groceries', built_in: false, revision: 1 });
    expect((await manage({ action: 'add_category', name: ' groceries ' })).error)
      .toMatchObject({ code: 'conflict', details: { category: { name: 'Groceries' } } });
    await add('Taxi');
    for (const name of ['uncategorised', ' Uncategorised']) {
      expect((await manage({ action: 'add_category', name })).error).toMatchObject({ code: 'invalid_argument', details: { field: 'name' } });
      expect((await manage({ action: 'rename_category', name: 'Taxi', new_name: name })).error)
        .toMatchObject({ code: 'invalid_argument', details: { field: 'new_name' } });
    }
    expect((await manage({ action: 'rename_category', name: 'taxi', new_name: 'GROCERIES' })).error?.code).toBe('conflict');
    expect((await manage({ action: 'rename_category', name: 'taxi', new_name: 'Rides' })).category).toMatchObject({ name: 'Rides', revision: 2 });
    expect(await list()).toEqual([BUILT_IN, ['Groceries', false, 1], ['Rides', false, 2]]);
    expect(await manage({ action: 'delete_category', name: 'GROCERIES' })).toEqual({ deleted: 'Groceries' });
    expect((await manage({ action: 'delete_category', name: 'Groceries' })).error)
      .toMatchObject({ code: 'not_found', details: { field: 'name', value: 'Groceries' } });
    expect(await list()).toEqual([BUILT_IN, ['Rides', false, 2]]);
  });

  it('applies a repeated write once and refuses a stale expected_revision', async () => {
    await setupLedger('u-alice');
    const writes = [
      { action: 'add_category', name: 'Food', idempotency_key: 'a', expected_revision: 1 },
      { action: 'rename_category', name: 'Food', new_name: 'Meals', idempotency_key: 'b', expected_revision: 1 },
      { action: 'delete_category', name: 'Meals', idempotency_key: 'c', expected_revision: 2 },
    ];
    for (const args of writes) {
      expect((await manage({ ...args, idempotency_key: undefined, expected_revision: 9 })).error, args.action)
        .toMatchObject({ code: 'conflict', details: { current_revision: args.expected_revision } });
      const answer = await manage(args);
      expect(answer.error, args.action).toBeUndefined();
      expect(await manage(args), args.action).toEqual(answer);
    }
    expect(await list()).toEqual([BUILT_IN]);
    expect((await manage({ action: 'add_category', name: 'Other', idempotency_key: 'a' })).error)
      .toMatchObject({ code: 'conflict', details: { reason: 'idempotency_key_reused' } });
    // The same key of another tool is another write.
    expect((await call({ action: 'update_settings', timezone: 'UTC', idempotency_key: 'a' })).isError).toBeFalsy();
  });

  it('keeps the categories of two owners apart', async () => {
    await setupLedger('u-alice');
    await add('Food');
    await setupLedger('u-bob');
    expect(await list()).toEqual([BUILT_IN]);
    for (const args of [{ action: 'rename_category', new_name: 'Mine' }, { action: 'delete_category' }]) {
      const theirs = (await manage({ ...args, name: 'Food' })).error;
      const nobodys = (await manage({ ...args, name: 'None' })).error;
      expect(theirs?.code).toBe('not_found');
      expect({ ...theirs, details: null }).toEqual({ ...nobodys, details: null });
    }
    await add('Food');
    asOwner('u-alice');
    expect(await list()).toEqual([BUILT_IN, ['Food', false, 1]]);
  });

  it('pages without repeats, also with one added and one deleted in between', async () => {
    await setupLedger('u-alice');
    const added = Array.from({ length: 51 }, (_, index) => `n${index}`);
    for (const name of added) await add(name);
    const first = await manage({ action: 'list_categories' });
    await add('late');
    await manage({ action: 'delete_category', name: 'n3' });
    const second = await manage({ action: 'list_categories', cursor: first.next_cursor });
    expect([...first.categories!, ...second.categories!].map(({ name }) => name)).toEqual(['internal transfer', ...added, 'late']);
    expect(first.categories).toHaveLength(50);
    expect(second.next_cursor).toBeNull();
    expect(body(await call({ action: 'list_accounts', cursor: first.next_cursor })).error)
      .toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
  });

  it('checks every argument first, then asks for the setup', async () => {
    asOwner('u-fresh');
    for (const args of [
      {}, { action: 'add' }, { action: 'add_category' }, { action: 'add_category', name: 5 }, { action: 'add_category', name: '  ' },
      { action: 'add_category', name: 'x'.repeat(201) },
      { action: 'rename_category', name: 'a' }, { action: 'rename_category', new_name: 'b' }, { action: 'delete_category' },
      { action: 'list_categories', idempotency_key: 'k' },
      { action: 'list_categories', expected_revision: 1 }, { action: 'list_categories', limit: 0 },
      { action: 'delete_category', name: 'a', limit: 5 }, { action: 'add_category', name: 'a', expected_revision: 0 },
    ]) {
      expect((await manage(args)).error?.code, JSON.stringify(args)).toBe('invalid_argument');
    }
    for (const [field, args] of [
      ['new_name', { action: 'add_category', name: 'a', new_name: 'b' }],
      ['name', { action: 'list_categories', name: 'a' }],
      ['pattern', { action: 'add_category', name: 'a', pattern: 'x' }],
    ] as const) {
      expect((await manage(args)).error, field).toMatchObject({ code: 'invalid_argument', details: { field } });
    }
    for (const args of [
      { action: 'add_category', name: 'a' }, { action: 'list_categories' },
      { action: 'rename_category', name: 'a', new_name: 'b' }, { action: 'delete_category', name: 'a' },
    ]) {
      expect((await manage(args)).error, args.action).toMatchObject({ code: 'setup_required', action: expect.stringContaining('add_source') as string });
    }
  });
});

describe('manage_categories tags', () => {
  const manage = async (args: Record<string, unknown>): Promise<ToolBody> => body(await call(args, 'manage_categories'));
  const list = async (): Promise<unknown[]> => ((await manage({ action: 'list_tags' })).tags ?? []).map(({ name, revision }) => [name, revision]);

  it('adds, renames and deletes, apart from the categories', async () => {
    await setupLedger('u-alice');
    expect(await manage({ action: 'list_tags' })).toEqual({ tags: [], next_cursor: null });
    expect(await manage({ action: 'add_tag', name: ' Trip ' }))
      .toEqual({ tag: { name: 'Trip', revision: 1, created_at: currentNow, updated_at: currentNow } });
    expect((await manage({ action: 'add_tag', name: 'TRIP' })).error).toMatchObject({ code: 'conflict', details: { tag: { name: 'Trip' } } });
    // A category may have the name of a tag.
    expect((await manage({ action: 'add_category', name: 'Trip' })).error).toBeUndefined();
    await manage({ action: 'add_tag', name: 'AI' });
    for (const args of [{ action: 'add_tag', name: 'Uncategorised' }, { action: 'rename_tag', name: 'AI', new_name: 'uncategorised' }]) {
      expect((await manage(args)).error, args.action).toMatchObject({ code: 'invalid_argument' });
    }
    expect((await manage({ action: 'rename_tag', name: 'ai', new_name: 'trip' })).error?.code).toBe('conflict');
    expect((await manage({ action: 'rename_tag', name: 'trip', new_name: 'TRIP' })).tag).toMatchObject({ name: 'TRIP', revision: 2 });
    expect((await manage({ action: 'rename_tag', name: 'trip', new_name: 'TRIP' })).tag).toMatchObject({ revision: 2 });
    expect(await list()).toEqual([['TRIP', 2], ['AI', 1]]);
    expect(await manage({ action: 'delete_tag', name: 'trip' })).toEqual({ deleted: 'TRIP' });
    expect((await manage({ action: 'delete_tag', name: 'trip' })).error).toMatchObject({ code: 'not_found', details: { field: 'name', value: 'trip' } });
    expect(await list()).toEqual([['AI', 1]]);
  });

  it('applies a repeated write once and refuses a stale expected_revision', async () => {
    await setupLedger('u-alice');
    for (const args of [
      { action: 'add_tag', name: 'Trip', idempotency_key: 'a', expected_revision: 1 },
      { action: 'rename_tag', name: 'Trip', new_name: 'Japan', idempotency_key: 'b', expected_revision: 1 },
      { action: 'delete_tag', name: 'Japan', idempotency_key: 'c', expected_revision: 2 },
    ]) {
      expect((await manage({ ...args, idempotency_key: undefined, expected_revision: 9 })).error, args.action)
        .toMatchObject({ code: 'conflict', details: { current_revision: args.expected_revision } });
      const answer = await manage(args);
      expect(answer.error, args.action).toBeUndefined();
      expect(await manage(args), args.action).toEqual(answer);
    }
    expect(await list()).toEqual([]);
  });

  it('keeps the tags of two owners apart', async () => {
    await setupLedger('u-alice');
    await manage({ action: 'add_tag', name: 'Trip' });
    await setupLedger('u-bob');
    expect(await list()).toEqual([]);
    for (const args of [{ action: 'rename_tag', new_name: 'Mine' }, { action: 'delete_tag' }]) {
      const theirs = (await manage({ ...args, name: 'Trip' })).error;
      const nobodys = (await manage({ ...args, name: 'None' })).error;
      expect(theirs?.code).toBe('not_found');
      expect({ ...theirs, details: null }).toEqual({ ...nobodys, details: null });
    }
    await manage({ action: 'add_tag', name: 'trip' });
    asOwner('u-alice');
    expect(await list()).toEqual([['Trip', 1]]);
  });

  it('pages in the order added and refuses a cursor of the categories', async () => {
    await setupLedger('u-alice');
    const added = Array.from({ length: 51 }, (_, index) => `n${index}`);
    for (const name of added) await manage({ action: 'add_tag', name });
    const first = await manage({ action: 'list_tags' });
    await manage({ action: 'add_tag', name: 'late' });
    await manage({ action: 'delete_tag', name: 'n3' });
    const second = await manage({ action: 'list_tags', cursor: first.next_cursor });
    expect(first.tags).toHaveLength(50);
    expect([...first.tags!, ...second.tags!].map(({ name }) => name)).toEqual([...added, 'late']);
    expect(second.next_cursor).toBeNull();
    expect((await manage({ action: 'list_categories', cursor: first.next_cursor })).error)
      .toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
  });

  it('checks every argument first, then asks for the setup', async () => {
    asOwner('u-fresh');
    for (const [field, args] of [
      ['name', { action: 'add_tag' }], ['name', { action: 'add_tag', name: 'x'.repeat(201) }], ['new_name', { action: 'add_tag', name: 'a', new_name: 'b' }],
      ['new_name', { action: 'rename_tag', name: 'a' }], ['name', { action: 'delete_tag' }], ['name', { action: 'list_tags', name: 'a' }],
    ] as const) {
      expect((await manage(args)).error, JSON.stringify(args)).toMatchObject({ code: 'invalid_argument', details: { field } });
    }
    for (const args of [
      { action: 'add_tag', name: 'a' }, { action: 'list_tags' }, { action: 'rename_tag', name: 'a', new_name: 'b' }, { action: 'delete_tag', name: 'a' },
    ]) {
      expect((await manage(args)).error?.code, args.action).toBe('setup_required');
    }
  });
});

describe('request_range', () => {
  const JANUARY = { action: 'request_range', provider: 'line', source_id: 'c-primary', date_from: '2026-01-01', date_to: '2026-01-31' };
  const range = async (args: Record<string, unknown> = JANUARY): Promise<unknown> => (await call(args)).structuredContent;
  const list = async (args: Record<string, unknown> = {}): Promise<{ transactions: Array<{ id: string; date: string; amount: string }>; incomplete?: unknown[] }> =>
    (await call(args, 'list_transactions')).structuredContent as never;
  const done = (found: number, added: number): object => ({
    range: {
      provider: 'line', source_id: 'c-primary', date_from: '2026-01-01', date_to: '2026-01-31', timezone: 'Asia/Bangkok',
      status: 'done', messages_found: found, transactions_added: added, reached_start: true,
    },
  });
  let march: string;

  beforeEach(async () => {
    await setupLedger('u-alice');
    await call({ action: 'update_source', provider: 'line', source_id: 'c-primary', review_from: '2026-03-01' });
    templates.upsert('c-primary', { name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)', amount_sign: 'debit' });
    liveFetch = () => served([lineMessage('m-march', 'PAY 5.00 THB', '2026-03-10T03:00:00Z')]);
    march = (await list()).transactions[0].id;
  });

  it('adds the transactions of the range, which need review whatever their date', async () => {
    const bounds: number[] = [];
    liveFetch = (_chat, sinceMs, untilMs) => {
      bounds.push(sinceMs, untilMs);
      return served([
        lineMessage('m-jan-1', 'PAY 1.00 THB', '2026-01-05T03:00:00Z'), lineMessage('m-jan-2', 'PAY 2.00 THB', '2026-01-06T03:00:00Z'),
        lineMessage('m-jan-3', 'hello', '2026-01-07T03:00:00Z'),
      ]);
    };
    // Cached by another tool and outside the range: ingested as usual, but not found by the re-request.
    cached.push(lineMessage('m-feb', 'PAY 3.00 THB', '2026-02-01T03:00:00Z'));
    expect(await range()).toEqual(done(3, 2));
    expect(bounds).toEqual([Date.parse('2026-01-01T00:00:00+07:00'), Date.parse('2026-02-01T00:00:00+07:00') - 1]);

    liveFetch = () => served([]);
    expect((await list()).transactions.map((row) => row.id)).toContain(march);
    const review = (await list({ filter: { needs_review: true }, order: 'date' })).transactions;
    expect(review.map((row) => row.date)).toEqual(['2026-01-05', '2026-01-06', '2026-03-10']);
    expect(body(await call({}, 'ledger_status')).sources?.[0].transactions).toEqual({ open: 4, needs_review: 3, proposed_corrections: 0 });
  });

  it('fetches a single day', async () => {
    const seen: number[] = [];
    liveFetch = (_chat, sinceMs, untilMs) => { seen.push(sinceMs, untilMs); return served([]); };
    expect(await range({ ...JANUARY, date_to: '2026-01-01' })).toMatchObject({ range: { status: 'done', date_to: '2026-01-01' } });
    expect(seen).toEqual([Date.parse('2026-01-01T00:00:00+07:00'), Date.parse('2026-01-02T00:00:00+07:00') - 1]);
  });

  it('reports a failure only in its own answer', async () => {
    const before = body(await call({ action: 'get_source', provider: 'line', source_id: 'c-primary' })).source;
    liveFetch = () => ({ ok: false, error: { kind: 'session_expired', message: 'sign in' } });
    const failed = await call(JANUARY);
    expect(failed.isError).toBeFalsy();
    expect(failed.structuredContent).toMatchObject({
      range: { status: 'failed', error: { code: 'line_session_expired', message: 'sign in' } },
    });
    expect(body(await call({ action: 'get_source', provider: 'line', source_id: 'c-primary' })).source).toEqual(before);
    liveFetch = () => served([]);
    expect(await list()).not.toHaveProperty('incomplete');
  });

  it('changes nothing in a range already stored, and revises a message that has another text', async () => {
    const JAN = lineMessage('m-jan-1', 'PAY 1.00 THB', '2026-01-05T03:00:00Z');
    cached.push(JAN);
    liveFetch = () => served([]);
    const rows = (await list({ include_changes: true })).transactions;
    liveFetch = () => served([JAN]);
    expect(await range()).toEqual(done(1, 0));
    expect((await list({ include_changes: true })).transactions).toEqual(rows);

    // The real cache replaces the row; this one keeps the first, so the test does it.
    cached.splice(cached.indexOf(JAN), 1);
    liveFetch = () => served([{ ...JAN, text: 'PAY 9.00 THB' }]);
    expect(await range()).toEqual(done(1, 0));
    liveFetch = () => served([]);
    const revised = (await list({ include_changes: true })).transactions;
    expect(revised.map((row) => row.id)).toEqual(rows.map((row) => row.id));
    expect(revised[1]).toMatchObject({ amount: '9.00', needs_review: false, changes: [{ kind: 'new' }, { kind: 'revised' }] });
  });

  it('tells that LINE serves nothing older, and that the fetch still runs', async () => {
    liveFetch = () => ({ ok: true, value: { messages: [], coverage: 'history_end', oldestReachedMs: null } });
    expect(await range()).toMatchObject({ range: { status: 'done', reached_start: false } });
    const spy = vi.spyOn(LedgerRefresher.prototype, 'requestRange').mockResolvedValue(null);
    try {
      const running = await call(JANUARY);
      expect(running.isError).toBeFalsy();
      expect(running.structuredContent).toEqual({ range: {
        provider: 'line', source_id: 'c-primary', date_from: '2026-01-01', date_to: '2026-01-31', timezone: 'Asia/Bangkok',
        status: 'running', message: expect.any(String),
      } });
    } finally {
      spy.mockRestore();
    }
  });

  it('marks a found message also when a template reads it only later', async () => {
    liveFetch = () => served([lineMessage('m-jan-1', 'SPENT 1.00 THB', '2026-01-05T03:00:00Z')]);
    expect(await range()).toEqual(done(1, 0));
    cached.find((message) => message.id === 'm-jan-1')!.text = 'PAY 1.00 THB';
    liveFetch = () => served([]);
    expect((await list({ filter: { needs_review: true } })).transactions).toHaveLength(2);
  });

  it('refuses an unknown source without a fetch, and takes days before 1970', async () => {
    const before = fetches;
    expect(body(await call({ ...JANUARY, source_id: 'c-other' })).error?.code).toBe('not_found');
    asOwner('u-bob');
    await setupLedger('u-bob', { sourceId: 'c-bob' });
    expect(body(await call(JANUARY)).error?.code).toBe('not_found');
    expect(fetches).toBe(before);
    const seen: number[] = [];
    liveFetch = (_chat, sinceMs, untilMs) => { seen.push(sinceMs, untilMs); return served([]); };
    expect(await range({ ...JANUARY, source_id: 'c-bob', date_from: '0001-01-01', date_to: '1969-12-31' })).toMatchObject({ range: { status: 'done' } });
    expect(seen).toEqual([0, 0]);
    await call({ action: 'update_settings', timezone: 'America/New_York' });
    expect(await range({ ...JANUARY, source_id: 'c-bob', date_from: '1969-01-01', date_to: '1969-12-31' })).toMatchObject({ range: { status: 'done' } });
    expect(seen[3]).toBeGreaterThanOrEqual(seen[2]);
  });
});

describe('timezone handling', () => {
  it('inherits the owner timezone, follows later changes, keeps an own one and refuses a second owner value', async () => {
    await setupLedger('u-alice');
    // The first source has no own timezone and follows the owner's.
    let status = await call({}, 'ledger_status');
    expect(body(status).sources?.[0]).toMatchObject({ timezone: 'Asia/Bangkok', own_timezone: null });

    const changed = await call({ action: 'update_settings', timezone: 'Europe/Berlin' });
    expect(changed.isError).toBeFalsy();
    status = await call({}, 'ledger_status');
    expect(body(status).sources?.[0]).toMatchObject({ timezone: 'Europe/Berlin', own_timezone: null });

    const own = await call({
      action: 'add_source', provider: 'line', source_id: 'c-own', timezone: 'Asia/Tokyo', base_currency: 'THB', owner_timezone: 'Europe/Berlin',
    });
    expect(body(own).source).toMatchObject({ timezone: 'Asia/Tokyo', own_timezone: 'Asia/Tokyo' });

    const conflict = await call({
      action: 'add_source', provider: 'line', source_id: 'c-third', base_currency: 'THB', owner_timezone: 'Asia/Tokyo',
    });
    expect(body(conflict).error?.code).toBe('conflict');
    expect(body(conflict).error?.action).toMatch(/update_settings/);

    const reset = await call({ action: 'update_source', provider: 'line', source_id: 'c-own', timezone: null });
    expect(body(reset).source).toMatchObject({ timezone: 'Europe/Berlin', own_timezone: null });
  });

  it('defaults review_from in the source effective timezone', async () => {
    currentNow = Date.parse('2026-06-01T15:30:00Z'); // 2 June 00:30 in Tokyo
    asOwner('u-tokyo');
    const result = await call({
      action: 'add_source', provider: 'line', source_id: 'c-tokyo', base_currency: 'THB',
      owner_timezone: 'UTC', timezone: 'Asia/Tokyo',
    });
    expect(body(result).source?.review_from).toBe('2026-03-02');
  });
});

describe('tools/list', () => {
  it('advertises the declared types, the required action and no ledger_status fields', async () => {
    const listed = await client.listTools();
    const manage = listed.tools.find((tool) => tool.name === 'manage_accounts');
    expect(manage).toBeDefined();
    expect(manage?.description).toMatch(/action.*required/is);
    const properties = manage?.inputSchema.properties as Record<string, { type?: string | string[] }>;
    expect(properties.provider.type).toBe('string');
    expect(properties.expected_revision.type).toBe('integer');
    expect(properties.action.type).toBe('string');
    expect(properties.label.type).toEqual(['string', 'null']);
    expect(properties.timezone.type).toEqual(['string', 'null']);

    const status = listed.tools.find((tool) => tool.name === 'ledger_status');
    expect(status).toBeDefined();
    const statusProperties = (status?.inputSchema?.properties ?? {}) as Record<string, unknown>;
    expect(statusProperties).not.toHaveProperty('idempotency_key');
    expect(statusProperties).not.toHaveProperty('expected_revision');
  });
});
