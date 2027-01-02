import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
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
import { startLineGate } from '../support/line-gate';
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

// The flex messages: one page for the first call of the template write, for sample_messages and for each of two lists.
// The first catch-up returns messages and sample_messages the last one again, so each resolves a sender name.
const FLEX_ROUTE_COUNTS = {
  refresh: 1,
  contacts: 2,
  recent: 4,
} as const;

// The daily report: one page for each of ten lists, for the figures and for the first call of four template
// writes, and one for the messenger sync that a start runs over a chat with cached messages. The first catch-up, the
// sync of the new process and the catch-up of the next day return messages, so each resolves a sender name.
const REPORT_ROUTE_COUNTS = {
  refresh: 1,
  contacts: 3,
  recent: 16,
} as const;

// The figures of M3: one page for the first call of two template writes, for each of two lists and seven requests for
// figures while LINE is up, and for the sync of the second start. The first catch-up and that sync return messages, so
// each resolves a sender name.
const FIGURES_ROUTE_COUNTS = {
  refresh: 1,
  contacts: 2,
  recent: 12,
} as const;

/** The ledger's yen transaction needs a rate, and no test reaches the rate service. */
const OFFLINE_RATES = {
  NODE_OPTIONS: '--require ' + JSON.stringify(path.join(PROJECT_ROOT, 'tests/support/offline-rates.cjs')),
};

/** What one bank message says: hundredths of a baht, income below zero, and the category that its merchant has. */
interface Said { text: string; at: number; minor: number; category: string; left?: boolean; trip?: boolean }
interface Span { from: string; to: string }
interface Sum { income: number; outcome: number; count: number }

const baht = (minor: number): string => (minor / 100).toFixed(2);
const bangkokDay = (at: number): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(at);
const within = ({ from, to }: Span) => ({ at }: Said): boolean => bangkokDay(at) >= from && bangkokDay(at) <= to;

/** The week of `today` from Saturday to Friday, the week before it, and its days up to `today`. */
function runningWeek(today: string): { period: Span; previous: Span; passed: number } {
  const day = 24 * 60 * 60 * 1000;
  const passed = ((new Date(today).getUTCDay() + 1) % 7) + 1;
  const first = Date.parse(today) - (passed - 1) * day;
  const span = (from: number): Span => ({ from: bangkokDay(from), to: bangkokDay(from + 6 * day) });
  return { period: span(first), previous: span(first - 7 * day), passed };
}

/** An answer without the times of the catch-up, which a restart changes. */
const uncaught = (answer: { sources: Array<Record<string, unknown>> }): unknown =>
  ({ ...answer, sources: answer.sources.map((source) => ({ ...source, last_caught_up_at: undefined })) });

/** The figures of messages, added up here and not by the server. */
function addUp(messages: Said[]): Sum {
  const of = (sign: number): number => messages.reduce((sum, { minor }) => sum + Math.max(minor * sign, 0), 0);
  return { income: of(-1), outcome: of(1), count: messages.length };
}
const shownSum = ({ income, outcome, count }: Sum): Record<string, unknown> =>
  ({ income: baht(income), outcome: baht(outcome), net: baht(income - outcome), count });

/** The same beside its average over `days`, and its figures in the period before when there is one. */
function shownFigure(messages: Said[], days: number, before?: Said[]): Record<string, unknown> {
  const { income, outcome, count } = addUp(messages);
  const perDay = (minor: number): string => baht(Math.sign(minor) * Math.round(Math.abs(minor) / days));
  return {
    ...shownSum({ income, outcome, count }),
    daily_average: { income: perDay(income), outcome: perDay(outcome), net: perDay(income - outcome), days },
    ...(before && { previous: shownSum(addUp(before)) }),
  };
}

/** A figure with its share of the total. */
function shownShare(messages: Said[], total: Said[]): Record<string, unknown> {
  const [part, whole] = [addUp(messages), addUp(total)];
  const share = (of: 'income' | 'outcome'): string | null => (whole[of] === 0 ? null : (Math.round((part[of] * 1000) / whole[of]) / 10).toFixed(1));
  return { share: { income: share('income'), outcome: share('outcome') } };
}

