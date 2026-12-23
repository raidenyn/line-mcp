Planning: detailed

# Prove the M1 Ledger End to End Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Progress is tracked in `tasks.md`; the numbers of the tasks are the same.

**Goal:** Prove the finished M1 ledger as a whole with three tests, one measurement and the report on the four assumptions M1 owns.

**Architecture:** No product code changes. A contract test drives the bank tools through an MCP client over the real source port and a fake LINE client. A rollback test drives `createServer` in process and then reads the data root as v0.2.0 would. A smoke scenario drives the compiled composed server against the LINE mock.

**Tech Stack:** TypeScript, vitest, better-sqlite3, `@modelcontextprotocol/sdk`; all present.

**Spec:** `proposal.md`, `design.md` and `specs/expense-ledger/spec.md` in this folder; the task is https://github.com/raidenyn/line-mcp/issues/144.

## Global Constraints

- No product code, no dependency, no change to an existing test, no change to the LINE mock.
- A test of this plan that fails on unbroken code has found a defect or a wrong contract. Do not weaken it. A frozen contract that is wrong means stop and ask the owner; undone feature work becomes a proposed new task.
- Never edit `packages/line-client/assets/ltsm/*`, `.agents/harness/` or `packages/server/src/persistence-migration.ts`. Never publish, and dispatch no release.
- Commits follow Conventional Commits and end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Run `./verify` before each commit that is pushed, and commit only the files named in the task.

## Review Focus

The product code exists and its edge cases are tested by the earlier tasks. What could still bite is a proof that proves nothing:

- A test that passes on broken code: each test task breaks one line and must see the test fail.
- A broken line left in the tree: each such step restores the file, rebuilds and checks `git diff --exit-code -- packages`.
- A data root the ledger never used: the rollback test first asserts the listed transaction.
- A tool or an action added later without a cursor or write keys: the action lists of the contract test are compared with the tool's own.
- A list that has one row passes any paging test: every list in the contract test has exactly two.

## Order and intermediate states

Tasks 1.1, 1.2 and 1.3 do not depend on each other; each leaves the branch passing. Task 2.1 needs all three, because `docs/ARCHITECTURE.md` describes them. Task 2.2 runs on the commit of 2.1. The tests load other packages from `dist`, so every run below follows a build.

The tests cover behaviour that exists, so there is no failing run before the code. The step "see it fail" replaces it: change one line, build, see the named failure, restore. In that step only, the tree does not pass; commit nothing in it.

---

### Task 1.1: Contract tests

**Files:**
- Create: `packages/bank-mcp/src/contracts.test.ts`

**Interfaces:**
- Consumes: `registerBankTools`, `createLineSourcePort`, `LedgerStore`, `LedgerRefresher`, `TemplateStore`, `PresetStore`, `RegexExecutor` as they are; `confirmWrite(call, args)` of `tests/support/confirm-write.ts`, which makes the two calls of a template write.
- Produces: nothing another task uses.

- [ ] **Step 1: Write the test file with exactly this content**

