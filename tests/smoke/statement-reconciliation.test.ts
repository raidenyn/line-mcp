import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3';
import { createTokenCodec } from '@raidenyn/mcp-runtime';
import { persistAuthData } from '@raidenyn/line-mcp';
import {
  connectMcp, createTemporaryDataRoot, reserveFreePort, startApplication, startMockLineServer,
  type McpConnection, type RunningApp, type RunningMock,
} from '../support/process-harness';
import { startLineGate, type LineGate } from '../support/line-gate';
import { buildMockFixtures, MOCK_ACCOUNT_MID, MOCK_LEDGER_MID, type MockFixtures } from '../support/mock-line-server/fixtures';
import { prepareSeededDataRoot } from '../support/seeded-data-root';

/**
 * The proof of M1 of the statement reconciliation RFC on the compiled server: one ledger that release v1.1.0 wrote
 * goes through a whole review of a bill, with every interruption on the way. The tests build on each other.
 */
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
/** The scenario starts on this day, a day after v1.1.0 wrote the ledger; the mock and the servers get the same clock. */
const CLOCK_OFFSET_MS = Date.UTC(2026, 11, 28, 5) - Date.now();
const now = (): number => Date.now() + CLOCK_OFFSET_MS;
const OTHER_OWNER = 'u_mock_other_0002';
const FULL_CARD = '4111 1111 1111 1111';
const OWNER_SAID = 'The owner said so';
const TOOL = 'reconcile_transactions';

/** What LINE held when v1.1.0 read the chat; `tests/support/ledger-v1.1.0.sql` has the ledger that it left. */
const OLD_ALERTS = [
  { id: 'm1-grocer', createdAtMs: Date.UTC(2026, 6, 18, 5), text: '<x1111> PAY 120.00 THB at Grocer on 2026-07-18' },
  { id: 'm1-bookshop', createdAtMs: Date.UTC(2026, 6, 19, 5), text: '<x1111> PAY 35.00 USD at Bookshop on 2026-07-19' },
  { id: 'm1-kiosk', createdAtMs: Date.UTC(2026, 6, 20, 5), text: '<x2222> PAY 700 JPY at Kiosk on 2026-07-20' },
];
const TEMPLATES = {
  templates: [{
    name: 'pay', amount_sign: 'debit',
    pattern: '<(?<account>\\S+)> PAY (?<original_amount>\\S+) (?<original_currency>\\S+) at (?<merchant>.+?) on (?<date>[0-9-]+)',
  }],
  currency_aliases: {},
};
/** The rows of that ledger. */
const OLD_ROWS = {
  grocer: '8b65600e-149a-4842-ade8-78ae758f6d65', bookshop: 'ba3e53cd-5759-4747-96f4-1bcf763556fa',
  kiosk: '6a61bf50-b7d4-458e-8637-04290c20adf9',
};
const COMMENT = 'обед с Никой';
const JULY = { date_from: '2026-07-01', date_to: '2026-07-31' };
const AUGUST = { date_from: '2026-08-01', date_to: '2026-08-31' };
const BOTH = { date_from: '2026-07-01', date_to: '2026-08-31' };

type Args = Record<string, unknown>;
type Answer = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface World {
  mock: RunningMock; line: LineGate; fixtures: MockFixtures; dataRoot: string; port: number;
  app?: RunningApp; owner?: McpConnection; other?: McpConnection; output: string;
  visa: string; partner: string; bank: string; cash: Answer;
  statement: string; added: Answer[]; before: Answer[];
}
const world = { output: '' } as World;

const bankDb = (dataRoot = world.dataRoot): string => {
  const [generation] = fs.readdirSync(path.join(dataRoot, 'persistence-generations'));
  return path.join(dataRoot, 'persistence-generations', generation, 'bank', 'bank.db');
};

async function disconnect(): Promise<void> {
  await world.owner?.close().catch(() => {});
  await world.other?.close().catch(() => {});
  if (world.app) world.output += world.app.process.stdout + world.app.process.stderr;
}

async function stop(): Promise<void> {
  await world.app?.stop().catch(() => {});
  await disconnect();
  world.app = undefined;
}

/** Sends a call that the server does not survive (`crash-in-write.cjs`), so that nobody learns what became of it. */
async function dieDuring(call: () => Promise<Answer>): Promise<void> {
  const lost = expect(call()).rejects.toThrow('Connection closed');
  await world.app!.process.waitForExit(5_000);
  expect(world.app!.process.stderr).toContain('crash-in-write: ');
  // The client would wait a minute for the answer; closing it ends the call.
  await disconnect();
  await lost;
  world.app = undefined;
}

const bearerOf = (subject: string): string => createTokenCodec({
  secret: 'mock-mcp-signing-secret', issuer: `http://localhost:${world.port}`, audience: `http://localhost:${world.port}/mcp`, now,
}).issueAccessToken({ subject, scopes: ['line'], ttlSeconds: 3600 });

const preload = (script: string): string => '--require ' + JSON.stringify(path.join(PROJECT_ROOT, 'tests/support', script));

async function start({ writes = 'on', dataRoot = world.dataRoot, crash = '' } = {}): Promise<void> {
  world.app = await startApplication({
    target: 'composed', projectRoot: PROJECT_ROOT, dataRoot, port: world.port, lineApiBaseUrl: world.line.origin,
    extraEnv: {
      NODE_OPTIONS: [preload('shifted-clock.cjs'), preload('offline-rates.cjs'), ...(crash ? [preload('crash-in-write.cjs')] : [])].join(' '),
      CLOCK_OFFSET_MS: String(CLOCK_OFFSET_MS),
      CRASH_IN_WRITE: crash,
      BANK_RECONCILIATION_WRITES: writes,
    },
  });
  world.owner = await connectMcp(world.app.mcpUrl, bearerOf(MOCK_ACCOUNT_MID));
  world.other = await connectMcp(world.app.mcpUrl, bearerOf(OTHER_OWNER));
}

async function send(name: string, args: Args = {}, as: 'owner' | 'other' = 'owner'): Promise<Answer> {
  return (await world[as]!.client.callTool({ name, arguments: args })).structuredContent as Answer;
}
async function ok(name: string, args: Args = {}, as: 'owner' | 'other' = 'owner'): Promise<Answer> {
  const answer = await send(name, args, as);
  expect(answer.error, `${name} ${JSON.stringify(args)}`).toBeUndefined();
  return answer;
}
const reconcile = (action: string, args: Args = {}): Promise<Answer> => ok(TOOL, { action, ...args });
const rows = async (args: Args = {}): Promise<Answer[]> => (await ok('list_transactions', args)).transactions;
const row = async (id: string): Promise<Answer> => (await rows({ transaction_ids: [id] }))[0];
const total = async (filter: Args = {}): Promise<Answer> => {
  const { income, outcome, count } = (await ok('analyze_transactions', { filter })).total;
  return { income, outcome, count };
};

const entry = (day: string, description: string, billed: string, more: Args = {}): Args =>
  ({ page: 1, transaction_date: day, posting_date: day, description, direction: 'debit', billed_amount: billed, ...more });

