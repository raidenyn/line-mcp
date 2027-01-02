import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3';
import { Client } from '@modelcontextprotocol/sdk/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SqliteMessageCache } from '@raidenyn/line-client-sqlite';
import * as requestClientModule from './request-client';
import { createServer, type ComposedServer } from './server';
import { fakeCreateRequestClient, mkdtemp } from './test-support';

const OWNER = `u${'1'.repeat(32)}`;
const CHAT = `c${'2'.repeat(32)}`;
const MESSENGER_TOOLS = ['list_chats', 'get_messages', 'get_image', 'initiate_import', 'complete_import'];
const ROWS = [{ id: 3, name: 'Food', pattern: 'Cafe' }, { id: 7, name: 'Rent', pattern: 'Landlord' }];
const AUTH_DATA = {
  accessToken: 'access', refreshToken: 'refresh', certificate: 'cert',
  wrappedNonce: 'nonce', kdfParameter1: 'k1', kdfParameter2: 'k2', mid: OWNER,
};

/** Records each statement prepared or executed on `file` by any connection of this process. */
function recordSql(file: string): string[] {
  const seen: string[] = [];
  for (const method of ['prepare', 'exec'] as const) {
    const original = Database.prototype[method] as (this: Database.Database, sql: string) => unknown;
    vi.spyOn(Database.prototype, method).mockImplementation(function (this: Database.Database, sql: string) {
      if (path.resolve(this.name) === path.resolve(file)) seen.push(sql);
      return original.call(this, sql);
    } as never);
  }
  return seen;
}