```ts
// The four contracts of the expense ledger RFC in their complete M1 shape
// (openspec/archived/design/expense-ledger/rfc-expense-ledger.md, Contracts).
// M2 to M4 build on them: a later milestone adds to these lists and changes or removes nothing.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
import { LedgerStore } from './ledger/ledger-store';
import { LedgerRefresher } from './ledger/refresh';
import type { SourcePort } from './ledger/source-port';
import { createLineSourcePort } from './line-source-port';
import { PresetStore } from './preset-store';
import { RegexExecutor } from './regex-executor';
import { TemplateStore } from './template-store';
import { registerBankTools } from './tools';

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

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'bank-contracts-'));
  line = [];
  cached = [];
  failure = null;
  store = new LedgerStore(join(root, 'bank.db'), { now: () => NOW });
  regex = new RegexExecutor();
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
  const readChat = (chat: string): Promise<Message[]> => failure
    ? Promise.reject(new LineNotAuthenticatedError('no session'))
    : Promise.resolve(line.filter((held) => held.to === chat));
  server = new McpServer({ name: 'test', version: '0.0.0' });
  const context = { principal: { subject: OWNER, scopes: [] }, request: {} } as unknown as RequestContext<Principal>;
  registerBankTools(server, context, {
    createMessageReader: () => Promise.resolve({ getMessages: readChat, getMessagesInRange: readChat }),
    refresher: new LedgerRefresher({ store, templates, regex, rates: () => Promise.resolve(2), openPort: () => port }),
    templates,
    presets: new PresetStore(presets),
    regex,
    ledger: store,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
});

afterEach(async () => {
  await client.close();
  await server.close();
  store.close();
  await regex.close();
  rmSync(root, { recursive: true, force: true });
});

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
  const TOOLS: Record<string, Args> = {
    ledger_status: {},
    list_transactions: {},
    manage_accounts: { action: 'get_settings' },
    manage_templates: { chatMid: BANK, action: 'list' },
    sample_messages: { chatMid: BANK },
  };

  it('answers every bank tool with structured content, and an error with the typed form', async () => {
    await setUp();
    expect((await client.listTools()).tools.map(({ name }) => name).sort()).toEqual(Object.keys(TOOLS));
    for (const [name, args] of Object.entries(TOOLS)) {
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

  /** Every action of the two tools that have them, by what the contract asks of it. */
  const ACTIONS = {
    manage_accounts: {
      reads: ['get_source', 'get_settings', 'request_range'],
      lists: ['list_sources', 'list_accounts', 'list_cards'],
      writes: ['add_source', 'update_source', 'update_settings', 'add_account', 'update_account', 'add_card', 'update_card'],
    },
    manage_templates: {
      reads: [],
      lists: ['list', 'list_aliases', 'list_presets'],
      writes: ['upsert', 'deactivate', 'reactivate', 'delete', 'upsert_alias', 'delete_alias', 'apply_preset'],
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

  it('gives every list a cursor that continues after the last row', async () => {
    await setUp();
    for (const [name, identifier] of [['Savings', 'x1'], ['Daily', 'x3']]) {
      const { account } = await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name });
      await accounts({ action: 'add_card', account_id: account.id, name: `${name} card`, identifier });
    }
    for (const alias of ['baht', 'dollar']) await saveTemplates({ chatMid: BANK, action: 'upsert_alias', alias, canonical: 'THB' });
    await saveTemplates({ chatMid: BANK, action: 'upsert', template: { ...PAY, name: 'spare', pattern: `spare ${PAY.pattern}` } });
    const effect = { chatMid: BANK, action: 'upsert', template: { ...PAY, amount_sign: 'credit', pattern: PAY.pattern.replace('PAY ', 'PAY -') } };

    const lists: Array<[string, Args, (body: Body) => Body, string]> = [
      ['ledger_status', {}, (body) => body, 'sources'],
      ['list_transactions', {}, (body) => body, 'transactions'],
      ['list_transactions', { order: 'date' }, (body) => body, 'transactions'],
      ['manage_accounts', { action: 'list_sources' }, (body) => body, 'sources'],
      ['manage_accounts', { action: 'list_accounts' }, (body) => body, 'accounts'],
      ['manage_accounts', { action: 'list_cards' }, (body) => body, 'cards'],
      ['manage_templates', { action: 'list', chatMid: BANK }, (body) => body, 'templates'],
      ['manage_templates', { action: 'list_aliases', chatMid: BANK }, (body) => body, 'aliases'],
      ['manage_templates', { action: 'list_presets' }, (body) => body, 'presets'],
      ['manage_templates', effect, (body) => body.effect.changed_transactions, 'items'],
      ['sample_messages', { chatMid: BANK, since: '2026-01-01' }, (body) => body, 'messages'],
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
    for (const args of templateWrites) {
      const { confirm_token } = await ok('manage_templates', args);
      await check('manage_templates', { ...args, confirm_token }, 'another');
    }
    // Each repeated write was applied once.
    expect((await accounts({ action: 'list_accounts' })).accounts).toMatchObject([{ revision: 2 }, { revision: 1 }]);
    expect((await accounts({ action: 'list_cards' })).cards).toMatchObject([{ revision: 2 }, { revision: 1 }]);
    expect((await accounts({ action: 'list_sources' })).sources).toMatchObject([{ revision: 2 }, { revision: 1 }, { revision: 1 }]);
    expect((await ok('manage_templates', { chatMid: BANK, action: 'list' })).templates).toMatchObject([{ name: 'pay' }, { name: 'first' }]);
  });
});

describe('contract: Filter set', () => {
  it('declares every field', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'list_transactions')!;
    const { filter } = tool.inputSchema.properties as Record<string, { properties: Record<string, { enum?: string[] }> }>;
    expect(Object.keys(filter.properties)).toEqual(expect.arrayContaining([
      'period', 'date_from', 'date_to', 'sources', 'accounts', 'cards', 'categories', 'state', 'needs_review', 'changed_since',
      'merchants', 'tags', 'currency', 'direction', 'amount_min', 'amount_max', 'counts_in_totals',
    ]));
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

  it.each(['merchants', 'tags'])('knows %s, of which M1 has none', async (field) => {
    await setUp();
    const result = await call('list_transactions', { filter: { [field]: ['any'] } });
    expect(result.structuredContent).toMatchObject({ error: { code: 'not_found', details: { field: `filter.${field}` } } });
  });
});

describe('contract: Ledger data model', () => {
  /** The tables Appendix D assigns to M1, under their names in `bank/bank.db`, with the columns that hold what it lists. */
  const TABLES: Record<string, string[]> = {
    ledger_sources: [
      'provider', 'native_id', 'source_id', 'timezone', 'last_caught_up_at', 'last_error', 'template_revision', 'review_from',
    ],
    ledger_messages: ['source', 'message_id', 'created_at_ms', 'text', 'imported', 'transaction_id'],
    ledger_accounts: ['source', 'parent', 'name', 'identifier'],
    ledger_transactions: [
      'id', 'source', 'seq', 'first_seen_at', 'amount', 'currency', 'direction', 'date', 'account_identifier', 'merchant_code',
      'base_amount', 'fx_rate', 'state', 'category_id', 'reversal', 'refunded', 'duplicate_of',
    ],
    ledger_changes: ['transaction_id', 'kind', 'at', 'old_values', 'new_values'],
    ledger_fx_rates: ['date', 'from_currency', 'to_currency', 'rate'],
  };

  it('has the M1 tables, every row with its owner', async () => {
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
```