/** The bill of both cards. `lamp` is the day that the first print has wrong. */
const bill = (lamp = '2026-07-27'): Args => ({
  account_id: world.bank, statement_date: '2026-08-05', bank_reference: 'REF-7788', currency: 'THB',
  period_from: '2026-07-06', period_to: '2026-08-05', period_basis: 'statement', page_count: 1, pages: [1],
  opening_balance: '0.00', closing_balance: '1575.00',
  sections: [{
    card_id: world.visa, opening_balance: '0.00', closing_balance: '1370.00',
    entries: [
      entry('2026-07-18', 'GROCER', '120.00'),
      entry('2026-07-19', 'BOOKSHOP', '1250.00', { original_amount: '35.00', original_currency: 'USD' }),
      entry(lamp, 'LAMP STUDIO', '900.00'), entry('2026-08-03', 'LAMP STUDIO', '900.00', { direction: 'credit' }),
    ],
  }, {
    card_id: world.partner, opening_balance: '0.00', closing_balance: '205.00',
    entries: [
      entry('2026-07-20', 'KIOSK', '160.00', { original_amount: '700', original_currency: 'JPY' }), entry('2026-07-22', 'TEA HOUSE', '45.00'),
    ],
  }],
});

const compare = (args: Args = {}): Promise<Answer> => reconcile('compare', { statement_id: world.statement, ...args });
const resultsOf = ({ items }: Answer): string[][] => (items as Answer[])
  .filter((item) => item.entry !== null).map((item) => [item.entry.description, item.result]);
const allowed = ({ items }: Answer, action: string): Answer[] =>
  (items as Answer[]).filter((item) => item.automatic_action?.action === action && item.automatic_action.allowed);

async function save(key: string): Promise<Answer> {
  const { validation_token, problems } = await reconcile('preview', { statement: bill() });
  expect(problems).toEqual([]);
  return reconcile('save', { statement: bill(), validation_token, idempotency_key: key });
}
const adjustment = (one: Answer, operation: string, more: Args = {}): Args => ({
  transaction_id: one.id, expected_revision: one.revision, operation, reason: OWNER_SAID, evidence: OWNER_SAID, ...more,
});

/** A data root as an older build left it, with the sign-in of both owners; `dump` is the ledger that it wrote. */
async function installOldLedger(dump: string): Promise<void> {
  prepareSeededDataRoot({ dataRoot: world.dataRoot, appPort: world.port, fixtures: world.fixtures });
  persistAuthData({ ...world.fixtures.seededAuth, mid: OTHER_OWNER }, 'Other', path.join(world.dataRoot, 'auth'));
  await start();
  await stop();
  fs.mkdirSync(path.join(world.dataRoot, 'templates'), { recursive: true });
  fs.writeFileSync(path.join(world.dataRoot, 'templates', `${MOCK_LEDGER_MID}.json`), JSON.stringify(TEMPLATES));
  for (const end of ['', '-wal', '-shm']) fs.rmSync(bankDb() + end, { force: true });
  const old = new Database(bankDb());
  old.exec(fs.readFileSync(path.join(PROJECT_ROOT, 'tests/support', dump), 'utf8'));
  old.close();
}

/** A mock LINE that holds `alerts`, and a data root of its own with the ledger of `dump`. */
async function setUp(scenarioId: string, alerts: Parameters<RunningMock['deliver']>[1], dump: string): Promise<void> {
  Object.assign(world, { app: undefined, owner: undefined, other: undefined, output: '' });
  vi.stubEnv('NODE_OPTIONS', preload('shifted-clock.cjs'));
  vi.stubEnv('CLOCK_OFFSET_MS', String(CLOCK_OFFSET_MS));
  world.mock = await startMockLineServer(PROJECT_ROOT);
  vi.unstubAllEnvs();
  world.line = await startLineGate(world.mock.origin);
  world.port = await reserveFreePort();
  world.dataRoot = createTemporaryDataRoot(`line-smoke-${scenarioId}-`);
  const epochSeconds = Math.floor(now() / 1000);
  world.fixtures = buildMockFixtures({ origin: world.mock.origin, epochSeconds });
  await world.mock.configure({
    scenarioId, mode: 'seeded', epochSeconds, expectedRefreshCount: 1, expectedLoginBranches: [], expectedRejections: {},
  });
  await world.mock.deliver(MOCK_LEDGER_MID, alerts);
  await installOldLedger(dump);
}

async function takeDown(): Promise<void> {
  await stop();
  await world.line?.close();
  await world.mock?.shutdown();
  if (world.dataRoot) fs.rmSync(world.dataRoot, { recursive: true, force: true });
}

/** Stops the server: its output has no secret and none of `words`, and the mock saw nothing wrong. */
async function saysNothingOf(words: string[]): Promise<void> {
  const { seededAuth, tokenFixtures } = world.fixtures;
  await stop();
  expect(world.output).toContain('LINE MCP server listening');
  const secrets = [
    'mock-mcp-signing-secret', seededAuth.accessToken, seededAuth.refreshToken, seededAuth.certificate!,
    tokenFixtures.rotatedAccessToken, tokenFixtures.rotatedRefreshToken,
  ];
  for (const text of [...secrets, ...words]) {
    expect(world.output.toLowerCase().includes(text.toLowerCase()), text.slice(0, 12)).toBe(false);
  }
  const report = await world.mock.report();
  expect(report.verificationErrors).toEqual([]);
  expect(report.ok).toBe(true);
}

