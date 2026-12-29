import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { MessageReader } from '@raidenyn/line-client';
import { registerBankTools, type BankToolDeps } from './index';
import { LedgerRefresher } from '../ledger/refresh';
import { LedgerStore } from '../ledger/ledger-store';
import { FINISHED_SCHEMA } from '../ledger/schema-test-support';
import type { SourceMessage, SourcePort } from '../ledger/source-port';
import { TemplateStore } from '../template-store';
import { PresetStore } from '../preset-store';
import { RegexExecutor } from '../regex-executor';

type Args = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

const NOW = Date.parse('2027-01-10T05:00:00Z');
const BANK = 'c-bank';

let root: string;
let dbPath: string;
let store: LedgerStore;
let refresher: LedgerRefresher;
let templates: TemplateStore;
let regex: RegexExecutor;
let server: McpServer;
let client: Client;
let principal: Principal;
/** The `source_id` of every call of the source port. */
let asked: string[];
let lineDown: boolean;
let now: number;
let rates: ReturnType<typeof vi.fn<() => Promise<number | null>>>;
/** What the fake source holds of the LINE chat. */
let lineMessages: SourceMessage[];

const context: RequestContext<Principal> = {
  get principal(): Principal {
    return principal;
  },
  get request(): RequestContext<Principal>['request'] {
    return {} as RequestContext<Principal>['request'];
  },
};

function port(): SourcePort {
  const failed = { ok: false, error: { code: 'unavailable', message: 'LINE is down' } } as const;
  return {
    catchUp: (source) => {
      asked.push(source.source_id);
      return Promise.resolve(lineDown ? failed : { ok: true, messages: [], caughtUpAt: now });
    },
    fetchRange: (source) => {
      asked.push(source.source_id);
      return Promise.resolve(lineDown ? failed : { ok: true, messages: lineMessages, reachedStart: true });
    },
    read: (source) => {
      asked.push(source.source_id);
      return source.source_id === BANK ? lineMessages : [];
    },
  };
}

async function open(options: { reconciliationWrites?: boolean } = {}): Promise<void> {
  store = new LedgerStore(dbPath, { steps: FINISHED_SCHEMA, now: () => now, ...options });
  templates = new TemplateStore(join(root, 'templates'));
  refresher = new LedgerRefresher({ store, openPort: port, templates, regex, rates });
  const createMessageReader = async (): Promise<MessageReader> => {
    return { getMessages: async () => [], getMessagesInRange: async () => [] };
  };
  const deps: BankToolDeps<Principal> = {
    createMessageReader, refresher, templates, regex,
    presets: new PresetStore(join(root, 'presets')), ledger: store,
  };
  server = new McpServer({ name: 'standalone-test', version: '0.0.0' });
  registerBankTools(server, context, deps);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: 'standalone-client', version: '0.0.0' });
  await client.connect(clientTransport);
}

async function close(): Promise<void> {
  await client.close().catch(() => {});
  await server.close().catch(() => {});
  await refresher.close();
  store.close();
}

async function restart(options: { reconciliationWrites?: boolean } = {}): Promise<void> {
  await close();
  await open(options);
}

const call = (name: string, args: Args = {}): Promise<CallToolResult> =>
  client.callTool({ name, arguments: args }) as Promise<CallToolResult>;

async function ok(name: string, args: Args = {}): Promise<Body> {
  const result = await call(name, args);
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent as Body;
}

async function refused(name: string, args: Args = {}): Promise<Body> {
  const result = await call(name, args);
  expect(result.isError).toBe(true);
  return (result.structuredContent as Body).error;
}

const accounts = (args: Args): Promise<Body> => ok('manage_accounts', args);

function asOwner(owner: string): void {
  principal = { subject: owner, scopes: [] };
}

/** Runs statements on the ledger file beside the open store. */
function sql<T>(work: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  try {
    return work(db);
  } finally {
    db.close();
  }
}


const SETUP = { base_currency: 'THB', owner_timezone: 'Asia/Bangkok' };
const TOOL = 'reconcile_transactions';
const TABLES = ['ledger_statements', 'ledger_statement_versions', 'ledger_statement_sections', 'ledger_statement_entries'];

/** The accounts and cards of the owner that `setUp` made. */
let bank: string;
let other: string;
let cardA: string;
let cardB: string;
let cardC: string;

async function account(name: string): Promise<string> {
  const body = await accounts({ action: 'add_account', provider: 'standalone', name, ...SETUP });
  return body.account.id as string;
}

async function card(accountId: string, name: string): Promise<string> {
  return (await accounts({ action: 'add_card', provider: 'standalone', account_id: accountId, name })).card.id as string;
}

async function setUp(): Promise<void> {
  bank = await account('Bank');
  other = await account('Other');
  cardA = await card(bank, 'A');
  cardB = await card(bank, 'B');
  cardC = await card(other, 'C');
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'statements-'));
  dbPath = join(root, 'bank.db');
  asOwner('u-alice');
  asked = [];
  lineDown = false;
  now = NOW;
  rates = vi.fn<() => Promise<number | null>>().mockResolvedValue(null);
  lineMessages = [];
  await open();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await close();
  rmSync(root, { recursive: true, force: true });
});

const entry = (amount: string, direction: 'debit' | 'credit', description: string, more: Body = {}): Body => ({
  page: 1, transaction_date: '2026-12-10', posting_date: '2026-12-11', description, direction, billed_amount: amount, ...more,
});

/** A complete THB bill of the two cards of the account "Bank". */
function bill(change?: (statement: Body) => void): Body {
  const statement: Body = {
    account_id: bank, statement_date: '2027-01-05', currency: 'THB', bank_reference: 'REF-77',
    period_from: '2026-12-06', period_to: '2027-01-05', period_basis: 'statement',
    page_count: 2, pages: [1, 2], opening_balance: '500.00', closing_balance: '515.50',
    sections: [
      { card_id: cardA, opening_balance: '100.00', closing_balance: '135.50',
        entries: [entry('50.00', 'debit', 'Lunch'), entry('5.50', 'debit', 'Card fee'), entry('20.00', 'credit', 'Payment received')] },
      { card_id: cardB, opening_balance: '400.00', closing_balance: '380.00',
        entries: [entry('10.00', 'debit', 'Taxi', { page: 2 }), entry('25.00', 'credit', 'Refund shoes'), entry('5.00', 'credit', 'Reversal')] },
    ],
  };
  change?.(statement);
  return statement;
}