- [ ] **Step 2: Run it**

Run: `pnpm run build && pnpm exec vitest run packages/bank-mcp/src/contracts.test.ts && pnpm exec eslint packages/bank-mcp/src/contracts.test.ts`
Expected: 17 tests pass, no lint output.

- [ ] **Step 3: See it fail on broken code**

In `packages/bank-mcp/src/ledger/filter-sql.ts` line 69 replace the text `'COALESCE(a.parent, a.id) IN (SELECT value FROM json_each(@accounts))'` with `'@accounts IS NOT NULL'`. The test imports this file as source, so no build is needed.

Run: `pnpm exec vitest run packages/bank-mcp/src/contracts.test.ts`
Expected: only `combines every M1 filter, and each of them narrows` fails, on the change of `accounts`.

Restore: `git checkout -- packages/bank-mcp/src/ledger/filter-sql.ts && git diff --exit-code -- packages`, then run the test again. Expected: 17 pass.

- [ ] **Step 4: Commit**

```bash
git add packages/bank-mcp/src/contracts.test.ts
git commit -m "test(bank-mcp): check the four ledger contracts in their M1 shape" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

### Task 1.2: Rollback test

**Files:**
- Create: `packages/server/src/ledger-rollback.test.ts`

**Interfaces:**
- Consumes: `createServer`, `fakeCreateRequestClient` and `mkdtemp` of `packages/server/src/test-support.ts`; `loadTemplates` and `filterByTime` of `tests/support/template-store-v0.2.0.ts`; `active.lineDbPath` and `active.bankDbPath` from `server.start()`.
- Produces: nothing another task uses.

- [ ] **Step 1: Write the test file with exactly this content**

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3';
import { Client } from '@modelcontextprotocol/sdk/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { parseExportFile } from '@raidenyn/line-client';
import { SqliteMessageCache } from '@raidenyn/line-client-sqlite';
import { confirmWrite } from '../../../tests/support/confirm-write';
import * as previous from '../../../tests/support/template-store-v0.2.0';
import * as requestClientModule from './request-client';
import { createServer, type ComposedServer } from './server';
import { fakeCreateRequestClient, mkdtemp } from './test-support';

const OWNER = `u${'1'.repeat(32)}`;
const CHAT = `c${'2'.repeat(32)}`;
const CATEGORIES = [{ id: 3, name: 'Food', pattern: 'Cafe' }, { id: 7, name: 'Rent', pattern: 'Landlord' }];
const AUTH_DATA = {
  accessToken: 'access', refreshToken: 'refresh', certificate: 'cert',
  wrappedNonce: 'nonce', kdfParameter1: 'k1', kdfParameter2: 'k2', mid: OWNER,
};
const TEMPLATE = {
  name: 'spent', amount_sign: 'debit',
  pattern: 'SPENT (?<original_amount>[\\d.]+) (?<original_currency>\\S+) at (?<merchant>\\w+)',
};

/** What release v0.2.0 creates in each database, copied from that tag, without the spacing. */
const V0_2_0 = {
  cache: {
    version: 2,
    schema: [
      'CREATE INDEX idx_messages_owner_chat_time ON messages (owner_mid, chat_mid, created_time)',
      'CREATE TABLE messages ( owner_mid TEXT NOT NULL, chat_mid TEXT NOT NULL, message_id TEXT NOT NULL, '
        + 'created_time INTEGER NOT NULL, raw_json TEXT NOT NULL, PRIMARY KEY (owner_mid, chat_mid, message_id) )',
    ],
  },
  bank: {
    version: 1,
    schema: ['CREATE TABLE categories ( id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, pattern TEXT NOT NULL )'],
  },
};

function read<T>(file: string, query: (db: Database.Database) => T): T {
  const db = new Database(file, { readonly: true });
  try {
    return query(db);
  } finally {
    db.close();
  }
}

/** The version and the definitions of a database, without SQLite's own and the ledger's. */
const schemaOf = (file: string): unknown => read(file, (db) => ({
  version: db.pragma('user_version', { simple: true }),
  schema: (db.prepare(`SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
    AND name NOT LIKE 'ledger\\_%' ESCAPE '\\' ORDER BY name`).pluck().all() as string[]).map((sql) => sql.replace(/\s+/g, ' ')),
}));

describe('a data root after the M1 server, for a rollback to v0.2.0', () => {
  let dataRoot: string;
  let server: ComposedServer | undefined;
  let client: Client | undefined;

  beforeEach(() => {
    dataRoot = mkdtemp('server-ledger-rollback-');
    vi.spyOn(requestClientModule, 'createServerRequestClientFactory')
      .mockImplementation((deps) => fakeCreateRequestClient(deps.cache));
  });

  afterEach(async () => {
    await client?.close();
    await server?.stop();
    client = server = undefined;
    vi.restoreAllMocks();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });

  it('keeps the cache schema, the legacy categories and readable templates', async () => {
    fs.mkdirSync(path.join(dataRoot, 'cache'), { recursive: true });
    const legacy = new Database(path.join(dataRoot, 'cache', 'messages.db'));
    legacy.exec('CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, pattern TEXT NOT NULL)');
    for (const row of CATEGORIES) legacy.prepare('INSERT INTO categories VALUES (@id, @name, @pattern)').run(row);
    legacy.close();

    server = createServer({ dataRoot, port: 0, testAuth: [{ token: 't', authData: AUTH_DATA }] });
    const { port, active } = await server.start();
    client = new Client({ name: 'ledger-rollback-test', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer t' } },
    }));
    const call = async (name: string, args: Record<string, unknown>): Promise<{ structuredContent?: unknown }> => {
      const result = await client!.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return result;
    };
    const writeTemplates = (args: Record<string, unknown>): Promise<unknown> =>
      confirmWrite((input) => call('manage_templates', input), { chatMid: CHAT, ...args });

    const cache = new SqliteMessageCache({ dbPath: active.lineDbPath });
    cache.importMessages(OWNER, CHAT, parseExportFile(
      ['Chat history with Bank', '', 'Mon, 6/1/2026', '09:30\tBank\tSPENT 100.00 บาท at Cafe'].join('\n'), CHAT, 'Asia/Bangkok',
    ));
    cache.close();
    await call('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    await writeTemplates({ action: 'upsert_alias', alias: 'บาท', canonical: 'THB' });
    await writeTemplates({ action: 'upsert', template: { ...TEMPLATE, name: 'old', pattern: 'OLD (?<original_amount>\\d+) (?<original_currency>\\w+)' } });
    await writeTemplates({ action: 'deactivate', name: 'old' });
    await writeTemplates({ action: 'upsert', template: { ...TEMPLATE, timezone: 'Asia/Bangkok' } });
    await call('manage_accounts', {
      action: 'request_range', provider: 'line', source_id: CHAT, date_from: '2026-06-01', date_to: '2026-06-02',
    });
    // The ledger did use this data root.
    expect((await call('list_transactions', {})).structuredContent).toMatchObject({
      transactions: [{ amount: '100.00', currency: 'THB', merchant_code: 'Cafe' }],
    });
    await client.close();
    client = undefined;
    await server.stop();
    server = undefined;

    expect(schemaOf(active.lineDbPath)).toEqual(V0_2_0.cache);
    expect(schemaOf(active.bankDbPath)).toEqual(V0_2_0.bank);
    expect(read(active.bankDbPath, (db) => db.prepare('SELECT * FROM categories ORDER BY id').all())).toEqual(CATEGORIES);

    const { templates, currency_aliases } = previous.loadTemplates(CHAT, path.join(dataRoot, 'templates'));
    expect(templates.map(({ name }) => name)).toEqual(['old', 'spent']);
    // v0.2.0 asks for the time of each message: the imported one, and one of today.
    for (const at of [Date.parse('2026-06-01T02:30:00Z'), Date.now()]) {
      expect(previous.filterByTime(templates, at)).toEqual([{ ...TEMPLATE, timezone: 'Asia/Bangkok' }]);
    }
    expect(currency_aliases).toEqual({ 'บาท': 'THB' });
  });
});
```

