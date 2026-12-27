import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { registerBankTools } from './index';
import { confirmWrite } from '../../../../tests/support/confirm-write';
import { LedgerRefresher } from '../ledger/refresh';
import { LedgerStore } from '../ledger/ledger-store';
import { FINISHED_SCHEMA } from '../ledger/schema-test-support';
import type { SourceMessage } from '../ledger/source-port';
import { PresetStore } from '../preset-store';
import { RegexExecutionError, RegexExecutor, type RegexExecutorPort } from '../regex-executor';
import { RAW_TEXT_MAX } from './raw-text';
import { TemplateStore } from '../template-store';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

const NOW = Date.parse('2026-06-05T16:00:00Z');
const CHAT = 'c-bank';
const ALICE = 'u-alice';
const BOB = 'u-bob';

const PAY = {
  name: 'pay',
  pattern: 'PAY (?<original_amount>[\\d.]+) (?<original_currency>[A-Z]{3}) (?<date>\\S+) (?<merchant>\\S+)',
  type: 'purchase',
};
const ANY = { ...PAY, name: 'any', pattern: '\\S+ (?<original_amount>[\\d.]+) (?<original_currency>[A-Z]{3}) (?<date>\\S+) (?<merchant>\\S+)' };

let root: string;
let owner: string;
let fetches: number;
let offline: boolean;
let store: LedgerStore;
let executor: RegexExecutor;
let regex: RegexExecutorPort;
let slow: number;
/** Patterns that always time out. */
let hung: Set<string>;
let templates: TemplateStore;
let server: McpServer;
let client: Client;
/** What the message source holds, per owner and chat. */
let messages: Record<string, SourceMessage[]>;

async function setup(): Promise<void> {
  const real = executor;
  regex = {
    validate: (...args) => real.validate(...args),
    test: (...args) => real.test(...args),
    exec: (pattern, flags, subject, context, captures) => {
      if (slow > 0 || hung.has(pattern)) {
        slow -= 1;
        return Promise.reject(new RegexExecutionError('timeout', context, pattern, 'slow'));
      }
      return real.exec(pattern, flags, subject, context, captures);
    },
  };
  const context = {
    get principal(): Principal { return { subject: owner, scopes: [] }; },
    request: {},
  } as unknown as RequestContext<Principal>;
  server = new McpServer({ name: 'test', version: '0.0.0' });
  registerBankTools(server, context, {
    createMessageReader: async () => ({ getMessages: async () => [], getMessagesInRange: async () => [] }),
    refresher: new LedgerRefresher({
      store,
      openPort: (who) => ({
        catchUp: async () => {
          fetches += 1;
          if (offline) return { ok: false, error: { code: 'unavailable', message: 'offline' } };
          return { ok: true, messages: [], caughtUpAt: NOW };
        },
        fetchRange: async () => ({ ok: true, messages: [], reachedStart: true }),
        read: (source) => messages[`${who} ${source.source_id}`] ?? [],
      }),
      templates,
      regex,
      rates: async () => null,
    }),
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

async function teardown(): Promise<void> {
  await client.close();
  await server.close();
}

// Starting its workers takes longer than most tests, and it keeps nothing between them.
beforeAll(() => { executor = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => executor.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'manage-templates-'));
  owner = ALICE;
  fetches = 0;
  offline = false;
  slow = 0;
  hung = new Set();
  messages = {};
  store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => NOW });
  templates = new TemplateStore(join(root, 'templates'));
  await setup();
  register(ALICE);
});

