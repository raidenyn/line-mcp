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

describe('a data root after this server, for a rollback to v0.2.0', () => {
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

  /** Takes the table, the indexes and the columns of step 26 out of a ledger. */
  const WITHOUT_STEP_26 = `
      DROP INDEX ledger_statement_deferrals_transaction;
      DROP INDEX ledger_statements_closed;
      DROP TABLE ledger_statement_deferrals;
      ALTER TABLE ledger_statements DROP COLUMN reopened_for;
      ALTER TABLE ledger_statements DROP COLUMN reopened_at;
      ALTER TABLE ledger_statements DROP COLUMN closed_as;
      ALTER TABLE ledger_statements DROP COLUMN closed_at;
      DELETE FROM ledger_schema_steps WHERE step = 26;
  `;
  /** Takes the tables and the column of step 25 out of a ledger. */
  const WITHOUT_STEP_25 = `${WITHOUT_STEP_26}
      DROP TABLE ledger_distinct_payments;
      DROP TABLE ledger_investigations;
      ALTER TABLE ledger_statement_matches DROP COLUMN added;
      DELETE FROM ledger_schema_steps WHERE step = 25;
  `;
  /** Takes the columns and the indexes of step 24 out of a ledger. */
  const WITHOUT_STEP_24 = `${WITHOUT_STEP_25}
      DROP INDEX ledger_transactions_corrected_day;
      DROP INDEX ledger_transactions_corrected_unvalued;
      DROP INDEX ledger_transactions_added_corrected;
      ALTER TABLE ledger_transactions DROP COLUMN corrected_at;
      ALTER TABLE ledger_transactions DROP COLUMN corrected_date;
      ALTER TABLE ledger_transactions DROP COLUMN corrected_rate;
      ALTER TABLE ledger_transactions DROP COLUMN corrected_base;
      ALTER TABLE ledger_transactions DROP COLUMN corrected_value_date;
      ALTER TABLE ledger_transactions DROP COLUMN corrected_currency;
      ALTER TABLE ledger_transactions DROP COLUMN corrected_amount;
      DELETE FROM ledger_schema_steps WHERE step = 24;
  `;
  /** Takes the columns and the table of step 23 out of a ledger. */
  const WITHOUT_STEP_23 = `${WITHOUT_STEP_24}
      ALTER TABLE ledger_decided_evidence DROP COLUMN accepted_record;
      ALTER TABLE ledger_decided_evidence DROP COLUMN accepted_identifier;
      ALTER TABLE ledger_decided_evidence DROP COLUMN accepted;
      DROP TABLE ledger_message_evidence;
      DELETE FROM ledger_schema_steps WHERE step = 23;
  `;
  /** Takes steps 14 to 26 out of a ledger, which gives the file that the release before this one left. */
  const removeSteps14To26 = (file: string): void => {
    const db = new Database(file);
    db.exec(`${WITHOUT_STEP_24}
      ALTER TABLE ledger_transactions DROP COLUMN adopted_currency;
      ALTER TABLE ledger_transactions DROP COLUMN adopted_amount;
      ALTER TABLE ledger_transactions DROP COLUMN settled_entry;
      ALTER TABLE ledger_transactions DROP COLUMN settled_amount;
      DROP TABLE ledger_statement_overlap_reviews;
      DROP INDEX ledger_transactions_added_shown;
      DROP TABLE ledger_refund_pairs;
      DROP INDEX ledger_transactions_added;
      DROP TABLE ledger_decided_evidence;
      DROP TABLE ledger_message_evidence;
      ALTER TABLE ledger_transactions DROP COLUMN purchase_at;
      ALTER TABLE ledger_transactions DROP COLUMN purchase_date;
      DROP TABLE ledger_statement_matches;
      ALTER TABLE ledger_sources DROP COLUMN unread_since;
      DROP TABLE ledger_statement_entries;
      DROP TABLE ledger_statement_sections;
      DROP TABLE ledger_statement_versions;
      DROP TABLE ledger_statements;
      DROP TABLE ledger_adjustments;
      ALTER TABLE ledger_transactions DROP COLUMN hidden;
      ALTER TABLE ledger_transactions DROP COLUMN revision;
      ALTER TABLE ledger_transactions DROP COLUMN direct_account;
      ALTER TABLE ledger_transactions DROP COLUMN origin;
      DELETE FROM ledger_schema_steps WHERE step IN (14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25);
    `);
    db.close();
  };
  /** Takes steps 20 to 25 out of a new ledger, which gives the file that the release before settlements left. */
  const removeSteps20To26 = (file: string): void => {
    const db = new Database(file);
    db.exec(`${WITHOUT_STEP_23}
      ALTER TABLE ledger_transactions DROP COLUMN adopted_currency;
      ALTER TABLE ledger_transactions DROP COLUMN adopted_amount;
      ALTER TABLE ledger_transactions DROP COLUMN settled_entry;
      ALTER TABLE ledger_transactions DROP COLUMN settled_amount;
      ALTER TABLE ledger_statement_matches DROP COLUMN settlement_reversed;
      ALTER TABLE ledger_adjustments DROP COLUMN order_basis;
      ALTER TABLE ledger_statement_versions DROP COLUMN discarded;
      DELETE FROM ledger_schema_steps WHERE step IN (20, 21, 22);
      UPDATE ledger_statement_matches SET replaced = json_remove(replaced, '$.settlement') WHERE replaced IS NOT NULL;
    `);
    db.close();
  };
  /** Takes steps 21 to 25 out of a new ledger, which gives the file that the release before adoptions left. */
  const removeSteps21To26 = (file: string): void => {
    const db = new Database(file);
    db.exec(`${WITHOUT_STEP_23}
      ALTER TABLE ledger_transactions DROP COLUMN adopted_currency;
      ALTER TABLE ledger_transactions DROP COLUMN adopted_amount;
      ALTER TABLE ledger_adjustments DROP COLUMN order_basis;
      ALTER TABLE ledger_statement_versions DROP COLUMN discarded;
      DELETE FROM ledger_schema_steps WHERE step IN (21, 22);
    `);
    db.close();
  };
  /** Takes steps 22 to 25 out of a new ledger, which gives the file that the release before newer bills left. */
  const removeSteps22To26 = (file: string): void => {
    const db = new Database(file);
    db.exec(`${WITHOUT_STEP_23}
      ALTER TABLE ledger_adjustments DROP COLUMN order_basis;
      ALTER TABLE ledger_statement_versions DROP COLUMN discarded;
      DELETE FROM ledger_schema_steps WHERE step = 22;
    `);
    db.close();
  };
  const oldRows = (file: string): unknown => read(file, (db) => ({
    steps: db.prepare('SELECT MAX(step) FROM ledger_schema_steps').pluck().get(),
    rows: db.prepare('SELECT id, amount FROM ledger_transactions ORDER BY seq').all(),
  }));

  it('copies a ledger of the last release before it upgrades it, and the copy goes back', async () => {
    let call: (name: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
    let paths: { lineDbPath: string; bankDbPath: string };
    const start = async (): Promise<void> => {
      server = createServer({ dataRoot, port: 0, testAuth: [{ token: 't', authData: AUTH_DATA }] });
      const { port, active } = await server.start();
      paths = active;
      const opened = client = new Client({ name: 'ledger-rollback-test', version: '0.0.0' });
      await opened.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { Authorization: 'Bearer t' } },
      }));
      call = async (name, args = {}) => {
        const result = await opened.callTool({ name, arguments: args });
        expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
        return result.structuredContent as Record<string, unknown>;
      };
    };
    const stop = async (): Promise<void> => {
      await client!.close();
      await server!.stop();
      client = server = undefined;
    };

    await start();
    const cache = new SqliteMessageCache({ dbPath: paths!.lineDbPath });
    cache.importMessages(OWNER, CHAT, parseExportFile(
      ['Chat history with Bank', '', 'Mon, 6/1/2026', '09:30\tBank\tSPENT 100.00 THB at Cafe'].join('\n'), CHAT, 'Asia/Bangkok',
    ));
    cache.close();
    await call!('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    await confirmWrite(
      async (args) => ({ structuredContent: await call('manage_templates', args) }),
      { chatMid: CHAT, action: 'upsert', template: TEMPLATE },
    );
    const { transactions } = await call!('list_transactions');
    expect(transactions).toMatchObject([{ amount: '100.00' }]);
    await stop();
    removeSteps14To26(paths!.bankDbPath);
    const old = oldRows(paths!.bankDbPath);
    expect(old).toMatchObject({ steps: 13, rows: [{ amount: 10000 }] });

    await start();
    const copy = `${paths!.bankDbPath}.before-step-14`;
    expect(fs.existsSync(copy)).toBe(true);
    expect((await call!('list_transactions')).transactions).toEqual(transactions);
    await stop();

    fs.rmSync(`${paths!.bankDbPath}-wal`, { force: true });
    fs.rmSync(`${paths!.bankDbPath}-shm`, { force: true });
    fs.renameSync(copy, paths!.bankDbPath);
    expect(oldRows(paths!.bankDbPath)).toEqual(old);
  });

  it('keeps every M2 decision while v0.2.0 uses the root in between', async () => {
    type Args = Record<string, unknown>;
    let call: (name: string, args?: Args) => Promise<Args>;
    let paths: { lineDbPath: string; bankDbPath: string };
    const start = async (): Promise<void> => {
      server = createServer({ dataRoot, port: 0, testAuth: [{ token: 't', authData: AUTH_DATA }] });
      const { port, active } = await server.start();
      paths = active;
      const opened = client = new Client({ name: 'ledger-rollback-test', version: '0.0.0' });
      await opened.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { Authorization: 'Bearer t' } },
      }));
      call = async (name, args = {}) => {
        const result = await opened.callTool({ name, arguments: args });
        expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
        return result.structuredContent as Args;
      };
    };
    const stop = async (): Promise<void> => {
      await client!.close();
      await server!.stop();
      client = server = undefined;
    };
    const save = (template: Args): Promise<unknown> => confirmWrite(
      async (args) => ({ structuredContent: await call('manage_templates', args) }), { chatMid: CHAT, action: 'upsert', template },
    );
    /** Everything the owner decided, as the tools show it. */
    const decisions = async (): Promise<unknown> => {
      const { transactions, summary } = await call('list_transactions', { include_summary: true, include_changes: true });
      return {
        transactions, summary,
        marked: (await call('list_transactions', { filter: { marked_duplicate: true } })).transactions,
        categories: (await call('manage_categories', { action: 'list_categories' })).categories,
        tags: (await call('manage_categories', { action: 'list_tags' })).tags,
        merchants: (await call('manage_merchants', { action: 'list_merchants' })).merchants,
        corrections: read(paths.bankDbPath, (db) => db.prepare('SELECT * FROM ledger_corrections ORDER BY id').all()),
        trace: read(paths.bankDbPath, (db) => db.prepare('SELECT * FROM ledger_classification_trace ORDER BY id').all()),
      };
    };

    await start();
    const cache = new SqliteMessageCache({ dbPath: paths!.lineDbPath });
    const day = ['SPENT 911.00 THB at Cafe', 'SPENT 911.00 THB at Kiosk', 'SPENT 30.00 THB at Shop', 'CANCELLED 30.00 THB at Shop', 'SPENT 9.00 THB at Later'];
    cache.importMessages(OWNER, CHAT, parseExportFile(
      ['Chat history with Bank', '', 'Mon, 6/1/2026', ...day.map((text, index) => `09:3${index}\tBank\t${text}`)].join('\n'), CHAT, 'Asia/Bangkok',
    ));
    cache.close();
    await save(TEMPLATE);
    const hinted = { ...TEMPLATE, name: 'cancelled', pattern: TEMPLATE.pattern.replace('SPENT', 'CANCELLED'), amount_sign: 'credit', reversal: true };
    await save(hinted);
    await call!('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-01-01',
    });
    await call!('manage_categories', { action: 'add_category', name: 'Food' });
    await call!('manage_categories', { action: 'add_tag', name: 'Trip' });
    await call!('manage_merchants', { action: 'add_merchant', name: 'Cafe', patterns: ['cafe'], categories: ['Food'] });
    const page = await call!('list_transactions', { filter: { needs_review: true } });
    const [cafe, kiosk, shop, cancelled] = (page.transactions as Array<{ id: string }>).map(({ id }) => id);
    await call!('classify_transactions', {
      acknowledge: [page.ack_token],
      answers: [{ transaction_id: shop, refunded: true }, { transaction_id: cancelled }],
      duplicates: [{ transaction_id: kiosk, duplicate_of: cafe }],
      tags: [{ add: ['Trip'], transaction_ids: [cafe] }],
      comments: [{ transaction_id: cafe, text: 'обед с Никой' }, { transaction_id: kiosk, text: 'тот же обед' }],
    });
    // An edited template reads other amounts from both checked purchases; the owner accepts one and rejects the other.
    const edited = { ...TEMPLATE, pattern: TEMPLATE.pattern.replace('SPENT ', 'SPENT \\d') };
    await save(edited);
    const proposed = (await call!('list_transactions', { filter: { needs_review: true } })).transactions as Array<{ id: string; correction: { id: string } | null }>;
    const proposal = (id: string): string => proposed.find((row) => row.id === id)!.correction!.id;
    await call!('classify_transactions', {
      corrections: [{ correction_id: proposal(cafe), decision: 'accept' }, { correction_id: proposal(shop), decision: 'reject' }],
    });
    const before = await decisions();
    expect(before).toMatchObject({
      transactions: [
        { id: cafe, state: 'checked', amount: '11.00', correction: null, category: 'Food', merchant: 'Cafe', tags: ['Trip'], comment: 'обед с Никой' }, { id: shop, state: 'checked', amount: '30.00', correction: null, refunded: true },
        { id: cancelled, state: 'checked', reversal: true }, { merchant_code: 'Later', state: 'unidentified' },
      ],
      marked: [{ id: kiosk, duplicate_of: cafe, comment: 'тот же обед' }],
    });
    await stop();

    // What v0.2.0 finds, and what it writes: a category and a template.
    expect(schemaOf(paths!.lineDbPath)).toEqual(V0_2_0.cache);
    expect(schemaOf(paths!.bankDbPath)).toEqual(V0_2_0.bank);
    const directory = path.join(dataRoot, 'templates');
    expect(previous.filterByTime(previous.loadTemplates(CHAT, directory).templates, Date.now())).toEqual([edited, hinted]);
    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'OTHER' }, directory);
    const old = new Database(paths!.bankDbPath);
    old.prepare('INSERT INTO categories (name, pattern) VALUES (?, ?)').run('Rent', 'Landlord');
    old.close();

    await start();
    expect(await decisions()).toEqual(before);
    expect((await call!('manage_templates', { chatMid: CHAT, action: 'list' })).templates).toMatchObject([
      { name: 'spent' }, { name: 'cancelled', reversal: true }, { name: 'other' },
    ]);
    expect(read(paths!.bankDbPath, (db) => db.prepare('SELECT name FROM categories').pluck().all())).toEqual(['Rent']);
  });

  it('shows a staged version, a confirmed overlap and a reference with the guard off, and changes none', async () => {
    type Args = Record<string, unknown>;
    type Answer = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    let call: (args: Args, name?: string) => Promise<Answer>;
    const start = async (bankReconciliationWrites: boolean): Promise<void> => {
      await client?.close();
      await server?.stop();
      server = createServer({ dataRoot, port: 0, testAuth: [{ token: 't', authData: AUTH_DATA }], bankReconciliationWrites });
      const { port } = await server.start();
      const opened = client = new Client({ name: 'ledger-rollback-test', version: '0.0.0' });
      await opened.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { Authorization: 'Bearer t' } },
      }));
      call = async (args, name = 'reconcile_transactions') =>
        (await opened.callTool({ name, arguments: args })).structuredContent as Answer;
    };

    await start(true);
    const { account } = await call!({
      action: 'add_account', provider: 'standalone', name: 'Card', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    }, 'manage_accounts');
    const [{ id: payment }] = (await call!({
      transactions: [{ account_id: account.id, date: '2026-03-20', description: 'Cab', direction: 'out', amount: '2.00', currency: 'THB' }],
      idempotency_key: 'cab',
    }, 'add_transactions')).transactions;
    const cab = { page: 1, transaction_date: '2026-03-20', description: 'Cab', direction: 'debit', billed_amount: '2.00' };
    const bill = (from: string, to: string, entries: Args[], closing = '2.00'): Args => ({
      account_id: account.id, statement_date: to, currency: 'THB', period_from: from, period_to: to, period_basis: 'statement',
      page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: closing,
      sections: [{ opening_balance: '0.00', closing_balance: closing, entries }],
    });
    const save = async (statement: Args, key: string): Promise<string> => {
      const { validation_token } = await call({ action: 'preview', statement });
      return (await call({ action: 'save', statement, validation_token, idempotency_key: key })).statement_id as string;
    };
    const first = await save(bill('2026-03-01', '2026-03-31', [cab]), 'first');
    const second = await save(bill('2026-03-15', '2026-04-15', [
      { ...cab, informational: true }, { ...cab, transaction_date: '2026-04-02', description: 'Tram', billed_amount: '1.00' },
    ], '1.00'), 'second');
    const compare = (statement_id: string): Promise<Answer> => call({ action: 'compare', statement_id });
    const confirm = {
      action: 'confirm_overlap', statement_id: second, comparison_token: (await compare(second)).comparison_token,
      overlap_ids: [first], reason: 'Two bills', idempotency_key: 'overlap',
    };
    expect(await call!(confirm)).toMatchObject({ confirmed: [first] });
    const link = async (statement_id: string, key: string): Promise<Answer> => {
      const compared = await compare(statement_id);
      return call({
        action: 'link', statement_id, comparison_token: compared.comparison_token, idempotency_key: key,
        links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: payment, owner_confirmed: true, reason: 'the same' }],
      });
    };
    expect((await link(first, 'link')).linked).toHaveLength(1);
    await link(second, 'reference');
    expect((await compare(second)).items[0].reasons).toEqual(['informational', 'referenced']);
    const corrected = bill('2026-03-01', '2026-03-31', [{ ...cab, description: 'Cab to the airport' }]);
    const preview = { action: 'preview', statement_id: first, statement: corrected };
    const checked = await call!(preview);
    const stage = {
      action: 'stage', statement_id: first, statement: corrected, validation_token: checked.replacement.validation_token,
      expected_revision: checked.current_revision, idempotency_key: 'stage',
    };
    const { staged } = await call!(stage);
    const review = await call!({ action: 'activate', statement_id: first });
    // The times of the fetch move with the clock.
    const reviewed = async (): Promise<unknown> => ({ ...await call({ action: 'activate', statement_id: first }), sources: undefined });
    const reads = async (): Promise<unknown[]> => [
      await reviewed(), await call(preview), await compare(first), await compare(second), await call({ action: 'list' }),
      await call({ action: 'get', statement_id: first }),
    ];
    const before = await reads();
    expect(before[5]).toMatchObject({ statement: { staged: { version_id: staged.version_id } } });
    expect(before[4]).toMatchObject({ statements: expect.arrayContaining([expect.objectContaining({
      overlaps: [expect.objectContaining({ reviewed: true })],
    })]) });

    await start(false);
    for (const args of [
      { ...stage, idempotency_key: 'stage-off' },
      {
        action: 'discard', statement_id: first, version_id: staged.version_id, expected_revision: review.current_revision,
        idempotency_key: 'discard-off',
      },
      { ...confirm, idempotency_key: 'overlap-off' },
      {
        action: 'activate', statement_id: first, confirm_token: review.confirm_token, expected_revision: review.current_revision,
        reason: 'mine', idempotency_key: 'activate-off',
      },
    ]) {
      expect((await call!(args)).error, JSON.stringify(args)).toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    }
    expect(await reads()).toEqual(before);
  });

  type Answer = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  type Call = (name: string, args?: Record<string, unknown>) => Promise<Answer>;

  /** The rate service answers 34.85; every other request goes where it went. */
  const fixedRates = (): void => {
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => (
      String(input).startsWith('https://api.frankfurter.dev/') ? Response.json({ rates: { THB: 34.85 } }) : real(input, init)
    ));
  };

  /** Starts the server over the data root, after a stop of the one that runs. */
  async function restart(bankReconciliationWrites = true): Promise<{ call: Call; bankDbPath: string; lineDbPath: string }> {
    await client?.close();
    await server?.stop();
    server = createServer({ dataRoot, port: 0, testAuth: [{ token: 't', authData: AUTH_DATA }], bankReconciliationWrites });
    const { port, active } = await server.start();
    const opened = client = new Client({ name: 'ledger-rollback-test', version: '0.0.0' });
    await opened.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer t' } },
    }));
    const call: Call = async (name, args = {}) => (await opened.callTool({ name, arguments: args })).structuredContent as Answer;
    return { call, bankDbPath: active.bankDbPath, lineDbPath: active.lineDbPath };
  }

  async function stopServer(): Promise<void> {
    await client!.close();
    await server!.stop();
    client = server = undefined;
  }

  /** A purchase of 100.00 USD, or of another amount, linked to an entry of 100.00 USD billed at 3495.00 THB; their ids. */
  async function linkedForeignPurchase(call: Call, amount = '100.00', currency = 'USD'): Promise<{ id: string; linkId: string }> {
    const { account } = await call('manage_accounts', {
      action: 'add_account', provider: 'standalone', name: 'Card', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    const [{ id }] = (await call('add_transactions', {
      transactions: [{ account_id: account.id, date: '2026-03-20', description: 'Cab', direction: 'out', amount, currency }],
      idempotency_key: 'cab',
    })).transactions;
    const entry = {
      page: 1, transaction_date: '2026-03-20', description: 'Cab', direction: 'debit', billed_amount: '3495.00',
      original_amount: '100.00', original_currency: 'USD',
    };
    const statement = {
      account_id: account.id, statement_date: '2026-03-31', currency: 'THB', period_from: '2026-03-01', period_to: '2026-03-31',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '3495.00',
      sections: [{ opening_balance: '0.00', closing_balance: '3495.00', entries: [entry] }],
    };
    const { validation_token } = await call('reconcile_transactions', { action: 'preview', statement });
    const { statement_id } = await call('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: 'bill' });
    const compared = await call('reconcile_transactions', { action: 'compare', statement_id });
    const { linked } = await call('reconcile_transactions', {
      action: 'link', statement_id, comparison_token: compared.comparison_token, idempotency_key: 'link',
      links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: id, owner_confirmed: true, reason: 'the same' }],
    });
    return { id, linkId: linked[0].link_id as string };
  }

  /** The linked purchase with its history, and the totals. */
  const shown = async (call: Call, id: string): Promise<Answer> => ({
    row: (await call('list_transactions', { transaction_ids: [id], include_adjustment_history: true })).transactions[0],
    summary: (await call('list_transactions', { include_summary: true })).summary,
  });

  const adjust = async (call: Call, id: string, operation: string, key: string, more: Answer = {}): Promise<Answer> => {
    const { row } = await shown(call, id);
    return call('adjust_transactions', {
      adjustments: [{ transaction_id: id, expected_revision: row.revision, operation, reason: 'r', evidence: 'e', ...more }],
      idempotency_key: key,
    });
  };

  it('upgrades a ledger of before settlements, settles its link and takes the settlement back', async () => {
    fixedRates();
    const first = await restart();
    const { id, linkId } = await linkedForeignPurchase(first.call);
    const before = await shown(first.call, id);
    await stopServer();
    removeSteps20To26(first.bankDbPath);

    const { call } = await restart();
    expect(fs.existsSync(`${first.bankDbPath}.before-step-20`)).toBe(true);
    expect(await shown(call, id)).toEqual(before);
    expect((await adjust(call, id, 'set_settlement', 'settle', { link_id: linkId })).adjusted)
      .toMatchObject([{ base_amount: '3495.00', settlement: { billed_amount: '3495.00' } }]);
    expect((await adjust(call, id, 'unset_settlement', 'unsettle')).adjusted)
      .toMatchObject([{ base_amount: '3485.00', rate: '34.85', settlement: null }]);
  });

  it('keeps a settlement while v0.2.0 uses the root, and changes none with the writes off', async () => {
    fixedRates();
    const first = await restart();
    const { id, linkId } = await linkedForeignPurchase(first.call);
    await adjust(first.call, id, 'set_settlement', 'settle', { link_id: linkId });
    const before = await shown(first.call, id);
    expect(before.row).toMatchObject({ base_amount: '3495.00', settlement: { billed_amount: '3495.00' } });
    await stopServer();
    // What the file holds: the value under the settlement, and the settlement beside it.
    const stored = (): unknown => read(first.bankDbPath, (db) => db.prepare(
      'SELECT base_amount, fx_rate, settled_amount, settled_entry FROM ledger_transactions WHERE id = ?',
    ).get(id));
    const columns = stored();
    expect(columns).toMatchObject({ base_amount: 348500, fx_rate: 34.85, settled_amount: 349500, settled_entry: expect.any(String) });

    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'OTHER' }, path.join(dataRoot, 'templates'));
    const old = new Database(first.bankDbPath);
    old.prepare('INSERT INTO categories (name, pattern) VALUES (?, ?)').run('Rent', 'Landlord');
    old.close();
    expect(stored()).toEqual(columns);
    expect(await shown((await restart()).call, id)).toEqual(before);

    const { call } = await restart(false);
    expect(await shown(call, id)).toEqual(before);
    for (const [operation, more] of [['set_settlement', { link_id: linkId }], ['unset_settlement', {}]] as const) {
      expect((await adjust(call, id, operation, `${operation}-off`, more)).error)
        .toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    }
    expect(await shown(call, id)).toEqual(before);
  });

  it('upgrades a ledger of step 20 and keeps its settlement', async () => {
    fixedRates();
    const first = await restart();
    const { id, linkId } = await linkedForeignPurchase(first.call);
    await adjust(first.call, id, 'set_settlement', 'settle', { link_id: linkId });
    const before = await shown(first.call, id);
    await stopServer();
    removeSteps21To26(first.bankDbPath);

    const { call } = await restart();
    expect(fs.existsSync(`${first.bankDbPath}.before-step-21`)).toBe(true);
    expect(await shown(call, id)).toEqual(before);
    expect((await adjust(call, id, 'unset_settlement', 'unsettle')).adjusted)
      .toMatchObject([{ base_amount: '3485.00', settlement: null }]);
  });

  it('keeps an adoption while v0.2.0 uses the root, and changes none with the writes off', async () => {
    fixedRates();
    const first = await restart();
    const { id, linkId } = await linkedForeignPurchase(first.call, '3485.00', 'THB');
    const adopt = { link_id: linkId, adopt_original: true, owner_confirmed: true };
    await adjust(first.call, id, 'set_settlement', 'adopt', adopt);
    const before = await shown(first.call, id);
    expect(before.row).toMatchObject({ amount: '100.00', currency: 'USD', base_amount: '3495.00' });
    await stopServer();
    // What the file holds: the amount of the message, and the adoption beside it.
    const stored = (): unknown => read(first.bankDbPath, (db) => db.prepare(
      'SELECT amount, currency, base_amount, settled_amount, settled_entry, adopted_amount, adopted_currency FROM ledger_transactions WHERE id = ?',
    ).get(id));
    const columns = stored();
    expect(columns).toMatchObject({ amount: 348500, currency: 'THB', adopted_amount: 10000, adopted_currency: 'USD' });

    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'OTHER' }, path.join(dataRoot, 'templates'));
    const old = new Database(first.bankDbPath);
    old.prepare('INSERT INTO categories (name, pattern) VALUES (?, ?)').run('Rent', 'Landlord');
    old.close();
    expect(stored()).toEqual(columns);
    expect(await shown((await restart()).call, id)).toEqual(before);

    const { call } = await restart(false);
    for (const [operation, more] of [['set_settlement', adopt], ['unset_settlement', {}]] as const) {
      expect((await adjust(call, id, operation, `${operation}-off`, more)).error)
        .toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    }
    expect(await shown(call, id)).toEqual(before);
  });

  /** The bill of the linked purchase with another billed amount. */
  const billAt = (account: string, billed: string): Answer => ({
    account_id: account, statement_date: '2026-03-31', currency: 'THB', period_from: '2026-03-01', period_to: '2026-03-31',
    period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: billed,
    sections: [{ opening_balance: '0.00', closing_balance: billed, entries: [{
      page: 1, transaction_date: '2026-03-20', description: 'Cab', direction: 'debit', billed_amount: billed,
      original_amount: '100.00', original_currency: 'USD',
    }] }],
  });

  /** A settled purchase of 100.00 USD with a version of its bill staged; how to review, activate and stage more. */
  async function billedAnew(call: Call, billed: string): Promise<{ id: string; statementId: string; account: string }> {
    const { id, linkId } = await linkedForeignPurchase(call);
    await adjust(call, id, 'set_settlement', 'settle', { link_id: linkId });
    const [statement] = (await call('reconcile_transactions', { action: 'list' })).statements;
    const account = (await call('manage_accounts', { action: 'list_accounts' })).accounts[0].id as string;
    await stageBill(call, statement.statement_id as string, account, billed, 'stage');
    return { id, statementId: statement.statement_id as string, account };
  }

  async function stageBill(call: Call, statementId: string, account: string, billed: string, key: string): Promise<void> {
    const statement = billAt(account, billed);
    const preview = await call('reconcile_transactions', { action: 'preview', statement, statement_id: statementId });
    await call('reconcile_transactions', {
      action: 'stage', statement, statement_id: statementId, expected_revision: preview.current_revision,
      validation_token: preview.replacement.validation_token, idempotency_key: key,
    });
  }

  const reviewOf = (call: Call, statementId: string): Promise<Answer> =>
    call('reconcile_transactions', { action: 'activate', statement_id: statementId });

  const accepting = (review: Answer, key: string): Answer => ({
    action: 'activate', statement_id: review.statement_id, confirm_token: review.confirm_token,
    expected_revision: review.current_revision, reason: 'billed again', automatic: true, order_basis: 'printed', idempotency_key: key,
  });

  it('upgrades a ledger of step 21 with a staged version and accepts it', async () => {
    fixedRates();
    const first = await restart();
    const { id, statementId } = await billedAnew(first.call, '3505.00');
    const before = await shown(first.call, id);
    await stopServer();
    removeSteps22To26(first.bankDbPath);

    const { call } = await restart();
    expect(fs.existsSync(`${first.bankDbPath}.before-step-22`)).toBe(true);
    expect(await shown(call, id)).toEqual(before);
    const review = await reviewOf(call, statementId);
    expect(review.automatic).toEqual({ allowed: true, blocked_by: [] });
    expect((await call('reconcile_transactions', accepting(review, 'accept'))).settled)
      .toMatchObject([{ old_base_amount: '3495.00', base_amount: '3505.00' }]);
  });

  it('counts a version of before the upgrade as one that was in force', async () => {
    fixedRates();
    const first = await restart();
    const { statementId, account } = await billedAnew(first.call, '3505.00');
    await first.call('reconcile_transactions', accepting(await reviewOf(first.call, statementId), 'accept'));
    await stopServer();
    removeSteps22To26(first.bankDbPath);

    const { call } = await restart();
    await stageBill(call, statementId, account, '3495.00', 'again');
    expect((await reviewOf(call, statementId)).automatic).toEqual({ allowed: false, blocked_by: ['stale_replay'] });
  });

  it('keeps an automatic switch while v0.2.0 uses the root, and makes none with the writes off', async () => {
    fixedRates();
    const first = await restart();
    const { id, statementId, account } = await billedAnew(first.call, '3505.00');
    const args = accepting(await reviewOf(first.call, statementId), 'accept');
    const answer = await first.call('reconcile_transactions', args);
    const read = async (call: Call): Promise<unknown[]> => [
      await shown(call, id), await call('reconcile_transactions', { action: 'get', statement_id: statementId }),
    ];
    const before = await read(first.call);
    expect((before[0] as Answer).row.adjustment_history.at(-1)).toMatchObject({ order_basis: 'printed' });
    await stopServer();

    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'OTHER' }, path.join(dataRoot, 'templates'));
    const old = new Database(first.bankDbPath);
    old.prepare('INSERT INTO categories (name, pattern) VALUES (?, ?)').run('Rent', 'Landlord');
    old.close();
    const again = await restart();
    expect(await read(again.call)).toEqual(before);
    await stageBill(again.call, statementId, account, '3515.00', 'more');

    const { call } = await restart(false);
    const review = await reviewOf(call, statementId);
    expect(review.automatic).toEqual({ allowed: true, blocked_by: [] });
    expect((await shown(call, id))).toEqual(before[0]);
    expect((await call('reconcile_transactions', accepting(review, 'off'))).error)
      .toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    expect(await call('reconcile_transactions', args)).toEqual(answer);
  });


  const removeStep24 = (file: string): void => {
    const db = new Database(file);
    db.exec(WITHOUT_STEP_24);
    db.close();
  };

  /** Takes steps 23 to 25 out of a ledger, which gives the file that the release before hidden alerts left. */
  const removeSteps23To26 = (file: string): void => {
    const db = new Database(file);
    db.exec(WITHOUT_STEP_23);
    db.close();
  };

  /** Reads the last `SPENT` or `now` amount of a message, so that only a message with `now` reads another one. */
  const LAST_AMOUNT = { ...TEMPLATE, pattern: '.*(?:SPENT|now) (?<original_amount>[\\d.]+) (?<original_currency>\\S+) at (?<merchant>\\w+)' };

  const writeTemplate = (call: Call, template: Answer): Promise<unknown> => confirmWrite(
    async (args) => ({ structuredContent: await call('manage_templates', args) }), { chatMid: CHAT, action: 'upsert', template },
  );

  /** The ids of the LINE rows, in the order of their messages. */
  const lineIds = (file: string): string[] => read(file, (db) => db.prepare(
    'SELECT id FROM ledger_transactions ORDER BY seq').pluck().all() as string[]);

  /**
   * A LINE chat with two alerts of one payment, of which the second is marked, one linked to the entry of a bill,
   * and one more alert, each as the given messages say.
   */
  async function lineLedger(
    beforeLink: (call: Call, ids: string[]) => Promise<unknown> = async () => {}, billed = '50.00', more: Array<[string, string]> = [],
  ): Promise<{ call: Call; bankDbPath: string; ids: string[]; linkId: string }> {
    const first = await restart();
    const { call, bankDbPath } = first;
    const texts = [
      'SPENT 100.00 THB at Cafe', 'SPENT 100.00 THB at Cafe now 101.00 THB at Cafe', 'SPENT 50.00 THB at Shop', 'SPENT 9.00 THB at Kiosk',
    ];
    const cache = new SqliteMessageCache({ dbPath: first.lineDbPath });
    cache.importMessages(OWNER, CHAT, parseExportFile(
      ['Chat history with Bank', '', 'Mon, 6/1/2026', ...texts.map((text, index) => `09:3${index}\tBank\t${text}`)].join('\n'),
      CHAT, 'Asia/Bangkok',
    ));
    cache.close();
    await writeTemplate(call, TEMPLATE);
    await call('manage_accounts', {
      action: 'add_source', provider: 'line', source_id: CHAT, base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-01-01',
    });
    const { account } = await call('manage_accounts', { action: 'add_account', provider: 'line', source_id: CHAT, name: 'Bank' });
    await call('list_transactions');
    const ids = lineIds(bankDbPath);
    await call('classify_transactions', { duplicates: [{ transaction_id: ids[1], duplicate_of: ids[0] }] });
    await beforeLink(call, ids);
    const entry = { page: 1, transaction_date: '2026-06-01', posting_date: '2026-06-02', description: 'Shop', direction: 'debit', billed_amount: billed };
    const entries = [entry, ...more.map(([description, amount]) => ({ ...entry, description, billed_amount: amount }))];
    const closing = entries.reduce((sum, one) => sum + Number(one.billed_amount), 0).toFixed(2);
    const statement = {
      account_id: account.id, statement_date: '2026-06-30', currency: 'THB', period_from: '2026-06-01', period_to: '2026-06-30',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: closing,
      sections: [{ opening_balance: '0.00', closing_balance: closing, entries }],
    };
    const { validation_token } = await call('reconcile_transactions', { action: 'preview', statement });
    const { statement_id } = await call('reconcile_transactions', { action: 'save', statement, validation_token, idempotency_key: 'bill' });
    const compared = await call('reconcile_transactions', { action: 'compare', statement_id });
    const { linked } = await call('reconcile_transactions', {
      action: 'link', statement_id, comparison_token: compared.comparison_token, idempotency_key: 'link',
      links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: ids[2], owner_confirmed: true, reason: 'the same' }],
    });
    return { call, bankDbPath, ids, linkId: linked[0].link_id as string };
  }

  /** Every row with its history, the lists and the totals. */
  const everyRow = async (call: Call, ids: string[]): Promise<unknown[]> => [
    (await call('list_transactions', { transaction_ids: ids, include_adjustment_history: true })).transactions,
    (await call('list_transactions', { filter: { marked_duplicate: true } })).transactions,
    (await call('list_transactions', { include_summary: true })).summary,
    (await call('analyze_transactions')).total,
  ];

  const changedOf = async (call: Call, ids: string[]): Promise<boolean[]> => (
    (await call('list_transactions', { transaction_ids: ids })).transactions as Answer[]
  ).map((one) => one.evidence_changed as boolean);

  const sqlOn = (file: string, text: string, ...values: unknown[]): void => {
    const db = new Database(file);
    db.prepare(text).run(...values);
    db.close();
  };

  it('upgrades a ledger of before hidden alerts, and reports the mark when its message changes', async () => {
    const { call, bankDbPath, ids } = await lineLedger();
    const before = await everyRow(call, ids);
    await stopServer();
    removeSteps23To26(bankDbPath);

    const after = await restart();
    expect(fs.existsSync(`${bankDbPath}.before-step-23`)).toBe(true);
    expect(await everyRow(after.call, ids)).toEqual(before);
    expect(await changedOf(after.call, ids)).toEqual([false, false, false, false]);
    await writeTemplate(after.call, LAST_AMOUNT);
    expect(await changedOf(after.call, ids)).toEqual([false, true, false, false]);
  });

  it('upgrades a ledger of before corrections and changes nothing of its rows', async () => {
    const { call, bankDbPath, ids } = await lineLedger();
    const before = await everyRow(call, ids);
    await stopServer();
    removeStep24(bankDbPath);

    const after = await restart();
    expect(fs.existsSync(`${bankDbPath}.before-step-24`)).toBe(true);
    expect(await everyRow(after.call, ids)).toEqual(before);
  });

  /** The same ledger with the second alert marked, the third linked with an accepted day, and the fourth hidden. */
  async function decidedLedger(): Promise<Awaited<ReturnType<typeof lineLedger>>> {
    const made = await lineLedger();
    const [, , linked, hidden] = made.ids;
    await adjust(made.call, hidden, 'hide', 'hide');
    // As if the message had said another day at the link, so that a re-read of it keeps the change.
    sqlOn(made.bankDbPath, "UPDATE ledger_decided_evidence SET date = '2026-05-20', day_from = '2026-05-19', day_to = '2026-05-21' WHERE transaction_id = ?", linked);
    expect((await adjust(made.call, linked, 'accept_evidence', 'accept')).adjusted).toMatchObject([{ evidence_changed: false }]);
    return made;
  }

  const bothEvidences = (file: string): unknown[] => read(file, (db) => [
    db.prepare('SELECT * FROM ledger_decided_evidence ORDER BY transaction_id').all(),
    db.prepare('SELECT * FROM ledger_message_evidence ORDER BY transaction_id').all(),
  ]);

  it('keeps hidden alerts and accepted messages while v0.2.0 uses the root', async () => {
    const { call, bankDbPath, ids } = await decidedLedger();
    const [, marked, linked] = ids;
    const before = await everyRow(call, ids);
    await stopServer();
    const evidences = bothEvidences(bankDbPath);

    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'OTHER' }, path.join(dataRoot, 'templates'));
    sqlOn(bankDbPath, 'INSERT INTO categories (name, pattern) VALUES (?, ?)', 'Rent', 'Landlord');
    expect(bothEvidences(bankDbPath)).toEqual(evidences);
    const again = await restart();
    expect(await everyRow(again.call, ids)).toEqual(before);
    await stopServer();

    // An older writer rewrites the evidence without the three columns, and clears a mark.
    const columns = 'transaction_id, owner, account, amount, currency, direction, date, day_from, day_to';
    const db = new Database(bankDbPath);
    const row = db.prepare(`SELECT ${columns} FROM ledger_decided_evidence WHERE transaction_id = ?`).get(linked) as Record<string, unknown>;
    db.prepare('DELETE FROM ledger_decided_evidence WHERE transaction_id = ?').run(linked);
    db.prepare(`INSERT INTO ledger_decided_evidence (${columns}) VALUES (@${columns.split(', ').join(', @')})`).run(row);
    expect(db.prepare('SELECT accepted FROM ledger_decided_evidence WHERE transaction_id = ?').pluck().get(linked)).toBe(0);
    db.prepare('UPDATE ledger_transactions SET duplicate_of = NULL, amount = 100 WHERE id = ?').run(marked);
    db.close();
    expect(await changedOf((await restart()).call, [marked])).toEqual([false]);
  });

  const correct = (call: Call, id: string, key: string, correction: Answer): Promise<Answer> =>
    adjust(call, id, 'correct', key, { correction });

  /** The ledger of `lineLedger` with a corrected linked alert, a corrected alert and a corrected added payment. */
  async function correctedLedger(): Promise<Awaited<ReturnType<typeof lineLedger>> & { added: string }> {
    const made = await lineLedger((call, ids) => correct(call, ids[2], 'linked', { amount: '51.00' }), '51.00');
    await correct(made.call, made.ids[3], 'alert', { amount: '10.00', date: '2026-06-03' });
    const { account } = await made.call('manage_accounts', {
      action: 'add_account', provider: 'standalone', name: 'Cash', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    const [{ id }] = (await made.call('add_transactions', {
      transactions: [{ account_id: account.id, date: '2026-06-01', description: 'Cab', direction: 'out', amount: '20.00', currency: 'THB' }],
      idempotency_key: 'cab',
    })).transactions as Answer[];
    await correct(made.call, id as string, 'added', { amount: '25.00' });
    return { ...made, added: id as string, ids: [...made.ids, id as string] };
  }

  const storedCorrections = (file: string): unknown => read(file, (db) => ({
    rows: db.prepare(`
      SELECT id, amount, date, base_amount, corrected_amount, corrected_currency, corrected_value_date, corrected_base,
        corrected_rate, corrected_date, corrected_at FROM ledger_transactions ORDER BY seq
    `).all(),
    messages: db.prepare('SELECT * FROM ledger_message_evidence ORDER BY transaction_id, decision').all(),
  }));

  it('keeps corrections while v0.2.0 uses the root, with the facts of the messages under them', async () => {
    const { call, bankDbPath, ids, added } = await correctedLedger();
    const before = await everyRow(call, ids);
    await stopServer();
    const stored = storedCorrections(bankDbPath);
    expect(stored).toMatchObject({ rows: expect.arrayContaining([
      expect.objectContaining({ id: ids[3], amount: 900, date: '2026-06-01', corrected_amount: 1000, corrected_date: '2026-06-03' }),
      expect.objectContaining({ id: added, amount: 2000, base_amount: 2000, corrected_amount: 2500, corrected_base: 2500 }),
      expect.objectContaining({ id: ids[2], amount: 5000, base_amount: 5000, corrected_amount: 5100 }),
    ]) });

    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'OTHER' }, path.join(dataRoot, 'templates'));
    sqlOn(bankDbPath, 'INSERT INTO categories (name, pattern) VALUES (?, ?)', 'Rent', 'Landlord');
    expect(storedCorrections(bankDbPath)).toEqual(stored);
    expect(await everyRow((await restart()).call, ids)).toEqual(before);
  });

  it('refuses a correction and a revert with the writes off, and reads the corrected values', async () => {
    const { call, bankDbPath, ids } = await correctedLedger();
    const [, , , alert] = ids;
    const repeat = {
      adjustments: [{ transaction_id: alert, expected_revision: 1, operation: 'correct', reason: 'r', evidence: 'e', correction: { amount: '10.00', date: '2026-06-03' } }],
      idempotency_key: 'alert',
    };
    const stored = await call('adjust_transactions', repeat);
    expect(stored.adjusted).toMatchObject([{ amount: '10.00' }]);
    const before = await everyRow(call, ids);
    await stopServer();
    const rows = storedCorrections(bankDbPath);

    const off = await restart(false);
    for (const [operation, more] of [['correct', { correction: { amount: '11.00' } }], ['revert', {}]] as const) {
      expect((await adjust(off.call, alert, operation, `${operation}-off`, more)).error)
        .toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    }
    expect(await off.call('adjust_transactions', repeat)).toEqual(stored);
    expect(await everyRow(off.call, ids)).toEqual(before);
    expect(storedCorrections(off.bankDbPath)).toEqual(rows);
  });

  it('refuses a hide, a restore and an acceptance with the writes off, and reads as before', async () => {
    const { call, bankDbPath, ids } = await decidedLedger();
    const [first, , , hidden] = ids;
    sqlOn(bankDbPath, "UPDATE ledger_message_evidence SET date = '2026-05-21' WHERE transaction_id = ?", hidden);
    const repeat = {
      adjustments: [{ transaction_id: hidden, expected_revision: 1, operation: 'hide', reason: 'r', evidence: 'e' }], idempotency_key: 'hide',
    };
    const stored = await call('adjust_transactions', repeat);
    const before = await everyRow(call, ids);
    expect(await changedOf(call, [hidden])).toEqual([true]);

    const off = await restart(false);
    for (const [id, operation] of [[first, 'hide'], [hidden, 'restore'], [hidden, 'accept_evidence']] as const) {
      expect((await adjust(off.call, id, operation, `${operation}-off`)).error)
        .toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    }
    expect(await off.call('adjust_transactions', repeat)).toEqual(stored);
    expect(await everyRow(off.call, ids)).toEqual(before);
  });

  /** Takes step 25 out of a ledger, which gives the file that the release before investigations left. */
  const removeStep25 = (file: string): void => {
    const db = new Database(file);
    db.exec(WITHOUT_STEP_25);
    db.close();
  };

  /** The statement of the ledger, and the comparison of the entry with a description. */
  async function entryNamed(call: Call, description: string): Promise<{ statement_id: string; token: string; entry_id: string }> {
    const [{ statement_id }] = (await call('reconcile_transactions', { action: 'list' })).statements;
    const compared = await call('reconcile_transactions', { action: 'compare', statement_id });
    const item = (compared.items as Answer[]).find((one) => one.entry.description === description)!;
    return { statement_id, token: compared.comparison_token, entry_id: item.entry.entry_id };
  }

  /** Gives the account of the chat an identifier, without which no entry of its bill can be added. */
  async function identify(call: Call): Promise<void> {
    const [{ id }] = (await call('manage_accounts', { action: 'list_accounts' })).accounts as Answer[];
    await call('manage_accounts', { action: 'update_account', account_id: id, identifier: 'x1234' });
  }

  async function additionOf(call: Call, description: string, key: string): Promise<Answer> {
    const { statement_id, token, entry_id } = await entryNamed(call, description);
    return {
      statement_id, comparison_token: token, idempotency_key: key,
      entries: [{ entry_id, owner_confirmed: true, reason: 'Another purchase.' }],
    };
  }

  const WHY = { reason: 'Billed another amount.', evidence: 'The bill.' };

  async function investigationOf(call: Call, description: string, id: string, key: string): Promise<Answer> {
    const { statement_id, token, entry_id } = await entryNamed(call, description);
    const { row } = await shown(call, id);
    return {
      action: 'investigate', statement_id, comparison_token: token, entry_id, transaction_id: id,
      expected_revision: row.revision, idempotency_key: key, owner_confirmed: true, ...WHY,
    };
  }

  const resolving = (investigation: Answer, outcome: string, key: string): Answer => ({
    action: 'resolve', investigation_id: investigation.investigation_id, expected_revision: investigation.revision, outcome,
    idempotency_key: key, ...WHY,
  });

  it('upgrades a ledger of before investigations, and knows the payment that an addition stored', async () => {
    const made = await lineLedger(undefined, '50.00', [['Tram', '30.00'], ['Kiosk', '9.00']]);
    const { call, bankDbPath, ids } = made;
    const [first, , , kiosk] = ids;
    await identify(call);
    const [added] = (await call('add_transactions', await additionOf(call, 'Tram', 'tram'))).transactions as Answer[];
    const unlink = async (statementId: string, link: Answer): Promise<void> => {
      const { comparison_token } = await call('reconcile_transactions', { action: 'compare', statement_id: statementId });
      expect(await call('reconcile_transactions', {
        action: 'unlink', statement_id: statementId, comparison_token, link_id: link.link_id, expected_revision: 1, reason: 'not it',
        idempotency_key: `unlink-${link.link_id}`,
      })).not.toHaveProperty('error');
    };
    const [tramLink] = (await shown(call, added.id)).row.statement_links;
    await unlink(tramLink.statement_id, tramLink);
    const { statement_id, token, entry_id } = await entryNamed(call, 'Kiosk');
    const { linked } = await call('reconcile_transactions', {
      action: 'link', statement_id, comparison_token: token, idempotency_key: 'kiosk',
      links: [{ entry_id, transaction_id: kiosk, owner_confirmed: true, reason: 'the same' }],
    });
    await unlink(statement_id, linked[0]);
    await adjust(call, first, 'correct', 'correct', { correction: { amount: '99.00' } });
    await adjust(call, kiosk, 'hide', 'hide');
    const all = [...ids, added.id as string];
    const before = await everyRow(call, all);
    await stopServer();
    removeStep25(bankDbPath);

    const after = await restart();
    expect(fs.existsSync(`${bankDbPath}.before-step-25`)).toBe(true);
    expect(await everyRow(after.call, all)).toEqual(before);
    expect((await after.call('add_transactions', await additionOf(after.call, 'Tram', 'again'))).error.details.refused)
      .toMatchObject([{ reason: 'added_before', transaction_id: added.id }]);
  });

  /**
   * The ledger of `lineLedger` with an open investigation of the first alert, one of the fourth resolved as the
   * outcome says, and a confirmed addition.
   */
  async function investigatedLedger(outcome: 'different_payments' | 'duplicate') {
    const made = await lineLedger(undefined, '50.00', [['Cafe', '105.00'], ['Kiosk', '10.00'], ['Tram', '30.00']]);
    const { call, ids } = made;
    const [first, , linked, kiosk] = ids;
    await identify(call);
    const open = await investigationOf(call, 'Cafe', first, 'open');
    const openAnswer = await call('reconcile_transactions', open);
    const other = (await call('reconcile_transactions', await investigationOf(call, 'Kiosk', kiosk, 'other'))).investigation as Answer;
    if (outcome === 'duplicate') await call('classify_transactions', { duplicates: [{ transaction_id: kiosk, duplicate_of: linked }] });
    await call('reconcile_transactions', resolving(other, outcome, 'resolve'));
    const entry = outcome === 'different_payments' ? 'Kiosk' : 'Tram';
    const [added] = (await call('add_transactions', await additionOf(call, entry, 'add'))).transactions as Answer[];
    return { ...made, open, openAnswer, all: [...ids, added.id as string] };
  }

  const storedInvestigations = (file: string): unknown[] => read(file, (db) => [
    db.prepare('SELECT * FROM ledger_investigations ORDER BY opened_at, id').all(),
    db.prepare('SELECT * FROM ledger_distinct_payments ORDER BY added, other').all(),
    db.prepare('SELECT * FROM ledger_statement_matches ORDER BY entry, transaction_id').all(),
  ]);

  /** The rows, the totals, the open investigations and the comparison. */
  async function investigatedReads(call: Call, ids: string[]): Promise<unknown[]> {
    const [{ statement_id }] = (await call('reconcile_transactions', { action: 'list' })).statements;
    const compared = await call('reconcile_transactions', { action: 'compare', statement_id });
    return [
      ...await everyRow(call, ids),
      (await call('list_transactions', { filter: { under_investigation: true } })).transactions,
      compared.items,
    ];
  }

  it('keeps investigations while the previous version uses the root, and leaves them without an entry after its deletion', async () => {
    const { call, bankDbPath, all } = await investigatedLedger('different_payments');
    const before = await investigatedReads(call, all);
    expect(before.at(-2)).toHaveLength(1);
    await stopServer();
    const stored = storedInvestigations(bankDbPath);

    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'OTHER' }, path.join(dataRoot, 'templates'));
    sqlOn(bankDbPath, 'INSERT INTO categories (name, pattern) VALUES (?, ?)', 'Rent', 'Landlord');
    expect(storedInvestigations(bankDbPath)).toEqual(stored);
    const again = await restart();
    expect(await investigatedReads(again.call, all)).toEqual(before);
    await stopServer();

    // The statements of the deletion of the previous version, which knows no investigation.
    const db = new Database(bankDbPath);
    db.pragma('foreign_keys = ON');
    db.exec(`
      DELETE FROM ledger_statement_matches;
      DELETE FROM ledger_statement_entries;
      DELETE FROM ledger_statement_sections;
      DELETE FROM ledger_statement_versions;
      DELETE FROM ledger_statements;
    `);
    db.close();
    const after = await restart();
    expect((await after.call('list_transactions', { filter: { under_investigation: true } })).transactions)
      .toMatchObject([{ investigation: { entry_id: null, statement_id: null } }]);
  });

  it('opens, resolves and adds nothing with the writes off, and opens again what a mark taken off closed', async () => {
    const { call, ids, open, openAnswer, all } = await investigatedLedger('duplicate');
    const [, , , kiosk] = ids;
    const fresh = await additionOf(call, 'Kiosk', 'off-add');
    const before = await investigatedReads(call, all);

    const off = await restart(false);
    for (const [name, args] of [
      ['reconcile_transactions', { ...open, idempotency_key: 'off-open' }],
      ['reconcile_transactions', resolving(openAnswer.investigation, 'confirmed', 'off-resolve')],
      ['add_transactions', fresh],
    ] as const) {
      expect((await off.call(name, args)).error, JSON.stringify(args))
        .toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    }
    expect(await off.call('reconcile_transactions', open)).toEqual(openAnswer);
    expect(await investigatedReads(off.call, all)).toEqual(before);

    await off.call('classify_transactions', { duplicates: [{ transaction_id: kiosk, duplicate_of: null }] });
    expect((await shown(off.call, kiosk)).row.investigation).toMatchObject({ reason: WHY.reason });
  });

  const removeStep26 = (file: string): void => {
    const db = new Database(file);
    db.exec(WITHOUT_STEP_26);
    db.close();
  };

  const closureOf = async (call: Call): Promise<unknown[]> => ((await call('reconcile_transactions', { action: 'list' })).statements as Answer[])
    .map(({ statement_id, state, closed_at, reopened }) => ({ statement_id, state, closed_at, reopened }))
    .sort((a, b) => String(a.statement_id).localeCompare(String(b.statement_id)));

  it('upgrades a ledger of before closings and changes nothing of it', async () => {
    const { call, bankDbPath, all } = await investigatedLedger('different_payments');
    const before = await investigatedReads(call, all);
    await stopServer();
    const stored = storedInvestigations(bankDbPath);
    removeStep26(bankDbPath);

    const after = await restart();
    expect(fs.existsSync(`${bankDbPath}.before-step-26`)).toBe(true);
    expect(storedInvestigations(bankDbPath)).toEqual(stored);
    expect(await investigatedReads(after.call, all)).toEqual(before);
    expect(await closureOf(after.call)).toMatchObject([{ state: 'open', closed_at: null, reopened: null }]);
  });

  interface MarchBill { statementId: string; paid: string; extra: string; copy: string; linkId: string; closeArgs: Answer; closed: Answer }

  /** A closed bill of March of a new account: one linked payment, one deferred to the next bill, one marked as a duplicate. */
  async function marchBill(call: Call, name: string): Promise<MarchBill> {
    const { account } = await call('manage_accounts', {
      action: 'add_account', provider: 'standalone', name, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    });
    const cash = (date: string, amount: string): Answer =>
      ({ account_id: account.id, date, description: 'Cab', direction: 'out', amount, currency: 'THB' });
    const [paid, extra, copy] = ((await call('add_transactions', {
      transactions: [cash('2026-03-20', '3495.00'), cash('2026-03-25', '10.00'), cash('2026-03-20', '3495.00')],
      idempotency_key: `${name}-cash`,
    })).transactions as Answer[]).map(({ id }) => id as string);
    await call('classify_transactions', { duplicates: [{ transaction_id: copy, duplicate_of: paid }] });
    const statement = {
      account_id: account.id, statement_date: '2026-03-31', currency: 'THB', period_from: '2026-03-01', period_to: '2026-03-31',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '3495.00',
      sections: [{
        opening_balance: '0.00', closing_balance: '3495.00',
        entries: [{ page: 1, transaction_date: '2026-03-20', description: 'Cab', direction: 'debit', billed_amount: '3495.00' }],
      }],
    };
    const { validation_token } = await call('reconcile_transactions', { action: 'preview', statement });
    const { statement_id: statementId } = await call('reconcile_transactions', {
      action: 'save', statement, validation_token, idempotency_key: `${name}-bill`,
    });
    const compare = (): Promise<Answer> => call('reconcile_transactions', { action: 'compare', statement_id: statementId });
    let compared = await compare();
    const { linked } = await call('reconcile_transactions', {
      action: 'link', statement_id: statementId, comparison_token: compared.comparison_token, idempotency_key: `${name}-link`,
      links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: paid, owner_confirmed: true, reason: 'the same' }],
    });
    compared = await compare();
    const { row } = await shown(call, extra);
    await call('reconcile_transactions', {
      action: 'defer', statement_id: statementId, comparison_token: compared.comparison_token, to: 'next_bill',
      transactions: [{ transaction_id: extra, expected_revision: row.revision }], reason: 'Of April.', idempotency_key: `${name}-defer`,
    });
    compared = await compare();
    const closeArgs = {
      action: 'close', statement_id: statementId, comparison_token: compared.comparison_token,
      expected_revision: compared.statement.revision, idempotency_key: `${name}-close`,
    };
    const closed = await call('reconcile_transactions', closeArgs);
    expect(closed).toMatchObject({ state: 'reconciled' });
    return { statementId, paid, extra, copy, linkId: linked[0].link_id as string, closeArgs, closed };
  }

  const marchReads = async (call: Call, { paid, extra, copy }: MarchBill): Promise<unknown[]> =>
    [...await everyRow(call, [paid, extra, copy]), await closureOf(call)];

  const stateOf = async (call: Call, { statementId }: MarchBill): Promise<Answer> =>
    ((await closureOf(call)) as Answer[]).find(({ statement_id }) => statement_id === statementId)!;

  it('keeps closed bills, one opened again and their deferrals while the previous version uses the root', async () => {
    const first = await restart();
    const closed = await marchBill(first.call, 'First');
    const opened = await marchBill(first.call, 'Second');
    const { comparison_token } = await first.call('reconcile_transactions', { action: 'compare', statement_id: opened.statementId });
    await first.call('reconcile_transactions', {
      action: 'unlink', statement_id: opened.statementId, comparison_token, link_id: opened.linkId, expected_revision: 1, reason: 'not it',
      idempotency_key: 'unlink',
    });
    expect(await stateOf(first.call, opened)).toMatchObject({ state: 'open', reopened: { reasons: expect.arrayContaining(['entry_open']) } });
    const before = [await marchReads(first.call, closed), await marchReads(first.call, opened)];
    await stopServer();
    previous.upsertTemplate(CHAT, { name: 'other', pattern: 'OTHER' }, path.join(dataRoot, 'templates'));
    sqlOn(first.bankDbPath, 'INSERT INTO categories (name, pattern) VALUES (?, ?)', 'Rent', 'Landlord');

    const { call } = await restart();
    expect([await marchReads(call, closed), await marchReads(call, opened)]).toEqual(before);
  });

  it('opens a bill and ends a deferral that the previous version broke', async () => {
    const first = await restart();
    const unlinked = await marchBill(first.call, 'First');
    const corrected = await marchBill(first.call, 'Second');
    await stopServer();
    // The unlink of the previous version rejects the pairing and raises both revisions.
    sqlOn(first.bankDbPath, "UPDATE ledger_statement_matches SET state = 'rejected' WHERE link_id = ?", unlinked.linkId);
    sqlOn(first.bankDbPath, 'UPDATE ledger_transactions SET revision = revision + 1 WHERE id = ?', unlinked.paid);
    sqlOn(first.bankDbPath, 'UPDATE ledger_statements SET revision = revision + 1 WHERE id = ?', unlinked.statementId);
    // Its correction writes the corrected columns.
    sqlOn(first.bankDbPath, `UPDATE ledger_transactions SET corrected_amount = 1200, corrected_currency = currency, corrected_base = 1200,
      corrected_date = date, corrected_value_date = date, corrected_at = 1, revision = revision + 1 WHERE id = ?`, corrected.extra);

    const { call } = await restart();
    expect(await stateOf(call, unlinked)).toMatchObject({ state: 'open', closed_at: null });
    expect((await shown(call, corrected.extra)).row.deferrals).toEqual([]);
    expect(await stateOf(call, corrected)).toMatchObject({
      state: 'open', reopened: { reasons: ['deferral_ended', 'transaction_open'] },
    });
  });

  it('closes and defers nothing with the writes off, and opens a bill when a mark is taken off', async () => {
    const first = await restart();
    const made = await marchBill(first.call, 'First');
    const before = await marchReads(first.call, made);

    const { call } = await restart(false);
    const moving = { statement_id: made.statementId, comparison_token: made.closeArgs.comparison_token, reason: 'r' };
    const transactions = [{ transaction_id: made.extra, expected_revision: 1 }];
    for (const args of [
      { ...made.closeArgs, idempotency_key: 'off-close' },
      { ...moving, action: 'defer', to: 'next_bill', transactions, idempotency_key: 'off-defer' },
      { ...moving, action: 'undefer', transactions, idempotency_key: 'off-undefer' },
    ]) {
      expect((await call('reconcile_transactions', args)).error, JSON.stringify(args))
        .toMatchObject({ code: 'conflict', details: { reason: 'writes_disabled' } });
    }
    expect(await call('reconcile_transactions', made.closeArgs)).toEqual(made.closed);
    expect(await marchReads(call, made)).toEqual(before);

    await call('classify_transactions', { duplicates: [{ transaction_id: made.copy, duplicate_of: null }] });
    expect(await stateOf(call, made)).toMatchObject({ state: 'open', reopened: { reasons: ['transaction_open'] } });
  });
});