- [ ] **Step 2: Compare the pinned definitions with the tag**

Run: `git grep -n -A8 'CREATE TABLE\|CREATE INDEX\|user_version' v0.2.0 -- packages/line-client-sqlite/src/sqlite-message-cache.ts packages/bank-mcp/src packages/server/src/persistence-migration.ts ':!*.test.ts'`
Expected: `messages`, `idx_messages_owner_chat_time` and `categories` as in `V0_2_0`, cache version 2, bank version 1.

- [ ] **Step 3: Run it**

Run: `pnpm run build && pnpm exec vitest run packages/server/src/ledger-rollback.test.ts && pnpm exec eslint packages/server/src/ledger-rollback.test.ts`
Expected: 1 test passes, no lint output.

- [ ] **Step 4: See it fail on broken code**

In `packages/line-client-sqlite/src/sqlite-message-cache.ts` add the line `CREATE INDEX IF NOT EXISTS idx_messages_id ON messages (message_id);` before `PRAGMA user_version = 2;` (line 52).

Run: `pnpm run build && pnpm exec vitest run packages/server/src/ledger-rollback.test.ts`
Expected: FAIL, the cache has `CREATE INDEX idx_messages_id` in addition.

Restore: `git checkout -- packages/line-client-sqlite/src/sqlite-message-cache.ts && git diff --exit-code -- packages && pnpm run build`, then run the test again. Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/ledger-rollback.test.ts
git commit -m "test(server): prove a rollback to v0.2.0 after the ledger ran" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