afterEach(async () => {
  await teardown();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

function register(who: string): void {
  store.addSource(who, {
    provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-05-01',
  }, {});
}

function hold(who: string, ...texts: string[]): void {
  const held = (messages[`${who} ${CHAT}`] ??= []);
  for (const text of texts) {
    held.push({ id: `${who}-${held.length}`, createdAtMs: NOW - 1_000_000 + held.length, text, imported: false });
  }
}

const pays = (count: number, amount = '12.50'): string[] =>
  Array.from({ length: count }, (_, i) => `PAY ${amount} THB 2026-06-01 shop${i}`);

const call = (args: Record<string, unknown>): Promise<CallToolResult> =>
  client.callTool({ name: 'manage_templates', arguments: { chatMid: CHAT, ...args } }) as Promise<CallToolResult>;

async function body(args: Record<string, unknown>): Promise<Body> {
  const result = await call(args);
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  return result.structuredContent as Body;
}

const upsert = (template: Record<string, unknown> = PAY, more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ action: 'upsert', template, ...more });

async function confirm(args: Record<string, unknown>): Promise<Body> {
  return (await confirmWrite(call, args)).structuredContent as Body;
}

async function transactions(): Promise<Body[]> {
  const result = await client.callTool({ name: 'list_transactions', arguments: {} }) as CallToolResult;
  return (result.structuredContent as Body).transactions;
}

const file = (): string | null => {
  const path = join(root, 'templates', `${CHAT}.json`);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
};

describe('manage_templates: overlaps', () => {
  it('refuses a template that competes with an active one until that is deactivated', async () => {
    hold(ALICE, ...pays(2));
    await confirm(upsert(PAY));
    const before = file();
    const first = await body(upsert(ANY));
    expect(first).toMatchObject({ status: 'not_saved', blocked_by: ['overlap'] });
    expect(first.effect.overlaps).toMatchObject({ messages: 2, pairs: 1 });
    expect(first.effect.overlaps.items[0]).toMatchObject({ template: 'any', other_template: 'pay', messages: 2 });
    const refused = await body(upsert(ANY, { confirm_token: first.confirm_token }));
    expect(refused.error).toMatchObject({ code: 'conflict', details: { reason: 'overlap' } });
    expect(JSON.stringify(refused)).not.toContain('PAY 12.50');
    expect(file()).toBe(before);
    await confirm({ action: 'deactivate', name: 'pay' });
    expect(await confirm(upsert(ANY))).toMatchObject({ status: 'saved' });
  });

  it('finds the overlap of a pattern with old group names', async () => {
    hold(ALICE, ...pays(1));
    await confirm(upsert(PAY));
    const old = { ...ANY, pattern: '\\S+ (?<amount>[\\d.]+) (?<currency>[A-Z]{3})' };
    const first = await body(upsert(old));
    expect(first.blocked_by).toEqual(['overlap']);
    expect((await body(upsert(old, { confirm_token: first.confirm_token }))).error.code).toBe('conflict');
    await confirm({ action: 'deactivate', name: 'pay' });
    const saved = await confirm(upsert(old));
    expect((await body({ action: 'list' })).revision).toBe(saved.revision);
  });

  it('blocks reactivating a competing template', async () => {
    hold(ALICE, ...pays(1));
    await confirm(upsert(ANY));
    await confirm({ action: 'deactivate', name: 'any' });
    await confirm(upsert(PAY));
    const first = await body({ action: 'reactivate', name: 'any' });
    expect(first.blocked_by).toEqual(['overlap']);
  });

  it('does not count a template that ends before the new one starts', async () => {
    hold(ALICE, ...pays(2));
    await confirm(upsert(PAY));
    const first = await body(upsert({ ...ANY, valid_from: '2027-01-01T00:00:00Z' }));
    expect(first.blocked_by).toEqual([]);
  });
});

describe('manage_templates: the effect', () => {
  it('shows newly read messages with text and values', async () => {
    hold(ALICE, ...pays(3));
    const { effect } = await body(upsert());
    expect(effect).toMatchObject({ source_registered: true, messages_checked: 3, base_currency: 'THB', last_error: null });
    expect(effect.newly_read.count).toBe(3);
    expect(effect.newly_read.examples.map((e: Body) => e.raw_text)).toEqual(pays(3).reverse());
    expect(effect.newly_read.examples[0].values)
      .toMatchObject({ amount: '12.50', currency: 'THB', date: '2026-06-01', merchant_code: 'shop2' });
  });

  it('shows changed transactions with old and new values and saves nothing', async () => {
    const captured = { ...PAY, pattern: 'PAY (?<original_amount>\\d+) of \\d+ (?<original_currency>[A-Z]{3})' };
    const second = { ...PAY, pattern: 'PAY \\d+ of (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})' };
    hold(ALICE, 'PAY 1 of 10 THB', 'PAY 1 of 10 THB x');
    await confirm(upsert(captured));
    const rows = await transactions();
    expect(rows.map((r) => r.amount)).toEqual(['1.00', '1.00']);
    const before = file();
    const { effect } = await body(upsert(second));
    expect(effect.changed_transactions.count).toBe(2);
    expect(effect.changed_transactions.items.map((i: Body) => [i.old_values.amount, i.new_values.amount]))
      .toEqual([['1.00', '10.00'], ['1.00', '10.00']]);
    expect(file()).toBe(before);
    expect((await transactions()).map((r) => r.amount)).toEqual(['1.00', '1.00']);
    await confirm(upsert(second));
    const after = await transactions();
    expect(after.map((r) => [r.id, r.amount])).toEqual(rows.map((r) => [r.id, '10.00']));
  });

  it('shows the transactions whose reversal mark the hint changes, and the next refresh sets it', async () => {
    hold(ALICE, ...pays(2));
    await confirm(upsert(PAY));
    const rows = await transactions();
    const [open, checked] = rows;
    await client.callTool({ name: 'classify_transactions', arguments: { answers: [{ transaction_id: checked.id, refunded: true }] } });
    const kept = (await transactions())[1];
    for (const [template, reversal] of [[{ ...PAY, reversal: true }, true], [PAY, false]] as const) {
      const before = file();
      const { effect } = await body(upsert(template));
      expect(effect.changed_transactions).toMatchObject({
        count: 1, items: [{ id: open.id, old_values: { reversal: !reversal }, new_values: { reversal } }],
      });
      expect(file()).toBe(before);
      expect((await transactions())[0].reversal).toBe(!reversal);
      await confirm(upsert(template));
      expect(await transactions()).toEqual([{ ...open, reversal, counts_in_totals: !reversal, revision: reversal ? 2 : 3 }, kept]);
    }
  });

  it('lists the hint of a template and refuses one that is no boolean', async () => {
    await confirm(upsert({ ...PAY, reversal: true }));
    expect((await body({ action: 'list' })).templates).toMatchObject([{ name: 'pay', reversal: true }]);
    const before = file();
    expect((await body(upsert({ ...PAY, reversal: 'yes' }))).error)
      .toMatchObject({ code: 'invalid_argument', details: { field: 'template.reversal' } });
    expect(file()).toBe(before);
    const tool = (await client.listTools()).tools.find(({ name }) => name === 'manage_templates')!;
    expect(tool.inputSchema.properties).toMatchObject({ template: { properties: { reversal: { type: 'boolean' } } } });
  });

  it('shows each owner only their own messages', async () => {
    register(BOB);
    hold(ALICE, 'PAY 1.00 THB 2026-06-01 alice-shop');
    hold(BOB, 'PAY 2.00 THB 2026-06-01 bob-shop', 'ZAP 2.00 THB 2026-06-01 bob-other');
    await confirm(upsert(PAY));
    const mine = await body(upsert(ANY));
    owner = BOB;
    const theirs = await body(upsert(ANY));
    owner = ALICE;
    const ids = (await transactions()).map((r) => r.id);
    expect(JSON.stringify(mine)).not.toContain('bob');
    expect(JSON.stringify(theirs)).not.toContain('alice');
    for (const id of ids) expect(JSON.stringify(theirs)).not.toContain(id);
    // Only Bob has a message of the other form: it is newly read for him alone.
    expect(mine.effect.newly_read.count).toBe(0);
    expect(theirs.effect.newly_read.count).toBe(1);
  });

  it('does not block an owner for an overlap in another owner’s messages', async () => {
    register(BOB);
    hold(ALICE, ...pays(1));
    hold(BOB, 'ZAP 2.00 THB 2026-06-01 bob');
    await confirm(upsert(PAY));
    expect((await body(upsert(ANY))).blocked_by).toEqual(['overlap']);
    owner = BOB;
    expect((await body(upsert(ANY))).blocked_by).toEqual([]);
  });

  it('shows what a changed alias changes', async () => {
    hold(ALICE, 'PAY 1.00 BHT 2026-06-01 shop');
    await confirm({ action: 'upsert_alias', alias: 'BHT', canonical: 'THB' });
    await confirm(upsert(PAY));
    const { effect } = await body({ action: 'upsert_alias', alias: 'BHT', canonical: 'USD' });
    expect(effect.overlaps).toBeUndefined();
    expect(effect.changed_transactions.items[0]).toMatchObject({
      old_values: { currency: 'THB' }, new_values: { currency: 'USD', base_amount: null },
    });
  });

  it('shows what a deleted first match changes', async () => {
    const amount = (name: string, pattern: string): Record<string, unknown> => ({ ...PAY, name, pattern });
    const first = amount('first', 'PAY (?<original_amount>\\d+) of \\d+ (?<original_currency>[A-Z]{3})');
    const later = amount('later', 'PAY \\d+ of (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
    templates.save(CHAT, { templates: [first, later] as never, currency_aliases: {} });
    hold(ALICE, 'PAY 1 of 10 THB');
    const { effect } = await body({ action: 'delete', name: 'first' });
    expect(effect.changed_transactions.items).toEqual([expect.objectContaining({
      old_values: expect.objectContaining({ amount: '1.00' }), new_values: expect.objectContaining({ amount: '10.00' }),
    })]);
  });

  describe('with checked transactions', () => {
    const amount = (group: string): Record<string, unknown> => ({ ...PAY, pattern: group });
    const FIRST = amount('PAY (?<original_amount>\\d+) of \\d+ (?<original_currency>[A-Z]{3})');
    const SECOND = amount('PAY \\d+ of (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})');
    const check = async (...ids: string[]): Promise<void> => {
      await client.callTool({ name: 'classify_transactions', arguments: { answers: ids.map((id) => ({ transaction_id: id, category: 'internal transfer' })) } });
    };
    /** Id, old and new amount of the proposals on the review list. */
    const proposals = async (): Promise<unknown[]> => (await transactions()).filter((row) => row.correction)
      .map((row) => [row.id, row.correction.old_values, row.correction.new_values]);

    it('shows open changes and proposed corrections with old and new values, and the write makes just these', async () => {
      hold(ALICE, 'PAY 1 of 10 THB', 'PAY 2 of 20 THB', 'PAY 3 of 3 THB', 'PAY 4 of 40 THB');
      await confirm(upsert(FIRST));
      const [open, second, same, fourth] = await transactions();
      await check(second.id, same.id, fourth.id);
      const before = await transactions();
      const first = await body(upsert(SECOND, { limit: 2 }));
      const page = first.effect.changed_transactions;
      expect(page).toMatchObject({
        count: 3, proposed_corrections: 2,
        items: [
          { id: open.id, kind: 'revised', old_values: { amount: '1.00' }, new_values: { amount: '10.00' } },
          { id: second.id, kind: 'correction_proposed', old_values: { amount: '2.00', state: 'checked' }, new_values: { amount: '20.00', state: 'checked' } },
        ],
      });
      const rest = (await body(upsert(SECOND, { limit: 2, cursor: page.next_cursor }))).effect.changed_transactions;
      expect(rest).toMatchObject({ count: 3, proposed_corrections: 2, items: [{ id: fourth.id, kind: 'correction_proposed' }], next_cursor: null });
      expect(await transactions()).toEqual(before);

      expect((await body(upsert(SECOND, { confirm_token: first.confirm_token }))).status).toBe('saved');
      const facts = ({ state: _state, reversal: _reversal, ...values }: Body): Body => values;
      expect(await proposals()).toEqual([page.items[1], rest.items[0]].map((item: Body) => [item.id, facts(item.old_values), facts(item.new_values)]));
      expect((await transactions())[0]).toMatchObject({ amount: '10.00', correction: null });
      // A write that leaves the reading as it is causes no proposal again.
      expect((await body(upsert({ ...SECOND, type: 'transfer' }))).effect.changed_transactions).toMatchObject({ count: 0, proposed_corrections: 0 });
    });

    it('never shows those of another owner, whose own refresh proposes them', async () => {
      register(BOB);
      hold(ALICE, 'PAY 1 of 10 THB');
      hold(BOB, 'PAY 2 of 20 THB');
      await confirm(upsert(FIRST));
      owner = BOB;
      const [bobs] = await transactions();
      await check(bobs.id);
      owner = ALICE;
      await check((await transactions())[0].id);
      const first = await body(upsert(SECOND));
      expect(first.effect.changed_transactions).toMatchObject({ count: 1, proposed_corrections: 1 });
      expect(JSON.stringify(first)).not.toContain(bobs.id);
      await body(upsert(SECOND, { confirm_token: first.confirm_token }));
      owner = BOB;
      expect(await proposals()).toEqual([[bobs.id, expect.objectContaining({ amount: '2.00' }), expect.objectContaining({ amount: '20.00' })]]);
    });

    it('refuses the confirmation after a new proposal or a decision', async () => {
      hold(ALICE, 'PAY 1 of 10 THB');
      await confirm(upsert(FIRST));
      const [{ id }] = await transactions();
      await check(id);
      const { db } = store as unknown as { db: import('better-sqlite3').Database };
      const propose = db.prepare(`
        INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date)
        VALUES ('k1', ?, ?, 1, 700, 'THB', 'out', '2026-06-01')
      `);
      for (const change of [
        () => propose.run(ALICE, id), () => db.prepare("UPDATE ledger_corrections SET decision = 'rejected', decided_at = 2").run(),
      ]) {
        const { confirm_token } = await body(upsert(SECOND));
        const before = file();
        change();
        expect((await body(upsert(SECOND, { confirm_token }))).error).toMatchObject({ code: 'conflict', details: { reason: 'effect_outdated' } });
        expect(file()).toBe(before);
      }
      expect((await confirm(upsert(SECOND))).status).toBe('saved');
    });

    it.each(['accept', 'reject'])('refuses the confirmation after the owner decided (%s) a proposal of a transaction it lists', async (decision) => {
      hold(ALICE, 'PAY 1 of 10 THB');
      await confirm(upsert(FIRST));
      await check((await transactions())[0].id);
      await confirm(upsert(SECOND));
      const [{ id, correction }] = await transactions();
      const turned = { ...SECOND, amount_sign: 'debit' };
      const { confirm_token, effect } = await body(upsert(turned));
      expect(effect.changed_transactions).toMatchObject({ proposed_corrections: 1, items: [{ id, new_values: { direction: 'out' } }] });
      const before = file();
      const decided = await client.callTool({ name: 'classify_transactions', arguments: { corrections: [{ correction_id: correction.id, decision }] } });
      expect(decided.isError).not.toBe(true);
      expect((await body(upsert(turned, { confirm_token }))).error).toMatchObject({ code: 'conflict', details: { reason: 'effect_outdated' } });
      expect(file()).toBe(before);
    });
  });

  it('counts transactions that no template would read any more', async () => {
    hold(ALICE, ...pays(2));
    await confirm(upsert(PAY));
    const { effect } = await body({ action: 'delete', name: 'pay' });
    expect(effect.no_longer_read).toBe(2);
    expect(effect.changed_transactions.count).toBe(0);
  });

  it('pages the changed transactions', async () => {
    const one = { ...PAY, pattern: 'PAY (?<original_amount>\\d+) of \\d+ (?<original_currency>[A-Z]{3})' };
    const ten = { ...PAY, pattern: 'PAY \\d+ of (?<original_amount>\\d+) (?<original_currency>[A-Z]{3})' };
    hold(ALICE, ...Array.from({ length: 55 }, (_, i) => `PAY 1 of ${i + 2} THB`));
    await confirm(upsert(one));
    const first = await body(upsert(ten));
    expect(first.effect.changed_transactions.items).toHaveLength(50);
    expect(first.effect.changed_transactions.count).toBe(55);
    const fetched = fetches;
    const cursor = first.effect.changed_transactions.next_cursor;
    const second = await body(upsert(ten, { cursor }));
    expect(second.confirm_token).toBeUndefined();
    expect(second.effect.changed_transactions.items).toHaveLength(5);
    expect(second.effect.changed_transactions.next_cursor).toBeNull();
    expect(Object.keys(second.effect)).toEqual(['changed_transactions']);
    expect(fetches).toBe(fetched);
    const ids = [...first.effect.changed_transactions.items, ...second.effect.changed_transactions.items].map((i: Body) => i.id);
    expect(new Set(ids).size).toBe(55);
    expect((await body(upsert(ten, { confirm_token: first.confirm_token }))).status).toBe('saved');
    expect((await body(upsert(one, { cursor }))).error).toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
  });
});

describe('manage_templates: confirmations', () => {
  const outdated = async (args: Record<string, unknown>, token: string): Promise<void> => {
    const before = file();
    const result = await body({ ...args, confirm_token: token });
    expect(result.error).toMatchObject({ code: 'conflict', details: { reason: 'effect_outdated' } });
    expect(file()).toBe(before);
  };

  it('refuses a confirmation after another write', async () => {
    const { confirm_token } = await body(upsert());
    await confirm(upsert(ANY));
    await outdated(upsert(), confirm_token);
  });

  it('refuses a confirmation after the template was deleted', async () => {
    await confirm(upsert());
    const { confirm_token } = await body({ action: 'deactivate', name: 'pay' });
    await confirm({ action: 'delete', name: 'pay' });
    await outdated({ action: 'deactivate', name: 'pay' }, confirm_token);
  });

  it('refuses a confirmation after a new recorded message', async () => {
    const { confirm_token } = await body(upsert());
    hold(ALICE, ...pays(1));
    await client.callTool({ name: 'list_transactions', arguments: {} });
    await outdated(upsert(), confirm_token);
  });

  it('refuses a confirmation with other arguments', async () => {
    const { confirm_token } = await body(upsert());
    await outdated(upsert(ANY), confirm_token);
  });

  it('refuses a stale expected_revision of a fresh effect', async () => {
    await confirm(upsert(PAY));
    const stale = (await body({ action: 'list' })).revision;
    await confirm(upsert({ ...PAY, name: 'other', valid_from: '2027-01-01T00:00:00Z' }));
    const current = (await body({ action: 'list' })).revision;
    const args = { action: 'delete', name: 'other' };
    const { confirm_token } = await body(args);
    const before = file();
    const refused = await body({ ...args, confirm_token, expected_revision: stale });
    expect(refused.error).toMatchObject({ code: 'conflict', details: { current_revision: current } });
    expect(file()).toBe(before);
    expect((await body({ ...args, confirm_token, expected_revision: current })).status).toBe('saved');
  });

  it('applies a repeated confirmation once', async () => {
    await confirm(upsert(PAY));
    const args = { action: 'delete', name: 'pay' };
    const { confirm_token } = await body(args);
    const keyed = { ...args, confirm_token, idempotency_key: 'k1' };
    const saved = await body(keyed);
    await confirm(upsert(ANY));
    const kept = file();
    expect(await body(keyed)).toEqual(saved);
    expect(file()).toBe(kept);
    const next = await body(upsert({ ...PAY, name: 'late', valid_from: '2027-01-01T00:00:00Z' }));
    const both = upsert({ ...PAY, name: 'late', valid_from: '2027-01-01T00:00:00Z' }, { confirm_token: next.confirm_token, idempotency_key: 'k2' });
    const [a, b] = await Promise.all([body(both), body(both)]);
    expect(a).toEqual(b);
    expect(a.status).toBe('saved');
  });

  it('refuses a key reused with other arguments', async () => {
    const { confirm_token } = await body(upsert());
    await body(upsert(PAY, { confirm_token, idempotency_key: 'k' }));
    const other = await body(upsert(ANY, { confirm_token, idempotency_key: 'k' }));
    expect(other.error).toMatchObject({ code: 'conflict', details: { reason: 'idempotency_key_reused' } });
  });

  it('accepts the limit of the first call', async () => {
    const { confirm_token } = await body(upsert(PAY, { limit: 10 }));
    const keyed = upsert(PAY, { confirm_token, idempotency_key: 'k' });
    const saved = await body({ ...keyed, limit: 10 });
    expect(saved.status).toBe('saved');
    expect(await body(keyed)).toEqual(saved);
  });

  it.each([
    ['upsert', upsert({ ...PAY, name: 'new', valid_from: '2027-01-01T00:00:00Z' })],
    ['deactivate', { action: 'deactivate', name: 'pay' }],
    ['reactivate', { action: 'reactivate', name: 'off' }],
    ['delete', { action: 'delete', name: 'pay' }],
    ['upsert_alias', { action: 'upsert_alias', alias: 'x', canonical: 'USD' }],
    ['delete_alias', { action: 'delete_alias', alias: 'b' }],
    ['apply_preset', { action: 'apply_preset', preset_name: 'bank' }],
  ])('saves nothing on the first call of %s', async (_name, args) => {
    writePreset();
    templates.save(CHAT, {
      templates: [
        PAY, { ...ANY, name: 'second', valid_from: '2027-01-01T00:00:00Z' }, { ...ANY, name: 'off', active: false },
      ] as never,
      currency_aliases: { b: 'THB' },
    });
    const before = file();
    const first = await body(args);
    expect(first).toMatchObject({ status: 'not_saved', confirm_token: expect.any(String) });
    expect(first.effect).toBeDefined();
    expect(file()).toBe(before);
    if (first.blocked_by.length === 0) {
      expect((await body({ ...args, confirm_token: first.confirm_token })).status).toBe('saved');
      expect(file()).not.toBe(before);
    }
  });
});

function writePreset(templatesOfPreset: unknown[] = [
  { ...PAY, name: 'p1', valid_from: '2027-01-01T00:00:00Z' }, { ...PAY, name: 'p2', valid_from: '2028-01-01T00:00:00Z' },
]): void {
  mkdirSync(join(root, 'presets'), { recursive: true });
  writeFileSync(join(root, 'presets', 'bank.json'), JSON.stringify({
    description: 'A bank', templates: templatesOfPreset, currency_aliases: { baht: 'THB' },
  }));
}

describe('manage_templates: errors, presets and lists', () => {
  it.each([
    ['no action', {}, 'action'],
    ['unknown action', { action: 'x' }, 'action'],
    ['bad chatMid', { action: 'list', chatMid: 'a/b' }, 'chatMid'],
    ['template without name', upsert({ pattern: 'a' }), 'template.name'],
    ['pattern that does not compile', upsert({ ...PAY, pattern: '([' }), 'template.pattern'],
    ['offset timezone', upsert({ ...PAY, timezone: '+09:00' }), 'template.timezone'],
    ['unused field', { action: 'list', name: 'pay' }, 'name'],
    ['limit 0', { action: 'list', limit: 0 }, 'limit'],
    ['idempotency key on the first call', upsert(PAY, { idempotency_key: 'k' }), 'idempotency_key'],
    ['expected revision on the first call', upsert(PAY, { expected_revision: 'r' }), 'expected_revision'],
    ['cursor with a token', upsert(PAY, { confirm_token: 't', cursor: 'c' }), 'cursor'],
  ])('answers invalid_argument for %s', async (_name, args, field) => {
    const result = await call(args);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
    expect((result.structuredContent as Body).error).toMatchObject({ code: 'invalid_argument', details: { field } });
  });

  it('answers not_found without a fetch', async () => {
    writePreset();
    for (const args of [
      { action: 'delete', name: 'x' }, { action: 'deactivate', name: 'x' }, { action: 'delete_alias', alias: 'x' },
    ]) {
      expect((await body(args)).error.code).toBe('not_found');
    }
    const preset = await body({ action: 'apply_preset', preset_name: 'x' });
    expect(preset.error).toMatchObject({ code: 'not_found', details: { available: ['bank'] } });
    expect(fetches).toBe(0);
  });

  it('applies a preset as one write', async () => {
    writePreset();
    hold(ALICE, ...pays(1));
    const first = await body({ action: 'apply_preset', preset_name: 'bank' });
    expect(first.status).toBe('not_saved');
    expect((await body({ action: 'apply_preset', preset_name: 'bank', confirm_token: first.confirm_token })).status).toBe('saved');
    expect(templates.load(CHAT).templates.map((t) => t.name)).toEqual(['p1', 'p2']);
    expect(templates.load(CHAT).currency_aliases).toEqual({ baht: 'THB' });
    writePreset([{ ...PAY, name: 'q1' }, { ...PAY, name: 'q2', pattern: '([' }]);
    const before = file();
    expect((await body({ action: 'apply_preset', preset_name: 'bank' })).error.code).toBe('invalid_argument');
    expect(file()).toBe(before);
  });

  it('refuses a template that times out on recorded messages', async () => {
    hold(ALICE, ...pays(6));
    const bad = { ...PAY, name: 'bad', pattern: `bad ${PAY.pattern}` };
    hung.add(bad.pattern);
    const first = await body(upsert(bad));
    expect(first.blocked_by).toEqual(['failing_template']);
    expect(first.effect.failing_templates).toEqual(['bad']);
    const refused = await body(upsert(bad, { confirm_token: first.confirm_token }));
    expect(refused.error).toMatchObject({ code: 'conflict', details: { reason: 'failing_template' } });
    expect(file()).toBeNull();
  });

  it('clears a passing failure when the effect is asked for again', async () => {
    hold(ALICE, ...pays(8));
    await client.callTool({ name: 'list_transactions', arguments: {} });
    slow = 5;
    expect((await body(upsert())).blocked_by).toEqual(['failing_template']);
    const again = await body(upsert());
    expect(again.blocked_by).toEqual([]);
    expect((await body(upsert(PAY, { confirm_token: again.confirm_token }))).status).toBe('saved');
  });

  it('returns the stored answer of a key although the preset is gone', async () => {
    writePreset();
    const args = { action: 'apply_preset', preset_name: 'bank' };
    const { confirm_token } = await body(args);
    const keyed = { ...args, confirm_token, idempotency_key: 'k' };
    const saved = await body(keyed);
    expect(saved.status).toBe('saved');
    rmSync(join(root, 'presets', 'bank.json'));
    expect(await body(keyed)).toEqual(saved);
  });

  it('returns the stored answer of a key although the pattern cannot be checked now', async () => {
    const { confirm_token } = await body(upsert());
    const keyed = upsert(PAY, { confirm_token, idempotency_key: 'k' });
    const saved = await body(keyed);
    vi.spyOn(regex, 'validate').mockRejectedValue(new RegexExecutionError('timeout', 't', 'p', 'slow'));
    expect(await body(keyed)).toEqual(saved);
  });

  it('answers not_found when the preset is gone between the effect and the confirmation', async () => {
    writePreset();
    const args = { action: 'apply_preset', preset_name: 'bank' };
    const { confirm_token } = await body(args);
    rmSync(join(root, 'presets', 'bank.json'));
    expect((await body({ ...args, confirm_token })).error.code).toBe('not_found');
  });

  it('lets one of two templates that time out be deactivated', async () => {
    const bad = (name: string): Record<string, unknown> => ({ ...PAY, name, pattern: `${name} ${PAY.pattern}` });
    templates.save(CHAT, { templates: [bad('one'), bad('two')] as never, currency_aliases: {} });
    hung.add(`one ${PAY.pattern}`);
    hung.add(`two ${PAY.pattern}`);
    hold(ALICE, ...pays(8));
    const first = await body({ action: 'deactivate', name: 'one' });
    expect(first.effect.failing_templates).toEqual(['two']);
    expect(first.blocked_by).toEqual([]);
    expect((await body({ action: 'deactivate', name: 'one', confirm_token: first.confirm_token })).status).toBe('saved');
  });

  it('shortens the text of a newly read example', async () => {
    hold(ALICE, `PAY 1.00 THB 2026-06-01 shop ${'x'.repeat(600)}`);
    const { effect } = await body(upsert());
    expect(effect.newly_read.examples[0].raw_text).toHaveLength(RAW_TEXT_MAX);
  });

  it('works without a ledger', async () => {
    owner = 'u-nobody';
    const first = await body(upsert());
    expect(first.effect).toMatchObject({
      source_registered: false, messages_checked: 0, base_currency: null, last_error: null, last_caught_up_at: null,
    });
    expect(first.next).toContain('add_source');
    expect((await body(upsert(PAY, { confirm_token: first.confirm_token }))).status).toBe('saved');
    owner = ALICE;
  });

  it('reports an outage', async () => {
    hold(ALICE, ...pays(1));
    await client.callTool({ name: 'list_transactions', arguments: {} });
    offline = true;
    const { effect } = await body(upsert());
    expect(effect.last_error).toMatchObject({ code: 'unavailable' });
    expect(effect.messages_checked).toBe(1);
  });

  it('pages the lists', async () => {
    writePreset();
    templates.save(CHAT, {
      templates: [PAY, { ...PAY, name: 'b' }, { ...PAY, name: 'c' }] as never,
      currency_aliases: { z: 'THB', a: 'USD' },
    });
    const first = await body({ action: 'list', limit: 2 });
    expect(first.templates.map((t: Body) => t.name)).toEqual(['pay', 'b']);
    const second = await body({ action: 'list', limit: 2, cursor: first.next_cursor });
    expect(second.templates.map((t: Body) => t.name)).toEqual(['c']);
    expect(second.next_cursor).toBeNull();
    const aliases = await body({ action: 'list_aliases', limit: 1 });
    expect(aliases.aliases).toEqual([{ alias: 'a', canonical: 'USD' }]);
    expect((await body({ action: 'list_aliases', limit: 1, cursor: aliases.next_cursor })).aliases)
      .toEqual([{ alias: 'z', canonical: 'THB' }]);
    expect((await body({ action: 'list_presets' })).presets)
      .toEqual([{ name: 'bank', description: 'A bank', template_count: 2, currency_alias_count: 1 }]);
    templates.save(CHAT, { templates: [], currency_aliases: {} });
    expect(await body({ action: 'list' })).toMatchObject({ templates: [], next_cursor: null });
  });

  it('tells the agent when to add and when to edit', async () => {
    const { next } = await body(upsert());
    expect(next).toContain('valid_from');
    expect(next).toContain('repair a mistake');
  });

  it('hides an unexpected error', async () => {
    vi.spyOn(templates, 'load').mockImplementation(() => { throw new Error('secret'); });
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const result = await body({ action: 'list' });
    expect(result.error.code).toBe('internal_error');
    expect(JSON.stringify(result)).not.toContain('secret');
    stderr.mockRestore();
  });
});