/** The groups by category that an answer must have: the largest first, the transactions without a category last. */
function shownCategories(messages: Said[], days: number, before?: Said[]): Array<Record<string, unknown>> {
  const of = (category: string, all: Said[]): Said[] => all.filter((each) => each.category === category);
  const size = (category: string): number => {
    const { income, outcome } = addUp(of(category, messages));
    return category === 'uncategorised' ? -1 : income + outcome;
  };
  return [...new Set([...messages, ...before ?? []].map(({ category }) => category))]
    .sort((a, b) => size(b) - size(a))
    .map((category) => ({
      category, ...shownFigure(of(category, messages), days, before && of(category, before)), ...shownShare(of(category, messages), messages),
      filter: { categories: [category] },
    }));
}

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

  it('keeps an account without LINE and refuses new writes when they are off', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-standalone-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    const stop = async (): Promise<void> => {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
    };
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'ledger-standalone', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 0, expectedLoginBranches: [], expectedRejections: {}, expectedRouteCounts: {},
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      const start = async (writes: string): Promise<void> => {
        await stop();
        app = await startApplication({
          target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin,
          extraEnv: { ...OFFLINE_RATES, BANK_RECONCILIATION_WRITES: writes },
        });
        connection = await connectMcp(app.mcpUrl, bearer);
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const call = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (await connection!.client.callTool({ name, arguments: args })).structuredContent as Record<string, any>;
      const wallet = {
        action: 'add_account', provider: 'standalone', name: 'Cash', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      };

      await start('off');
      expect((await call('manage_accounts', wallet)).error.details).toEqual({ reason: 'writes_disabled' });
      expect((await call('ledger_status')).error.code).toBe('setup_required');

      await start('on');
      const added = await call('manage_accounts', wallet);
      const { card } = await call('manage_accounts', {
        action: 'add_card', provider: 'standalone', account_id: added.account.id, name: 'Prepaid',
      });
      expect((await call('list_transactions')).transactions).toEqual([]);
      const payment = (description: string): Record<string, unknown> => ({
        account_id: added.account.id, date: '2026-06-01', description, direction: 'out', amount: '350.00', currency: 'THB',
      });
      const [kept, mistaken] = (await call('add_transactions', {
        transactions: [payment('Lunch'), payment('Lunch again')], idempotency_key: 'smoke-add',
      })).transactions;
      const hide = (transaction: { id: string; revision: number }): Record<string, unknown> => ({
        adjustments: [{
          transaction_id: transaction.id, expected_revision: transaction.revision, operation: 'hide',
          reason: 'Added twice', evidence: 'The owner said so',
        }],
        idempotency_key: `smoke-hide-${transaction.id}`,
      });
      expect((await call('adjust_transactions', hide(mistaken))).adjusted).toMatchObject([{ transaction_id: mistaken.id, hidden: true }]);

      const bill = (date: string): Record<string, unknown> => ({
        account_id: added.account.id, statement_date: date, currency: 'THB', period_from: '2026-05-02', period_to: date,
        period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '100.00', closing_balance: '150.00',
        sections: [{
          card_id: card.id, opening_balance: '100.00', closing_balance: '150.00',
          entries: [
            { page: 1, posting_date: '2026-05-20', description: 'Coffee', direction: 'debit', billed_amount: '70.00' },
            { page: 1, posting_date: '2026-05-28', description: 'Payment', direction: 'credit', billed_amount: '20.00' },
          ],
        }],
      });
      const ledgerRows = (await call('list_transactions')).transactions;
      const checked = await call('reconcile_transactions', { action: 'preview', statement: bill('2026-06-01') });
      expect(checked).toMatchObject({ save_as: 'open', problems: [] });
      const saved = await call('reconcile_transactions', {
        action: 'save', statement: bill('2026-06-01'), validation_token: checked.validation_token, idempotency_key: 'smoke-statement',
      });
      expect(saved).toMatchObject({ state: 'open', version: 1 });
      const comparison = { action: 'compare', statement_id: saved.statement_id };
      const compared = await call('reconcile_transactions', comparison);
      // No entry names a "Lunch" row: both are of the account without a card, on the last day of the period.
      expect(compared.counts).toEqual({
        matched: 0, settlement_difference: 0, description_difference: 0, amount_difference: 0, ambiguous: 0, statement_only: 2,
        ledger_only: 1, prior_decision: 1,
      });
      expect((compared.items as Array<{ entry: unknown; result: string; reasons: string[] }>)
        .filter((item) => item.entry === null).map((item) => [item.result, item.reasons])).toEqual([
        ['ledger_only', ['card_unclear', 'near_cutoff']], ['prior_decision', ['hidden']],
      ]);
      expect(compared.comparison_token).toHaveLength(64);
      expect((await call('list_transactions')).transactions).toEqual(ledgerRows);
      const removal = { action: 'delete', statement_id: saved.statement_id };

      await start('off');
      expect((await call('reconcile_transactions', { action: 'get', statement_id: saved.statement_id })).entries)
        .toMatchObject([{ description: 'Coffee', billed_amount: '70.00' }, { description: 'Payment' }]);
      const unchanged = await call('reconcile_transactions', comparison);
      expect([unchanged.counts, unchanged.comparison_token]).toEqual([compared.counts, compared.comparison_token]);
      const next = await call('reconcile_transactions', { action: 'preview', statement: bill('2026-06-02') });
      expect(next.save_as).toBe('open');
      for (const args of [
        { action: 'save', statement: bill('2026-06-02'), validation_token: next.validation_token, idempotency_key: 'smoke-statement-off' },
        removal,
      ]) {
        expect((await call('reconcile_transactions', args)).error.details).toEqual({ reason: 'writes_disabled' });
      }

      await start('on');
      const plan = await call('reconcile_transactions', removal);
      const deleted = await call('reconcile_transactions', {
        ...removal, confirm_token: plan.confirm_token, expected_revision: plan.current_revision, idempotency_key: 'smoke-statement-delete',
      });
      expect(deleted.deleted).toBe(saved.statement_id);
      expect((await call('reconcile_transactions', { action: 'list' })).statements).toEqual([]);
      expect((await call('list_transactions')).transactions).toEqual(ledgerRows);

      await start('off');
      expect((await call('ledger_status')).sources.map((source: { source_id: string }) => source.source_id))
        .toEqual([added.source.source_id]);
      expect((await call('manage_accounts', { action: 'list_accounts' })).accounts).toEqual([added.account]);
      expect((await call('manage_accounts', { action: 'list_cards' })).cards).toEqual([card]);
      expect((await call('list_transactions')).transactions).toMatchObject([{ id: kept.id, origin: 'manual', amount: '350.00' }]);
      expect((await call('list_transactions', { filter: { hidden: true }, include_adjustment_history: true })).transactions)
        .toMatchObject([{ id: mistaken.id, hidden: true, adjustment_history: [{ operation: 'hide' }] }]);
      const change = await call('manage_accounts', { action: 'update_account', account_id: added.account.id, name: 'B' });
      expect(change.error.details).toEqual({ reason: 'writes_disabled' });
      for (const [tool, args] of [
        ['add_transactions', { transactions: [payment('Dinner')], idempotency_key: 'smoke-add-off' }],
        ['adjust_transactions', hide(kept)],
      ] as const) {
        expect((await call(tool, args)).error.details).toEqual({ reason: 'writes_disabled' });
      }

      // A link is read with the writes turned off, and taken back with them on.
      await start('on');
      const rowsBefore = (await call('list_transactions')).transactions;
      const [coffee] = (await call('add_transactions', {
        transactions: [{
          account_id: added.account.id, card_id: card.id, date: '2026-05-20', description: 'Coffee', direction: 'out', amount: '70.00',
          currency: 'THB',
        }],
        idempotency_key: 'smoke-add-coffee',
      })).transactions;
      const again = await call('reconcile_transactions', { action: 'preview', statement: bill('2026-06-01') });
      const resaved = await call('reconcile_transactions', {
        action: 'save', statement: bill('2026-06-01'), validation_token: again.validation_token, idempotency_key: 'smoke-statement-linked',
      });
      const billOfLink = { statement_id: resaved.statement_id };
      const compareBill = async (): Promise<{ comparison_token: string; entry: string }> => {
        const answer = await call('reconcile_transactions', { action: 'compare', ...billOfLink });
        return { comparison_token: answer.comparison_token, entry: answer.items[0].entry.entry_id };
      };
      const before = await compareBill();
      const [link] = (await call('reconcile_transactions', {
        action: 'link', ...billOfLink, comparison_token: before.comparison_token, idempotency_key: 'smoke-link',
        links: [{ entry_id: before.entry, transaction_id: coffee.id, owner_confirmed: true, reason: 'The owner said so' }],
      })).linked;
      const unlink = async (key: string): Promise<Record<string, unknown>> => ({
        action: 'unlink', ...billOfLink, comparison_token: (await compareBill()).comparison_token, link_id: link.link_id,
        expected_revision: 1, reason: 'The owner said so', idempotency_key: key,
      });
      const linkedRow = async (): Promise<unknown> =>
        (await call('list_transactions', { transaction_ids: [coffee.id] })).transactions[0];
      const linked = await linkedRow();
      expect(linked).toMatchObject({ statement_links: [{ link_id: link.link_id }] });

      await start('off');
      expect(await linkedRow()).toEqual(linked);
      expect((await call('reconcile_transactions', await unlink('smoke-unlink-off'))).error.details)
        .toEqual({ reason: 'writes_disabled' });

      await start('on');
      expect((await call('reconcile_transactions', await unlink('smoke-unlink'))).link_id).toBe(link.link_id);
      const removing = { action: 'delete', ...billOfLink };
      const planned = await call('reconcile_transactions', removing);
      await call('reconcile_transactions', {
        ...removing, confirm_token: planned.confirm_token, expected_revision: planned.current_revision, idempotency_key: 'smoke-delete-linked',
      });
      const current = (await linkedRow()) as { id: string; revision: number };
      await call('adjust_transactions', hide(current));
      expect((await call('list_transactions')).transactions).toEqual(rowsBefore);

      // An entry that the ledger lacks is added and paired with its refund, and read with the writes turned off.
      const lacking = {
        account_id: added.account.id, statement_date: '2026-06-30', currency: 'THB', period_from: '2026-06-03', period_to: '2026-06-30',
        period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '30.00',
        sections: [{
          card_id: card.id, opening_balance: '0.00', closing_balance: '30.00',
          entries: [{ page: 1, transaction_date: '2026-06-10', description: 'Bookshop', direction: 'debit', billed_amount: '30.00' }],
        }],
      };
      const lackingChecked = await call('reconcile_transactions', { action: 'preview', statement: lacking });
      const lackingSaved = await call('reconcile_transactions', {
        action: 'save', statement: lacking, validation_token: lackingChecked.validation_token, idempotency_key: 'smoke-statement-lacking',
      });
      const lackingBill = { statement_id: lackingSaved.statement_id };
      const lackingCompared = await call('reconcile_transactions', { action: 'compare', ...lackingBill });
      const addition = (key: string): Record<string, unknown> => ({
        ...lackingBill, comparison_token: lackingCompared.comparison_token, idempotency_key: key,
        entries: [{ entry_id: lackingCompared.items[0].entry.entry_id }],
      });
      const [bought] = (await call('add_transactions', addition('smoke-add-entry'))).transactions;
      const [back] = (await call('add_transactions', {
        transactions: [{
          account_id: added.account.id, card_id: card.id, date: '2026-06-12', description: 'Bookshop', direction: 'in', amount: '30.00',
          currency: 'THB',
        }],
        idempotency_key: 'smoke-add-back',
      })).transactions;
      const pairing = (operation: string, revision: number, key: string): Record<string, unknown> => ({
        adjustments: [{
          transaction_id: bought.id, expected_revision: revision, operation, reason: 'Sent back', evidence: 'The owner said so',
          ...(operation === 'pair_refund' ? { refund_id: back.id, refund_revision: back.revision } : {}),
        }],
        idempotency_key: key,
      });
      const [paired] = (await call('adjust_transactions', pairing('pair_refund', bought.revision, 'smoke-pair'))).adjusted;
      expect(paired).toMatchObject({ transaction_id: bought.id, refund: { transaction_id: back.id } });
      const readPaired = async (): Promise<unknown[]> =>
        [(await call('list_transactions')).transactions, (await call('analyze_transactions')).total];
      const withPair = await readPaired();

      await start('off');
      expect(await readPaired()).toEqual(withPair);
      for (const [tool, args] of [
        ['add_transactions', addition('smoke-add-entry-off')],
        ['adjust_transactions', pairing('pair_refund', paired.revision, 'smoke-pair-off')],
        ['adjust_transactions', pairing('unpair_refund', paired.revision, 'smoke-unpair-off')],
      ] as const) {
        expect((await call(tool, args)).error.details).toEqual({ reason: 'writes_disabled' });
      }

      await start('on');
      expect((await call('adjust_transactions', pairing('unpair_refund', paired.revision, 'smoke-unpair'))).adjusted)
        .toMatchObject([{ transaction_id: bought.id, refund: { transaction_id: back.id } }]);

      // The bill comes again with a corrected day; the added purchase moves to the new entry.
      const corrected = {
        ...lacking,
        sections: [{
          card_id: card.id, opening_balance: '0.00', closing_balance: '30.00',
          entries: [{ page: 1, transaction_date: '2026-06-11', description: 'Bookshop', direction: 'debit', billed_amount: '30.00' }],
        }],
      };
      const replacing = await call('reconcile_transactions', { action: 'preview', ...lackingBill, statement: corrected });
      const stage = {
        action: 'stage', ...lackingBill, statement: corrected, validation_token: replacing.replacement.validation_token,
        expected_revision: replacing.current_revision,
      };
      await call('reconcile_transactions', { ...stage, idempotency_key: 'smoke-stage' });
      const review = await call('reconcile_transactions', { action: 'activate', ...lackingBill });
      const moving = (review.items as Array<{ link_id?: string; candidates: Array<{ entry_id: string }> }>)
        .find((item) => item.link_id !== undefined)!;
      const activated = await call('reconcile_transactions', {
        action: 'activate', ...lackingBill, confirm_token: review.confirm_token, expected_revision: review.current_revision,
        decisions: [{ link_id: moving.link_id, entry_id: moving.candidates[0].entry_id }], reason: 'The owner said so',
        idempotency_key: 'smoke-activate',
      });
      expect(activated.error).toBeUndefined();
      const replaced = await call('reconcile_transactions', { action: 'get', ...lackingBill });
      expect(replaced.entries).toMatchObject([{ transaction_date: '2026-06-11' }]);
      const rowsReplaced = (await call('list_transactions')).transactions;
      expect((rowsReplaced as Array<{ id: string }>).find((row) => row.id === bought.id))
        .toMatchObject({ date: '2026-06-11', statement_links: [{ statement_id: lackingSaved.statement_id }] });

      await start('off');
      expect(await call('reconcile_transactions', { action: 'get', ...lackingBill })).toEqual(replaced);
      expect((await call('list_transactions')).transactions).toEqual(rowsReplaced);
      expect((await call('reconcile_transactions', { ...stage, idempotency_key: 'smoke-stage-off' })).error.details)
        .toEqual({ reason: 'writes_disabled' });

      const report = await mock.report();
      expect(report.verificationErrors).toEqual([]);
      expect(report.ok).toBe(true);
    } finally {
      await stop();
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 180_000);

  it('does not start with an unknown value of the setting for new writes', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-standalone-typo-');
    const listing = (): string[] => fs.readdirSync(dataRoot, { recursive: true }).map(String).sort();
    const before = listing();
    try {
      await expect(startApplication({
        target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin,
        extraEnv: { BANK_RECONCILIATION_WRITES: 'of' },
      })).rejects.toThrow(/Fatal: .*BANK_RECONCILIATION_WRITES/);
      expect(listing()).toEqual(before);
    } finally {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 60_000);

  it('reports the health of the ledger without a write or a refresh', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-health-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    try {
      await mock.reset();
      // The seeded access token is close to its expiry, so any ordinary LINE call would renew it.
      await mock.configure({
        scenarioId: 'ledger-health', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 0, expectedLoginBranches: [], expectedRejections: {}, expectedRouteCounts: { profile: 1 },
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      app = await startApplication({
        target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin, extraEnv: OFFLINE_RATES,
      });
      connection = await connectMcp(app.mcpUrl, bearer);
      const { client } = connection;
      const health = async (args: Record<string, unknown> = {}): Promise<unknown> => {
        const result = await client.callTool({ name: 'ledger_health', arguments: args });
        expect(result.isError).toBeFalsy();
        return result.structuredContent;
      };
      const empty = {
        state: 'unconfigured', line_sources: 0, never_caught_up: 0, oldest_caught_up_at: null, newest_caught_up_at: null,
        last_errors: { line_session_expired: 0, unavailable: 0 }, line_auth: null,
      };

      const { tools } = await client.listTools();
      expect(tools.find(({ name }) => name === 'ledger_health')?.annotations).toEqual({ readOnlyHint: true, openWorldHint: true });
      expect(await health()).toEqual(empty);

      const added = await client.callTool({
        name: 'manage_accounts',
        arguments: { action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID, base_currency: 'THB', owner_timezone: 'Asia/Bangkok' },
      });
      expect(added.isError).toBeFalsy();

      const [generation] = fs.readdirSync(path.join(dataRoot, 'persistence-generations'));
      const bankDir = path.join(dataRoot, 'persistence-generations', generation, 'bank');
      const authDir = path.join(dataRoot, 'auth');
      // The write-ahead log too, where a write would show first; -shm holds only locks.
      const stored = (): Array<[string, string]> => [bankDir, authDir].flatMap((dir) => fs.readdirSync(dir).filter((name) => !name.endsWith('-shm')).sort()
        .map((name): [string, string] => [name, fs.readFileSync(path.join(dir, name)).toString('base64')]));
      const before = stored();
      expect(before.map(([name]) => name)).toContain('bank.db');
      expect(loadStoredAuthRecord(MOCK_ACCOUNT_MID, authDir)?.accessToken).toBe(fixtures.seededAuth.accessToken);

      const configured = { ...empty, state: 'configured', line_sources: 1, never_caught_up: 1 };
      expect(await health()).toEqual(configured);
      expect((await mock.report()).routeCounts).toEqual({});
      expect(await health({ check_line_auth: true })).toEqual({ ...configured, line_auth: 'alive' });
      expect(stored()).toEqual(before);

      const report = await mock.report();
      expect(report.verificationErrors).toEqual([]);
      expect(report.ok).toBe(true);
    } finally {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 60_000);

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

  it('reads a payment that LINE sends as a flex message, once when an export has it too', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-flex-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'ledger-flex', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
        expectedRouteCounts: FLEX_ROUTE_COUNTS,
      });
      const altText = 'รายการเงินออก 100.00 บาท จากบัญชี X-0000 วันที่ 17/07/2026 @12:10 ยอดเงินที่ใช้ได้ 1,000.00 บาท';
      const line = (label: string, value: string): unknown => ({
        type: 'box', layout: 'horizontal', contents: [label, value].map((text) => ({ type: 'text', text })),
      });
      await mock.deliver(MOCK_LEDGER_MID, [{
        id: 'ledger-flex-1', createdAtMs: Date.UTC(2026, 6, 17, 5, 10, 12),
        flex: {
          altText,
          card: {
            type: 'bubble',
            body: {
              type: 'box', layout: 'vertical',
              contents: [line('จากบัญชี', 'X-0000'), line('รายการ', 'DSC-Top-Up EXAMPLE'), line('วันที่/เวลา', '17/07/2026 12:10')],
            },
          },
        },
      }]);
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      app = await startApplication({
        target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin, extraEnv: OFFLINE_RATES,
      });
      connection = await connectMcp(app.mcpUrl, bearer);
      const { client } = connection;
      const call = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, extractText(result as Parameters<typeof extractText>[0])).toBeFalsy();
        return result.structuredContent as Record<string, unknown>;
      };

      await call('manage_accounts', {
        action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      });
      await confirmWrite((args) => client.callTool({ name: 'manage_templates', arguments: args }), {
        chatMid: MOCK_LEDGER_MID, action: 'apply_preset', preset_name: 'scb',
      });
      const { messages } = await call('sample_messages', { chatMid: MOCK_LEDGER_MID }) as { messages: Array<{ raw_text: string }> };
      expect(messages.at(-1)?.raw_text).toBe(`[${altText}]\nรายการ DSC-Top-Up EXAMPLE`);
      const { transactions } = await call('list_transactions', {});
      expect(transactions).toMatchObject([{
        amount: '100.00', currency: 'THB', direction: 'out', date: '2026-07-17',
        account_identifier: 'X-0000', merchant_code: 'DSC-Top-Up EXAMPLE',
      }]);

      const { upload_url: uploadUrl } = JSON.parse(extractText(
        await client.callTool({ name: 'initiate_import', arguments: {} }),
      )) as { upload_url: string };
      const upload = await fetch(uploadUrl.replace(/^http:\/\/(?:127\.0\.0\.1|localhost):\d+/, app.origin), {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: ['Chat history with Ledger Bank', '', 'Fri, 7/17/2026', `12:10\tBank\t[${altText}]`].join('\n'),
      });
      const { file_ref_id: fileRef } = await upload.json() as { file_ref_id: string };
      const done = await client.callTool({
        name: 'complete_import', arguments: { file_ref_id: fileRef, timezone: 'Asia/Bangkok', chat_mid: MOCK_LEDGER_MID },
      });
      expect(JSON.parse(extractText(done))).toMatchObject({ parsed: 1, imported: 1 });
      expect((await call('list_transactions', {})).transactions).toEqual(transactions);

      const finalReport = await mock.report();
      expect(finalReport.verificationErrors).toEqual([]);
      expect(finalReport.ok).toBe(true);
    } finally {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 120_000);

  it('walks the daily report of M2, from on-boarding to the next day', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-report-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'ledger-report', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
        expectedRouteCounts: REPORT_ROUTE_COUNTS,
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      const start = async (): Promise<void> => {
        app = await startApplication({
          target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: mock.origin, extraEnv: OFFLINE_RATES,
        });
        connection = await connectMcp(app.mcpUrl, bearer);
      };
      const call = async <T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> => {
        const result = await connection!.client.callTool({ name, arguments: args });
        expect(result.isError, extractText(result as Parameters<typeof extractText>[0])).toBeFalsy();
        return result.structuredContent as T;
      };
      interface Row { id: string; state: string; amount: string; comment: string | null; correction: { id: string } | null; raw_text?: string }
      interface Figure { income: string; outcome: string; net: string; count: number }
      interface Listed {
        transactions: Row[]; next_cursor: string | null; ack_token?: string; classification_revision: number;
        summary: { total: Figure; groups: Array<Figure & { category: string }>; other: unknown; left_out: Array<Figure & { reason: string }> };
      }
      const list = (filter: Record<string, unknown> = {}, args: Record<string, unknown> = {}): Promise<Listed> =>
        call<Listed>('list_transactions', { filter, include_summary: true, ...args });
      const REVIEW = { needs_review: true };
      const saveTemplate = (template: Record<string, unknown>): Promise<unknown> => confirmWrite(
        (args) => connection!.client.callTool({ name: 'manage_templates', arguments: args }),
        { chatMid: MOCK_LEDGER_MID, action: 'upsert', template },
      ).then((result) => expect(result.structuredContent).toMatchObject({ status: 'saved' }));

      /**
       * What the bank's messages say, in hundredths of a baht: the three spendings of the fixture (7 JPY are
       * 1.505 THB at the served rate) and those delivered here. `group` is the category, or the reason to
       * leave it out, that the owner's answers below lead to.
       */
      const said: Record<string, { text: string; minor: number; group: string }> = {
        shopA: { text: 'LEDGER TX 100.00 THB at Mock Shop A', minor: 10_000, group: 'Food' },
        shopB: { text: 'LEDGER TX 1,234.50 THB at Mock Shop B', minor: 123_450, group: 'Food' },
        shopC: { text: 'LEDGER TX 7 JPY at Mock Shop C', minor: 151, group: 'uncategorised' },
        ride: { text: 'LEDGER TX 250.00 THB at Grab 1234', minor: 25_000, group: 'Taxi' },
        meal: { text: 'LEDGER TX 80.25 THB at Grab 5678', minor: 8025, group: 'Food' },
        cancelled: { text: 'LEDGER TX 40.00 THB at Mock Shop A', minor: 4000, group: 'refunded' },
        cancellation: { text: 'LEDGER CANCELLED 40.00 THB at Mock Shop A', minor: -4000, group: 'reversal' },
        card: { text: 'LEDGER TX 500.00 THB at CARD PAYMENT', minor: 50_000, group: 'internal_transfer' },
        salary: { text: 'LEDGER IN 20,000.00 THB at Employer', minor: -2_000_000, group: 'Salary' },
        copy: { text: 'LEDGER TX 100.00 THB at MOCK SHOP A', minor: 10_000, group: 'duplicate' },
      };
      const names = Object.keys(said);
      await mock.deliver(MOCK_LEDGER_MID, names.slice(3).map((name, index) => (
        { id: `report-${name}`, createdAtMs: Date.UTC(2026, 6, 18, 5, index), text: said[name].text }
      )));
      /** The figures of the given messages by group, summed here and not by the server. */
      const sums = (counted: string[], messages = said): Record<string, Figure> => {
        const baht = (minor: number): string => (minor / 100).toFixed(2);
        const totals = new Map<string, { income: number; outcome: number; count: number }>();
        for (const name of counted) {
          const { minor, group } = messages[name];
          const total = totals.get(group) ?? { income: 0, outcome: 0, count: 0 };
          if (minor < 0) total.income -= minor; else total.outcome += minor;
          total.count += 1;
          totals.set(group, total);
        }
        return Object.fromEntries([...totals].map(([group, { income, outcome, count }]) => (
          [group, { income: baht(income), outcome: baht(outcome), net: baht(income - outcome), count }]
        )));
      };
      const shownSums = ({ summary }: Listed): Record<string, Figure> => Object.fromEntries([
        ...summary.groups.map(({ category, ...figure }) => [category, figure] as const),
        ...summary.left_out.map(({ reason, ...figure }) => [reason, figure] as const),
      ]);

      // On-board: the source, a template for each kind of message, and the first list, where nothing is known.
      // The template of a purchase stops at the first comma, which is repaired below.
      await start();
      await call('manage_accounts', {
        action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID,
        base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-07-01',
      });
      const tail = ' (?<original_currency>[A-Z]+) at (?<merchant>.+)';
      const spent = { name: 'spent', pattern: `LEDGER TX (?<original_amount>\\d+(?:\\.\\d+)?)[\\d,.]*${tail}`, amount_sign: 'debit' };
      await saveTemplate(spent);
      await saveTemplate({ name: 'received', pattern: `LEDGER IN (?<original_amount>[\\d,.]+)${tail}`, amount_sign: 'credit' });
      await saveTemplate({
        name: 'cancelled', pattern: `LEDGER CANCELLED (?<original_amount>[\\d,.]+)${tail}`, amount_sign: 'credit', reversal: true,
      });
      const unknown = await list(REVIEW, { include_raw_text: true });
      expect(unknown.transactions.map(({ state }) => state)).toEqual(Array(10).fill('unidentified'));
      expect(unknown.summary.groups).toMatchObject([{ category: 'uncategorised', count: 9 }]);
      const ids = Object.fromEntries(names.map((name) => (
        [name, unknown.transactions.find(({ raw_text: text }) => text === said[name].text)!.id]
      )));

      // Merchants and categories, which put most rows into a category.
      for (const name of ['Food', 'Taxi', 'Salary']) await call('manage_categories', { action: 'add_category', name });
      await call('manage_categories', { action: 'add_tag', name: 'Japan' });
      for (const [name, pattern, categories] of [
        ['Shop A', 'mock shop a', ['Food']], ['Grab', 'grab *', ['Taxi', 'Food']],
        ['Card bill', 'card payment', ['internal transfer']], ['Employer', 'employer', ['Salary']],
      ] as const) await call('manage_merchants', { action: 'add_merchant', name, patterns: [pattern], categories });

      // Step 1: every page of what needs review, with the summary.
      const pages = [await list(REVIEW, { limit: 6 })];
      pages.push(await list(REVIEW, { limit: 6, cursor: pages[0].next_cursor }));
      expect(pages[1].next_cursor).toBeNull();
      expect(pages[1].summary).toEqual(pages[0].summary);
      const states = (rows: Row[]): Record<string, string> => Object.fromEntries(
        rows.map(({ id, state }) => [names.find((name) => ids[name] === id)!, state]),
      );
      expect(states(pages.flatMap(({ transactions }) => transactions))).toEqual({
        shopA: 'auto', shopB: 'unidentified', shopC: 'unidentified', ride: 'suggested', meal: 'suggested',
        cancelled: 'auto', cancellation: 'auto', card: 'auto', salary: 'auto', copy: 'auto',
      });
      // Before the owner's answers only the merchants decide, and shop B still has the amount up to its comma.
      const byMerchant = { ...said, shopB: { ...said.shopB, minor: 100, group: 'uncategorised' } };
      for (const name of ['ride', 'meal']) byMerchant[name] = { ...said[name], group: 'uncategorised' };
      for (const name of ['cancelled', 'copy']) byMerchant[name] = { ...said[name], group: 'Food' };
      expect(shownSums(pages[0])).toEqual(sums(names, byMerchant));

      // Steps 2 and 3: the owner answers all but one, and everything is written in one call.
      const write = {
        answers: [
          { transaction_id: ids.shopB, category: 'Food' }, { transaction_id: ids.ride, category: 'Taxi' },
          { transaction_id: ids.meal, category: 'Food' }, { transaction_id: ids.cancelled, refunded: true },
          { transaction_id: ids.cancellation },
        ],
        duplicates: [{ transaction_id: ids.copy, duplicate_of: ids.shopA }],
        tags: [{ add: ['Japan'], filter: { currency: 'JPY' } }],
        comments: [{ transaction_id: ids.shopB, text: 'оплата школы Ники, разбили на два перевода' }],
        acknowledge: pages.map(({ ack_token }) => ack_token),
        idempotency_key: 'day-1', expected_revision: pages[1].classification_revision,
      };
      const answered = await call('classify_transactions', write);
      expect(answered).toMatchObject({
        // Five answers, and shop A, the card bill and the salary by the tokens.
        checked: 8, open: 1, open_on_pages: 1, duplicates: { marked: 1 }, tags: [{ matched: 1, changed: 1 }],
        comments: { set: 1, removed: 0 },
      });
      expect(await call('classify_transactions', write)).toEqual(answered);

      // The repaired template proposes the amount of a checked transaction, and the owner accepts it.
      await saveTemplate({ ...spent, pattern: spent.pattern.replace('\\d+(?:\\.\\d+)?)[\\d,.]*', '[\\d,.]+)') });
      const left = await list(REVIEW);
      expect(left.transactions).toMatchObject([
        { id: ids.shopB, state: 'checked', amount: '1.00', correction: { new_values: { amount: '1234.50' } } },
        { id: ids.shopC, state: 'unidentified', tags: ['Japan'] },
      ]);
      expect(await call('classify_transactions', {
        corrections: [{ correction_id: left.transactions[0].correction!.id, decision: 'accept' }],
      })).toMatchObject({ corrections: { accepted: 1, rejected: 0 } });

      // Step 4: the same days regardless of state. A marked duplicate is shown only when asked for.
      const span = { date_from: '2026-07-01', date_to: '2026-07-31' };
      const kept = names.filter((name) => name !== 'copy');
      const last = await list(span);
      expect(states(last.transactions)).toEqual({ ...Object.fromEntries(kept.map((name) => [name, 'checked'])), shopC: 'unidentified' });
      expect(shownSums(last)).toEqual(sums(kept));
      // The owner's words stay with the row whose amount was corrected.
      expect(last.transactions.filter(({ comment }) => comment !== null))
        .toMatchObject([{ id: ids.shopB, amount: '1234.50', comment: 'оплата школы Ники, разбили на два перевода' }]);
      expect(last.summary.total).toEqual({ income: '20000.00', outcome: '1666.26', net: '18333.74', count: 6 });
      const figures = await call<{ filter: Record<string, unknown>; total: Figure; groups: Array<{ category: string; count: number; filter: Record<string, unknown> }> }>(
        'analyze_transactions', { filter: span, group_by: ['category'] },
      );
      expect(figures.total).toMatchObject(last.summary.total);
      expect(figures.groups).toMatchObject(last.summary.groups);
      const food = figures.groups.find(({ category }) => category === 'Food')!;
      expect((await list({ ...figures.filter, ...food.filter })).transactions.map(({ id }) => id).sort())
        .toEqual(kept.filter((name) => said[name].group === 'Food').map((name) => ids[name]).sort());
      const copies = await list({ ...span, marked_duplicate: true });
      expect(copies.transactions).toMatchObject([{ id: ids.copy, duplicate_of: ids.shopA, counts_in_totals: false }]);
      expect(shownSums(copies)).toEqual(sums(['copy']));

      // A restart changes nothing.
      await connection!.close();
      await app!.stop();
      await start();
      // The sync of the start asks LINE too: let it end before the next day begins.
      await expect.poll(() => app!.process.stderr, { timeout: 20_000 }).toContain('1 chats synced');
      const restarted = await list(span);
      expect([restarted.transactions, restarted.summary]).toEqual([last.transactions, last.summary]);
      expect((await list(REVIEW)).transactions.map(({ id }) => id)).toEqual([ids.shopC]);
      await call('classify_transactions', { answers: [{ transaction_id: ids.shopC, category: 'Food' }] });

      // The next day only what is new needs review, and a known merchant is categorised at once.
      const now = Date.now();
      await mock.deliver(MOCK_LEDGER_MID, ['LEDGER TX 60.00 THB at Mock Shop A', 'LEDGER TX 90.00 THB at New Place']
        .map((text, index) => ({ id: `next-${index}`, createdAtMs: now + index, text })));
      const next = await list(REVIEW);
      expect(next.transactions).toMatchObject([
        { merchant_code: 'Mock Shop A', amount: '60.00', state: 'auto', category: 'Food' },
        { merchant_code: 'New Place', amount: '90.00', state: 'unidentified', category: null },
      ]);
      expect(next.summary.total).toEqual({ income: '0.00', outcome: '150.00', net: '-150.00', count: 2 });

      const finalReport = await mock.report();
      expect(finalReport.verificationErrors).toEqual([]);
      expect(finalReport.ok).toBe(true);
    } finally {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 120_000);

  it('answers the weekly report, a category by month and a trip of M3, the same after a restart', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-figures-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    const line = await startLineGate(mock.origin);
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'ledger-figures', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
        expectedRouteCounts: FIGURES_ROUTE_COUNTS,
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      const start = async (): Promise<void> => {
        app = await startApplication({
          target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: line.origin, extraEnv: OFFLINE_RATES,
        });
        connection = await connectMcp(app.mcpUrl, bearer);
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      type Answer = Record<string, any>;
      const call = async (name: string, args: Record<string, unknown>): Promise<Answer> => {
        const result = await connection!.client.callTool({ name, arguments: args });
        expect(result.isError, extractText(result as Parameters<typeof extractText>[0])).toBeFalsy();
        return result.structuredContent as Answer;
      };

      /** The messages of the fixture, all of 17 July, and those delivered here. A yen is 0.215 baht at the served rate. */
      const now = Date.now();
      const DAY = 86_400_000;
      const at = (month: number, day: number, hour = 5): number => Date.UTC(2026, month - 1, day, hour);
      const fixture: Said[] = [
        { text: 'LEDGER TX 100.00 THB at Mock Shop A', at: at(7, 17), minor: 10_000, category: 'Food' },
        { text: 'LEDGER TX 1,234.50 THB at Mock Shop B', at: at(7, 17), minor: 123_450, category: 'Home' },
        { text: 'LEDGER TX 7 JPY at Mock Shop C', at: at(7, 17), minor: 151, category: 'uncategorised' },
      ];
      const delivered: Said[] = [
        { text: 'LEDGER TX 300.00 THB at Grab 11', at: at(7, 17, 6), minor: 30_000, category: 'Taxi' },
        { text: 'LEDGER TX 80.25 THB at Mock Shop A', at: at(7, 18), minor: 8025, category: 'Food' },
        { text: 'LEDGER TX 250.00 THB at Grab 12', at: at(7, 20), minor: 25_000, category: 'Taxi' },
        { text: 'LEDGER TX 20000 JPY at Hotel Edo', at: at(7, 21), minor: 430_000, category: 'Hotel', trip: true },
        { text: 'LEDGER TX 3000 JPY at Mock Shop A', at: at(7, 22), minor: 64_500, category: 'Food', trip: true },
        { text: 'LEDGER TX 45.50 THB at New Place', at: at(7, 23), minor: 4550, category: 'uncategorised' },
        { text: 'LEDGER TX 500.00 THB at CARD PAYMENT', at: at(7, 23), minor: 50_000, category: 'internal transfer', left: true },
        // Half an hour before and after the midnight in Bangkok that ends the week.
        { text: 'LEDGER IN 20,000.00 THB at Employer', at: at(7, 24, 16.5), minor: -2_000_000, category: 'Salary' },
        { text: 'LEDGER TX 70.00 THB at Mock Shop A', at: at(7, 24, 17.5), minor: 7000, category: 'Food' },
        { text: 'LEDGER TX 60.10 THB at Mock Shop A', at: at(9, 10), minor: 6010, category: 'Food' },
        // This week and the week before it, all older than the ten minutes that a later catch-up reads again.
        { text: 'LEDGER TX 33.00 THB at Mock Shop A', at: now - 7 * DAY, minor: 3300, category: 'Food' },
        { text: 'LEDGER TX 21.00 THB at Mock Shop A', at: now - 6 * DAY, minor: 2100, category: 'Food' },
        { text: 'LEDGER TX 90.00 THB at Mock Shop A', at: now - 1_200_000, minor: 9000, category: 'Food' },
      ];
      const counted = [...fixture, ...delivered].filter(({ left }) => !left);
      await mock.deliver(MOCK_LEDGER_MID, delivered.map(({ text, at: createdAtMs }, index) => ({ id: `figures-${index}`, createdAtMs, text })));

      await start();
      await call('manage_accounts', {
        action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID,
        base_currency: 'THB', owner_timezone: 'Asia/Bangkok', review_from: '2026-07-01',
      });
      const tail = ' (?<original_amount>[\\d,.]+) (?<original_currency>[A-Z]+) at (?<merchant>.+)';
      for (const template of [
        { name: 'spent', pattern: `LEDGER TX${tail}`, amount_sign: 'debit' }, { name: 'received', pattern: `LEDGER IN${tail}`, amount_sign: 'credit' },
      ]) {
        await confirmWrite((args) => connection!.client.callTool({ name: 'manage_templates', arguments: args }), {
          chatMid: MOCK_LEDGER_MID, action: 'upsert', template,
        });
      }
      for (const name of ['Food', 'Home', 'Taxi', 'Hotel', 'Salary']) await call('manage_categories', { action: 'add_category', name });
      await call('manage_categories', { action: 'add_tag', name: 'Japan' });
      for (const [pattern, category] of [
        ['mock shop a', 'Food'], ['mock shop b', 'Home'], ['grab *', 'Taxi'], ['hotel *', 'Hotel'], ['employer', 'Salary'], ['card payment', 'internal transfer'],
      ]) await call('manage_merchants', { action: 'add_merchant', name: pattern.replace(' *', ''), patterns: [pattern], categories: [category] });
      await call('classify_transactions', { tags: [{ add: ['Japan'], filter: { currency: 'JPY', date_from: '2026-07-18', date_to: '2026-07-24' } }] });

      const texts = async (filter: unknown): Promise<string[]> =>
        (await call('list_transactions', { filter, include_raw_text: true })).transactions.map((row: Answer) => row.raw_text as string).sort();
      const textsOf = (messages: Said[]): string[] => messages.map(({ text }) => text).sort();

      // The weekly report: the week from Saturday to Friday by category, beside the week before.
      const WEEK = { from: '2026-07-18', to: '2026-07-24' };
      const BEFORE = { from: '2026-07-11', to: '2026-07-17' };
      const REPORT = { filter: { date_from: WEEK.from, date_to: WEEK.to }, group_by: ['category'] };
      const [week, before] = [WEEK, BEFORE].map((span) => counted.filter(within(span)));
      const report = await call('analyze_transactions', REPORT);
      expect(report).toMatchObject({
        period: WEEK, previous_period: { ...BEFORE, unvalued: { count: 0 } }, previous_same_span: null, unvalued: { count: 0 }, other: null,
        filter: { ...REPORT.filter, counts_in_totals: true },
      });
      expect(report.total).toEqual(shownFigure(week, 7, before));
      expect(report.groups).toEqual(shownCategories(week, 7, before));
      // One figure written out, so that a mistake of the helpers shows.
      expect(report.groups[2]).toMatchObject({
        category: 'Food', outcome: '725.25', daily_average: { outcome: '103.61' }, previous: { outcome: '100.00' }, share: { income: '0.0', outcome: '13.6' },
      });
      expect(report.left_out).toEqual([{ reason: 'internal_transfer', ...shownSum(addUp(delivered.filter(({ left }) => left))) }]);
      expect(report).not.toHaveProperty('incomplete');

      // The rows behind one figure, in this week and, with the days of the week before, in that one.
      const taxi = { ...report.filter, ...report.groups.find(({ category }: Answer) => category === 'Taxi').filter };
      expect(await texts(taxi)).toEqual(textsOf(week.filter(({ category }) => category === 'Taxi')));
      expect(await texts({ ...taxi, date_from: BEFORE.from, date_to: BEFORE.to })).toEqual(textsOf(before.filter(({ category }) => category === 'Taxi')));

      // A category by month: a month without a transaction is there too, with zeros.
      const BY_MONTH = { filter: { categories: ['Food'], date_from: '2026-07-01', date_to: '2026-09-30' }, group_by: ['month'] };
      const byMonth = await call('analyze_transactions', BY_MONTH);
      const months = [{ from: '2026-07-01', to: '2026-07-31' }, { from: '2026-08-01', to: '2026-08-31' }, { from: '2026-09-01', to: '2026-09-30' }];
      const food = counted.filter(({ category }) => category === 'Food').filter(within({ from: '2026-07-01', to: '2026-09-30' }));
      expect(byMonth.total).toEqual(shownFigure(food, 92));
      expect(byMonth.groups).toEqual(months.map((month, index) => ({
        month, ...shownFigure(food.filter(within(month)), [31, 31, 30][index]), ...shownShare(food.filter(within(month)), food),
        filter: { date_from: month.from, date_to: month.to },
      })));

      // The trip by category: its days run from its first transaction to today.
      const TRIP = { filter: { tags: ['Japan'] }, group_by: ['category'] };
      const trip = await call('analyze_transactions', TRIP);
      const onTrip = counted.filter((each) => each.trip);
      const { days } = trip.total.daily_average as { days: number };
      expect([Date.parse(bangkokDay(now)), Date.parse(bangkokDay(Date.now()))]).toContain(Date.parse('2026-07-21') + (days - 1) * DAY);
      const compared = { previous: null };
      expect(trip.total).toEqual({ ...shownFigure(onTrip, days), ...compared });
      expect(trip.groups).toEqual(shownCategories(onTrip, days).map((group) => ({ ...group, ...compared })));

      // The running week beside as many days of the week before. Its days are those of the clock before or after the call.
      const asked = bangkokDay(Date.now());
      const running = await call('analyze_transactions', { filter: { period: 'this_week' } });
      const span = running.previous_same_span as Span & { total: unknown };
      const passed = running.total.daily_average.days as number;
      const [period, previous] = [running.period, running.previous_period].map((days) => ({ from: (days as Span).from, to: (days as Span).to }));
      expect([asked, bangkokDay(Date.now())].map(runningWeek)).toContainEqual({ period, previous, passed });
      expect([span.from, span.to].map((day) => Date.parse(day))).toEqual([0, passed - 1].map((ahead) => Date.parse(running.previous_period.from as string) + ahead * DAY));
      expect(running.total).toEqual(shownFigure(counted.filter(within(running.period as Span)), passed, counted.filter(within(running.previous_period as Span))));
      expect(span.total).toEqual(shownSum(addUp(counted.filter(within(span)))));

      // Without LINE the figures are those of the stored ledger, and the answer says that they may not be full.
      line.down();
      const { incomplete, ...during } = await call('analyze_transactions', REPORT);
      expect(during).toEqual({ ...report, sources: during.sources });
      expect(incomplete).toMatchObject([{ source_id: MOCK_LEDGER_MID, error: { code: 'unavailable' }, message: expect.stringContaining('may not be full') as string }]);
      line.up();

      // The same requests after a restart. Only the time of the catch-up differs, and the days of the trip at midnight.
      await connection!.close();
      await app!.stop();
      await start();
      await expect.poll(() => app!.process.stderr, { timeout: 20_000 }).toContain('1 chats synced');
      for (const [request, answer] of [[REPORT, report], [BY_MONTH, byMonth]]) {
        const again = await call('analyze_transactions', request);
        expect(uncaught(again)).toEqual(uncaught(answer));
      }
      const tripAgain = await call('analyze_transactions', TRIP);
      if (tripAgain.total.daily_average.days === days) expect(uncaught(tripAgain)).toEqual(uncaught(trip));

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