### Task 1.3: Smoke scenario

**Files:**
- Modify: `tests/smoke/mock-line-smoke.test.ts` (two insertions, nothing else)

**Interfaces:**
- Consumes, all already in the file or imported by it: `startLineGate` (`down()`, `up()`, `origin`, `close()`), `OFFLINE_RATES`, `prepareSeededDataRoot`, `startApplication`, `connectMcp`, `confirmWrite`, `extractText`, `MOCK_LEDGER_MID`. The mock serves four messages of the ledger chat on 2026-07-17, one of them `1,234.50`.
- Produces: nothing another task uses.

- [ ] **Step 1: Insert the route counts directly before the line `/** Forwards to the mock until`**

```ts
// The M1 flow: one page for each call that refreshes the source while LINE is up (the first
// call of two template writes, five lists, ledger_status) and one for the re-request. The first
// catch-up and the re-request return messages, so each resolves a sender name.
const FLOW_ROUTE_COUNTS = {
  refresh: 1,
  contacts: 2,
  recent: 9,
} as const;
```

- [ ] **Step 2: Insert the scenario directly before `it.each(['composed', 'standalone'] as const)('%s full OAuth login'`**

```ts
  it('walks the whole M1 flow', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-flow-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    const line = await startLineGate(mock.origin);
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'ledger-flow', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
        expectedRouteCounts: FLOW_ROUTE_COUNTS,
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      app = await startApplication({
        target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: line.origin, extraEnv: OFFLINE_RATES,
      });
      connection = await connectMcp(app.mcpUrl, bearer);
      const { client } = connection;
      const call = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, extractText(result as Parameters<typeof extractText>[0])).toBeFalsy();
        return result.structuredContent as Record<string, unknown>;
      };
      interface Listed {
        transactions: Array<{ id: string; merchant_code: string; amount: string; base_amount: string; changes?: unknown[] }>;
        incomplete?: unknown[];
      }
      const list = async (args: Record<string, unknown> = {}): Promise<Listed> =>
        await call('list_transactions', args) as unknown as Listed;
      const amounts = ({ transactions }: Listed): string[][] => transactions.map((row) => [row.merchant_code, row.amount]);

      // Register the source, then import an export. LINE serves its second message too.
      await call('manage_accounts', {
        action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID,
        base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-07-01',
      });
      const { upload_url: uploadUrl } = JSON.parse(extractText(
        await client.callTool({ name: 'initiate_import', arguments: {} }),
      )) as { upload_url: string };
      const upload = await fetch(uploadUrl.replace(/^http:\/\/(?:127\.0\.0\.1|localhost):\d+/, app.origin), {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: [
          'Chat history with Ledger Bank', '',
          'Mon, 6/15/2026', '09:00\tBank\tLEDGER TX 55.00 THB at Exported Shop', '',
          'Fri, 7/17/2026', '12:00\tBank\tLEDGER TX 100.00 THB at Mock Shop A',
        ].join('\n'),
      });
      const { file_ref_id: fileRef } = await upload.json() as { file_ref_id: string };
      const imported = JSON.parse(extractText(await client.callTool({
        name: 'complete_import', arguments: { file_ref_id: fileRef, timezone: 'Asia/Bangkok', chat_mid: MOCK_LEDGER_MID },
      }))) as { imported: number };
      expect(imported.imported).toBe(2);

      // Catch up from LINE with a template whose amount stops at the first comma or point.
      const template = {
        name: 'ledger-tx',
        pattern: 'LEDGER TX (?<original_amount>\\d+)[\\d,.]* (?<original_currency>[A-Z]+) at (?<merchant>.+)',
        amount_sign: 'debit',
      };
      const write = (args: Record<string, unknown>): ReturnType<typeof client.callTool> =>
        client.callTool({ name: 'manage_templates', arguments: args });
      expect((await confirmWrite(write, { chatMid: MOCK_LEDGER_MID, action: 'upsert', template })).structuredContent)
        .toMatchObject({ status: 'saved' });
      const before = await list();
      expect(before).not.toHaveProperty('incomplete');
      expect(amounts(before)).toEqual([
        ['Exported Shop', '55.00'], ['Mock Shop A', '100.00'], ['Mock Shop B', '1.00'], ['Mock Shop C', '7'],
      ]);
      expect((await list({ filter: { needs_review: true } })).transactions).toEqual(before.transactions.slice(1));

      // Without LINE the stored list is answered and says that it may not be full.
      line.down();
      const during = await list();
      expect(during.transactions).toEqual(before.transactions);
      expect(during.incomplete).toMatchObject([{ source_id: MOCK_LEDGER_MID, error: { code: 'unavailable' } }]);
      const range = {
        action: 'request_range', provider: 'line', source_id: MOCK_LEDGER_MID, date_from: '2026-07-17', date_to: '2026-07-17',
      };
      expect(await call('manage_accounts', range)).toMatchObject({ range: { status: 'failed', error: { code: 'unavailable' } } });

      // Once LINE is back, the same range is served and what is stored keeps its identity.
      line.up();
      expect(await call('manage_accounts', range)).toMatchObject({
        range: { status: 'done', messages_found: 4, transactions_added: 0 },
      });
      const recovered = await list();
      expect(recovered).not.toHaveProperty('incomplete');
      expect(recovered.transactions).toEqual(before.transactions);

      // Repair the template: the first call shows the effect and changes nothing, the second saves.
      const repair = {
        chatMid: MOCK_LEDGER_MID, action: 'upsert',
        template: { ...template, pattern: template.pattern.replace('\\d+)[\\d,.]*', '[\\d,.]+)') },
      };
      const { id } = before.transactions[2];
      const shown = (await write(repair)).structuredContent as {
        status: string; confirm_token: string; effect: { changed_transactions: unknown };
      };
      expect(shown.status).toBe('not_saved');
      expect(shown.effect.changed_transactions).toMatchObject({
        count: 1, items: [{ id, old_values: { amount: '1.00' }, new_values: { amount: '1234.50' } }],
      });
      expect((await list()).transactions).toEqual(before.transactions);
      await call('manage_templates', { ...repair, confirm_token: shown.confirm_token });

      const after = await list({ include_changes: true });
      expect(after.transactions.map((row) => row.id)).toEqual(before.transactions.map((row) => row.id));
      expect(amounts(after).map(([, amount]) => amount)).toEqual(['55.00', '100.00', '1234.50', '7']);
      expect(after.transactions[2]).toMatchObject({
        base_amount: '1234.50',
        changes: [{ kind: 'new' }, { kind: 'revised', old_values: { amount: '1.00' }, new_values: { amount: '1234.50' } }],
      });
      expect(after.transactions.map((row) => row.changes?.length)).toEqual([1, 1, 2, 1]);
      expect(await call('ledger_status', {})).toMatchObject({
        sources: [{ last_error: null, transactions: { open: 4, needs_review: 3 } }],
      });

      const finalReport = await mock.report();
      expect(finalReport.verificationErrors).toEqual([]);
      expect(finalReport.ok).toBe(true);
    } finally {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      await line.close();
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 120_000);
```