describe.sequential('verified M1 of the statement reconciliation', () => {
  beforeAll(() => setUp('verified-m1', OLD_ALERTS, 'ledger-v1.1.0.sql'), 60_000);
  afterAll(takeDown, 30_000);

  it('scenario 1: upgrades the ledger of v1.1.0 and keeps what the owner decided', async () => {
    await start();
    world.before = await rows({ include_changes: true });
    expect(world.before).toMatchObject([
      {
        id: OLD_ROWS.grocer, origin: 'line', state: 'checked', category: 'Food', tags: ['Home'], comment: COMMENT, amount: '120.00',
        statement_links: [], hidden: false, changes: [{ kind: 'new' }],
      },
      { id: OLD_ROWS.bookshop, origin: 'line', state: 'unidentified', base_amount: '7.53', changes: [{ kind: 'new' }] },
      // v1.1.0 found no rate for it; 700 JPY at the served 0.215.
      { id: OLD_ROWS.kiosk, origin: 'line', base_amount: '150.50', changes: [{ kind: 'new' }, { kind: 'valued' }] },
    ]);
    expect(fs.readdirSync(path.dirname(bankDb())).filter((name) => name.includes('before-step'))).toEqual(['bank.db.before-step-14']);
    const { accounts: [bank] } = await ok('manage_accounts', { action: 'list_accounts' });
    const { cards } = await ok('manage_accounts', { action: 'list_cards' });
    [world.bank, world.visa, world.partner] = [bank.id, cards[0].id, cards[1].id];
  });

  it('scenario 1: records cash, saves a bill of two cards and compares it', async () => {
    const { account } = await ok('manage_accounts', { action: 'add_account', provider: 'standalone', name: 'Wallet' });
    const { transactions: [lunch] } = await ok('add_transactions', {
      transactions: [{ account_id: account.id, date: '2026-07-15', description: 'Lunch', direction: 'out', amount: '350.00', currency: 'THB' }],
      idempotency_key: 'cash',
    });
    await ok('classify_transactions', { answers: [{ transaction_id: lunch.id, category: 'Food' }] });
    world.cash = await row(lunch.id);
    expect(world.cash).toMatchObject({ origin: 'manual', state: 'checked', category: 'Food', account: { name: 'Wallet' } });

    const figures = await total(BOTH);
    world.statement = (await save('save')).statement_id;
    const compared = await compare();
    expect(resultsOf(compared)).toEqual([
      ['GROCER', 'matched'], ['BOOKSHOP', 'settlement_difference'], ['LAMP STUDIO', 'statement_only'], ['LAMP STUDIO', 'statement_only'],
      ['KIOSK', 'settlement_difference'], ['TEA HOUSE', 'statement_only'],
    ]);
    expect(compared).toMatchObject({ gaps: [], automatic_actions: { allowed: true } });
    expect(await total(BOTH)).toEqual(figures);
  });

  it('scenario 2: takes no automatic action while LINE cannot be read', async () => {
    world.line.down();
    const compared = await compare();
    expect(compared.automatic_actions).toEqual({ allowed: false, blocked_by: ['refresh_failed'] });
    const [grocer] = compared.items as Answer[];
    const links = [{ entry_id: grocer.entry.entry_id, transaction_id: OLD_ROWS.grocer }];
    const { comparison_token } = compared;
    const refused = [
      await send(TOOL, { action: 'link', statement_id: world.statement, comparison_token, links, idempotency_key: 'down-link' }),
      await send('add_transactions', {
        statement_id: world.statement, comparison_token, entries: [{ entry_id: compared.items[2].entry.entry_id }], idempotency_key: 'down-add',
      }),
    ];
    expect(refused.map(({ error }) => error?.code)).toEqual(['conflict', 'conflict']);
    world.line.up();
    expect((await compare()).automatic_actions.allowed).toBe(true);
    expect((await rows()).length).toBe(4);
  });

  it('scenario 1: links once when the server dies inside the batch and after it', async () => {
    await stop();
    await start({ crash: 'ledger_statement_matches:2:inside' });
    const { comparison_token, items } = await compare();
    const link = {
      action: 'link', statement_id: world.statement, comparison_token, idempotency_key: 'link',
      links: allowed({ items }, 'link').map((item) => ({ entry_id: item.entry.entry_id, transaction_id: item.transactions[0].id })),
    };
    await dieDuring(() => send(TOOL, link));
    await start({ crash: 'ledger_statement_matches:3:after' });
    expect((await rows()).flatMap((one) => one.statement_links)).toEqual([]);
    await dieDuring(() => send(TOOL, link));
    await start();
    expect((await rows()).flatMap((one) => one.statement_links)).toHaveLength(3);
    expect((await ok(TOOL, link)).linked).toHaveLength(3);
    expect((await send(TOOL, { ...link, idempotency_key: 'link-again' })).error.code).toBe('conflict');
  });

  it('scenario 1: adds once when the server dies inside the batch and after it', async () => {
    await stop();
    await start({ crash: 'ledger_transactions:2:inside' });
    const addition = async (): Promise<Args> => {
      const { comparison_token, items } = await compare();
      const entries = allowed({ items }, 'add').map((item) => ({ entry_id: item.entry.entry_id }));
      expect(entries).toHaveLength(3);
      return { statement_id: world.statement, comparison_token, entries, idempotency_key: 'add' };
    };
    const early = await addition();
    await dieDuring(() => send('add_transactions', early));
    await world.mock.deliver(MOCK_LEDGER_MID, [
      { id: 'm1-bus', createdAtMs: now(), text: '<x1111> PAY 25.00 THB at Night Bus on 2026-07-21' },
    ]);
    await start();
    // Nothing was stored, so this is a first call, and the bank has said something new since its comparison.
    expect((await send('add_transactions', early)).error).toMatchObject({ code: 'conflict', details: { reason: 'stale_comparison' } });
    expect((await rows()).map(({ merchant_code }) => merchant_code).slice(4)).toEqual(['Night Bus']);
    await stop();
    await start({ crash: 'ledger_transactions:3:after' });
    const add = await addition();
    await dieDuring(() => send('add_transactions', add));
    await start();
    expect(await rows()).toHaveLength(8);
    world.added = (await ok('add_transactions', add)).transactions;
    expect(world.added.map(({ base_amount, date }) => [date, base_amount]))
      .toEqual([['2026-07-27', '900.00'], ['2026-08-03', '900.00'], ['2026-07-22', '45.00']]);
    // The entry remembers its purchase, also under a new key and with a token of before.
    const replay = await ok('add_transactions', { ...add, idempotency_key: 'add-again' });
    expect(replay.transactions.map(({ id }: Answer) => id)).toEqual(world.added.map(({ id }) => id));
    expect(await rows()).toHaveLength(8);
  });

  it('scenario 1: categorises the added purchases by id and finds the whole bill', async () => {
    await ok('classify_transactions', { answers: world.added.map(({ id }) => ({ transaction_id: id, category: 'Food' })) });
    const compared = await compare();
    expect(resultsOf(compared).map(([, result]) => result)).toEqual(Array(6).fill('prior_decision'));
    expect(compared.arithmetic).toMatchObject({ entries: 6, linked_entries: 6, unvalued: 0 });
    // What is left is the value of the two purchases abroad, which this milestone shows and does not change.
    expect(compared.arithmetic.linked.at(-1).difference).toBe('1251.97');
    expect(await row(OLD_ROWS.grocer)).toMatchObject({ category: 'Food', tags: ['Home'], comment: COMMENT, origin: 'line' });
    expect(await total(JULY)).toEqual({ income: '0.00', outcome: '1598.03', count: 7 });
  });

  it('scenario 2: warns of a late alert until the owner decides about it', async () => {
    const tea = world.added[2];
    const { comparison_token } = await compare();
    await world.mock.deliver(MOCK_LEDGER_MID, [
      { id: 'm1-tea', createdAtMs: now(), text: '<x2222> PAY 45.00 THB at Tea House on 2026-07-22' },
    ]);
    const [late] = (await rows({ filter: { needs_review: true } })).filter((one) => one.merchant_code === 'Tea House' && one.origin === 'line');
    expect(late.possible_duplicates).toEqual([tea.id]);
    const compared = await compare();
    expect(compared.comparison_token).not.toBe(comparison_token);
    expect(compared.items[5].reasons).toEqual(['linked', 'possible_double']);
    expect((await total(JULY)).outcome).toBe('1643.03');
    await ok('classify_transactions', { duplicates: [{ transaction_id: late.id, duplicate_of: tea.id }] });
    expect((await total(JULY)).outcome).toBe('1598.03');
    expect((await compare()).items[5].reasons).toEqual(['linked']);
  });

  it('scenario 4: counts a refunded purchase in each month and in neither together', async () => {
    const [lamp, refund] = [await row(world.added[0].id), await row(world.added[1].id)];
    const pair = adjustment(lamp, 'pair_refund', { refund_id: refund.id, refund_revision: refund.revision });
    await ok('adjust_transactions', { adjustments: [pair], idempotency_key: 'pair' });
    expect(await total(JULY)).toEqual({ income: '0.00', outcome: '1598.03', count: 7 });
    expect(await total(AUGUST)).toEqual({ income: '900.00', outcome: '0.00', count: 1 });
    expect(await total(BOTH)).toEqual({ income: '0.00', outcome: '698.03', count: 6 });
    const { summary } = await ok('list_transactions', { filter: BOTH, include_summary: true });
    expect(summary.left_out).toMatchObject([{ reason: 'refund_pair', income: '900.00', outcome: '900.00', count: 2 }]);
    const compared = await compare();
    expect([compared.items[2], compared.items[3]].map((item) => [item.result, item.reasons, item.transactions[0].id]))
      .toEqual([['prior_decision', ['linked'], lamp.id], ['prior_decision', ['linked'], refund.id]]);
  });

  it('scenario 1: replaces the bill, also when the server dies on the way, and keeps every purchase once', async () => {
    const figures = await total(BOTH);
    const preview = await reconcile('preview', { statement_id: world.statement, statement: bill('2026-07-28') });
    await reconcile('stage', {
      statement_id: world.statement, statement: bill('2026-07-28'), validation_token: preview.replacement.validation_token,
      expected_revision: preview.current_revision, idempotency_key: 'stage',
    });
    await stop();
    await start({ crash: 'ledger_statement_matches:2:inside' });
    const review = await reconcile('activate', { statement_id: world.statement });
    const decisions = (review.items as Answer[]).filter((item) => item.link_id && item.candidates)
      .map((item) => ({ link_id: item.link_id, entry_id: item.candidates[0].entry_id }));
    expect(review.items[0]).toMatchObject({ kind: 'link', transaction: { id: world.added[0].id, amount: '900.00', base_amount: '900.00' } });
    const activate = {
      action: 'activate', statement_id: world.statement, confirm_token: review.confirm_token, expected_revision: review.current_revision,
      decisions, reason: OWNER_SAID, idempotency_key: 'activate',
    };
    await dieDuring(() => send(TOOL, activate));
    await start({ crash: 'ledger_statement_matches:2:after' });
    expect((await reconcile('get', { statement_id: world.statement })).version.version).toBe(1);
    await dieDuring(() => send(TOOL, activate));
    await start();
    expect((await reconcile('get', { statement_id: world.statement })).version.version).toBe(2);
    await ok(TOOL, activate);
    expect(await reconcile('get', { statement_id: world.statement })).toMatchObject({ statement: { state: 'open' }, version: { version: 2 } });
    expect(resultsOf(await compare()).map(([, result]) => result)).toEqual(Array(6).fill('prior_decision'));
    expect(await row(world.added[0].id)).toMatchObject({ date: '2026-07-28', state: 'checked', category: 'Food' });
    expect(await total(BOTH)).toEqual(figures);
  });

  it('scenario 3: reads everything and writes nothing with the new writes off', async () => {
    const of = { statement_id: world.statement };
    const other = { ...bill('2026-07-28'), bank_reference: 'REF-OFF' };
    const checked = await reconcile('preview', { ...of, statement: other });
    const { staged } = await reconcile('stage', {
      ...of, statement: other, validation_token: checked.replacement.validation_token,
      expected_revision: checked.current_revision, idempotency_key: 'stage-off-read',
    });
    const reads = async (): Promise<unknown[]> => {
      const compared = await compare();
      // The times of the fetch move with the clock.
      const review = { ...await reconcile('activate', of), sources: undefined };
      return [review,
        await rows({ include_adjustment_history: true, include_changes: true }), await total(BOTH), compared.items, compared.comparison_token,
        await reconcile('get', { statement_id: world.statement }), await reconcile('list'),
        await ok('manage_accounts', { action: 'list_accounts' }),
      ];
    };
    const before = await reads();
    const [cash, lamp] = [await row(world.cash.id), await row(world.added[0].id)];
    const compared = await compare();
    const { validation_token } = await reconcile('preview', { statement: { ...bill(), statement_date: '2026-08-06' } });
    await stop();
    await start({ writes: 'off' });
    const key = { idempotency_key: 'off' };
    const token = { comparison_token: compared.comparison_token };
    const link_id = compared.items[0].link.link_id;
    const writes: Array<[string, Args]> = [
      ['manage_accounts', { action: 'add_account', provider: 'standalone', name: 'Second' }],
      ['add_transactions', { transactions: [{ account_id: world.cash.account.id, date: '2026-07-16', description: 'Tram', direction: 'out', amount: '20.00', currency: 'THB' }], ...key }],
      ['add_transactions', { ...of, ...token, entries: [{ entry_id: compared.items[0].entry.entry_id }], ...key }],
      ['adjust_transactions', { adjustments: [adjustment(cash, 'hide')], ...key }],
      ['adjust_transactions', { adjustments: [adjustment(lamp, 'unpair_refund')], ...key }],
      [TOOL, { action: 'save', statement: { ...bill(), statement_date: '2026-08-06' }, validation_token, ...key }],
      [TOOL, { action: 'link', ...of, ...token, links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: cash.id }], ...key }],
      [TOOL, { action: 'unlink', ...of, ...token, link_id, expected_revision: 1, reason: OWNER_SAID, ...key }],
      [TOOL, { action: 'stage', ...of, statement: bill(), validation_token, expected_revision: compared.statement.revision, ...key }],
      [TOOL, { action: 'activate', ...of, confirm_token: 'any', expected_revision: 1, reason: OWNER_SAID, ...key }],
      [TOOL, { action: 'discard', ...of, version_id: 'any', expected_revision: 1, ...key }],
      [TOOL, { action: 'confirm_overlap', ...of, ...token, overlap_ids: ['any'], reason: OWNER_SAID, ...key }],
      [TOOL, { action: 'delete', ...of }],
    ];
    for (const [tool, args] of writes) {
      expect((await send(tool, args)).error?.details, `${tool} ${String(args.action)}`).toEqual({ reason: 'writes_disabled' });
    }
    expect(await reads()).toEqual(before);
    await stop();
    await start();
    const { current_revision } = await reconcile('activate', of);
    await reconcile('discard', { ...of, version_id: staged.version_id, expected_revision: current_revision, idempotency_key: 'discard-off-read' });
  });

  it('scenario 1: unlinks, deletes and imports the bill again without a second purchase', async () => {
    const [figures, ids] = [await total(BOTH), (await rows()).map(({ id }) => id)];
    const compared = await compare();
    const tea = compared.items[5];
    await reconcile('unlink', {
      statement_id: world.statement, comparison_token: compared.comparison_token, link_id: tea.link.link_id, expected_revision: tea.link.revision,
      reason: OWNER_SAID, idempotency_key: 'unlink',
    });
    const plan = await reconcile('delete', { statement_id: world.statement });
    await reconcile('delete', {
      statement_id: world.statement, confirm_token: plan.confirm_token, expected_revision: plan.current_revision, idempotency_key: 'delete',
    });
    expect(await total(BOTH)).toEqual(figures);
    world.statement = (await save('save-again')).statement_id;
    const again = await compare();
    expect(resultsOf(again)).toEqual([
      ['GROCER', 'matched'], ['BOOKSHOP', 'settlement_difference'], ['LAMP STUDIO', 'matched'], ['LAMP STUDIO', 'matched'],
      ['KIOSK', 'settlement_difference'], ['TEA HOUSE', 'matched'],
    ]);
    const add = {
      statement_id: world.statement, comparison_token: again.comparison_token, idempotency_key: 'add-twice',
      entries: [{ entry_id: again.items[2].entry.entry_id }],
    };
    expect((await send('add_transactions', add)).error.code).toBe('conflict');
    const links = allowed(again, 'link').map((item) => ({ entry_id: item.entry.entry_id, transaction_id: item.transactions[0].id }));
    expect(links).toHaveLength(6);
    await reconcile('link', { statement_id: world.statement, comparison_token: again.comparison_token, links, idempotency_key: 'link-reimport' });
    expect((await rows()).map(({ id }) => id)).toEqual(ids);
    expect(await total(BOTH)).toEqual(figures);
    const [lamp] = await rows({ transaction_ids: [world.added[0].id], include_adjustment_history: true });
    expect(lamp.adjustment_history.map(({ operation }: Answer) => operation)).toEqual(['pair_refund', 'relink', 'statement_deleted', 'link']);
    expect(await row(OLD_ROWS.grocer)).toMatchObject({ state: 'checked', tags: ['Home'], comment: COMMENT });
  });

  it('scenario 2: reviews an overlap, a line that a bill only repeats and a version that is not wanted', async () => {
    const [figures, grocer] = [await total(BOTH), await row(OLD_ROWS.grocer)];
    const second = {
      ...bill(), statement_date: '2026-08-20', bank_reference: 'REF-9900', period_from: '2026-08-01', period_to: '2026-08-20', closing_balance: '300.00',
      sections: [{
        card_id: world.visa, opening_balance: '0.00', closing_balance: '300.00',
        entries: [entry('2026-07-18', 'GROCER', '120.00', { informational: true }), entry('2026-08-10', 'GYM', '300.00')],
      }],
    };
    const { validation_token } = await reconcile('preview', { statement: second });
    const { statement_id } = await reconcile('save', { statement: second, validation_token, idempotency_key: 'save-second' });
    const blocked = await compare({ statement_id });
    expect(blocked.automatic_actions).toEqual({ allowed: false, blocked_by: ['overlap'] });
    const gym = { statement_id, entries: [{ entry_id: blocked.items[1].entry.entry_id }], idempotency_key: 'gym' };
    expect((await send('add_transactions', { ...gym, comparison_token: blocked.comparison_token })).error)
      .toMatchObject({ code: 'conflict', details: { refused: [{ reason: 'not_addable', blocked_by: ['overlap'] }] } });
    await reconcile('confirm_overlap', {
      statement_id, comparison_token: blocked.comparison_token, overlap_ids: [world.statement], reason: OWNER_SAID, idempotency_key: 'overlap',
    });
    const compared = await compare({ statement_id });
    expect(compared.automatic_actions).toEqual({ allowed: true, blocked_by: [] });
    expect((await compare()).automatic_actions.allowed).toBe(true);

    expect(compared.items[0]).toMatchObject({ result: 'prior_decision', reasons: ['informational'] });
    await reconcile('link', {
      statement_id, comparison_token: compared.comparison_token, idempotency_key: 'reference',
      links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: grocer.id, owner_confirmed: true, reason: OWNER_SAID }],
    });
    expect((await compare({ statement_id })).items[0].reasons).toContain('referenced');
    expect(await row(grocer.id)).toEqual(grocer);

    const changed = { ...second, bank_reference: 'REF-9901' };
    const preview = await reconcile('preview', { statement_id, statement: changed });
    await reconcile('stage', {
      statement_id, statement: changed, validation_token: preview.replacement.validation_token, expected_revision: preview.current_revision,
      idempotency_key: 'stage-second',
    });
    const { statement: { staged, revision } } = await reconcile('get', { statement_id });
    await reconcile('discard', { statement_id, version_id: staged.version_id, expected_revision: revision, idempotency_key: 'discard' });
    const left = await reconcile('get', { statement_id });
    expect(left.version.version).toBe(1);
    expect(left.statement).not.toHaveProperty('staged');

    const plan = await reconcile('delete', { statement_id });
    await reconcile('delete', { statement_id, confirm_token: plan.confirm_token, expected_revision: plan.current_revision, idempotency_key: 'delete-second' });
    expect(await total(BOTH)).toEqual(figures);
  });

  it('scenario 2: hides, assigns and pairs, and takes each of them back', async () => {
    await world.mock.deliver(MOCK_LEDGER_MID, [{ id: 'm1-juice', createdAtMs: now(), text: '<x3333> PAY 60.00 THB at Juice Bar on 2026-07-23' }]);
    const juice = (await rows()).find(({ merchant_code }) => merchant_code === 'Juice Bar')!;
    const figures = await total(BOTH);
    const adjust = async (id: string, operation: string, more: Args = {}): Promise<Answer> => {
      await ok('adjust_transactions', { adjustments: [adjustment(await row(id), operation, more)], idempotency_key: `${operation}-again` });
      return row(id);
    };
    expect(juice).toMatchObject({ account: null, card: null });
    expect(await adjust(juice.id, 'assign', { card_id: world.visa })).toMatchObject({ account: { name: 'Bank' }, card: { name: 'Visa' } });
    expect(await adjust(juice.id, 'revert')).toMatchObject({ account: null, card: null });

    expect(await adjust(world.cash.id, 'hide')).toMatchObject({ hidden: true });
    expect(await total(BOTH)).toMatchObject({ count: figures.count - 1 });
    expect(await adjust(world.cash.id, 'restore')).toMatchObject({ hidden: false, category: 'Food' });

    const [lamp, refund] = [world.added[0].id, world.added[1].id];
    expect(await adjust(lamp, 'unpair_refund')).toMatchObject({ refund_pair: null });
    expect(await total(BOTH)).toMatchObject({ income: '900.00', count: figures.count + 2 });
    await adjust(lamp, 'pair_refund', { refund_id: refund, refund_revision: (await row(refund)).revision });
    expect(await total(BOTH)).toEqual(figures);
  });

  it('scenario 2: hides an alert that is no payment and brings it back', async () => {
    await world.mock.deliver(MOCK_LEDGER_MID, [{ id: 'm1-stand', createdAtMs: now(), text: '<x1111> PAY 60.00 THB at Juice Stand on 2026-07-24' }]);
    const stand = (await rows()).find(({ merchant_code }) => merchant_code === 'Juice Stand')!;
    const itemOf = async (): Promise<Answer> => (await compare()).items.find((item: Answer) => item.transactions.some((one: Answer) => one.id === stand.id));
    expect(await itemOf()).toMatchObject({ result: 'ledger_only' });
    const [figures, compared] = [await total(BOTH), await itemOf()];
    const adjust = async (operation: string): Promise<Answer> => {
      await ok('adjust_transactions', { adjustments: [adjustment(await row(stand.id), operation)], idempotency_key: `${operation}-stand` });
      return row(stand.id);
    };
    const seen = async (filter: Args): Promise<boolean> => (await rows({ filter })).some(({ id }) => id === stand.id);

    expect(await adjust('hide')).toMatchObject({ hidden: true });
    const hidden = async (): Promise<void> => {
      expect(await total(BOTH)).toMatchObject({
        outcome: (Number(figures.outcome) - 60).toFixed(2), count: figures.count - 1,
      });
      expect([await seen({ needs_review: true }), await seen({}), await seen({ hidden: true })]).toEqual([false, false, true]);
      expect(await itemOf()).toMatchObject({ result: 'prior_decision', reasons: ['hidden'] });
    };
    await hidden();
    await stop();
    await start();
    await hidden();

    expect(await adjust('restore')).toMatchObject({ hidden: false });
    expect(await total(BOTH)).toEqual(figures);
    expect((await itemOf()).result).toBe(compared.result);
  });

  it('scenario 2: keeps the second owner apart', async () => {
    const { account } = await ok('manage_accounts', {
      action: 'add_account', provider: 'standalone', name: 'Wallet', base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
    }, 'other');
    const payment = { account_id: account.id, date: '2026-07-15', description: 'Dinner', direction: 'out', amount: '80.00', currency: 'THB' };
    const { transactions: [dinner] } = await ok('add_transactions', { transactions: [payment], idempotency_key: 'cash' }, 'other');
    expect((await ok('list_transactions', {}, 'other')).transactions.map(({ id }: Answer) => id)).toEqual([dinner.id]);
    expect((await ok(TOOL, { action: 'list' }, 'other')).statements).toEqual([]);
    for (const [tool, args] of [
      [TOOL, { action: 'get', statement_id: world.statement }], [TOOL, { action: 'compare', statement_id: world.statement }],
      [TOOL, { action: 'delete', statement_id: world.statement }],
      ['add_transactions', { transactions: [{ ...payment, account_id: world.bank }], idempotency_key: 'theirs' }],
      ['adjust_transactions', { adjustments: [adjustment(world.cash, 'hide')], idempotency_key: 'theirs' }],
    ] as Array<[string, Args]>) {
      expect((await send(tool, args, 'other')).error?.code, `${tool} ${String(args.action)}`).toBe('not_found');
    }
    expect((await rows()).map(({ id }) => id)).not.toContain(dinner.id);
  });

  it('scenario 3: offers no action that opens a bill', async () => {
    const { tools } = await world.owner!.client.listTools();
    const offered = JSON.stringify(tools.filter(({ name }) => ['add_transactions', 'adjust_transactions', TOOL].includes(name)));
    expect(offered).not.toMatch(/\breopen\b/i);
    for (const action of ['settle', 'reopen']) {
      expect((await send(TOOL, { action, statement_id: world.statement })).error.code).toBe('invalid_argument');
    }
    for (const operation of ['investigate']) {
      const adjustments = [adjustment(await row(world.cash.id), operation)];
      expect((await send('adjust_transactions', { adjustments, idempotency_key: operation })).error.code).toBe('invalid_argument');
    }
  });

  it('scenario 3: investigates a differing amount', async () => {
    const [{ id }] = (await ok('add_transactions', {
      transactions: [{
        account_id: world.bank, card_id: world.visa, date: '2026-06-10', description: 'Gallery', direction: 'out', amount: '120.00', currency: 'THB',
      }],
      idempotency_key: 'gallery',
    })).transactions as Answer[];
    const june = {
      account_id: world.bank, statement_date: '2026-06-30', currency: 'THB', period_from: '2026-06-01', period_to: '2026-06-30',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '125.00',
      sections: [{
        card_id: world.visa, opening_balance: '0.00', closing_balance: '125.00', entries: [entry('2026-06-10', 'Gallery', '125.00')],
      }],
    };
    const { validation_token } = await reconcile('preview', { statement: june });
    const { statement_id } = await reconcile('save', { statement: june, validation_token, idempotency_key: 'june' });
    const juneNow = (): Promise<Answer> => reconcile('compare', { statement_id });
    const why = { reason: OWNER_SAID, evidence: OWNER_SAID };
    const compared = await juneNow();
    const at = { statement_id, comparison_token: compared.comparison_token };
    const entry_id = compared.items[0].entry.entry_id as string;
    const { investigation } = await reconcile('investigate', {
      ...at, ...why, entry_id, transaction_id: id, expected_revision: (await row(id)).revision, idempotency_key: 'investigate',
    });
    const linking = async (key: string): Promise<Args> => ({
      action: 'link', statement_id, comparison_token: (await juneNow()).comparison_token, idempotency_key: key,
      links: [{ entry_id, transaction_id: id, owner_confirmed: true, reason: OWNER_SAID }],
    });
    expect((await send(TOOL, await linking('refused'))).error.details.refused).toMatchObject([{ reason: 'under_investigation' }]);
    const shown = async (): Promise<unknown[]> => [(await row(id)).investigation, (await juneNow()).items];
    const before = await shown();
    await stop();
    await start();
    expect(await shown()).toEqual(before);
    expect(before[0]).toEqual(investigation);

    await ok('adjust_transactions', {
      adjustments: [adjustment(await row(id), 'correct', { correction: { amount: '125.00' } })], idempotency_key: 'gallery-right',
    });
    await reconcile('resolve', {
      ...why, investigation_id: investigation.investigation_id, expected_revision: investigation.revision, outcome: 'corrected',
      idempotency_key: 'resolve',
    });
    await ok(TOOL, await linking('gallery-link'));
    expect((await juneNow()).items).toMatchObject([{ reasons: ['linked'] }]);
    expect(await row(id)).toMatchObject({ amount: '125.00', investigation: null });

    const plan = await reconcile('delete', { statement_id });
    await reconcile('delete', {
      statement_id, confirm_token: plan.confirm_token, expected_revision: plan.current_revision, idempotency_key: 'delete-june',
    });
    await ok('adjust_transactions', { adjustments: [adjustment(await row(id), 'revert')], idempotency_key: 'gallery-revert' });
    const again = (await row(id)).investigation;
    expect(again).toMatchObject({ investigation_id: investigation.investigation_id, entry_id: null });
    await reconcile('resolve', {
      ...why, investigation_id: again.investigation_id, expected_revision: again.revision, outcome: 'confirmed', idempotency_key: 'confirm',
    });
    expect(await row(id)).toMatchObject({ amount: '120.00', investigation: null });
  });

  it('scenario 3: closes a balanced bill', async () => {
    const paid = (date: string, description: string, amount: string): Args => ({
      account_id: world.bank, card_id: world.visa, date, description, direction: 'out', amount, currency: 'THB',
    });
    const [linked, hidden, lastDay] = (await ok('add_transactions', {
      transactions: [paid('2026-05-10', 'Florist', '100.00'), paid('2026-05-12', 'Parking', '20.00'), paid('2026-05-31', 'Ferry', '30.00')],
      idempotency_key: 'may',
    })).transactions as Answer[];
    const hide = async (id: string, key: string): Promise<void> => {
      await ok('adjust_transactions', { adjustments: [adjustment(await row(id), 'hide')], idempotency_key: key });
    };
    await hide(hidden.id, 'may-hide');
    const may = {
      account_id: world.bank, statement_date: '2026-05-31', currency: 'THB', period_from: '2026-05-01', period_to: '2026-05-31',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '100.00',
      sections: [{
        card_id: world.visa, opening_balance: '0.00', closing_balance: '100.00', entries: [entry('2026-05-10', 'Florist', '100.00')],
      }],
    };
    const { validation_token } = await reconcile('preview', { statement: may });
    const { statement_id } = await reconcile('save', { statement: may, validation_token, idempotency_key: 'may' });
    const mayNow = (): Promise<Answer> => reconcile('compare', { statement_id });
    const listed = async (): Promise<Answer> =>
      ((await reconcile('list')).statements as Answer[]).find((one) => one.statement_id === statement_id)!;
    const close = async (key: string): Promise<Answer> => {
      const { comparison_token, statement, closure } = await mayNow();
      expect(closure).toEqual({ closable: true, unresolved: [] });
      return reconcile('close', { statement_id, comparison_token, expected_revision: statement.revision, idempotency_key: key });
    };

    const compared = await mayNow();
    expect(compared.closure.unresolved).toContainEqual({ code: 'transaction_open', count: 1 });
    await reconcile('defer', {
      statement_id, comparison_token: compared.comparison_token, to: 'next_bill', reason: OWNER_SAID, idempotency_key: 'may-defer',
      transactions: [{ transaction_id: lastDay.id, expected_revision: (await row(lastDay.id)).revision }],
    });
    const deferred = await mayNow();
    await reconcile('link', {
      statement_id, comparison_token: deferred.comparison_token, idempotency_key: 'may-link',
      links: [{ entry_id: deferred.items[0].entry.entry_id, transaction_id: linked.id }],
    });
    const { closed_at } = await close('may-close');
    await stop();
    await start();
    expect(await listed()).toMatchObject({ state: 'reconciled', closed_at, reopened: null });

    await ok('adjust_transactions', { adjustments: [adjustment(await row(hidden.id), 'restore')], idempotency_key: 'may-restore' });
    expect(await listed()).toMatchObject({ state: 'open', closed_at: null, reopened: { reasons: ['transaction_open'] } });
    await hide(hidden.id, 'may-hide-again');
    expect(await close('may-close-again')).toMatchObject({ state: 'reconciled' });

    const plan = await reconcile('delete', { statement_id });
    await reconcile('delete', {
      statement_id, confirm_token: plan.confirm_token, expected_revision: plan.current_revision, idempotency_key: 'delete-may',
    });
    await hide(linked.id, 'may-hide-linked');
    await hide(lastDay.id, 'may-hide-last');
  });

  it('scenario 3: corrects a payment and takes it back', async () => {
    const before = await total(JULY);
    const cash = await row(world.cash.id);
    const amount = (Number(cash.amount) + 5).toFixed(2);
    await ok('adjust_transactions', {
      adjustments: [adjustment(cash, 'correct', { correction: { amount } })], idempotency_key: 'correct',
    });
    const corrected = await total(JULY);
    expect(Number(corrected.outcome) - Number(before.outcome)).toBeCloseTo(5, 2);
    const shown = await row(world.cash.id);
    expect(shown).toMatchObject({ amount, base_amount: amount, corrected: { original: { amount: cash.amount } } });
    await stop();
    await start();
    expect([await row(world.cash.id), await total(JULY)]).toEqual([shown, corrected]);

    await ok('adjust_transactions', { adjustments: [adjustment(shown, 'revert')], idempotency_key: 'correct-revert' });
    expect(await total(JULY)).toEqual(before);
    expect(await row(world.cash.id)).toMatchObject({ amount: cash.amount, corrected: null });
  });

  it('scenario 3: settles the foreign purchases at the billed amounts and takes one back', async () => {
    const before = await total(JULY);
    const offered = allowed(await compare(), 'settle');
    expect(offered.map((item) => item.entry.description)).toEqual(['BOOKSHOP', 'KIOSK']);
    const adjustments = offered.map((item) => adjustment(item.transactions[0], 'set_settlement', { link_id: item.link.link_id }));
    await ok('adjust_transactions', { adjustments, idempotency_key: 'settle' });
    const settled = await total(JULY);
    expect(Number(settled.outcome) - Number(before.outcome)).toBeCloseTo(1251.97, 2);
    const shown = await rows({ include_adjustment_history: true });
    await stop();
    await start();
    expect([await rows({ include_adjustment_history: true }), await total(JULY)]).toEqual([shown, settled]);

    const bookshop = await row(OLD_ROWS.bookshop);
    await ok('adjust_transactions', { adjustments: [adjustment(bookshop, 'unset_settlement')], idempotency_key: 'unsettle' });
    expect(Number((await total(JULY)).outcome) - Number(before.outcome)).toBeCloseTo(9.5, 2);
    expect(await row(OLD_ROWS.bookshop)).toMatchObject({ settlement: null, statement_links: bookshop.statement_links });
    const again = (await compare()).items as Answer[];
    expect(again.find((item) => item.entry?.description === 'BOOKSHOP')!.automatic_action)
      .toEqual({ action: 'settle', allowed: false, blocked_by: ['settlement_reversed'] });
  });

  it('scenario 3: puts the copy of before the upgrade back, and loses only what came later', async () => {
    const kept = await rows();
    await stop();
    const rehearsal = createTemporaryDataRoot('line-smoke-m1-copy-');
    fs.cpSync(world.dataRoot, rehearsal, { recursive: true });
    const ledger = bankDb(rehearsal);
    for (const end of ['-wal', '-shm']) fs.rmSync(ledger + end, { force: true });
    fs.copyFileSync(`${ledger}.before-step-14`, ledger);
    const old = new Database(ledger, { readonly: true });
    expect(old.prepare('SELECT MAX(step) FROM ledger_schema_steps').pluck().get()).toBe(13);
    old.close();
    await start({ dataRoot: rehearsal });
    const restored = await rows({ include_changes: true });
    expect(restored.slice(0, 3).map(({ id, comment, category, tags }) => ({ id, comment, category, tags })))
      .toEqual(world.before.map(({ id, comment, category, tags }) => ({ id, comment, category, tags })));
    // LINE still has the later alerts; the cash payment, the bill and its purchases are gone.
    expect(restored.slice(3)).toMatchObject([
      { merchant_code: 'Night Bus', origin: 'line' }, { merchant_code: 'Tea House', origin: 'line', duplicate_of: null },
      { merchant_code: 'Juice Bar', origin: 'line' }, { merchant_code: 'Juice Stand', origin: 'line', hidden: false },
    ]);
    expect((await reconcile('list')).statements).toEqual([]);
    expect((await ok('manage_accounts', { action: 'list_accounts' })).accounts).toHaveLength(1);
    await stop();
    await start();
    expect(await rows()).toEqual(kept);
    fs.rmSync(rehearsal, { recursive: true, force: true });
  });

  /** The next bill of the card Visa: one purchase abroad that was billed at 1,250.00, linked to its baht alert. */
  async function linkMuseum(): Promise<{ statement_id: string; id: string }> {
    await world.mock.deliver(MOCK_LEDGER_MID, [
      { id: 'm1-museum', createdAtMs: now(), text: '<x1111> PAY 1200.00 THB at Museum on 2026-08-15' },
    ]);
    const statement = {
      account_id: world.bank, statement_date: '2026-09-05', currency: 'THB', period_from: '2026-08-06', period_to: '2026-09-05',
      period_basis: 'statement', page_count: 1, pages: [1], opening_balance: '0.00', closing_balance: '1250.00',
      sections: [{
        card_id: world.visa, opening_balance: '0.00', closing_balance: '1250.00',
        entries: [entry('2026-08-15', 'MUSEUM', '1250.00', { original_amount: '35.00', original_currency: 'USD' })],
      }],
    };
    const { validation_token } = await reconcile('preview', { statement });
    const { statement_id } = await reconcile('save', { statement, validation_token, idempotency_key: 'save-museum' });
    const compared = await compare({ statement_id });
    const [{ id }] = (await rows()).filter(({ merchant_code }) => merchant_code === 'Museum');
    await reconcile('link', {
      statement_id, comparison_token: compared.comparison_token, idempotency_key: 'link-museum',
      links: [{ entry_id: compared.items[0].entry.entry_id, transaction_id: id, owner_confirmed: true, reason: OWNER_SAID }],
    });
    return { statement_id, id };
  }

  it('scenario 3: adopts the original amount of a baht alert and takes it back', async () => {
    const { statement_id, id } = await linkMuseum();
    const [item] = (await compare({ statement_id })).items;
    expect(item.automatic_action).toEqual({ action: 'settle', allowed: false, blocked_by: ['original_unconfirmed'] });
    const before = await total(AUGUST);

    const adopt = adjustment(await row(id), 'set_settlement', { link_id: item.link.link_id, adopt_original: true, owner_confirmed: true });
    await ok('adjust_transactions', { adjustments: [adopt], idempotency_key: 'adopt-museum' });
    const adopted = await row(id);
    expect(adopted).toMatchObject({
      amount: '35.00', currency: 'USD', base_amount: '1250.00', settlement: { original: { amount: '1200.00', currency: 'THB' } },
    });
    const after = await total(AUGUST);
    expect(Number(after.outcome) - Number(before.outcome)).toBeCloseTo(50, 2);
    const byCurrency = await ok('analyze_transactions', { filter: AUGUST, group_by: ['currency'] });
    expect(byCurrency.groups).toContainEqual(expect.objectContaining({ currency: 'USD', outcome: '1250.00' }));

    await stop();
    await start();
    expect([await row(id), await total(AUGUST)]).toEqual([adopted, after]);

    await ok('adjust_transactions', { adjustments: [adjustment(await row(id), 'unset_settlement')], idempotency_key: 'undo-museum' });
    expect(await total(AUGUST)).toEqual(before);
    expect(await row(id)).toMatchObject({
      amount: '1200.00', currency: 'THB', settlement: null, statement_links: adopted.statement_links,
    });
  });

  it('scenario 2: writes no secret and nothing of a purchase to its output', async () => {
    const statement = bill() as { sections: Array<{ entries: Args[] }> };
    statement.sections[0].entries[0].description = `GROCER ${FULL_CARD}`;
    const refused = await send(TOOL, { action: 'preview', statement });
    expect(refused.error.code).toBe('invalid_argument');
    expect(JSON.stringify(refused)).not.toContain(FULL_CARD);
    await saysNothingOf([FULL_CARD, 'Grocer', 'Bookshop', 'Lamp Studio', 'Kiosk', 'Tea House', 'Night Bus', 'Juice Bar', 'Juice Stand', 'Gym', 'Lunch', 'Museum', 'Gallery', 'REF-7788', 'REF-9900', COMMENT, OWNER_SAID, 'x1111']);
  });
});