/** The bill with a section of one card only, which adds up by itself. */
function single(cardId: string, change?: (statement: Body) => void): Body {
  return bill((s) => {
    s.sections = [{ card_id: cardId, opening_balance: '1.00', closing_balance: '2.00', entries: [entry('1.00', 'debit', 'Single')] }];
    s.opening_balance = '1.00';
    s.closing_balance = '2.00';
    change?.(s);
  });
}

const preview = (statement: Body, more: Args = {}): Promise<Body> => ok(TOOL, { action: 'preview', statement, ...more });
const listed = async (args: Args = {}): Promise<Body[]> => (await ok(TOOL, { action: 'list', ...args })).statements as Body[];
const got = (statementId: string, args: Args = {}): Promise<Body> => ok(TOOL, { action: 'get', statement_id: statementId, ...args });

/** The arguments of a save of what `preview` answers for the statement now. */
async function saving(statement: Body, more: Args = {}): Promise<Args> {
  const { statement_id } = more;
  const answer = await preview(statement, statement_id === undefined ? {} : { statement_id });
  return { action: 'save', statement, validation_token: answer.validation_token, idempotency_key: randomUUID(), ...more };
}

const saveNew = async (statement: Body, more: Args = {}): Promise<Body> => ok(TOOL, await saving(statement, more));

const counts = (): number[] => sql((db) =>
  [...TABLES, 'ledger_idempotency'].map((table) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number));

async function spending(): Promise<Body[]> {
  return [await ok('list_transactions'), await ok('analyze_transactions'), await ok('ledger_status')];
}

const codes = (answer: Body): string[] => (answer.problems as Array<{ code: string }>).map((problem) => problem.code);
const first = (s: Body): Body => s.sections[0].entries[0];
/** A change of one entry that keeps the arithmetic wrong on purpose. */
const otherAmount = (s: Body): void => { first(s).billed_amount = '51.00'; };
const draftBill = (change?: (statement: Body) => void): Body => bill((s) => { s.page_count = 3; change?.(s); });

describe('saved version scenario 1: preview', () => {
  beforeEach(setUp);

  it('checks a complete statement and writes nothing', async () => {
    const before = await spending();
    const rows = counts();
    const answer = await preview(bill());
    expect(answer).toMatchObject({
      save_as: 'open', state: 'open', statement_id: null, current_revision: null, problems: [], warnings: [], overlaps: [],
      automatic_actions: { allowed: true, blocked_by: [] }, entries: 6,
    });
    expect((answer.checks as Body[]).map((check) => [check.place, check.card_id, check.difference]))
      .toEqual([['sections[0]', cardA, '0.00'], ['sections[1]', cardB, '0.00'], ['statement', null, '0.00']]);
    expect(answer.validation_token).toEqual(expect.any(String));
    expect(await listed()).toEqual([]);
    expect(counts()).toEqual(rows);
    expect(await spending()).toEqual(before);
  });

  it('accepts a card without entries and a purchase in another currency', async () => {
    const answer = await preview(bill((s) => {
      Object.assign(first(s), { original_amount: '10.00', original_currency: 'usd' });
      s.sections[1] = { card_id: cardB, opening_balance: '0.00', closing_balance: '0.00', entries: [] };
      s.opening_balance = '100.00';
      s.closing_balance = '135.50';
    }));
    expect([answer.state, (answer.checks as Body[])[1].difference]).toEqual(['open', '0.00']);
  });

  it.each<[string, (s: Body) => void, string[]]>([
    ['a missing page', (s) => { s.page_count = 3; }, ['missing_pages']],
    ['no closing balance', (s) => { delete s.sections[0].closing_balance; }, ['balance_missing']],
    ['a date without a year', (s) => { first(s).posting_date = '12-31'; }, ['incomplete_date']],
    ['no period', (s) => { delete s.period_from; delete s.period_to; delete s.period_basis; }, ['period_unknown']],
    ['a wrong balance of a section', (s) => { s.sections[0].closing_balance = '135.51'; }, ['arithmetic', 'sections_total']],
  ])('answers a draft for %s', async (_name, change, expected) => {
    const answer = await preview(bill(change));
    expect([answer.save_as, answer.state, codes(answer)]).toEqual(['draft', 'draft', expected]);
    expect(answer.automatic_actions).toEqual({ allowed: false, blocked_by: ['draft'] });
  });

  it('warns about a posting outside the period and keeps the statement open', async () => {
    const answer = await preview(bill((s) => { first(s).posting_date = '2026-01-03'; }));
    expect(answer.warnings).toEqual([
      { code: 'posting_outside_period', place: 'sections[0].entries[0]', posting_date: '2026-01-03', fits: '2027-01-03' },
    ]);
    expect(answer.state).toBe('open');
  });

  it('refuses another billing currency, also for a save', async () => {
    const statement = bill((s) => { s.currency = 'USD'; });
    for (const args of [{ action: 'preview', statement }, { action: 'save', statement, validation_token: 't', idempotency_key: 'k' }]) {
      const error = await refused(TOOL, args);
      expect([error.code, error.details]).toEqual(['conflict', { reason: 'billing_currency', billing_currency: 'USD', base_currency: 'THB' }]);
    }
    expect(counts().slice(0, 4)).toEqual([0, 0, 0, 0]);
  });

  it('refuses a day after tomorrow of the account', async () => {
    const error = await refused(TOOL, { action: 'preview', statement: bill((s) => { s.statement_date = '2027-01-12'; }) });
    expect(error.details).toEqual({ field: 'statement.statement_date' });
    await preview(bill((s) => { s.statement_date = '2027-01-11'; }));
  });

  it('asks LINE and rates for nothing', async () => {
    await saveNew(bill());
    await listed();
    expect([asked, rates.mock.calls]).toEqual([[], []]);
  });
});