- [ ] **Step 3: Run it**

Run: `pnpm run test:smoke && pnpm exec eslint tests/smoke/mock-line-smoke.test.ts && git diff --numstat tests/smoke/mock-line-smoke.test.ts`
Expected: every scenario passes, no lint output, 0 deleted lines.

- [ ] **Step 4: See it fail on broken code**

In `packages/bank-mcp/src/ledger/ledger-store.ts` line 1155 replace `if (before.state === 'checked') return;` with `if (before.state) return;`, so that no transaction is ever revised.

Run: `pnpm run build && pnpm exec vitest run tests/smoke/mock-line-smoke.test.ts -t 'walks the whole M1 flow'`
Expected: FAIL on the amounts after the repair, `'1.00'` in place of `'1234.50'`.

Restore: `git checkout -- packages/bank-mcp/src/ledger/ledger-store.ts && git diff --exit-code -- packages && pnpm run build`, then run the scenario again. Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add tests/smoke/mock-line-smoke.test.ts
git commit -m "test(smoke): walk the whole M1 ledger flow" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

### Task 2.1: Measurement, assumptions and documents

**Files:**
- Modify: `openspec/archived/design/expense-ledger/rfc-expense-ledger.md` (only the text under `## Amendments`)
- Modify: `docs/ARCHITECTURE.md` (Compare bullet, Tests section)
- Modify: `packages/server/docs/guide/overview.md`, `packages/bank-mcp/docs/guide/overview.md`