/** What LINE held when the build of M1 read the chat; `tests/support/ledger-m1.sql` has the ledger that it left. */
const M1_ALERTS = [
  { id: 'm2-grocer', createdAtMs: Date.UTC(2026, 6, 18, 5), text: '<x1111> PAY 120.00 THB at Grocer on 2026-07-18' },
  { id: 'm2-hotel', createdAtMs: Date.UTC(2026, 6, 19, 5), text: '<x1111> PAY 100.00 USD at Hotel on 2026-07-19' },
];

/** The bill that the build of M1 saved, with `hotel` as what the purchase abroad was billed at. */
const hotelBill = (hotel = '3485.00'): Args => {
  const balances = { opening_balance: '0.00', closing_balance: (120 + Number(hotel)).toFixed(2) };
  return {
    account_id: world.bank, statement_date: '2026-08-05', currency: 'THB', period_from: '2026-07-06', period_to: '2026-08-05',
    period_basis: 'statement', page_count: 1, pages: [1], ...balances,
    sections: [{
      card_id: world.visa, ...balances,
      entries: [
        entry('2026-07-18', 'GROCER', '120.00'),
        entry('2026-07-19', 'HOTEL', hotel, { original_amount: '100.00', original_currency: 'USD' }),
      ],
    }],
  };
};