describe('closed statement in the reads', () => {
  beforeEach(setUp);

  /** Never closed, closed, opened again, and closed by a build that then opened it: their ids. */
  async function threeStates(): Promise<string[]> {
    const ids: string[] = [];
    for (const month of ['01', '02', '03', '04']) {
      const saved = await saveNew(single(cardA, (s) => {
        s.statement_date = `2026-${month}-28`;
        s.period_from = `2026-${month}-01`;
        s.period_to = `2026-${month}-27`;
        s.bank_reference = `REF-${month}`;
      }));
      ids.push(saved.statement_id as string);
    }
    const set = (id: string, change: string): void => { sql((db) => db.prepare(`UPDATE ledger_statements SET ${change} WHERE id = ?`).run(id)); };
    set(ids[1], "state = 'reconciled', closed_at = 5, closed_as = '{}'");
    set(ids[2], `reopened_at = 7, reopened_for = '["transaction_open","linked_difference"]'`);
    set(ids[3], "closed_at = 9, closed_as = '{}'");
    return ids;
  }

  // No restart here: the opening judges what these rows claim. A real closing over a restart is in reopened-statements.test.ts.
  it('shows the three states in list, get and compare', async () => {
    const ids = await threeStates();
    const reads = [
      { state: 'open', closed_at: null, reopened: null },
      { state: 'reconciled', closed_at: 5, reopened: null },
      { state: 'open', closed_at: null, reopened: { reasons: ['transaction_open', 'linked_difference'], at: 7 } },
      { state: 'open', closed_at: null, reopened: null },
    ];
    const all = await listed();
    for (const [index, id] of ids.entries()) {
      expect(all.find((one) => one.statement_id === id)).toMatchObject(reads[index]);
      expect((await got(id)).statement).toMatchObject(reads[index]);
      expect((await ok(TOOL, { action: 'compare', statement_id: id })).statement).toMatchObject(reads[index]);
    }
  });
});