**Interfaces:**
- Consumes: the three tests, by file name.
- Produces: the measured numbers, which task 2.2 puts into the text for the pull request.

- [ ] **Step 1: Measure**

Save this script outside the repository, as `measure.cjs` in the session's scratch folder. Half of the messages are bank messages that one template reads; each run is a refresh in which LINE returns nothing new.

```js
const root = process.argv[2]; const sizes = process.argv.slice(3).map(Number);
const { createRequire } = require('module'); const r = createRequire(root + '/packages/server/package.json');
const { LedgerStore, LedgerRefresher, TemplateStore, RegexExecutor, createLineSourcePort } = r('@raidenyn/bank-mcp');
const { SqliteMessageCache } = r('@raidenyn/line-client-sqlite');
const fs = require('fs'), os = require('os'), path = require('path');
(async () => { for (const n of sizes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmp-'));
  const cache = new SqliteMessageCache({ dbPath: path.join(dir, 'line.db') });
  const store = new LedgerStore(path.join(dir, 'bank.db')); const templates = new TemplateStore(path.join(dir, 't')); const regex = new RegexExecutor();
  const start = Date.now() - n * 600000;
  cache.upsertMessages('u', 'c', Array.from({ length: n }, (_, i) => ({ id: 'm' + i, from: 'b', to: 'c', toType: 2, createdTime: String(start + i * 600000), contentType: 0, hasContent: false,
    text: i % 2 ? `PAY ${i}.50 THB at SHOP ${i} from card x1234, available balance 12,345.67 THB. Thank you for using our service.` : `Notice ${i}: your monthly statement is ready, please open the app to read it.` })));
  templates.upsert('c', { name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+) from', amount_sign: 'debit' });
  store.addSource('u', { provider: 'line', source_id: 'c', base_currency: 'THB', owner_timezone: 'Asia/Bangkok' }, {});
  const fresh = { getMessagesBetween: async () => ({ ok: true, value: { messages: [], coverage: 'complete', oldestReachedMs: null } }) };
  const ref = new LedgerRefresher({ store, templates, regex, rates: async () => null, openPort: () => createLineSourcePort({ ownerMid: 'u', cache, openClient: async () => fresh }) });
  const run = async () => { const t = performance.now(); await ref.refresh('u', store.listSources('u').sources); return performance.now() - t; };
  const first = await run(); const runs = []; for (let i = 0; i < 11; i++) runs.push(await run()); runs.sort((a, b) => a - b);
  console.log(JSON.stringify({ n, firstMs: Math.round(first), medianMs: +runs[5].toFixed(1), maxMs: +runs[10].toFixed(1) }));
  await ref.close(); await regex.close(); store.close(); cache.close(); fs.rmSync(dir, { recursive: true, force: true });
} })();
```

Run: `pnpm run build && node <scratch folder>/measure.cjs "$PWD" 1000 10000 50000; node -v; nproc`
Expected: three JSON lines within a minute. While planning, on Node 26.15.1: median 12.4, 109.6 and 646.5 ms, maximum 17.1, 142.7 and 704.7 ms, first read 522, 4,234 and 19,422 ms. Use the new numbers below: medians in whole milliseconds, `firstMs` in seconds with one decimal. If a median is more than twice the planned one, run once more with nothing else running; if it stays, report it.

- [ ] **Step 2: Replace `None.` under `## Amendments` of the RFC**

`<date>` is the day of the edit, `<a>`, `<b>`, `<c>` the medians, `<f1>`, `<f2>`, `<f3>` the first reads and `<node>` the Node version of step 1. The Open questions table stays as it is.

