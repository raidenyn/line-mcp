import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Database } from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { LineReadResult, Message, MessageReader } from '@raidenyn/line-client';
import { registerBankTools, type BankToolDeps } from './index';
import { LedgerRefresher } from '../ledger/refresh';
import { LedgerStore } from '../ledger/ledger-store';
import { TemplateStore } from '../template-store';
import { CategoryStore } from '../category-store';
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

beforeEach(async () => {
  currentNow = Date.parse('2026-05-31T12:00:00Z');
  currentPrincipal = { subject: 'u-alice', scopes: [] };
  templatesDir = mkdtempSync(join(tmpdir(), 'ledger-tools-tmpl-'));
  presetsDir = mkdtempSync(join(tmpdir(), 'ledger-tools-presets-'));
  store = new LedgerStore(':memory:', { now: () => currentNow });
  regex = new RegexExecutor();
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
    categories: new CategoryStore(':memory:'),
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
  await regex.close();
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