// The cases build on each other: one server and one ledger, which starts the server only once.
describe.sequential('composed server — legacy categories table', () => {
  let dataRoot: string;
  let server: ComposedServer | undefined;
  let client: Client | undefined;
  let bankDbPath: string;
  let before: ReturnType<typeof snapshot>;
  let seen: string[];
  let listed: { transactions: Array<{ id: string }> };
  const called = new Set<string>();

  const snapshot = (): { sql: unknown; rows: unknown[] } => {
    const db = new Database(bankDbPath, { readonly: true });
    try {
      return {
        sql: db.prepare("SELECT sql FROM sqlite_master WHERE name = 'categories'").pluck().get(),
        rows: db.prepare('SELECT * FROM categories ORDER BY id').all(),
      };
    } finally {
      db.close();
    }
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    called.add(name);
    const result = await client!.callTool({ name, arguments: args });
    const text = (result.content as Array<{ text: string }>)[0].text;
    return { isError: result.isError === true, text };
  };
  const ok = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const { isError, text } = await call(name, args);
    expect(isError, `${name}: ${text}`).toBe(false);
    return text;
  };

  afterAll(async () => {
    await client?.close();
    await server?.stop();
    client = server = undefined;
    vi.restoreAllMocks();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });

  beforeAll(async () => {
    dataRoot = mkdtemp('server-legacy-categories-');
    fs.mkdirSync(path.join(dataRoot, 'cache'), { recursive: true });
    const legacy = new Database(path.join(dataRoot, 'cache', 'messages.db'));
    legacy.exec('CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, pattern TEXT NOT NULL)');
    for (const row of ROWS) legacy.prepare('INSERT INTO categories (id, name, pattern) VALUES (@id, @name, @pattern)').run(row);
    legacy.close();

    const options = { dataRoot, port: 0, testAuth: [{ token: 't', authData: AUTH_DATA }] };
    server = createServer(options);
    const { active } = await server.start();
    await server.stop();
    server = undefined;

    bankDbPath = active.bankDbPath;
    before = snapshot();
    expect(before.rows).toEqual(ROWS);

    const cache = new SqliteMessageCache({ dbPath: active.lineDbPath });
    cache.upsertMessages(OWNER, CHAT, [{
      id: 'm1', from: CHAT, to: CHAT, toType: 1, createdTime: String(Date.now() - 1000),
      contentType: 0, hasContent: false, text: 'SPENT 100.00 THB at Cafe',
    }]);
    cache.close();
    vi.spyOn(requestClientModule, 'createServerRequestClientFactory')
      .mockImplementation((deps) => fakeCreateRequestClient(deps.cache));
    seen = recordSql(active.bankDbPath);

    server = createServer(options);
    const { port } = await server.start();
    client = new Client({ name: 'legacy-categories-test', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer t' } },
    }));
  });

  it('answers from the categories of the ledger', async () => {
    await ok('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'UTC',
    });
    const write = {
      chatMid: CHAT, action: 'upsert',
      template: {
        name: 'spent', amount_sign: 'debit',
        pattern: 'SPENT (?<original_amount>[\\d.]+) (?<original_currency>THB) at (?<merchant>\\w+)',
      },
    };
    const { confirm_token } = JSON.parse(await ok('manage_templates', write));
    await ok('manage_templates', { ...write, confirm_token });
    expect(await ok('sample_messages', { chatMid: CHAT })).toContain('Cafe');
    await ok('ledger_status', {});
    listed = JSON.parse(await ok('list_transactions', { filter: { categories: ['uncategorised'] } }));
    expect(listed.transactions).toHaveLength(1);
    const unknown = await call('list_transactions', { filter: { categories: ['Food'] } });
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain('not_found');

    const categories = async (): Promise<string[]> =>
      (JSON.parse(await ok('manage_categories', { action: 'list_categories' })) as { categories: Array<{ name: string }> })
        .categories.map(({ name }) => name);
    expect(await categories()).toEqual(['internal transfer']);
    // The owner's own "Food" has nothing to do with the legacy one.
    await ok('manage_categories', { action: 'add_category', name: 'Food' });
    await ok('manage_categories', { action: 'rename_category', name: 'Food', new_name: 'Rent' });
    expect(await categories()).toEqual(['internal transfer', 'Rent']);
    await ok('manage_categories', { action: 'delete_category', name: 'Rent' });
  });

  it('files transactions with every other tool', async () => {
    await ok('manage_categories', { action: 'add_category', name: 'Rent' });
    const merchant = { name: 'Cafe', patterns: ['cafe*'], categories: ['Rent', 'internal transfer'] };
    await ok('manage_merchants', { action: 'add_merchant', ...merchant });
    await ok('manage_merchants', { action: 'update_merchant', name: 'Cafe', categories: ['internal transfer'] });
    expect(await ok('list_transactions', { filter: { merchants: ['Cafe'] } })).toContain('"state":"auto"');
    await ok('manage_merchants', { action: 'delete_merchant', name: 'Cafe' });
    await ok('manage_categories', { action: 'delete_category', name: 'Rent' });
    await ok('manage_categories', { action: 'add_tag', name: 'Trip' });
    await ok('classify_transactions', {
      answers: [{ transaction_id: listed.transactions[0].id, category: 'internal transfer' }],
      tags: [{ add: ['Trip'], filter: { categories: ['uncategorised'] } }],
    });
    expect(await ok('list_transactions', { filter: { tags: ['Trip'] } })).toContain('"tags":["Trip"]');
    expect(await ok('analyze_transactions', { group_by: ['category'] })).toContain('"reason":"internal_transfer"');

    const { account } = JSON.parse(await ok('manage_accounts', { action: 'add_account', provider: 'standalone', name: 'Cash' }));
    const payment = { account_id: account.id, date: '2026-06-01', description: 'Cafe', direction: 'out', amount: '1.00', currency: 'THB' };
    const [added] = JSON.parse(await ok('add_transactions', { transactions: [payment], idempotency_key: 'add' })).transactions;
    const hide = { transaction_id: added.id, expected_revision: added.revision, operation: 'hide', reason: 'a test', evidence: 'a test' };
    await ok('adjust_transactions', { adjustments: [hide], idempotency_key: 'hide' });
    await ok('reconcile_transactions', { action: 'list' });
    expect(await ok('ledger_health', {})).toContain('"line_sources":1');

    const bankTools = (await client!.listTools()).tools.map((t) => t.name).filter((n) => !MESSENGER_TOOLS.includes(n));
    expect([...called].sort()).toEqual(bankTools.sort());
  });

  it('keeps the legacy table and has never read it', async () => {
    await client!.close();
    client = undefined;
    await server!.stop();
    server = undefined;

    expect(seen.some((sql) => sql.includes('ledger_transactions'))).toBe(true);
    expect(seen.filter((sql) => /\bcategories\b/i.test(sql))).toEqual([]);

    // The recorder does see a read of the table.
    const { length } = seen;
    const probe = new Database(bankDbPath);
    probe.prepare('SELECT * FROM categories');
    probe.close();
    expect(seen.slice(length)).toEqual(['SELECT * FROM categories']);

    expect(snapshot()).toEqual(before);
  });
});