describe('saved version scenario 2: save and resume', () => {
  beforeEach(setUp);

  it('saves a statement with ids of its own and no contents in the answer', async () => {
    const before = await spending();
    const statement = bill((s) => { s.sections[0].entries.push(entry('50.00', 'debit', 'Lunch')); s.sections[0].closing_balance = '185.50'; s.closing_balance = '565.50'; });
    const answer = await saveNew(statement);
    expect(answer).toEqual({
      statement_id: expect.any(String), version_id: expect.any(String), version: 1, revision: 1, state: 'open', reused: false,
      problems: [], overlaps: [],
    });
    const read = await got(answer.statement_id);
    const lunches = (read.entries as Body[]).filter((row) => row.description === 'Lunch');
    expect(new Set(lunches.map((row) => row.entry_id)).size).toBe(2);
    expect(await spending()).toEqual(before);
    const stored = sql((db) => db.prepare('SELECT response FROM ledger_idempotency WHERE tool = ?').pluck().all(TOOL)).join();
    for (const text of ['Lunch', 'REF-77', '135.50', '2027-01-05']) expect(stored).not.toContain(text);
  });

  it('stores a draft with its problems', async () => {
    const answer = await saveNew(draftBill());
    expect([answer.state, answer.problems]).toEqual(['draft', ['missing_pages']]);
    expect((await listed())[0]).toMatchObject({ state: 'draft', problems: ['missing_pages'], automatic_actions: { allowed: false, blocked_by: ['draft'] } });
  });

  it('answers the same version for an identical submission', async () => {
    const saved = await saveNew(bill());
    const shuffled = bill((s) => { s.sections.reverse(); s.sections[0].entries.reverse(); s.pages.reverse(); });
    const again = await preview(shuffled);
    expect(again).toMatchObject({ save_as: 'unchanged', statement_id: saved.statement_id, current_revision: 1 });
    now += 25 * 60 * 60 * 1000;
    for (const more of [{}, { statement_id: saved.statement_id }, { statement_id: saved.statement_id, expected_revision: 9 }]) {
      const answer = await ok(TOOL, { action: 'save', statement: shuffled, validation_token: 'old', idempotency_key: randomUUID(), ...more });
      expect(answer).toEqual({ ...saved, reused: true });
    }
    expect(counts().slice(0, 4)).toEqual([1, 1, 2, 6]);
  });

  it('corrects a draft into its next version and keeps the old one', async () => {
    const draft = await saveNew(draftBill());
    const old = await got(draft.statement_id);
    const named = { statement_id: draft.statement_id, expected_revision: 1 };
    const fixed = await saveNew(bill(), named);
    expect(fixed).toMatchObject({ statement_id: draft.statement_id, version: 2, revision: 2, state: 'open', reused: false });
    const older = await got(draft.statement_id, { version_id: draft.version_id });
    expect(older.entries).toEqual(old.entries);
    expect(older.statement).toMatchObject({ version: 2, state: 'open' });
    expect((older.versions as Body[]).map((v) => [v.version, v.state])).toEqual([[1, 'draft'], [2, 'open']]);
    const lost = await ok(TOOL, { action: 'save', statement: bill(), validation_token: 'x', idempotency_key: randomUUID(), ...named });
    expect(lost).toEqual({ ...fixed, reused: true });
  });

  it('does not treat an older version as unchanged', async () => {
    const draft = await saveNew(draftBill());
    await saveNew(draftBill(otherAmount), { statement_id: draft.statement_id, expected_revision: 1 });
    expect((await preview(draftBill())).save_as).toBe('draft');
  });

  it('refuses a changed draft that is not named in full', async () => {
    const draft = await saveNew(draftBill());
    const changed = await saving(draftBill(otherAmount));
    const unnamed = await refused(TOOL, changed);
    expect(unnamed.details).toEqual({ reason: 'statement_exists', statement_id: draft.statement_id, current_revision: 1 });
    const half = await refused(TOOL, { ...changed, statement_id: draft.statement_id });
    expect(half.details).toEqual({ reason: 'statement_exists', statement_id: draft.statement_id, current_revision: 1 });
    const revisionOnly = await refused(TOOL, { ...changed, expected_revision: 1 });
    expect([revisionOnly.code, revisionOnly.details]).toEqual(['invalid_argument', { field: 'statement_id' }]);
    expect(counts()[1]).toBe(1);
  });

  it('gives a draft a new identity, but never that of another statement', async () => {
    const draft = await saveNew(draftBill());
    const second = await saveNew(bill((s) => { s.statement_date = '2027-01-06'; }));
    const named = { statement_id: draft.statement_id, expected_revision: 1 };
    const taken = draftBill((s) => { s.statement_date = '2027-01-06'; });
    for (const args of [{ action: 'preview', statement: taken, statement_id: draft.statement_id },
      { action: 'save', statement: taken, validation_token: 't', idempotency_key: 'k', ...named }]) {
      const error = await refused(TOOL, args);
      expect(error.details).toEqual({ reason: 'statement_exists', statement_id: second.statement_id });
    }
    const moved = await refused(TOOL, { action: 'preview', statement_id: draft.statement_id, statement: single(cardC, (s) => { s.account_id = other; }) });
    expect(moved.details).toEqual({ field: 'statement.account_id' });
    await saveNew(draftBill((s) => { s.statement_date = '2027-01-07'; }), named);
    expect((await listed())[0]).toMatchObject({ statement_id: draft.statement_id, statement_date: '2027-01-07' });
  });

  it('never replaces an open statement', async () => {
    const saved = await saveNew(bill());
    const changed = bill(otherAmount);
    const answer = await preview(changed);
    expect(answer).toMatchObject({ save_as: null, validation_token: null, statement_id: saved.statement_id });
    const error = await refused(TOOL, {
      action: 'save', statement: changed, validation_token: 't', idempotency_key: 'k', statement_id: saved.statement_id, expected_revision: 1,
    });
    expect(error.details).toEqual({ reason: 'statement_open', statement_id: saved.statement_id });
    expect(error.action).toContain('delete');
    expect(counts()[1]).toBe(1);
  });

  it('shows overlaps of shared cards and days and saves all the same', async () => {
    const one = await saveNew(single(cardA));
    const two = await saveNew(single(cardA, (s) => { s.bank_reference = 'REF-78'; }));
    const apart = await saveNew(single(cardB));
    expect([two.overlaps, apart.overlaps]).toEqual([[one.statement_id], []]);
    const rows = await listed();
    expect(rows[0].overlaps).toEqual([{
      statement_id: two.statement_id, statement_date: '2027-01-05', period_from: '2026-12-06', period_to: '2027-01-05', state: 'open',
    }]);
    expect(rows[0].automatic_actions).toEqual({ allowed: false, blocked_by: ['overlap'] });
    expect(rows[2].automatic_actions).toEqual({ allowed: true, blocked_by: [] });
  });

  it('does not overlap with its own earlier version', async () => {
    const draft = await saveNew(draftBill());
    const answer = await preview(bill(), { statement_id: draft.statement_id });
    expect([answer.overlaps, answer.current_revision]).toEqual([[], 1]);
  });

  it('blocks automatic actions for a draft and for an overlap', async () => {
    const open = await saveNew(single(cardA));
    const draft = await saveNew(single(cardB, (s) => { s.page_count = 3; }));
    const blocked = (id: string): string[] => store.bankStatements.blockedBy('u-alice', id);
    expect([blocked(open.statement_id), blocked(draft.statement_id)]).toEqual([[], ['draft']]);
    const over = await saveNew(single(cardA, (s) => { s.bank_reference = 'REF-78'; }));
    const both = await saveNew(single(cardB, (s) => { s.bank_reference = 'REF-79'; s.page_count = 3; }));
    expect([blocked(over.statement_id), blocked(both.statement_id)]).toEqual([['overlap'], ['draft', 'overlap']]);
  });

  it('returns everything that was sent, also after a restart', async () => {
    const statement = draftBill((s) => {
      Object.assign(first(s), { transaction_time: '10:30', original_amount: '10.00', original_currency: 'USD' });
      s.sections[1].entries[0].posting_date = '12-31';
      delete s.sections[1].entries[0].transaction_date;
    });
    const saved = await saveNew(statement);
    const before = [await listed(), await got(saved.statement_id)];
    await restart();
    expect([await listed(), await got(saved.statement_id)]).toEqual(before);
    const read = before[1] as Body;
    expect(read.statement).toMatchObject({
      account: { id: bank, name: 'Bank' }, statement_date: '2027-01-05', bank_reference: 'REF-77', currency: 'THB',
      period_from: '2026-12-06', period_to: '2027-01-05', period_basis: 'statement', cards: [{ id: cardA, name: 'A' }, { id: cardB, name: 'B' }],
      covers_account: false, state: 'draft', revision: 1, version: 1, entries: 6,
    });
    expect(read.version).toMatchObject({ page_count: 3, pages: [1, 2], warnings: [], problems: [{ code: 'missing_pages', pages: [3] }, { code: 'incomplete_date', place: 'sections[1].entries[0]' }] });
    expect((read.version.checks as Body[]).at(-1)).toMatchObject({ opening_balance: '500.00', closing_balance: '515.50' });
    const rows = read.entries as Body[];
    expect(rows[0]).toEqual({
      entry_id: expect.any(String), section: 0, card_id: cardA, page: 1, transaction_date: '2026-12-10', transaction_time: '10:30',
      posting_date: '2026-12-11', description: 'Lunch', direction: 'debit', billed_amount: '50.00', original_amount: '10.00', original_currency: 'USD',
    });
    expect(rows[3]).toMatchObject({ section: 1, card_id: cardB, posting_date: '12-31', transaction_date: null, original_amount: null });
  });

  it('pages the list, its account and the entries of one version', async () => {
    const saved = await saveNew(draftBill());
    const elsewhere = await saveNew(single(cardC, (s) => { s.account_id = other; }));
    expect((await listed({ account_id: other })).map((row) => row.statement_id)).toEqual([elsewhere.statement_id]);
    const page = await ok(TOOL, { action: 'list', limit: 1 });
    expect((await listed({ limit: 1, cursor: page.next_cursor })).map((row) => row.statement_id)).toEqual([elsewhere.statement_id]);
    const all = (await got(saved.statement_id)).entries as Body[];
    const seen: Body[] = [];
    let cursor: string | undefined;
    do {
      const body = await got(saved.statement_id, { limit: 4, ...(cursor ? { cursor } : {}) });
      seen.push(...(body.entries as Body[]));
      cursor = body.next_cursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(all);
    const { next_cursor } = await got(saved.statement_id, { limit: 4 });
    await saveNew(bill(), { statement_id: saved.statement_id, expected_revision: 1 });
    const error = await refused(TOOL, { action: 'get', statement_id: saved.statement_id, cursor: next_cursor });
    expect(error.details).toEqual({ field: 'cursor' });
    const foreign = await refused(TOOL, { action: 'get', statement_id: saved.statement_id, version_id: elsewhere.version_id });
    expect([foreign.code, foreign.details]).toEqual(['not_found', { field: 'version_id' }]);
  });
});

describe('saved version scenario 3: refusals', () => {
  beforeEach(setUp);

  const both = (statement: Body): Args[] => [
    { action: 'preview', statement }, { action: 'save', statement, validation_token: 't', idempotency_key: 'k' },
  ];

  it.each<[string, (s: Body) => void, string]>([
    ['an unknown field', (s) => { s.file = 'x'; }, 'statement.file'],
    ['a card of another account', (s) => { s.sections[0].card_id = cardC; }, 'statement.sections[0].card_id'],
    ['a page that was not read', (s) => { first(s).page = 3; }, 'statement.sections[0].entries[0].page'],
    ['a card number', (s) => { first(s).description = 'Payment 4111 1111 1111 1111'; }, 'statement.sections[0].entries[0].description'],
    ['a password', (s) => { s.bank_reference = 'password: hunter2'; }, 'statement.bank_reference'],
  ])('refuses %s without storing or logging it', async (_name, change, field) => {
    const log = vi.spyOn(process.stderr, 'write');
    for (const args of both(bill(change))) {
      const error = await refused(TOOL, args);
      expect([error.code, error.details]).toEqual(['invalid_argument', { field }]);
      expect(JSON.stringify(error)).not.toMatch(/4111|hunter2/);
    }
    expect(counts().slice(0, 4)).toEqual([0, 0, 0, 0]);
    expect(log).not.toHaveBeenCalled();
  });

  it.each(['account_id', 'card_id'])('does not repeat a card number sent as %s', async (name) => {
    const statement = bill((s) => { (name === 'account_id' ? s : s.sections[0])[name] = '4111111111111111'; });
    const error = await refused(TOOL, { action: 'preview', statement });
    expect(error.code).toBe('not_found');
    expect(JSON.stringify(error)).not.toContain('4111');
  });

  it('hides the statements of another owner', async () => {
    const saved = await saveNew(draftBill());
    asOwner('u-bob');
    await setUp();
    expect(await listed()).toEqual([]);
    for (const args of [
      { action: 'get', statement_id: saved.statement_id },
      { action: 'preview', statement: bill(), statement_id: saved.statement_id },
      { action: 'save', statement: bill(), statement_id: saved.statement_id, expected_revision: 1, validation_token: 't', idempotency_key: 'k' },
    ]) {
      const error = await refused(TOOL, args);
      expect([error.code, error.details]).toEqual(['not_found', { field: 'statement_id' }]);
    }
    const own = await saveNew(draftBill());
    expect([own.overlaps, (await listed()).length]).toEqual([[], 1]);
  });

  it('answers the first of several reasons to refuse', async () => {
    const draft = await saveNew(draftBill());
    const second = await saveNew(single(cardA, (s) => { s.statement_date = '2027-01-06'; }));
    const usd = draftBill((s) => { s.currency = 'USD'; s.statement_date = '2027-01-06'; });
    const taken = single(cardA, (s) => { s.statement_date = '2027-01-06'; });
    const named = (statement: Body, more: Args): Args => ({ action: 'save', statement, validation_token: 't', idempotency_key: randomUUID(), ...more });
    const reason = async (args: Args): Promise<unknown> => {
      const { details } = await refused(TOOL, args);
      return details.reason ?? details.current_revision;
    };
    await restart({ reconciliationWrites: false });
    expect(await reason(named(usd, {}))).toBe('writes_disabled');
    await restart();
    expect(await reason(named(usd, { statement_id: draft.statement_id, expected_revision: 9 }))).toBe('billing_currency');
    expect(await reason(named(taken, { statement_id: draft.statement_id, expected_revision: 9 }))).toBe('statement_exists');
    expect(await reason(named(single(cardA, (s) => { s.statement_date = '2027-01-06'; s.page_count = 3; }), {
      statement_id: second.statement_id, expected_revision: 9,
    }))).toBe(1);
    expect(await reason(named(single(cardA, (s) => { s.statement_date = '2027-01-06'; s.page_count = 3; }), {}))).toBe('statement_open');
    expect(await reason(named(draftBill(otherAmount), {}))).toBe('statement_exists');
    expect(await reason(named(draftBill(otherAmount), { statement_id: draft.statement_id, expected_revision: 1 }))).toBe('stale_token');
  });

  it('refuses a token of other content, of another statement state or before an overlap', async () => {
    const args = await saving(bill());
    const changed = await refused(TOOL, { ...args, statement: bill(otherAmount) });
    expect(changed.details).toEqual({ reason: 'stale_token' });
    await saveNew(single(cardA));
    const late = await refused(TOOL, args);
    expect(late.details).toEqual({ reason: 'stale_token' });
    expect((await preview(bill())).overlaps).toHaveLength(1);
  });

  it('replays a retried save and refuses its key with other content', async () => {
    const args = await saving(draftBill(), { idempotency_key: 'retry' });
    const saved = await ok(TOOL, args);
    await saveNew(bill(), { statement_id: saved.statement_id, expected_revision: 1 });
    expect(await ok(TOOL, args)).toEqual(saved);
    const reused = await refused(TOOL, { ...args, statement: draftBill(otherAmount) });
    expect(reused.details).toEqual({ reason: 'idempotency_key_reused' });
    const stale = await refused(TOOL, {
      action: 'save', statement: bill(otherAmount), statement_id: saved.statement_id, expected_revision: 1,
      validation_token: 't', idempotency_key: 'other',
    });
    expect(stale.details).toEqual({ current_revision: 2 });
    expect(counts()[1]).toBe(2);
  });

  const linking = (links: unknown): Args => ({ action: 'link', statement_id: 's', comparison_token: 't', idempotency_key: 'k', links });
  const unlinking = (more: Args): Args => ({
    action: 'unlink', statement_id: 's', comparison_token: 't', link_id: 'l', expected_revision: 1, reason: 'r', idempotency_key: 'k', ...more,
  });

  const closing = (more: Args): Args => ({
    action: 'close', statement_id: 's', comparison_token: 't', expected_revision: 1, idempotency_key: 'k', ...more,
  });
  const deferring = (more: Args): Args => ({
    action: 'defer', statement_id: 's', comparison_token: 't', to: 'next_bill', reason: 'r', idempotency_key: 'k',
    transactions: [{ transaction_id: 't', expected_revision: 1 }], ...more,
  });
  const paying = (...transactions: unknown[]): Args => deferring({ transactions });
  const one = { transaction_id: 't', expected_revision: 1 };

  it.each<[Args, string]>([
    [{}, 'action'],
    [{ action: 'replace' }, 'action'],
    [{ action: 'compare' }, 'statement_id'],
    [{ action: 'compare', statement_id: 's', version_id: 'v' }, 'version_id'],
    [{ action: 'compare', statement_id: 's', include_raw_text: 'yes' }, 'include_raw_text'],
    [{ action: 'compare', statement_id: 's', limit: 0 }, 'limit'],
    [{ action: 'preview' }, 'statement'],
    [{ action: 'preview', statement: {}, expected_revision: 1 }, 'expected_revision'],
    [{ action: 'save', statement: {}, idempotency_key: 'k' }, 'validation_token'],
    [{ action: 'save', statement: {}, validation_token: 't' }, 'idempotency_key'],
    [{ action: 'get' }, 'statement_id'],
    [{ action: 'list', statement_id: 's' }, 'statement_id'],
    [{ action: 'list', limit: 0 }, 'limit'],
    [{ action: 'list', status: 'open' }, 'status'],
    [{ action: 'compare', statement_id: 's', comparison_token: 't' }, 'comparison_token'],
    [{ action: 'link', comparison_token: 't', links: [], idempotency_key: 'k' }, 'statement_id'],
    [{ action: 'link', statement_id: 's', links: [], idempotency_key: 'k' }, 'comparison_token'],
    [{ action: 'link', statement_id: 's', comparison_token: 't', idempotency_key: 'k' }, 'links'],
    [{ action: 'link', statement_id: 's', comparison_token: 't', links: [] }, 'idempotency_key'],
    [linking([]), 'links'],
    [linking({}), 'links'],
    [linking(Array.from({ length: 501 }, (_, at) => ({ entry_id: `e${at}`, transaction_id: `t${at}` }))), 'links'],
    [linking(['e1']), 'links[0]'],
    [linking([{ transaction_id: 't' }]), 'links[0].entry_id'],
    [linking([{ entry_id: 'e' }]), 'links[0].transaction_id'],
    [linking([{ entry_id: 'e', transaction_id: 't', note: 'x' }]), 'links[0].note'],
    [linking([{ entry_id: 'e', transaction_id: 't' }, { entry_id: 'e', transaction_id: 'u' }]), 'links[1].entry_id'],
    [linking([{ entry_id: 'e', transaction_id: 't' }, { entry_id: 'f', transaction_id: 't' }]), 'links[1].transaction_id'],
    [linking([{ entry_id: 'e', transaction_id: 't', owner_confirmed: 'yes' }]), 'links[0].owner_confirmed'],
    [linking([{ entry_id: 'e', transaction_id: 't' }, { entry_id: 'f', transaction_id: 'u', owner_confirmed: true }]), 'links[1].reason'],
    [linking([{ entry_id: 'e', transaction_id: 't', reason: 'r' }]), 'links[0].reason'],
    [linking([{ entry_id: 'e', transaction_id: 't', owner_confirmed: true, reason: ' ' }]), 'links[0].reason'],
    [linking([{ entry_id: 'e', transaction_id: 't', owner_confirmed: true, reason: 'r'.repeat(501) }]), 'links[0].reason'],
    [unlinking({ link_id: undefined }), 'link_id'],
    [unlinking({ expected_revision: undefined }), 'expected_revision'],
    [unlinking({ expected_revision: 0 }), 'expected_revision'],
    [unlinking({ reason: undefined }), 'reason'],
    [unlinking({ comparison_token: undefined }), 'comparison_token'],
    [unlinking({ idempotency_key: undefined }), 'idempotency_key'],
    [unlinking({ links: [] }), 'links'],
    [closing({ statement_id: undefined }), 'statement_id'],
    [closing({ comparison_token: undefined }), 'comparison_token'],
    [closing({ expected_revision: undefined }), 'expected_revision'],
    [closing({ expected_revision: 0 }), 'expected_revision'],
    [closing({ idempotency_key: undefined }), 'idempotency_key'],
    [closing({ owner_confirmed: true }), 'owner_confirmed'],
    [closing({ reason: 'r' }), 'reason'],
    [deferring({ to: undefined }), 'to'],
    [deferring({ to: 'later' }), 'to'],
    [deferring({ action: 'undefer' }), 'to'],
    [deferring({ statement_id: undefined }), 'statement_id'],
    [deferring({ comparison_token: undefined }), 'comparison_token'],
    [deferring({ transactions: undefined }), 'transactions'],
    [deferring({ reason: undefined }), 'reason'],
    [deferring({ reason: ' ' }), 'reason'],
    [deferring({ reason: 'r'.repeat(501) }), 'reason'],
    [deferring({ reason: '4111 1111 1111 1111' }), 'reason'],
    [deferring({ idempotency_key: undefined }), 'idempotency_key'],
    [deferring({ owner_confirmed: true }), 'owner_confirmed'],
    [deferring({ links: [] }), 'links'],
    [paying(), 'transactions'],
    [paying(...Array.from({ length: 101 }, (_, at) => ({ transaction_id: `t${at}`, expected_revision: 1 }))), 'transactions'],
    [paying('t'), 'transactions[0]'],
    [paying({ expected_revision: 1 }), 'transactions[0].transaction_id'],
    [paying({ transaction_id: 't' }), 'transactions[0].expected_revision'],
    [paying({ ...one, expected_revision: 0 }), 'transactions[0].expected_revision'],
    [paying({ ...one, entry_id: 'e' }), 'transactions[0].entry_id'],
    [paying(one, one), 'transactions[1].transaction_id'],
  ])('refuses the arguments %j', async (args, field) => {
    const error = await refused(TOOL, args);
    expect([error.code, error.details]).toEqual(['invalid_argument', { field }]);
  });

  it.each(['reopen'])('knows no action %s', async (action) => {
    expect(await refused(TOOL, { action })).toMatchObject({ code: 'invalid_argument', details: { field: 'action' } });
  });

  it('offers its actions in the description and names no other', async () => {
    const tool = (await client.listTools()).tools.find(({ name }) => name === TOOL)!;
    expect([...new Set(tool.description!.match(/"[a-z_]+"/g))].sort()).toEqual([
      '"activate"', '"close"', '"compare"', '"confirm_overlap"', '"defer"', '"delete"', '"discard"', '"get"', '"investigate"', '"link"', '"list"', '"preview"', '"resolve"', '"save"', '"stage"', '"undefer"', '"unlink"',
    ]);
    expect(tool.inputSchema.properties!.action).toMatchObject({ description: 'One of preview, save, compare, link, unlink, list, get, delete, stage, activate, discard, confirm_overlap, investigate, resolve, close, defer, undefer.' });
  });

  it('keeps reads and stored answers with the writes turned off', async () => {
    const args = await saving(draftBill(), { idempotency_key: 'kept' });
    const saved = await ok(TOOL, args);
    const unchanged = await saving(draftBill());
    const before = [await listed(), await got(saved.statement_id), await preview(bill(), { statement_id: saved.statement_id })];
    const comparisonToken = async (): Promise<unknown> =>
      (await ok(TOOL, { action: 'compare', statement_id: saved.statement_id })).comparison_token;
    const token = await comparisonToken();
    await restart({ reconciliationWrites: false });
    expect([await listed(), await got(saved.statement_id), await preview(bill(), { statement_id: saved.statement_id })]).toEqual(before);
    expect(await comparisonToken()).toBe(token);
    const error = await refused(TOOL, unchanged);
    expect(error.details).toEqual({ reason: 'writes_disabled' });
    expect(await ok(TOOL, args)).toEqual(saved);
    expect(counts()[1]).toBe(1);
  });
});

describe('saved version scenario 4: deletion', () => {
  beforeEach(setUp);

  const remove = (statementId: string, more: Args = {}): Args => ({ action: 'delete', statement_id: statementId, ...more });

  /** The arguments of the second call of a deletion, after its first. */
  async function confirming(statementId: string, more: Args = {}): Promise<Args> {
    const plan = await ok(TOOL, remove(statementId));
    return remove(statementId, {
      confirm_token: plan.confirm_token, expected_revision: plan.current_revision, idempotency_key: randomUUID(), ...more,
    });
  }

  it('says first what would be deleted and changes nothing', async () => {
    const draft = await saveNew(draftBill());
    await saveNew(draftBill(otherAmount), { statement_id: draft.statement_id, expected_revision: 1 });
    const rows = counts();
    const plan = await ok(TOOL, remove(draft.statement_id));
    expect(plan).toEqual({
      would_delete: { statement_id: draft.statement_id, statement_date: '2027-01-05', versions: 2, entries: 12, links: 0 },
      warnings: [expect.stringContaining('ackups') as string, expect.stringContaining('not recognised as a repeat') as string],
      confirm_token: expect.any(String) as string, current_revision: 2,
    });
    expect(counts()).toEqual(rows);
  });

  it('deletes every row of the statement and no other', async () => {
    const draft = await saveNew(draftBill());
    const kept = await saveNew(single(cardC, (s) => { s.account_id = other; }));
    const args = await confirming(draft.statement_id);
    const answer = await ok(TOOL, args);
    expect(answer).toEqual({ deleted: draft.statement_id, versions: 1, entries: 6, links: 0, warnings: expect.any(Array) as string[] });
    expect((await refused(TOOL, { action: 'get', statement_id: draft.statement_id })).code).toBe('not_found');
    expect((await listed()).map((row) => row.statement_id)).toEqual([kept.statement_id]);
    expect(counts().slice(0, 4)).toEqual([1, 1, 1, 1]);
    expect(await ok(TOOL, args)).toEqual(answer);
    const reused = await refused(TOOL, { ...args, statement_id: kept.statement_id });
    expect(reused.details).toEqual({ reason: 'idempotency_key_reused' });
    expect((await listed())).toHaveLength(1);
  });

  it('keeps a statement that changed between the calls, or whose token is not its own', async () => {
    const draft = await saveNew(draftBill());
    const args = await confirming(draft.statement_id);
    const wrong = await refused(TOOL, { ...args, confirm_token: 'x', idempotency_key: 'wrong' });
    expect(wrong.details).toEqual({ reason: 'stale_token' });
    await saveNew(draftBill(otherAmount), { statement_id: draft.statement_id, expected_revision: 1 });
    expect((await refused(TOOL, args)).details).toEqual({ current_revision: 2 });
    expect(await listed()).toHaveLength(1);
  });

  it.each<[Args, string]>([
    [{ confirm_token: 't' }, 'expected_revision'],
    [{ expected_revision: 1 }, 'confirm_token'],
    [{ idempotency_key: 'k' }, 'confirm_token'],
    [{ confirm_token: 't', expected_revision: 1 }, 'idempotency_key'],
  ])('refuses the incomplete confirmation %j', async (more, field) => {
    const saved = await saveNew(bill());
    const error = await refused(TOOL, remove(saved.statement_id, more));
    expect([error.code, error.details]).toEqual(['invalid_argument', { field }]);
    expect(await listed()).toHaveLength(1);
  });

  it('leaves no text in the file', async () => {
    const saved = await saveNew(bill());
    const texts = ['Payment received', 'Refund shoes', 'REF-77'];
    const held = async (): Promise<boolean[]> => {
      await close();
      const bytes = readFileSync(dbPath);
      await open();
      return texts.map((text) => bytes.includes(text));
    };
    expect(await held()).toEqual([true, true, true]);
    await ok(TOOL, await confirming(saved.statement_id));
    expect(await held()).toEqual([false, false, false]);
  });

  it('does not store a deleted statement again for a repeat of its save', async () => {
    const args = await saving(bill(), { idempotency_key: 'late' });
    const saved = await ok(TOOL, args);
    await ok(TOOL, await confirming(saved.statement_id));
    expect(await ok(TOOL, args)).toEqual(saved);
    expect(await listed()).toEqual([]);
  });

  it('frees the other statement of its overlap', async () => {
    const one = await saveNew(single(cardA));
    const two = await saveNew(single(cardA, (s) => { s.bank_reference = 'REF-78'; }));
    await ok(TOOL, await confirming(one.statement_id));
    expect((await listed())[0]).toMatchObject({
      statement_id: two.statement_id, overlaps: [], automatic_actions: { allowed: true, blocked_by: [] },
    });
  });

  it('refuses the statement of another owner', async () => {
    const saved = await saveNew(bill());
    const args = await confirming(saved.statement_id);
    asOwner('u-bob');
    await setUp();
    for (const call of [remove(saved.statement_id), args]) {
      const error = await refused(TOOL, call);
      expect([error.code, error.details]).toEqual(['not_found', { field: 'statement_id' }]);
    }
    asOwner('u-alice');
    expect(await listed()).toHaveLength(1);
  });

  it('refuses both calls with the writes turned off', async () => {
    const saved = await saveNew(bill());
    const args = await confirming(saved.statement_id);
    await restart({ reconciliationWrites: false });
    const rows = counts();
    for (const call of [remove(saved.statement_id), args]) {
      expect((await refused(TOOL, call)).details).toEqual({ reason: 'writes_disabled' });
    }
    expect(counts()).toEqual(rows);
  });

  it('changes no transaction and no figure', async () => {
    await accounts({ action: 'add_source', provider: 'line', source_id: BANK });
    templates.upsert(BANK, { name: 'pay', pattern: 'PAY (?<original_amount>\\S+) (?<original_currency>\\S+)', amount_sign: 'debit' });
    lineMessages = [{ id: 'm1', text: 'PAY 10 THB', createdAtMs: NOW - 1000, imported: false }];
    const payment = { account_id: bank, date: '2027-01-02', description: 'Lunch', direction: 'out', amount: '1.00', currency: 'THB' };
    const [added] = (await ok('add_transactions', { transactions: [payment], idempotency_key: 'add' })).transactions as Body[];
    await ok('classify_transactions', { answers: [{ transaction_id: added.id, category: 'internal transfer' }], comments: [{ transaction_id: added.id, text: 'own money' }] });
    const before = await spending();
    expect(before[0].transactions).toHaveLength(2);
    const draft = await saveNew(draftBill());
    expect(await spending()).toEqual(before);
    await saveNew(bill(), { statement_id: draft.statement_id, expected_revision: 1 });
    expect(await spending()).toEqual(before);
    await ok(TOOL, await confirming(draft.statement_id));
    expect(await spending()).toEqual(before);
  });

  it('survives a card that was moved', async () => {
    await accounts({ action: 'add_source', provider: 'line', source_id: BANK });
    const [from, to] = [
      (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'From' })).account.id as string,
      (await accounts({ action: 'add_account', provider: 'line', source_id: BANK, name: 'To' })).account.id as string,
    ];
    const moved = (await accounts({ action: 'add_card', provider: 'line', account_id: from, name: 'Visa', identifier: 'x1' })).card.id as string;
    const statement = single(moved, (s) => { s.account_id = from; });
    const saved = await saveNew(statement);
    await accounts({ action: 'update_card', card_id: moved, account_id: to });
    expect((await listed())[0]).toMatchObject({ account: { id: from }, cards: [{ id: moved, name: 'Visa' }] });
    expect((await got(saved.statement_id)).entries).toHaveLength(1);
    const error = await refused(TOOL, { action: 'preview', statement });
    expect(error.details).toEqual({ field: 'statement.sections[0].card_id' });
    await ok(TOOL, await confirming(saved.statement_id));
    expect(await listed()).toEqual([]);
  });

  it.each(['add', 'replace'])('has no action %s', async (action) => {
    const error = await refused(TOOL, { action });
    expect([error.code, error.details]).toEqual(['invalid_argument', { field: 'action' }]);
    expect(error.message).toContain('preview, save, compare, link, unlink, list, get, delete');
  });
});

