import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import Database from 'better-sqlite3';
import {
  startMockLineServer,
  reserveFreePort,
  createTemporaryDataRoot,
  startApplication,
  connectMcp,
  type RunningMock,
  type RunningApp,
  type McpConnection,
} from '../support/process-harness';
import {
  buildMockFixtures,
  MOCK_ACCOUNT_MID,
  MOCK_GROUP_MID,
  MOCK_LEDGER_MID,
} from '../support/mock-line-server/fixtures';
import { loadStoredAuthRecord } from '@raidenyn/line-mcp';
import { confirmWrite } from '../support/confirm-write';
import {
  prepareSeededDataRoot,
  assertTargetSurface,
  runMessengerAssertions,
  runComposedBankAssertions,
  authorizeWithPkce,
  refreshMcpToken,
  assertMcpUnauthorized,
  extractText,
} from '../support/smoke-helpers';

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const epochSeconds = Math.floor(Date.now() / 1000);

// Pinned route-count expectations for the seeded scenarios (composed +
// standalone). These were determined empirically by running the scenarios
// against the strict mock and reading mock.report().routeCounts. They pin
// exactly which LINE routes the production client path hits, so a missing
// or duplicate LINE call flips report.ok to false (state.ts verifyFinal
// compares these in computeVerificationErrors).
//
// Breakdown (composed):
//   refresh:1        — seeded access token is near-expiry; first authenticated
//                      call triggers on-demand token refresh.
//   allChatMids:2    — list_chats tool (1) + complete_import's listChats (1,
//                      because the import resolves the chat by name when no
//                      chat_mid is supplied).
//   allContactIds:2  — same two listChats calls.
//   chats:2          — same.
//   contacts:5       — list_chats (1) + complete_import (1) +
//                      get_messages #1 contact-name resolution (1) +
//                      get_messages #2 contact-name resolution (1) +
//                      ledger_status catch-up name resolution (1).
//   recent:13        — get_messages #1 (1) + get_messages #2 (1) + the third
//                      cache-backed get_messages repeat (1) + bank
//                      sample_messages (1) + sample_messages with since,
//                      one read for each of its five pages (5) + ledger_status (1) +
//                      list_transactions (1) + the first call of the
//                      manage_templates upsert and delete on the group,
//                      which refreshes its ledger source (2).
//                      (get_messages warms the cache
//                      for MOCK_GROUP_MID, so bank reads and the repeat hit
//                      the getRecentMessagesV2 first page only.)
//   previous:2       — get_messages #1 paginates backwards (cache empty for
//                      MOCK_GROUP_MID, 205 fixture messages > 200 first page).
//                      Drives getPreviousMessagesV2WithRequest via the real
//                      MCP -> cache wrapper -> LineClient.getMessagesInRange
//                      production path. The first ledger_status walks the
//                      whole history again: it was never caught up (1).
// The standalone scenario is identical minus the bank reads.
const SEEDED_COMPOSED_ROUTE_COUNTS = {
  refresh: 1,
  allChatMids: 2,
  allContactIds: 2,
  chats: 2,
  contacts: 5,
  recent: 13,
  previous: 2,
} as const;

const SEEDED_STANDALONE_ROUTE_COUNTS = {
  refresh: 1,
  allChatMids: 2,
  allContactIds: 2,
  chats: 2,
  contacts: 4,
  recent: 3,
  previous: 1,
} as const;

// The ledger scenario: one token refresh, then one getRecentMessagesV2 page per
// ledger_status or list_transactions call and one for the first call of the manage_templates
// upsert on the registered chat. Only the first call finds messages, so only it resolves a sender name.
const LEDGER_ROUTE_COUNTS = {
  refresh: 1,
  contacts: 1,
  recent: 10,
} as const;

