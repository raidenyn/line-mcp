import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'net';
import { createMcpHost } from '@raidenyn/mcp-runtime';
import { LineAuthProvider, FileCredentialStore, publicEndpointConfig, type LinePrincipal } from '@raidenyn/line-mcp';
import { Client } from '@modelcontextprotocol/sdk/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Message } from '@raidenyn/line-client';
import Database from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';
import { buildComposedFixture, mkdtemp, type ComposedFixture } from './test-support';
import { buildRegistrations } from './registrations';
import { confirmWrite } from '../../../tests/support/confirm-write';

const AUTH_DATA_TEMPLATE = {
  accessToken: 'access', refreshToken: 'refresh', certificate: 'cert',
  wrappedNonce: 'nonce', kdfParameter1: 'k1', kdfParameter2: 'k2',
};

interface Body {
  settings?: { base_currency: string; timezone: string; revision: number };
  source?: Record<string, unknown>;
  sources?: Array<Record<string, unknown>>;
  error?: { code: string; message: string; action?: string; details?: Record<string, unknown> };
}

function body(result: CallToolResult): Body {
  return (result.structuredContent ?? {}) as Body;
}

async function callManage(client: Client, args: Record<string, unknown>): Promise<CallToolResult> {
  return client.callTool({ name: 'manage_accounts', arguments: args }) as Promise<CallToolResult>;
}

async function callStatus(client: Client): Promise<CallToolResult> {
  return client.callTool({ name: 'ledger_status', arguments: {} }) as Promise<CallToolResult>;
}

/**
 * Two principals on one data root, driven over a real MCP-over-HTTP roundtrip:
 * the owner-scoped ledger (not the trusted-tenant template store)
 * must answer another owner's source exactly like an unknown one and keep
 * every list, revision and idempotency key inside the calling account.
 */