```markdown
- **<date>, clarification: the four assumptions M1 owns.** No decision and no contract changes. Task: [#144](https://github.com/raidenyn/line-mcp/issues/144).
  - **Compare cost:** measured. A refresh of one chat with nothing new takes a median of <a> ms with 1,000 cached messages, <b> ms with 10,000 and <c> ms with 50,000 (half of them read by one template, Node <node>, development container). It grows with the number of messages, and the server answers nothing else while it compares. The first read of the same chat, which runs the templates on every message, took <f1> s, <f2> s and <f3> s; a changed template reads all recorded messages again. The RFC sets no target.
  - **FX coverage:** checked. The provider has THB, USD, EUR, GBP, JPY, HUF, IDR, KRW and ISK. It does not have KWD, CLF, BHD and VND; a transaction in a currency it does not have is stored and listed as unvalued, unless the message states its amount in the base currency.
  - **Session error:** not observed. The owner approved a deferral on 2026-12-23 ("Defer both checks"). Due before the M4 release. Until then a session displaced by another device may be reported as `unavailable` instead of `session_expired`, because only HTTP 401 and a missing local sign-in are known to mean the latter.
  - **Hourly fetch:** not observed. Deferred with the same decision, and due before the M4 release.
```

- [ ] **Step 3: Change `docs/ARCHITECTURE.md`**

At the end of the bullet that starts `- **Compare** —` add:

```markdown
 Every refresh reads all cached messages of the chat, so its cost grows with them: about <a> ms for 1,000, <b> ms for 10,000 and <c> ms for 50,000 messages with nothing new, during which the event loop is blocked.
```

In the Tests section, at the end of the bullet `packages/**/*.test.ts`, add:

```markdown
 `packages/bank-mcp/src/contracts.test.ts` checks the four contracts of the expense ledger RFC (Source port, Tool envelope, Filter set, Ledger data model) in their complete M1 shape: a later milestone adds to its lists and removes nothing. `packages/server/src/ledger-rollback.test.ts` uses a data root as the M1 server does and then checks both databases against the definitions of v0.2.0 and the templates with that release's loader.
```

In the bullet `tests/smoke/*`, after `(a TCP gate resets the connections while LINE is down)`, insert:

```markdown
, the whole M1 flow on one data root (import, catch-up, outage, a range requested again, a template repaired by the two-call write)
```

- [ ] **Step 4: Correct the two guide overviews**

`packages/server/docs/guide/overview.md`:
- In the first paragraph replace `parsing bank transaction notifications` with `keeping an expense ledger of bank notifications`.
- In the bullet **Message cache** replace ``a local SQLite database (`data/cache/messages.db`)`` with `a local SQLite database under the server's data folder`.

`packages/bank-mcp/docs/guide/overview.md`: replace the first paragraph with:

```markdown
These tools keep an expense ledger of the bank notification messages in LINE chats. They read messages through the same LINE connection used by the messenger tools, parse them locally with regex templates you save per chat, and store each transaction once.
```

- [ ] **Step 5: Verify and commit**

Run the `Verify:` command of task 2.1 in `tasks.md`. Expected: every part exits 0.

```bash
git add openspec/archived/design/expense-ledger/rfc-expense-ledger.md docs/ARCHITECTURE.md packages/server/docs/guide/overview.md packages/bank-mcp/docs/guide/overview.md
git commit -m "docs: record the M1 ledger measurements and deferrals" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

### Task 2.2: Gate

**Files:**
- Modify: `openspec/changes/prove-m1-ledger-end-to-end/handoff.md`, `openspec/changes/prove-m1-ledger-end-to-end/tasks.md`

- [ ] **Step 1: Run the gate on the committed, clean checkout**

The ticks of the earlier tasks are still uncommitted, so commit them first: `git add openspec/changes/prove-m1-ledger-end-to-end && git commit -m "docs(openspec): tick the finished tasks" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"`.

Run: `git status --porcelain` (prints nothing), `./verify task-end` (timeout at least 320 s), then `pnpm run verify:all` (needs the Docker daemon; timeout 600 s).
Expected: both exit 0. The standalone suites are unchanged: `git diff --stat origin/main...HEAD -- tests packages` lists only the two new test files, the smoke file and the two overviews.

- [ ] **Step 2: Record in `handoff.md`** the commands with their results and the parts of the pull request text the task asks for:

- each acceptance criterion with its evidence, with the measured times (compare with nothing new, and first read), the chat sizes and the owner's deferral;
- the contracts changed: none; the areas changed: tests and documents;
- differences from the task: `pnpm` for `npm`, `ledger_fx_rates`, `request_range` takes no write keys, the branch name;
- effects on later tasks: M2 to M4 extend `contracts.test.ts`;
- proposed new task: observe Session error and Hourly fetch on a real account, before the M4 release;
- the change size.

- [ ] **Step 3: Commit**

```bash
git add openspec/changes/prove-m1-ledger-end-to-end
git commit -m "docs(openspec): record the gate of the M1 proof" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"
```

This commit moves the head. Run `./verify task-end` again on it, and on every later commit that is pushed, before the pull request is created or updated.