describe.sequential('verified M2 of the statement reconciliation', () => {
  beforeAll(() => setUp('verified-m2', M1_ALERTS, 'ledger-m1.sql'), 60_000);
  afterAll(takeDown, 30_000);

  let grocer: string;
  let hotel: string;

  const item = async (description: string): Promise<Answer> =>
    ((await compare()).items as Answer[]).find((one) => one.entry?.description === description)!;
  const adjust = async (operation: string, key: string, more: Args = {}): Promise<Answer> => {
    await ok('adjust_transactions', { adjustments: [adjustment(await row(hotel), operation, more)], idempotency_key: key });
    return row(hotel);
  };
  const linkHotel = async (key: string): Promise<void> => {
    const { comparison_token, items } = await compare();
    const { entry: found } = (items as Answer[]).find((one) => one.entry?.description === 'HOTEL')!;
    await reconcile('link', {
      statement_id: world.statement, comparison_token, idempotency_key: key,
      links: [{ entry_id: found.entry_id, transaction_id: hotel, owner_confirmed: true, reason: OWNER_SAID }],
    });
  };

  it('upgrades the ledger of M1', async () => {
    await start();
    const [first, second] = await rows();
    expect([first, second]).toMatchObject([
      { merchant_code: 'Grocer', state: 'checked', category: 'Food', amount: '120.00', statement_links: [expect.anything()] },
      { merchant_code: 'Hotel', amount: '100.00', currency: 'USD', base_amount: '21.50', statement_links: [] },
    ]);
    [grocer, hotel] = [first.id, second.id];
    expect(fs.readdirSync(path.dirname(bankDb())).filter((name) => name.includes('before-step'))).toEqual(['bank.db.before-step-20']);
    const { accounts: [bank] } = await ok('manage_accounts', { action: 'list_accounts' });
    const { cards: [visa] } = await ok('manage_accounts', { action: 'list_cards' });
    const { statements: [saved] } = await reconcile('list');
    [world.bank, world.visa, world.statement] = [bank.id, visa.id, saved.statement_id];
    expect((await reconcile('get', { statement_id: world.statement })).statement.state).toBe('open');
  });

  it('links and settles a foreign purchase', async () => {
    await linkHotel('m2-link');
    const found = await item('HOTEL');
    expect(found.automatic_action).toMatchObject({ action: 'settle', allowed: true });
    await adjust('set_settlement', 'm2-settle', { link_id: found.link.link_id });
    expect((await total(JULY)).outcome).toBe('3605.00');
  });

  it('accepts a newer bill automatically', async () => {
    const of = { statement_id: world.statement };
    const statement = hotelBill('3495.00');
    const preview = await reconcile('preview', { ...of, statement });
    await reconcile('stage', {
      ...of, statement, validation_token: preview.replacement.validation_token, expected_revision: preview.current_revision,
      idempotency_key: 'm2-stage',
    });
    const review = await reconcile('activate', of);
    expect(review.automatic).toEqual({ allowed: true, blocked_by: [] });
    await reconcile('activate', {
      ...of, confirm_token: review.confirm_token, expected_revision: review.current_revision, reason: OWNER_SAID,
      automatic: true, order_basis: 'printed', idempotency_key: 'm2-accept',
    });
    expect((await total(JULY)).outcome).toBe('3615.00');
    expect((await rows()).map(({ statement_links }) => statement_links.length)).toEqual([1, 1]);
    expect(await row(grocer)).toMatchObject({ state: 'checked', category: 'Food' });
    const [shown] = await rows({ transaction_ids: [hotel], include_adjustment_history: true });
    expect(shown.adjustment_history.at(-1).order_basis).toBe('printed');
  });

  it('undoes the settlement and sets it again after a restart', async () => {
    expect(await adjust('unset_settlement', 'm2-unsettle')).toMatchObject({ base_amount: '21.50', settlement: null });
    await stop();
    await start();
    const found = await item('HOTEL');
    expect(found.automatic_action).toEqual({ action: 'settle', allowed: false, blocked_by: ['settlement_reversed'] });
    expect(await adjust('set_settlement', 'm2-settle-again', { link_id: found.link.link_id, owner_confirmed: true }))
      .toMatchObject({ base_amount: '3495.00' });
  });

  it('unlinks and deletes', async () => {
    const { comparison_token, items } = await compare();
    const { link } = (items as Answer[]).find((one) => one.entry?.description === 'HOTEL')!;
    await reconcile('unlink', {
      statement_id: world.statement, comparison_token, link_id: link.link_id, expected_revision: link.revision, reason: OWNER_SAID,
      idempotency_key: 'm2-unlink',
    });
    expect((await row(hotel)).base_amount).toBe('21.50');
    await linkHotel('m2-link-again');
    await adjust('set_settlement', 'm2-settle-last', { link_id: (await item('HOTEL')).link.link_id, owner_confirmed: true });
    const plan = await reconcile('delete', { statement_id: world.statement });
    await reconcile('delete', {
      statement_id: world.statement, confirm_token: plan.confirm_token, expected_revision: plan.current_revision,
      idempotency_key: 'm2-delete',
    });
    expect((await row(hotel)).base_amount).toBe('3495.00');
    expect((await total(JULY)).outcome).toBe('3615.00');
  });

  it('says no merchant in the logs', async () => {
    await saysNothingOf(['Grocer', 'Hotel', OWNER_SAID, 'x1111']);
  });
});