describe('composed server — ledger owner isolation', () => {
  let fixture: ComposedFixture;
  let authStoreDir: string;
  let httpServer: ReturnType<import('express').Express['listen']>;
  let aliceClient: Client;
  let bobClient: Client;
  let aliceTransport: StreamableHTTPClientTransport;
  let bobTransport: StreamableHTTPClientTransport;

  const ALICE_CHAT = 'c-alice-chat';
  const BOB_CHAT = 'c-bob-chat';
  const SHARED_CHAT = 'c-shared-ledger-chat';

  beforeAll(async () => {
    authStoreDir = mkdtemp('server-ledger-isolation-auth-');
    fixture = buildComposedFixture(`${__dirname}/../docs/guide`);

    const credentialStore = new FileCredentialStore(authStoreDir);
    const authProvider = new LineAuthProvider({
      secret: 'test-secret',
      endpoints: publicEndpointConfig(0, ''),
      credentialStore,
      authStoreDir,
    });
    authProvider.seedTestToken('token-alice', { ...AUTH_DATA_TEMPLATE, mid: 'u-alice' });
    authProvider.seedTestToken('token-bob', { ...AUTH_DATA_TEMPLATE, mid: 'u-bob' });

    const host = createMcpHost<LinePrincipal>({
      name: 'test-ledger-isolation',
      version: '0.0.0',
      basePath: '',
      authProvider,
      registrations: buildRegistrations(fixture.deps),
    });

    httpServer = host.app.listen(0);
    await new Promise<void>((resolve) => httpServer.once('listening', resolve));
    const port = (httpServer.address() as AddressInfo).port;
    const url = new URL(`http://127.0.0.1:${port}/mcp`);

    aliceTransport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: 'Bearer token-alice' } } });
    aliceClient = new Client({ name: 'alice', version: '0.0.0' });
    await aliceClient.connect(aliceTransport);

    bobTransport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: 'Bearer token-bob' } } });
    bobClient = new Client({ name: 'bob', version: '0.0.0' });
    await bobClient.connect(bobTransport);

    const aliceSetup = await callManage(aliceClient, {
      action: 'add_source', provider: 'line', source_id: ALICE_CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    expect(aliceSetup.isError).toBeFalsy();
    const bobSetup = await callManage(bobClient, {
      action: 'add_source', provider: 'line', source_id: BOB_CHAT, base_currency: 'USD', owner_timezone: 'UTC',
    });
    expect(bobSetup.isError).toBeFalsy();
  });

  afterAll(async () => {
    await aliceTransport?.close().catch(() => {});
    await bobTransport?.close().catch(() => {});
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await fixture?.cleanup();
    fs.rmSync(authStoreDir, { recursive: true, force: true });
  });

  it('answers another owner\u2019s source as not_found and never lists it', async () => {
    const getOther = await callManage(bobClient, { action: 'get_source', provider: 'line', source_id: ALICE_CHAT });
    expect(getOther.isError).toBe(true);
    expect(body(getOther).error?.code).toBe('not_found');

    const updateOther = await callManage(bobClient, {
      action: 'update_source', provider: 'line', source_id: ALICE_CHAT, label: 'stolen',
    });
    expect(updateOther.isError).toBe(true);
    expect(body(updateOther).error?.code).toBe('not_found');

    const aliceSource = await callManage(aliceClient, { action: 'get_source', provider: 'line', source_id: ALICE_CHAT });
    expect(body(aliceSource).source).toMatchObject({ source_id: ALICE_CHAT, revision: 1, label: null });

    const bobList = await callManage(bobClient, { action: 'list_sources' });
    const bobStatus = await callStatus(bobClient);
    for (const result of [bobList, bobStatus]) {
      const ids = (body(result).sources ?? []).map((source) => source.source_id);
      expect(ids.length).toBeGreaterThan(0);
      expect(ids).toContain(BOB_CHAT);
      expect(ids).not.toContain(ALICE_CHAT);
    }
  });

  it('lets both owners register the same chat with their own labels', async () => {
    const aliceAdd = await callManage(aliceClient, {
      action: 'add_source', provider: 'line', source_id: SHARED_CHAT,
      base_currency: 'THB', owner_timezone: 'Asia/Bangkok', label: 'A',
    });
    expect(aliceAdd.isError).toBeFalsy();
    const bobAdd = await callManage(bobClient, {
      action: 'add_source', provider: 'line', source_id: SHARED_CHAT,
      base_currency: 'USD', owner_timezone: 'UTC', label: 'B',
    });
    expect(bobAdd.isError).toBeFalsy();

    const aliceGet = await callManage(aliceClient, { action: 'get_source', provider: 'line', source_id: SHARED_CHAT });
    expect(body(aliceGet).source?.label).toBe('A');
    const bobGet = await callManage(bobClient, { action: 'get_source', provider: 'line', source_id: SHARED_CHAT });
    expect(body(bobGet).source?.label).toBe('B');
  });

  it('ingests a shared chat into each owner\u2019s own transactions', async () => {
    fixture.templates.upsert(SHARED_CHAT, {
      name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)',
    });
    const payment = (id: string, createdAt: string): Message => ({
      id, from: 'bank', to: SHARED_CHAT, toType: 2, createdTime: String(Date.parse(createdAt)),
      contentType: 0, hasContent: false, text: 'PAY 10.00 THB',
    });
    // Both follow the chat; only Alice's account holds the second message.
    fixture.cache.upsertMessages('u-alice', SHARED_CHAT, [
      payment('s1', '2026-05-30T05:00:00Z'), payment('s2', '2026-05-31T05:00:00Z'),
    ]);
    fixture.cache.upsertMessages('u-bob', SHARED_CHAT, [payment('s1', '2026-05-30T05:00:00Z')]);

    const open = async (client: Client): Promise<unknown> =>
      body(await callStatus(client)).sources?.find((source) => source.source_id === SHARED_CHAT)?.transactions;
    expect(await open(aliceClient)).toMatchObject({ open: 2 });
    expect(await open(bobClient)).toMatchObject({ open: 1 });
    expect(await open(aliceClient)).toMatchObject({ open: 2 });

    const db = new Database(path.join(fixture.dataRoot, 'bank', 'bank.db'), { readonly: true });
    try {
      const rows = db.prepare('SELECT id, owner, seq FROM ledger_transactions ORDER BY owner, seq')
        .all() as Array<{ id: string; owner: string; seq: number }>;
      expect(rows.map(({ owner, seq }) => [owner, seq])).toEqual([['u-alice', 1], ['u-alice', 2], ['u-bob', 1]]);
      expect(new Set(rows.map((row) => row.id)).size).toBe(3);
    } finally {
      db.close();
    }
  });

  it('lists only the caller\u2019s transactions and answers another owner\u2019s source or transaction with not_found', async () => {
    interface ListBody { transactions: Array<{ id: string; source_id: string }>; error?: { code: string } }
    const list = async (client: Client, args: Record<string, unknown>): Promise<ListBody> =>
      (await client.callTool({ name: 'list_transactions', arguments: args })).structuredContent as unknown as ListBody;

    const alice = (await list(aliceClient, {})).transactions.map(({ id }) => id);
    const bob = (await list(bobClient, {})).transactions.map(({ id }) => id);
    expect([alice.length, bob.length]).toEqual([2, 1]);
    expect(alice).not.toContain(bob[0]);
    // A chat both follow gives each owner only their own rows.
    expect((await list(bobClient, { filter: { sources: [SHARED_CHAT] } })).transactions.map(({ id }) => id)).toEqual(bob);

    expect((await list(bobClient, { filter: { sources: [ALICE_CHAT] } })).error?.code).toBe('not_found');
    expect((await list(bobClient, { filter: { sources: [SHARED_CHAT, ALICE_CHAT] } })).error?.code).toBe('not_found');
    expect((await list(bobClient, { transaction_ids: [alice[0]] })).error?.code).toBe('not_found');
  });

  it('totals only the caller\u2019s transactions and answers another owner\u2019s source with not_found', async () => {
    interface FiguresBody { base_currency: string; total: { count: number }; groups: unknown[]; error?: { code: string } }
    const analyze = async (client: Client, source: string): Promise<FiguresBody> => (await client.callTool({
      name: 'analyze_transactions', arguments: { filter: { sources: [source] }, group_by: ['source'] },
    })).structuredContent as unknown as FiguresBody;
    for (const [client, base, label, count] of [[aliceClient, 'THB', 'A', 2], [bobClient, 'USD', 'B', 1]] as const) {
      expect(await analyze(client, SHARED_CHAT)).toMatchObject({
        base_currency: base, total: { count }, groups: [{ source: { source_id: SHARED_CHAT, label }, count }],
      });
    }
    expect((await analyze(bobClient, ALICE_CHAT)).error?.code).toBe('not_found');
  });

  it('filters by the caller\u2019s own categories and answers another owner\u2019s name with not_found', async () => {
    interface ListBody { transactions: Array<{ id: string; category: string | null }>; error?: { code: string; details?: unknown } }
    const list = async (client: Client, categories?: string[]): Promise<ListBody> => (await client.callTool({
      name: 'list_transactions', arguments: { filter: { sources: [SHARED_CHAT], ...(categories ? { categories } : {}) } },
    })).structuredContent as unknown as ListBody;
    const add = (client: Client, name: string) =>
      client.callTool({ name: 'manage_categories', arguments: { action: 'add_category', name } });
    for (const [client, name] of [[aliceClient, 'Groceries'], [aliceClient, 'Rent'], [bobClient, 'groceries']] as const) {
      expect((await add(client, name)).isError).toBeFalsy();
    }
    const [first, second] = (await list(aliceClient)).transactions.map(({ id }) => id);
    const [bobs] = (await list(bobClient)).transactions.map(({ id }) => id);

    const answer = async (client: Client, id: string): Promise<unknown> => (await client.callTool({
      name: 'classify_transactions', arguments: { answers: [{ transaction_id: id, category: 'Groceries' }] },
    })).structuredContent;
    expect(await answer(bobClient, first)).toMatchObject({ error: { code: 'not_found', details: { transaction_id: first } } });
    expect(await answer(aliceClient, first)).toMatchObject({ checked: 1, classification_revision: 2 });
    expect(await answer(bobClient, bobs)).toMatchObject({ checked: 1, classification_revision: 2 });

    const rows = async (client: Client, categories: string[]): Promise<unknown[]> =>
      (await list(client, categories)).transactions.map(({ id, category }) => [id, category]);
    expect(await rows(aliceClient, ['groceries'])).toEqual([[first, 'Groceries']]);
    expect(await rows(aliceClient, ['uncategorised'])).toEqual([[second, null]]);
    expect(await rows(aliceClient, ['Groceries', 'uncategorised'])).toEqual([[first, 'Groceries'], [second, null]]);
    expect(await rows(aliceClient, ['Rent'])).toEqual([]);
    expect(await rows(bobClient, ['Groceries'])).toEqual([[bobs, 'groceries']]);

    // Only Alice has "Rent"; nobody has "Travel".
    for (const name of ['Rent', 'Travel']) {
      expect((await list(bobClient, ['Groceries', name])).error)
        .toMatchObject({ code: 'not_found', details: { field: 'filter.categories', value: name } });
    }
  });

  it('treats the same idempotency key as a new write for the other owner', async () => {
    const aliceUpdate = await callManage(aliceClient, {
      action: 'update_source', provider: 'line', source_id: ALICE_CHAT, label: 'alice-renamed', idempotency_key: 'same-key',
    });
    expect(aliceUpdate.isError).toBeFalsy();

    const bobUpdate = await callManage(bobClient, {
      action: 'update_source', provider: 'line', source_id: BOB_CHAT, label: 'bob-renamed', idempotency_key: 'same-key',
    });
    expect(bobUpdate.isError).toBeFalsy();
    expect(body(bobUpdate).source?.label).toBe('bob-renamed');
  });

  it('applies a template write of one owner to the transactions of both', async () => {
    const chat = 'c-shared-templates';
    for (const [client, mid] of [[aliceClient, 'u-alice'], [bobClient, 'u-bob']] as const) {
      await callManage(client, { action: 'add_source', provider: 'line', source_id: chat });
      fixture.cache.upsertMessages(mid, chat, [{
        id: `m-${mid}`, from: 'bank', to: chat, toType: 2, createdTime: String(Date.parse('2026-06-01T03:00:00Z')),
        contentType: 0, hasContent: false, text: mid === 'u-alice' ? 'PAY 1 of 10 THB' : 'PAY 2 of 20 THB',
      }]);
    }
    const save = async (pattern: string): Promise<void> => {
      const saved = await confirmWrite(
        (args) => aliceClient.callTool({ name: 'manage_templates', arguments: args }) as Promise<CallToolResult>,
        { chatMid: chat, action: 'upsert', template: { name: 'pay', pattern } },
      );
      expect(saved.isError).toBeFalsy();
    };
    const amounts = async (client: Client): Promise<Array<{ id: string; amount: string }>> => {
      const listed = await client.callTool({
        name: 'list_transactions', arguments: { filter: { sources: [chat] } },
      }) as CallToolResult;
      return (listed.structuredContent as { transactions: Array<{ id: string; amount: string }> }).transactions
        .map(({ id, amount }) => ({ id, amount }));
    };

    await save('PAY (?<original_amount>\\S+) of \\S+ (?<original_currency>\\S+)');
    const [alice] = await amounts(aliceClient);
    const [bob] = await amounts(bobClient);
    expect([alice.amount, bob.amount]).toEqual(['1.00', '2.00']);

    await save('PAY \\S+ of (?<original_amount>\\S+) (?<original_currency>\\S+)');
    expect(await amounts(bobClient)).toEqual([{ id: bob.id, amount: '20.00' }]);
    expect(await amounts(aliceClient)).toEqual([{ id: alice.id, amount: '10.00' }]);
  });

  it('shows each owner the effect on their own messages only', async () => {
    const chat = 'c-effect';
    for (const [client, mid, text] of [[aliceClient, 'u-alice', 'EFFECT 1 of 10 THB'], [bobClient, 'u-bob', 'EFFECT 2 of 20 THB']] as const) {
      await callManage(client, { action: 'add_source', provider: 'line', source_id: chat });
      fixture.cache.upsertMessages(mid, chat, [{
        id: `e-${mid}`, from: 'bank', to: chat, toType: 2, createdTime: String(Date.parse('2026-06-01T03:00:00Z')),
        contentType: 0, hasContent: false, text,
      }]);
    }
    const args = {
      chatMid: chat, action: 'upsert',
      template: { name: 'effect', pattern: 'EFFECT (?<original_amount>\\S+) of \\S+ (?<original_currency>\\S+)' },
    };
    const effect = async (client: Client): Promise<string> => JSON.stringify(
      (await client.callTool({ name: 'manage_templates', arguments: args })).structuredContent,
    );
    const alice = await effect(aliceClient);
    const bob = await effect(bobClient);
    for (const [mine, theirs] of [[alice, 'EFFECT 2 of 20 THB'], [bob, 'EFFECT 1 of 10 THB']]) {
      expect((JSON.parse(mine) as { effect: { newly_read: { count: number } } }).effect.newly_read.count).toBe(1);
      expect(mine).not.toContain(theirs);
    }
    expect(alice).toContain('EFFECT 1 of 10 THB');
    expect(bob).toContain('EFFECT 2 of 20 THB');
  });

  it('keeps an owner\u2019s account without LINE to that owner', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type Answer = Record<string, any>;
    const manage = async (client: Client, args: Record<string, unknown>): Promise<Answer> =>
      (await callManage(client, args)).structuredContent as Answer;
    const wallet = { action: 'add_account', provider: 'standalone', name: 'Cash' };
    const added = await manage(aliceClient, wallet);
    const card = (await manage(aliceClient, {
      action: 'add_card', provider: 'standalone', account_id: added.account.id, name: 'Prepaid',
    })).card;
    const source = { provider: 'standalone', source_id: added.source.source_id };
    for (const args of [
      { action: 'get_source', ...source },
      { action: 'update_source', ...source, label: 'stolen' },
      { action: 'update_account', account_id: added.account.id, name: 'stolen' },
      { action: 'add_card', provider: 'standalone', account_id: added.account.id, name: 'stolen' },
      { action: 'update_card', card_id: card.id, name: 'stolen' },
    ]) {
      expect((await manage(bobClient, args)).error?.code).toBe('not_found');
    }
    expect((await manage(bobClient, { action: 'list_accounts' })).accounts).toEqual([]);
    expect((await manage(bobClient, { action: 'list_cards' })).cards).toEqual([]);
    expect((await manage(bobClient, wallet)).account).toMatchObject({ name: 'Cash' });
  });

  it('keeps an added payment and its key to its owner', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    type Answer = Record<string, any>;
    const call = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<Answer> =>
      (await client.callTool({ name, arguments: args })).structuredContent as Answer;
    const addToCash = async (client: Client, accountId?: string): Promise<Answer> => {
      const { accounts } = await call(client, 'manage_accounts', { action: 'list_accounts' });
      const own = (accounts as Answer[]).find(({ name }) => name === 'Cash')!.id as string;
      return call(client, 'add_transactions', {
        transactions: [{
          account_id: accountId ?? own, date: '2026-06-01', description: 'Lunch', direction: 'out', amount: '350.00', currency: 'THB',
        }],
        idempotency_key: accountId ? 'another-owners-account' : 'same-key-add',
      });
    };
    /** What Bob sees: his rows and his figures. */
    const seenByBob = async (): Promise<unknown> => [
      (await call(bobClient, 'list_transactions')).transactions, (await call(bobClient, 'analyze_transactions')).total,
    ];
    const before = await seenByBob();

    const alices = (await addToCash(aliceClient)).transactions[0];
    const { accounts } = await call(aliceClient, 'manage_accounts', { action: 'list_accounts' });
    const aliceCash = (accounts as Answer[]).find(({ name }) => name === 'Cash')!.id as string;
    expect((await addToCash(bobClient, aliceCash)).error?.code).toBe('not_found');
    const hide = {
      transaction_id: alices.id, expected_revision: alices.revision, operation: 'hide', reason: 'mine now', evidence: 'none',
    };
    expect((await call(bobClient, 'adjust_transactions', { adjustments: [hide], idempotency_key: 'hide-hers' })).error?.code).toBe('not_found');
    expect((await call(bobClient, 'list_transactions', { transaction_ids: [alices.id] })).error?.code).toBe('not_found');
    expect(await seenByBob()).toEqual(before);

    // The same key of the other owner is a new write of their own.
    const bobs = (await addToCash(bobClient)).transactions[0];
    expect(bobs.id).not.toBe(alices.id);
    expect((await call(aliceClient, 'list_transactions', { transaction_ids: [alices.id] })).transactions)
      .toMatchObject([{ id: alices.id, amount: '350.00', hidden: false }]);
  });

  it('keeps the statements of one owner from the other', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = async (client: Client, name: string, args: Record<string, unknown>): Promise<any> =>
      (await client.callTool({ name, arguments: args })).structuredContent;
    const statementOf = async (client: Client, currency: string): Promise<Record<string, unknown>> => {
      const { account } = await call(client, 'manage_accounts', { action: 'add_account', provider: 'standalone', name: 'Card' });
      return {
        account_id: account.id, statement_date: '2026-05-31', currency, page_count: 1, pages: [1],
        sections: [{ entries: [{ page: 1, posting_date: '2026-05-20', description: 'Shop', direction: 'debit', billed_amount: '1.00' }] }],
      };
    };
    const save = async (client: Client, statement: Record<string, unknown>, key = 'statement'): Promise<string> => {
      const { validation_token } = await call(client, 'reconcile_transactions', { action: 'preview', statement });
      const saved = await call(client, 'reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: key });
      return saved.statement_id as string;
    };

    const id = await save(aliceClient, await statementOf(aliceClient, 'THB'));
    const own = await statementOf(bobClient, 'USD');
    expect((await call(bobClient, 'reconcile_transactions', { action: 'list' })).statements).toEqual([]);
    for (const args of [
      { action: 'get' }, { action: 'compare' }, { action: 'delete' },
      { action: 'link', comparison_token: 't', links: [{ entry_id: 'e', transaction_id: 't' }], idempotency_key: 'foreign-link' },
      { action: 'unlink', comparison_token: 't', link_id: 'l', expected_revision: 1, reason: 'mine', idempotency_key: 'foreign-unlink' },
      { action: 'save', statement: own, expected_revision: 1, validation_token: 't', idempotency_key: 'foreign' },
    ]) {
      const theirs = await call(bobClient, 'reconcile_transactions', { ...args, statement_id: id });
      const nobodys = await call(bobClient, 'reconcile_transactions', { ...args, statement_id: '00000000-0000-4000-8000-000000000009' });
      expect(theirs.error.code).toBe('not_found');
      expect(theirs).toEqual(nobodys);
    }
    // A payment of Alice that would fit the entry of Bob's bill.
    const [{ id: account }] = (await call(aliceClient, 'manage_accounts', { action: 'list_accounts' })).accounts
      .filter((one: { name: string }) => one.name === 'Card');
    await call(aliceClient, 'add_transactions', {
      transactions: [{ account_id: account, date: '2026-05-20', description: 'Shop', direction: 'out', amount: '1.00', currency: 'THB' }],
      idempotency_key: 'payment',
    });
    const bobs = await save(bobClient, own);
    const compared = await call(bobClient, 'reconcile_transactions', { action: 'compare', statement_id: bobs });
    expect(compared.items.map((item: { result: string; transactions: unknown[] }) => [item.result, item.transactions]))
      .toEqual([['statement_only', []]]);
    expect((await call(bobClient, 'reconcile_transactions', { action: 'list' })).statements).toMatchObject([{ overlaps: [] }]);
    expect((await call(aliceClient, 'reconcile_transactions', { action: 'list' })).statements).toMatchObject([{ statement_id: id, overlaps: [] }]);

    // A complete bill of each, one month before; Alice links a payment to hers.
    const billOfApril = (of: Record<string, unknown>): Record<string, unknown> => ({
      account_id: of.account_id, statement_date: '2026-04-30', currency: of.currency, period_from: '2026-04-01', period_to: '2026-04-30',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '2.00',
      sections: [{
        opening_balance: '0.00', closing_balance: '2.00',
        entries: [{ page: 1, transaction_date: '2026-04-20', description: 'Cab', direction: 'debit', billed_amount: '2.00' }],
      }],
    });
    const [{ id: theirPayment }] = (await call(aliceClient, 'add_transactions', {
      transactions: [{ account_id: account, date: '2026-04-20', description: 'Cab', direction: 'out', amount: '2.00', currency: 'THB' }],
      idempotency_key: 'cab',
    })).transactions;
    const april = await save(aliceClient, billOfApril({ account_id: account, currency: 'THB' }), 'april');
    /** The token and the entry of a comparison of now. */
    const comparing = async (client: Client, statement: string): Promise<{ comparison_token: string; entry_id: string }> => {
      const answer = await call(client, 'reconcile_transactions', { action: 'compare', statement_id: statement });
      return { comparison_token: answer.comparison_token, entry_id: answer.items[0].entry.entry_id };
    };
    const mine = await comparing(aliceClient, april);
    const linking = (client: Client, statement: string, at: { comparison_token: string; entry_id: string }, transaction: string) =>
      call(client, 'reconcile_transactions', {
        action: 'link', statement_id: statement, comparison_token: at.comparison_token, idempotency_key: `link-${transaction}`,
        links: [{ entry_id: at.entry_id, transaction_id: transaction }],
      });
    const [{ link_id: linkId }] = (await linking(aliceClient, april, mine, theirPayment)).linked;

    const bobsApril = await save(bobClient, billOfApril(own), 'april');
    const his = await comparing(bobClient, bobsApril);
    const nobody = '00000000-0000-4000-8000-000000000009';
    for (const transaction of [theirPayment, nobody]) {
      expect((await linking(bobClient, bobsApril, his, transaction)).error)
        .toMatchObject({ code: 'not_found', details: { field: 'links[0].transaction_id' } });
    }
    for (const link of [linkId, nobody]) {
      const answer = await call(bobClient, 'reconcile_transactions', {
        action: 'unlink', statement_id: bobsApril, comparison_token: his.comparison_token, link_id: link, expected_revision: 1,
        reason: 'mine', idempotency_key: `unlink-${link}`,
      });
      expect(answer.error).toMatchObject({ code: 'not_found', details: { field: 'link_id' } });
    }
    expect((await call(aliceClient, 'list_transactions', { transaction_ids: [theirPayment] })).transactions[0].statement_links)
      .toMatchObject([{ link_id: linkId, statement_id: april }]);
  });

  it('keeps the replacement and the overlaps of a statement from the other owner', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = async (client: Client, args: Record<string, unknown>, name = 'reconcile_transactions'): Promise<any> =>
      (await client.callTool({ name, arguments: args })).structuredContent;
    const nobody = '00000000-0000-4000-8000-000000000009';
    const bill = (account: string, currency: string, from: string, to: string, description: string): Record<string, unknown> => ({
      account_id: account, statement_date: to, currency, period_from: from, period_to: to, period_basis: 'statement',
      page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '2.00',
      sections: [{
        opening_balance: '0.00', closing_balance: '2.00',
        entries: [{ page: 1, transaction_date: '2026-03-20', description, direction: 'debit', billed_amount: '2.00' }],
      }],
    });
    /** A linked bill with another one over some of its days and a corrected version beside it. */
    const prepare = async (client: Client, currency: string) => {
      const account = (await call(client, { action: 'add_account', provider: 'standalone', name: 'Replaced card' }, 'manage_accounts'))
        .account.id as string;
      const [{ id: payment }] = (await call(client, {
        transactions: [{ account_id: account, date: '2026-03-20', description: 'Cab', direction: 'out', amount: '2.00', currency }],
        idempotency_key: 'replaced-cab',
      }, 'add_transactions')).transactions;
      const save = async (statement: Record<string, unknown>, key: string): Promise<string> => {
        const { validation_token } = await call(client, { action: 'preview', statement });
        return (await call(client, { action: 'save', statement, validation_token, idempotency_key: key })).statement_id as string;
      };
      const id = await save(bill(account, currency, '2026-03-01', '2026-03-31', 'Cab'), 'replaced-first');
      const compared = await call(client, { action: 'compare', statement_id: id });
      const [{ link_id: linkId }] = (await call(client, {
        action: 'link', statement_id: id, comparison_token: compared.comparison_token, idempotency_key: 'replaced-link',
        links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: payment }],
      })).linked;
      const overlap = await save(bill(account, currency, '2026-03-15', '2026-04-15', 'Cab'), 'replaced-second');
      const corrected = bill(account, currency, '2026-03-01', '2026-03-31', 'Cab to the airport');
      const preview = await call(client, { action: 'preview', statement_id: id, statement: corrected });
      const stage = {
        action: 'stage', statement_id: id, statement: corrected, validation_token: preview.replacement.validation_token,
        expected_revision: preview.current_revision, idempotency_key: 'replaced-stage',
      };
      const staged = await call(client, stage);
      const review = await call(client, { action: 'activate', statement_id: id });
      const item = review.items.find((one: { link_id?: string }) => one.link_id !== undefined);
      return {
        id, overlap, linkId: linkId as string, stage, review,
        versionId: staged.staged.version_id as string, entryId: item.candidates[0].entry_id as string,
      };
    };
    const hers = await prepare(aliceClient, 'THB');
    const his = await prepare(bobClient, 'USD');
    /** What Alice reads of her bill. */
    const read = async (): Promise<unknown[]> => [
      await call(aliceClient, { action: 'get', statement_id: hers.id }),
      await call(aliceClient, { action: 'list' }),
      await call(aliceClient, { action: 'activate', statement_id: hers.id }),
    ];
    const before = await read();

    const confirmation = (statement: string, of: typeof his): Record<string, unknown> => ({
      action: 'activate', statement_id: statement, confirm_token: of.review.confirm_token, expected_revision: of.review.current_revision,
      reason: 'mine', idempotency_key: 'foreign-activate', decisions: [{ link_id: of.linkId, entry_id: of.entryId }],
      overlap_ids: [of.overlap],
    });
    const discard = (statement: string, version: string): Record<string, unknown> => ({
      action: 'discard', statement_id: statement, version_id: version, expected_revision: his.review.current_revision,
      idempotency_key: 'foreign-discard',
    });
    const comparison = await call(bobClient, { action: 'compare', statement_id: his.id });
    const confirm = (statement: string, overlap: string): Record<string, unknown> => ({
      action: 'confirm_overlap', statement_id: statement, comparison_token: comparison.comparison_token, overlap_ids: [overlap],
      reason: 'mine', idempotency_key: 'foreign-overlap',
    });
    /** Each call with an id of Alice and with one that nobody has. */
    const pairs: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ ...his.stage, statement_id: hers.id, idempotency_key: 'foreign-stage' },
        { ...his.stage, statement_id: nobody, idempotency_key: 'foreign-stage' }],
      [{ action: 'activate', statement_id: hers.id }, { action: 'activate', statement_id: nobody }],
      [confirmation(hers.id, his), confirmation(nobody, his)],
      [confirmation(his.id, { ...his, linkId: hers.linkId }), confirmation(his.id, { ...his, linkId: nobody })],
      [confirmation(his.id, { ...his, entryId: hers.entryId }), confirmation(his.id, { ...his, entryId: nobody })],
      [confirmation(his.id, { ...his, overlap: hers.overlap }), confirmation(his.id, { ...his, overlap: nobody })],
      [discard(hers.id, hers.versionId), discard(nobody, hers.versionId)],
      [discard(his.id, hers.versionId), discard(his.id, nobody)],
      [confirm(hers.id, his.overlap), confirm(nobody, his.overlap)],
      [confirm(his.id, hers.overlap), confirm(his.id, nobody)],
    ];
    for (const [theirs, nobodys] of pairs) {
      const answer = await call(bobClient, theirs);
      // A version on the caller's own bill answers as any other that is not the staged one.
      const code = theirs.action === 'discard' && theirs.statement_id === his.id ? 'conflict' : 'not_found';
      expect(answer.error.code, JSON.stringify([theirs, answer])).toBe(code);
      expect(answer).toEqual(await call(bobClient, nobodys));
    }

    expect(await read()).toEqual(before);
    const bobsReads = JSON.stringify([
      await call(bobClient, { action: 'list' }),
      await call(bobClient, { action: 'activate', statement_id: his.id }),
      await call(bobClient, { action: 'compare', statement_id: his.id }),
    ]);
    expect(bobsReads).toContain(his.overlap);
    for (const of of [hers.id, hers.overlap, hers.linkId, hers.versionId, hers.entryId]) expect(bobsReads).not.toContain(of);
  });

  it('keeps the added entries, pairs and late alerts of one owner from the other', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<any> =>
      (await client.callTool({ name, arguments: args }) as CallToolResult).structuredContent;
    const nobody = '00000000-0000-4000-8000-000000000009';
    fixture.templates.upsert(ALICE_CHAT, {
      name: 'late', amount_sign: 'debit',
      pattern: 'LATE <(?<account>\\S+)> (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+?) on (?<date>[0-9-]+)',
    });

    const accountOf = async (client: Client, args: Record<string, unknown>): Promise<string> =>
      (await call(client, 'manage_accounts', { action: 'add_account', ...args })).account.id as string;
    const hers = await accountOf(aliceClient, { provider: 'line', source_id: ALICE_CHAT, name: 'Isolated', identifier: 'x7777' });
    const his = await accountOf(bobClient, { provider: 'standalone', name: 'Isolated' });
    /** A saved bill of one purchase that the ledger lacks, with its comparison. */
    const billOf = async (client: Client, account: string, currency: string): Promise<{ id: string; token: string; entry: string }> => {
      const statement = {
        account_id: account, statement_date: '2026-03-31', currency, period_from: '2026-03-01', period_to: '2026-03-31',
        period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '9.00',
        sections: [{
          opening_balance: '0.00', closing_balance: '9.00',
          entries: [{ page: 1, transaction_date: '2026-03-10', description: 'Kite', direction: 'debit', billed_amount: '9.00' }],
        }],
      };
      const { validation_token } = await call(client, 'reconcile_transactions', { action: 'preview', statement });
      const { statement_id: id } = await call(client, 'reconcile_transactions', {
        action: 'save', statement, validation_token, idempotency_key: 'isolated-bill',
      });
      const compared = await call(client, 'reconcile_transactions', { action: 'compare', statement_id: id });
      return { id, token: compared.comparison_token, entry: compared.items[0].entry.entry_id };
    };
    const hersBill = await billOf(aliceClient, hers, 'THB');
    const hisBill = await billOf(bobClient, his, 'USD');
    const adding = (statement: string, entry: string, token: string): Record<string, unknown> =>
      ({ statement_id: statement, comparison_token: token, idempotency_key: `isolated-${statement}-${entry}`, entries: [{ entry_id: entry }] });
    for (const id of [hersBill.id, nobody]) {
      expect((await call(bobClient, 'add_transactions', adding(id, hersBill.entry, hersBill.token))).error.code).toBe('not_found');
    }
    for (const entry of [hersBill.entry, nobody]) {
      expect((await call(bobClient, 'add_transactions', adding(hisBill.id, entry, hisBill.token))).error.code).toBe('not_found');
    }

    const [bought] = (await call(aliceClient, 'add_transactions', adding(hersBill.id, hersBill.entry, hersBill.token))).transactions;
    const payment = (account: string, direction: string, amount: string, currency: string): Record<string, unknown> =>
      ({ account_id: account, date: '2026-03-12', description: 'Back', direction, amount, currency });
    const [back] = (await call(aliceClient, 'add_transactions', {
      transactions: [payment(hers, 'in', '9.00', 'THB')], idempotency_key: 'isolated-back',
    })).transactions;
    const [own] = (await call(bobClient, 'add_transactions', {
      transactions: [payment(his, 'out', '9.00', 'USD')], idempotency_key: 'isolated-own',
    })).transactions;
    const figures = async (): Promise<unknown> => (await call(bobClient, 'analyze_transactions')).total;
    const before = await figures();
    const adjusting = (key: string, entry: Record<string, unknown>): Record<string, unknown> =>
      ({ adjustments: [{ reason: 'r', evidence: 'e', ...entry }], idempotency_key: key });
    await call(aliceClient, 'adjust_transactions', adjusting('isolated-pair', {
      transaction_id: bought.id, expected_revision: bought.revision, operation: 'pair_refund',
      refund_id: back.id, refund_revision: back.revision,
    }));
    const pair = { transaction_id: bought.id, expected_revision: bought.revision + 1, operation: 'unpair_refund' };
    for (const [key, refund] of [['her-credit', back.id], ['nobody', nobody]]) {
      const answer = await call(bobClient, 'adjust_transactions', adjusting(key, {
        transaction_id: own.id, expected_revision: own.revision, operation: 'pair_refund', refund_id: refund, refund_revision: 1,
      }));
      expect(answer.error).toMatchObject({ code: 'not_found', details: { field: 'adjustments[0].refund_id' } });
    }
    expect((await call(bobClient, 'adjust_transactions', adjusting('her-pair', pair))).error.code).toBe('not_found');
    expect(await figures()).toEqual(before);

    fixture.cache.upsertMessages('u-alice', ALICE_CHAT, [{
      id: 'm-late', from: 'bank', to: ALICE_CHAT, toType: 2, createdTime: String(Date.UTC(2026, 2, 11, 5)),
      contentType: 0, hasContent: false, text: 'LATE <x7777> 9.00 THB at Kite on 2026-03-11',
    }]);
    const rows = (await call(aliceClient, 'list_transactions', { filter: { date_from: '2026-03-01', date_to: '2026-03-31' } })).transactions;
    expect(rows.find((one: { id: string }) => one.id === bought.id)).toMatchObject({
      refund_pair: { transaction_id: back.id }, possible_duplicates: [expect.any(String)],
    });
    const seen = (await call(bobClient, 'list_transactions')).transactions as Array<{ id: string; possible_duplicates: string[] }>;
    expect(seen.map((one) => one.id)).not.toContain(bought.id);
    expect(seen.flatMap((one) => one.possible_duplicates)).toEqual([]);
  });

  it('keeps the hiding and the acceptance of an alert to its owner', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = async (client: Client, name: string, args: Record<string, unknown> = {}): Promise<any> =>
      (await client.callTool({ name, arguments: args }) as CallToolResult).structuredContent;
    fixture.templates.upsert(ALICE_CHAT, {
      name: 'fee', amount_sign: 'debit', pattern: 'FEE (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>\\w+)',
    });
    fixture.cache.upsertMessages('u-alice', ALICE_CHAT, [{
      id: 'm-fee', from: 'bank', to: ALICE_CHAT, toType: 2, createdTime: String(Date.UTC(2026, 2, 12, 5)),
      contentType: 0, hasContent: false, text: 'FEE 7.00 THB at Toll',
    }]);
    const rows = (await call(aliceClient, 'list_transactions', { filter: { date_from: '2026-03-01', date_to: '2026-03-31' } })).transactions;
    const fee = rows.find((one: { merchant_code: string }) => one.merchant_code === 'Toll');
    const before = await call(bobClient, 'analyze_transactions');
    for (const operation of ['hide', 'restore', 'accept_evidence', 'correct']) {
      const more = operation === 'correct' ? { correction: { amount: '8.00' } } : {};
      const answer = await call(bobClient, 'adjust_transactions', {
        adjustments: [{ transaction_id: fee.id, expected_revision: fee.revision, operation, reason: 'r', evidence: 'e', ...more }],
        idempotency_key: `isolated-${operation}`,
      });
      expect(answer.error.code).toBe('not_found');
    }
    expect((await call(aliceClient, 'list_transactions', { transaction_ids: [fee.id] })).transactions)
      .toMatchObject([{ id: fee.id, hidden: false, revision: fee.revision }]);
    expect((await call(bobClient, 'analyze_transactions')).total).toEqual(before.total);
  });

  it('keeps the investigations of one owner from the other', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = async (client: Client, args: Record<string, unknown>, name = 'reconcile_transactions'): Promise<any> =>
      (await client.callTool({ name, arguments: args })).structuredContent;
    const why = { reason: 'Billed another amount.', evidence: 'The bill.' };
    /** A payment of 120.00 and a bill of 125.00 for it. */
    const prepare = async (client: Client, currency: string) => {
      const account = (await call(client, { action: 'add_account', provider: 'standalone', name: 'Investigated card' }, 'manage_accounts'))
        .account.id as string;
      const [{ id, revision }] = (await call(client, {
        transactions: [{ account_id: account, date: '2026-04-20', description: 'Hotel', direction: 'out', amount: '120.00', currency }],
        idempotency_key: 'investigated-hotel',
      }, 'add_transactions')).transactions;
      const statement = {
        account_id: account, statement_date: '2026-04-30', currency, period_from: '2026-04-01', period_to: '2026-04-30',
        period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '125.00',
        sections: [{
          opening_balance: '0.00', closing_balance: '125.00',
          entries: [{ page: 1, transaction_date: '2026-04-20', description: 'Hotel', direction: 'debit', billed_amount: '125.00' }],
        }],
      };
      const { validation_token } = await call(client, { action: 'preview', statement });
      const { statement_id } = await call(client, { action: 'save', statement, validation_token, idempotency_key: 'investigated-bill' });
      const compared = await call(client, { action: 'compare', statement_id });
      const entry_id = compared.items[0].entry.entry_id as string;
      return {
        id: id as string,
        investigate: {
          action: 'investigate', statement_id, comparison_token: compared.comparison_token, entry_id, transaction_id: id,
          expected_revision: revision, idempotency_key: 'foreign-investigate', ...why,
        },
        add: {
          statement_id, comparison_token: compared.comparison_token, idempotency_key: 'foreign-confirmed',
          entries: [{ entry_id, owner_confirmed: true, reason: 'mine' }],
        },
      };
    };
    const hers = await prepare(aliceClient, 'THB');
    const his = await prepare(bobClient, 'USD');
    const { investigation } = await call(aliceClient, { ...hers.investigate, idempotency_key: 'investigated' });
    const read = async (client: Client, id: string): Promise<unknown> =>
      (await call(client, { transaction_ids: [id], include_adjustment_history: true }, 'list_transactions')).transactions;
    const before = [await read(aliceClient, hers.id), await read(bobClient, his.id)];
    for (const [args, name] of [
      [hers.investigate, 'reconcile_transactions'],
      [{ ...his.investigate, transaction_id: hers.id }, 'reconcile_transactions'],
      [{
        action: 'resolve', investigation_id: investigation.investigation_id, expected_revision: investigation.revision,
        outcome: 'confirmed', idempotency_key: 'foreign-resolve', ...why,
      }, 'reconcile_transactions'],
      [hers.add, 'add_transactions'],
    ] as const) {
      expect((await call(bobClient, args, name)).error.code, JSON.stringify(args)).toBe('not_found');
    }
    expect([await read(aliceClient, hers.id), await read(bobClient, his.id)]).toEqual(before);
  });

  it('keeps the closings and deferrals of one owner from the other', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = async (client: Client, args: Record<string, unknown>, name = 'reconcile_transactions'): Promise<any> =>
      (await client.callTool({ name, arguments: args })).structuredContent;
    /** A statement of May and a payment that it does not have. */
    const prepare = async (client: Client, currency: string) => {
      const account = (await call(client, { action: 'add_account', provider: 'standalone', name: 'Closed card' }, 'manage_accounts'))
        .account.id as string;
      const [{ id, revision }] = (await call(client, {
        transactions: [{ account_id: account, date: '2026-05-20', description: 'Cab', direction: 'out', amount: '10.00', currency }],
        idempotency_key: 'closed-cab',
      }, 'add_transactions')).transactions;
      const statement = {
        account_id: account, statement_date: '2026-05-31', currency, period_from: '2026-05-01', period_to: '2026-05-31',
        period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '5.00',
        sections: [{
          opening_balance: '0.00', closing_balance: '5.00',
          entries: [{ page: 1, transaction_date: '2026-05-21', description: 'Fee', direction: 'debit', billed_amount: '5.00' }],
        }],
      };
      const { validation_token } = await call(client, { action: 'preview', statement });
      const { statement_id } = await call(client, { action: 'save', statement, validation_token, idempotency_key: 'closed-bill' });
      const compared = await call(client, { action: 'compare', statement_id });
      const moving = {
        statement_id: statement_id as string, comparison_token: compared.comparison_token as string, reason: 'r',
        transactions: [{ transaction_id: id as string, expected_revision: revision as number }],
      };
      return {
        id: id as string,
        close: {
          action: 'close', statement_id, comparison_token: compared.comparison_token, expected_revision: compared.statement.revision,
          idempotency_key: 'foreign-close',
        },
        defer: { ...moving, action: 'defer', to: 'next_bill', idempotency_key: 'foreign-defer' },
        undefer: { ...moving, action: 'undefer', idempotency_key: 'foreign-undefer' },
      };
    };
    const hers = await prepare(aliceClient, 'THB');
    const his = await prepare(bobClient, 'USD');
    const read = async (client: Client, id: string): Promise<unknown> => [
      (await call(client, { transaction_ids: [id], include_adjustment_history: true }, 'list_transactions')).transactions,
      (await call(client, { action: 'list' })).statements,
    ];
    const before = [await read(aliceClient, hers.id), await read(bobClient, his.id)];
    for (const args of [
      hers.close, hers.defer, hers.undefer,
      { ...his.defer, transactions: hers.defer.transactions }, { ...his.undefer, transactions: hers.undefer.transactions },
    ]) {
      expect((await call(bobClient, args)).error.code, JSON.stringify(args)).toBe('not_found');
    }
    expect([await read(aliceClient, hers.id), await read(bobClient, his.id)]).toEqual(before);
  });
});