// Pinned route-count expectations for the full-OAuth scenarios. Two full
// logins (PIN branch, then certificate branch) drive every pre-auth route
// twice except createPin/checkPin (PIN branch only, once each). The auth
// provider calls getProfileDisplayName once per login (profile:2). One
// list_chats tool call after the first login drives the post-auth routes
// once each.
const OAUTH_ROUTE_COUNTS = {
  createSession: 2,
  createQrCode: 2,
  checkQr: 2,
  verifyCertificate: 2,
  createPin: 1,
  checkPin: 1,
  login: 2,
  identity: 2,
  profile: 2,
  allChatMids: 1,
  allContactIds: 1,
  chats: 1,
  contacts: 1,
} as const;

// The outage scenario: a catch-up before the outage, the first call of the template
// upsert, and a catch-up after it. The calls during the outage never reach the mock.
const OUTAGE_ROUTE_COUNTS = {
  refresh: 1,
  contacts: 1,
  recent: 3,
} as const;

// The M1 flow: one page for each call that refreshes the source while LINE is up (the first
// call of two template writes, five lists, ledger_status) and one for the re-request. The first
// catch-up and the re-request return messages, so each resolves a sender name.
const FLOW_ROUTE_COUNTS = {
  refresh: 1,
  contacts: 2,
  recent: 9,
} as const;

/** Forwards to the mock until `down()`, then resets every connection until `up()`. */
async function startLineGate(origin: string): Promise<{ origin: string; down(): void; up(): void; close(): Promise<void> }> {
  const target = new URL(origin);
  const open = new Set<net.Socket>();
  let online = true;
  const gate = net.createServer((client) => {
    if (!online) {
      client.resetAndDestroy();
      return;
    }
    const upstream = net.connect(Number(target.port), target.hostname);
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => { open.delete(socket); client.destroy(); upstream.destroy(); });
    }
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve) => gate.listen(0, '127.0.0.1', resolve));
  const cut = (): void => { for (const socket of open) socket.destroy(); };
  return {
    origin: `http://127.0.0.1:${(gate.address() as net.AddressInfo).port}`,
    down: () => { online = false; cut(); },
    up: () => { online = true; },
    close: () => new Promise((resolve) => { gate.close(() => resolve()); cut(); }),
  };
}

/** The ledger's yen transaction needs a rate, and no test reaches the rate service. */
const OFFLINE_RATES = {
  NODE_OPTIONS: '--require ' + JSON.stringify(path.join(PROJECT_ROOT, 'tests/support/offline-rates.cjs')),
};