describe('statements before setup', () => {
  it.each<Args>([
    { action: 'compare', statement_id: 's' },
    { action: 'list' }, { action: 'get', statement_id: 's' }, { action: 'delete', statement_id: 's' },
    { action: 'link', statement_id: 's', comparison_token: 't', links: [{ entry_id: 'e', transaction_id: 't' }], idempotency_key: 'k' },
    { action: 'unlink', statement_id: 's', comparison_token: 't', link_id: 'l', expected_revision: 1, reason: 'r', idempotency_key: 'k' },
    { action: 'delete', statement_id: 's', confirm_token: 't', expected_revision: 1, idempotency_key: 'k' },
    { action: 'preview', statement: { account_id: 'a', statement_date: '2027-01-05', currency: 'THB', page_count: 1, pages: [1], sections: [{ entries: [] }] } },
    { action: 'save', validation_token: 't', idempotency_key: 'k', statement: { account_id: 'a', statement_date: '2027-01-05', currency: 'THB', page_count: 1, pages: [1], sections: [{ entries: [] }] } },
    { action: 'investigate', transaction_id: 't', expected_revision: 1, reason: 'r', evidence: 'e', owner_confirmed: true, idempotency_key: 'k' },
    { action: 'resolve', investigation_id: 'i', expected_revision: 1, outcome: 'confirmed', reason: 'r', evidence: 'e', idempotency_key: 'k' },
  ])('answers setup_required for %j', async (args) => {
    expect((await refused(TOOL, args)).code).toBe('setup_required');
  });
});