describe.sequential('mock-backed LINE smoke', () => {
  let mock: RunningMock;

  beforeAll(async () => {
    mock = await startMockLineServer(PROJECT_ROOT);
  }, 60_000);

  afterAll(async () => {
    await mock.shutdown({ verify: true });
  }, 15_000);

  it.each(['composed', 'standalone'] as const)('%s seeded credentials', async (target) => {
    const port = await reserveFreePort();
    // The dataRoot is created BEFORE the outer try so the finally can always
    // remove it. EVERYTHING else — mock.reset, mock.configure,
    // prepareSeededDataRoot, startApplication, connectMcp, assertions — goes
    // inside the try so a setup failure after root creation cannot leak the
    // root. The finally handles nullable app/connection handles.
    const dataRoot = createTemporaryDataRoot(`line-smoke-${target}-seeded-`);
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: `${target}-seeded`, mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
        expectedRouteCounts:
          target === 'composed' ? SEEDED_COMPOSED_ROUTE_COUNTS : SEEDED_STANDALONE_ROUTE_COUNTS,
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      app = await startApplication({ target, projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin });
      connection = await connectMcp(app.mcpUrl, bearer);
      await assertTargetSurface(connection.client, target);

      await assertTargetSurface(connection.client, target);

      // Capture the previous-route count BEFORE runMessengerAssertions. The
      // first get_messages inside the helper warms the cache for
      // MOCK_GROUP_MID and drives getPreviousMessagesV2WithRequest via the
      // production client path (cache wrapper -> LineClient.getMessagesInRange
      // -> getPreviousMessagesV2WithRequest) — previous must increase by
      // exactly 1. The second get_messages (cache-backed repeat) must NOT
      // increase it further.
      const previousBefore = (await mock.report()).routeCounts.previous ?? 0;
      await runMessengerAssertions(connection.client, fixtures, app.origin);
      const previousAfterHelper = (await mock.report()).routeCounts.previous ?? 0;
      expect(previousAfterHelper - previousBefore).toBe(1);

      if (target === 'composed') await runComposedBankAssertions(connection.client);

      // A third get_messages call (another cache-backed repeat) must also NOT
      // trigger another getPreviousMessagesV2WithRequest call. The ledger's
      // first catch-up walks the history once more, so measure again here.
      const previousBeforeRepeat = (await mock.report()).routeCounts.previous ?? 0;
      await connection.client.callTool({ name: 'get_messages', arguments: { chatMid: MOCK_GROUP_MID, count: 5 } });
      const previousAfterRepeat = (await mock.report()).routeCounts.previous ?? 0;
      expect(previousAfterRepeat).toBe(previousBeforeRepeat);

      const stored = loadStoredAuthRecord(MOCK_ACCOUNT_MID, path.join(dataRoot, 'auth'))!;
      expect(stored.accessToken).toBe(fixtures.tokenFixtures.rotatedAccessToken);
      expect(stored.refreshToken).toBe(fixtures.tokenFixtures.rotatedRefreshToken);
      expect(stored.displayName).toBe('Mock LINE Account');

      // verifyFinal compares routeCounts against expectedRouteCounts (set in
      // configure above) and folds any mismatch into verificationErrors, so
      // a missing or duplicate LINE call flips report.ok to false.
      const finalReport = await mock.report();
      expect(finalReport.verificationErrors).toEqual([]);
      expect(finalReport.ok).toBe(true);
    } finally {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 120_000);

  it('ledger_status stores each bank message once', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-ledger-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'ledger-ingest', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
        expectedRouteCounts: LEDGER_ROUTE_COUNTS,
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      // Categories of a release before the ledger, which the first start copies into bank/bank.db.
      const legacyRows = [{ id: 3, name: 'Food', pattern: 'Cafe' }, { id: 7, name: 'Rent', pattern: 'Landlord' }];
      fs.mkdirSync(path.join(dataRoot, 'cache'), { recursive: true });
      const legacy = new Database(path.join(dataRoot, 'cache', 'messages.db'));
      legacy.exec('CREATE TABLE categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, pattern TEXT NOT NULL)');
      for (const row of legacyRows) legacy.prepare('INSERT INTO categories VALUES (@id, @name, @pattern)').run(row);
      legacy.close();
      app = await startApplication({
        target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin, extraEnv: OFFLINE_RATES,
      });
      connection = await connectMcp(app.mcpUrl, bearer);
      const { client } = connection;

      const setup = await client.callTool({
        name: 'manage_accounts',
        arguments: {
          action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID,
          base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-01-01',
        },
      });
      expect(setup.isError).toBeFalsy();
      await confirmWrite((args) => client.callTool({ name: 'manage_templates', arguments: args }), {
        chatMid: MOCK_LEDGER_MID, action: 'upsert',
        template: {
          name: 'ledger-tx',
          pattern: 'LEDGER TX (?<original_amount>[\\d,.]+) (?<original_currency>[A-Z]+) at (?<merchant>.+)',
          amount_sign: 'debit',
        },
      });

      const [generation] = fs.readdirSync(path.join(dataRoot, 'persistence-generations'));
      const bankDb = path.join(dataRoot, 'persistence-generations', generation, 'bank', 'bank.db');
      const readLedger = (): { transactions: unknown[]; messages: unknown[] } => {
        const db = new Database(bankDb, { readonly: true });
        try {
          return {
            transactions: db.prepare('SELECT id, seq, amount, currency, base_amount FROM ledger_transactions ORDER BY seq').all(),
            messages: db.prepare('SELECT message_id, transaction_id FROM ledger_messages ORDER BY id').all(),
          };
        } finally {
          db.close();
        }
      };
      const counts = async (): Promise<unknown> => {
        const status = await client.callTool({ name: 'ledger_status', arguments: {} });
        return (status.structuredContent as { sources: Array<{ transactions: unknown }> }).sources[0].transactions;
      };

      expect(await counts()).toEqual({ open: 3, needs_review: 3, proposed_corrections: 0 });
      const first = readLedger();
      expect(first.transactions).toMatchObject([
        { seq: 1, amount: 10_000, currency: 'THB', base_amount: 10_000 },
        { seq: 2, amount: 123_450, currency: 'THB', base_amount: 123_450 },
        // 7 JPY at the stub's 0.215 is 1.505 THB, rounded half up.
        { seq: 3, amount: 7, currency: 'JPY', base_amount: 151 },
      ]);
      expect(first.messages).toHaveLength(4);
      expect(first.messages[3]).toEqual({ message_id: 'ledger-4', transaction_id: null });

      expect(await counts()).toEqual({ open: 3, needs_review: 3, proposed_corrections: 0 });
      expect(readLedger()).toEqual(first);

      const list = async (args: Record<string, unknown>): Promise<{
        transactions: Array<{ id: string }>; next_cursor: string | null; ack_token?: string;
      }> =>
        (await client.callTool({ name: 'list_transactions', arguments: args })).structuredContent as Awaited<ReturnType<typeof list>>;
      const firstPage = await list({ limit: 2 });
      const secondPage = await list({ limit: 2, cursor: firstPage.next_cursor });
      const stored = first.transactions as Array<{ id: string }>;
      expect([...firstPage.transactions, ...secondPage.transactions].map(({ id }) => id)).toEqual(stored.map(({ id }) => id));
      expect(firstPage.transactions).toMatchObject([{ amount: '100.00', direction: 'out' }, { amount: '1234.50' }]);
      expect(secondPage).toMatchObject({
        transactions: [{ amount: '7', currency: 'JPY', base_amount: '1.51', rate: '0.215', converted: true }], next_cursor: null,
      });

      // The new manage_categories: its own arguments, none of the legacy rows.
      const tool = (await client.listTools()).tools.find(({ name }) => name === 'manage_categories');
      expect(Object.keys(tool?.inputSchema.properties ?? {}).sort())
        .toEqual(['action', 'cursor', 'expected_revision', 'idempotency_key', 'limit', 'name', 'new_name']);
      const categories = async (args: Record<string, unknown>): Promise<unknown> =>
        (await client.callTool({ name: 'manage_categories', arguments: args })).structuredContent;
      expect(await categories({ action: 'list_categories' })).toMatchObject({
        categories: [{ name: 'internal transfer', built_in: true }], next_cursor: null,
      });
      expect(await categories({ action: 'add_category', name: 'Food' })).toMatchObject({ category: { name: 'Food', built_in: false } });
      expect(await categories({ action: 'delete_category', name: 'Food' })).toEqual({ deleted: 'Food' });

      // One merchant for every stored code: all open transactions get its category, and lose it with it.
      const merchants = async (args: Record<string, unknown>): Promise<unknown> =>
        (await client.callTool({ name: 'manage_merchants', arguments: args })).structuredContent;
      const codes = (await list({})).transactions.map((row) => (row as unknown as { merchant_code: string | null }).merchant_code);
      const known = codes.filter((code) => code !== null);
      expect(known.length).toBeGreaterThan(0);
      expect(await merchants({ action: 'add_merchant', name: 'Shops', patterns: known, categories: ['internal transfer'] })).toMatchObject({
        merchant: { name: 'Shops', revision: 1 }, transactions: { changed: known.length, auto: known.length, suggested: 0, unidentified: 0 },
      });
      const shown = await list({ filter: { merchants: ['shops'], needs_review: true } });
      expect(shown.transactions).toMatchObject(
        known.map(() => ({ state: 'auto', merchant: 'Shops', category: 'internal transfer', counts_in_totals: false })),
      );
      expect(await merchants({ action: 'delete_merchant', name: 'Shops' })).toMatchObject({
        deleted: 'Shops', transactions: { changed: known.length, unidentified: known.length },
      });

      // The page was read while the merchant existed, so its token accepts nothing now.
      const stale = await client.callTool({ name: 'classify_transactions', arguments: { acknowledge: [shown.ack_token] } });
      expect(stale.structuredContent).toMatchObject({
        error: { code: 'conflict', details: { stale_tokens: [{ field: 'acknowledge[0]', ack_token: shown.ack_token }] } },
      });

      const answered = await client.callTool({
        name: 'classify_transactions',
        arguments: { answers: [{ transaction_id: stored[0].id, category: 'internal transfer' }, { transaction_id: stored[1].id, refunded: true }] },
      });
      expect(answered.structuredContent).toEqual({ checked: 2, changed: 0, open: 1, classification_revision: 2 });
      expect(await categories({ action: 'add_tag', name: 'Trip' })).toMatchObject({ tag: { name: 'Trip', revision: 1 } });
      const tagged = await client.callTool({
        name: 'classify_transactions', arguments: { tags: [{ add: ['Trip'], filter: { state: 'checked' } }] },
      });
      expect(tagged.structuredContent).toEqual({
        checked: 0, changed: 0, open: 1, tags: [{ matched: 2, changed: 2 }], classification_revision: 3,
      });
      expect((await list({ filter: { tags: ['trip'] } })).transactions)
        .toMatchObject(stored.slice(0, 2).map(({ id }) => ({ id, state: 'checked', tags: ['Trip'] })));
      expect((await list({ filter: { counts_in_totals: false } })).transactions)
        .toMatchObject(stored.slice(0, 2).map(({ id }) => ({ id, state: 'checked', needs_review: false })));
      expect(await counts()).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
      const db = new Database(bankDb, { readonly: true });
      try {
        expect(db.prepare('SELECT * FROM categories ORDER BY id').all()).toEqual(legacyRows);
      } finally {
        db.close();
      }

      const finalReport = await mock.report();
      expect(finalReport.verificationErrors).toEqual([]);
      expect(finalReport.ok).toBe(true);
    } finally {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 120_000);

  it('reports an outage, ingests an export during it, and recovers', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-outage-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    const line = await startLineGate(mock.origin);
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'ledger-outage', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
        expectedRouteCounts: OUTAGE_ROUTE_COUNTS,
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      app = await startApplication({
        target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: line.origin, extraEnv: OFFLINE_RATES,
      });
      connection = await connectMcp(app.mcpUrl, bearer);
      const { client } = connection;
      const call = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError).toBeFalsy();
        return result.structuredContent as Record<string, unknown>;
      };

      const list = async (): Promise<{
        transactions: Array<{ merchant_code: string }>;
        sources: Array<{ last_caught_up_at: number }>;
        incomplete?: unknown[];
      }> => await call('list_transactions', {}) as Awaited<ReturnType<typeof list>>;
      const lastError = async (): Promise<unknown> =>
        ((await call('ledger_status', {})).sources as Array<{ last_error: unknown }>)[0].last_error;

      await call('manage_accounts', {
        action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      });
      await confirmWrite((args) => client.callTool({ name: 'manage_templates', arguments: args }), {
        chatMid: MOCK_LEDGER_MID, action: 'upsert',
        template: {
          name: 'ledger-tx',
          pattern: 'LEDGER TX (?<original_amount>[\\d,.]+) (?<original_currency>[A-Z]+) at (?<merchant>.+)',
          amount_sign: 'debit',
        },
      });
      const before = await list();
      expect(before.transactions).toHaveLength(3);
      expect(before).not.toHaveProperty('incomplete');

      line.down();
      const during = await list();
      expect(during.transactions).toEqual(before.transactions);
      const caughtUpAt = before.sources[0].last_caught_up_at;
      expect(during.incomplete).toEqual([{
        provider: 'line', source_id: MOCK_LEDGER_MID, last_caught_up_at: caughtUpAt,
        error: { code: 'unavailable', message: 'LINE unavailable: network error' },
        message: expect.stringContaining('may not be full') as string,
      }]);

      const { upload_url: uploadUrl } = JSON.parse(extractText(
        await client.callTool({ name: 'initiate_import', arguments: {} }),
      )) as { upload_url: string };
      const upload = await fetch(uploadUrl.replace(/^http:\/\/(?:127\.0\.0\.1|localhost):\d+/, app.origin), {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: ['Chat history with Ledger Bank', '', 'Thu, 7/16/2026', '09:00\tBank\tLEDGER TX 55.00 THB at EXPORTED'].join('\n'),
      });
      const { file_ref_id: fileRef } = await upload.json() as { file_ref_id: string };
      await client.callTool({
        name: 'complete_import', arguments: { file_ref_id: fileRef, timezone: 'Asia/Bangkok', chat_mid: MOCK_LEDGER_MID },
      });
      expect(await lastError()).toEqual({
        code: 'unavailable', message: 'LINE unavailable: network error', at: expect.any(Number) as number,
      });
      expect((await list()).transactions.map((row) => row.merchant_code)).toContain('EXPORTED');

      line.up();
      const after = await list();
      expect(after).not.toHaveProperty('incomplete');
      expect(after.transactions).toHaveLength(4);
      expect(after.sources[0].last_caught_up_at).toBeGreaterThan(caughtUpAt);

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
        summary?: unknown;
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

      const after = await list({ include_changes: true, include_summary: true });
      // 55.00 + 100.00 + 1234.50 + 1.51, the 7 JPY at the served rate
      const all = { income: '0.00', outcome: '1391.01', net: '-1391.01', count: 4 };
      expect(after.summary).toEqual({ total: all, groups: [{ category: 'uncategorised', ...all }], other: null, left_out: [] });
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

  it.each(['composed', 'standalone'] as const)('%s full OAuth login', async (target) => {
    const port = await reserveFreePort();
    // Same outer-try/finally discipline as the seeded scenario: the dataRoot
    // is created first, everything else (including mock.reset/configure)
    // lives inside the try so a setup failure cannot leak the root.
    const dataRoot = createTemporaryDataRoot(`line-smoke-${target}-oauth-`);
    let app: RunningApp | undefined;
    let firstConnection: McpConnection | undefined;
    let refreshedConnection: McpConnection | undefined;
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: `${target}-full-auth`, mode: 'full-auth', epochSeconds,
        expectedRefreshCount: 0, expectedLoginBranches: ['pin', 'certificate'], expectedRejections: {},
        expectedRouteCounts: OAUTH_ROUTE_COUNTS,
      });
      app = await startApplication({ target, projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin });
      await assertMcpUnauthorized(app.origin, dataRoot, port);
      const first = await authorizeWithPkce(app.origin, { expectPin: true });
      firstConnection = await connectMcp(app.mcpUrl, first.accessToken);
      await assertTargetSurface(firstConnection.client, target);
      expect(extractText(await firstConnection.client.callTool({ name: 'list_chats', arguments: {} })))
        .toBe(buildMockFixtures({ origin: mock.origin, epochSeconds }).expected.listChatsText);
      await firstConnection.close();
      firstConnection = undefined;

      const refreshed = await refreshMcpToken(app.origin, first.refreshToken);
      refreshedConnection = await connectMcp(app.mcpUrl, refreshed.accessToken);
      await refreshedConnection.client.listTools();
      await refreshedConnection.close();
      refreshedConnection = undefined;

      await authorizeWithPkce(app.origin, { expectPin: false });
      const report = await mock.report();
      expect(report.observedLoginBranches).toEqual(['pin', 'certificate']);
      expect(report.routeCounts.createPin).toBe(1);
      expect(report.routeCounts.checkPin).toBe(1);
      // verifyFinal compares routeCounts against expectedRouteCounts (set in
      // configure above) — a missing or duplicate LINE call flips report.ok.
      expect(report.ok).toBe(true);
    } finally {
      await refreshedConnection?.close().catch(() => {});
      await firstConnection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 120_000);
});