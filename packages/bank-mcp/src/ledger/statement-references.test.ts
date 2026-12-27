import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { LedgerError } from './errors';
import { type IngestOutcome, type LedgerSource, LedgerStore, type RateAnswer } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import { type DecidedRow, type Prepared, readDecided } from './overrides';
import type { Statement, StatementEntry, StatementSection } from './statements';
import type { Comparison, ComparisonItem } from './statement-comparison';
import type { LinkPair } from './statement-links';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const ALICE = 'u-alice';
const ZONE = 'Asia/Bangkok';

let dir: string;
let path: string;
let store: LedgerStore;
let db: Database.Database;
let source: LedgerSource;
let account: string;
let cardA: string;
let cardB: string;

/** The first instant of noon in Bangkok of a day. */
const noon = (day: string): number => Date.parse(`${day}T12:00:00+07:00`);

function chat(owner: string, chatId: string): LedgerSource {
  store.addSource(owner, {
    provider: 'line', source_id: chatId, base_currency: 'THB', owner_timezone: ZONE, review_from: '2026-01-01',
  }, {});
  return store.listSources(owner).sources.at(-1)!;
}

const newAccount = (owner: string, chatId: string, name: string): string =>
  store.addAccount(owner, { source_id: chatId, name, identifier: null }, {}).account.id;

const newCard = (owner: string, accountId: string, name: string, identifier: string): string =>
  store.addCard(owner, { account_id: accountId, name, identifier }, {}).card.id;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'comparison-'));
  path = join(dir, 'bank.db');
  store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW });
  db = new Database(path);
  source = chat(ALICE, 'c-1');
  account = newAccount(ALICE, 'c-1', 'Bank');
  cardA = newCard(ALICE, account, 'A', 'x1111');
  cardB = newCard(ALICE, account, 'B', 'x2222');
  caughtUp(NOW);
});

afterEach(() => {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const caughtUp = (at: number): void => {
  db.prepare('UPDATE ledger_sources SET last_caught_up_at = ? WHERE source_id = ?').run(at, 'c-1');
};

interface Publish {
  owner?: string; to?: LedgerSource; at?: number; text?: string; rates?: RateAnswer[];
  result?: 'failed' | null;
}

interface Payment extends Publish {
  date?: string; code?: string | null; account?: string | null; occurred_at?: number | null; currency?: string;
  direction?: 'in' | 'out';
}

function publish(id: string, result: IngestOutcome['result'], { owner = ALICE, to = source, at = NOW, text = `PAY ${id}`, rates = [] }: Publish): void {
  store.publishRefresh(owner, [], [{
    source: to, message: { id, createdAtMs: at, text, imported: false }, record: null, possibleDuplicates: [], result,
  }], [], rates, [to]);
}

/** A transaction read from a message of its day; its id. */
function pay(id: string, amount: number, more: Payment = {}): string {
  const { date = '2026-12-10', code = 'Starbucks', account: identifier = 'x1111', currency = 'THB', direction = 'out' } = more;
  const facts = {
    amount, currency, direction, date, occurred_at: more.occurred_at ?? null, account_identifier: identifier, merchant_code: code,
  };
  publish(id, { facts, account: { amount: null, currency: null, balance: null }, reversal: false }, { at: noon(date), ...more });
  return transactionOf(id);
}

const transactionOf = (messageId: string): string =>
  db.prepare('SELECT transaction_id FROM ledger_messages WHERE message_id = ?').pluck().get(messageId) as string;


const line = (amount: number, more: Partial<StatementEntry> = {}): StatementEntry => ({
  page: 1, transaction_date: '2026-12-10', transaction_time: null, posting_date: '2026-12-11', description: 'Starbucks Silom',
  direction: 'debit', billed_amount: amount, original_amount: null, original_currency: null, ...more,
});

const section = (card_id: string | null, ...entries: StatementEntry[]): StatementSection =>
  ({ card_id, opening_balance: 0, closing_balance: entries.reduce((sum, e) => sum + (e.direction === 'debit' ? 1 : -1) * e.billed_amount, 0), entries });

function bill(sections: StatementSection[], more: Partial<Statement> = {}): Statement {
  return {
    account_id: account, statement_date: '2027-01-05', currency: 'THB', bank_reference: null,
    period_from: '2026-12-06', period_to: '2027-01-05', period_basis: 'statement', page_count: 1, pages: [1],
    opening_balance: 0, closing_balance: sections.reduce((sum, s) => sum + s.closing_balance!, 0), sections, ...more,
  };
}

/** Saves a statement and returns its id; a draft that is there is saved over. */
function save(statement: Statement, statementId?: string): string {
  const preview = store.bankStatements.preview(ALICE, statement, statementId);
  return store.bankStatements.save(ALICE, statement, {
    validationToken: preview.validation_token!, statementId, expectedRevision: preview.current_revision ?? undefined,
  }, {}).statement_id;
}

const compare = (id: string): Comparison => store.bankStatements.comparison.compare(ALICE, id);
const items = (id: string): ComparisonItem[] => compare(id).items;

const entryId = (id: string, index = 0): string => items(id)[index].entry!.entry_id;


const setTransaction = (id: string, change: string): void => {
  db.prepare(`UPDATE ledger_transactions SET ${change} WHERE id = ?`).run(id);
};




const prepared: Prepared = (sql) => db.prepare(sql);
const read = (id: string): DecidedRow => readDecided(prepared, ALICE, id)!;
const links = () => store.bankStatements.links;
const target = (id: string) => ({ statementId: id, token: compare(id).token });
const pair = (statement: string, index: number, transaction: string, confirmed = false): LinkPair => ({
  entry_id: entryId(statement, index), transaction_id: transaction, owner_confirmed: confirmed, reason: confirmed ? 'mine' : null,
});
const link = (id: string, ...pairs: LinkPair[]) => links().link(ALICE, target(id), pairs, {}).linked;
const unlink = (id: string, linkId: string, revision = 1) =>
  links().unlink(ALICE, target(id), { link_id: linkId, expected_revision: revision, reason: 'wrong' }, {});
const rows = () => store.listTransactions(ALICE, {
  resolved: store.resolveFilter(ALICE, {}), order: 'ingest', limit: 200, text: false, changes: true, adjustments: true,
}).rows;
const row = (id: string) => rows().find((one) => one.id === id)!;
const history = (id: string) => row(id).adjustments;
/** Everything the ledger holds. */
const state = (): unknown[] => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' ORDER BY name")
  .pluck().all() as string[]).map((name) => db.prepare(`SELECT * FROM ${name}`).all());

function refused(call: () => unknown): LedgerError {
  const before = state();
  try {
    call();
  } catch (error) {
    expect(state()).toEqual(before);
    return error as LedgerError;
  }
  throw new Error('the call was not refused');
}

function remove(id: string) {
  const plan = store.bankStatements.planDeletion(ALICE, id);
  const done = store.bankStatements.delete(ALICE, id, { token: plan.confirm_token, expectedRevision: plan.current_revision }, {});
  return { plan, done };
}

const info = (amount: number, more: Partial<StatementEntry> = {}): StatementEntry => line(amount, { informational: true, ...more });
/** A bill of card A with a posted line beside the lines it only repeats. */
const restating = (...entries: StatementEntry[]): string => {
  const posted = line(100, { description: 'Grocer', transaction_date: '2026-12-02', posting_date: '2026-12-02' });
  return save(bill([{ card_id: cardA, opening_balance: 0, closing_balance: 100, entries: [posted, ...entries] }],
    { closing_balance: 100 }));
};
const informationalOf = (id: string): ComparisonItem => items(id)[1];
const resultOf = (item: ComparisonItem) => [item.result, item.reasons, item.transactions.map((t) => t.id)];
const NOTHING = { action: null, allowed: false, blocked_by: [] };

const refer = (id: string, transaction: string, confirmed = true) => link(id, pair(id, 1, transaction, confirmed));
const reasonOf = (call: () => unknown): unknown => (refused(call).details!.refused as Array<{ reason: string }>)[0].reason;

describe('compares an informational entry', () => {
  it('names the transaction with its amount, and offers nothing', () => {
    const purchase = pay('m1', 348500);
    const id = restating(info(348500));
    const item = informationalOf(id);
    expect(resultOf(item)).toEqual(['prior_decision', ['informational'], [purchase]]);
    expect(item.automatic_action).toEqual(NOTHING);
    expect([item.settlement, item.messages]).toEqual([null, []]);
    expect(items(id).filter((one) => one.entry === null).map((one) => [one.result, one.transactions[0].id]))
      .toEqual([['ledger_only', purchase]]);
    expect(compare(id).head.arithmetic).toMatchObject({ entries: 1, linked_entries: 0 });
  });

  it('names none without a transaction', () => {
    expect(resultOf(informationalOf(restating(info(348500))))).toEqual(['prior_decision', ['informational'], []]);
  });

  it('names none without a date, and no hidden one', () => {
    const hidden = pay('m1', 7000);
    setTransaction(hidden, 'hidden = 1');
    const undated = restating(info(348500, { transaction_date: null, posting_date: null, description: 'No day' }),
      info(7000, { description: 'Gone' }));
    expect(items(undated).slice(1, 3).map((one) => one.transactions)).toEqual([[], []]);
  });

  it('names an alert in baht near the amount of a line in another currency', () => {
    const purchase = pay('m1', 348500);
    const id = restating(info(348500, { original_amount: 10000, original_currency: 'USD' }));
    expect(resultOf(informationalOf(id))).toEqual(['prior_decision', ['informational'], [purchase]]);
  });
});

describe('refers an informational entry to a transaction', () => {
  it('changes nothing of the transaction, and unlink takes it back', () => {
    const purchase = pay('m1', 348500);
    const id = restating(info(348500));
    const before = read(purchase);
    const [made] = refer(id, purchase);
    expect(made).toMatchObject({ transaction_id: purchase, revision: before.revision, link_revision: 1 });
    expect(read(purchase)).toEqual(before);
    expect(history(purchase)).toEqual([]);
    expect(row(purchase).statement_links).toEqual([]);
    expect(informationalOf(id)).toMatchObject({
      reasons: ['informational', 'referenced'], link: { link_id: made.link_id, revision: 1 },
    });
    expect(compare(id).head.arithmetic).toMatchObject({ linked_entries: 0 });

    const done = unlink(id, made.link_id);
    expect(done).toMatchObject({ link_id: made.link_id, link_revision: 2, revision: before.revision });
    expect(read(purchase)).toEqual(before);
    expect(resultOf(informationalOf(id))).toEqual(['prior_decision', ['informational'], [purchase]]);
    expect(refused(() => unlink(id, made.link_id)).details).toMatchObject({ reason: 'stale_link', active: false });
  });

  it('takes a transaction linked to another statement, and leaves that link', () => {
    const purchase = pay('m1', 348500);
    const first = save(bill([section(cardB, line(348500, { transaction_date: '2026-12-10' }))], {
      statement_date: '2026-12-05', period_from: '2026-11-06', period_to: '2026-12-05',
    }));
    setTransaction(purchase, "account_identifier = 'x2222'");
    link(first, pair(first, 0, purchase, true));
    const second = restating(info(348500));
    setTransaction(purchase, "account_identifier = 'x1111'");
    refer(second, purchase);
    expect(row(purchase).statement_links.map((l) => l.statement_id)).toEqual([first]);
  });

  it('needs the owner, takes one reference for each entry and is blocked like a link', () => {
    const purchase = pay('m1', 348500);
    const other = pay('m2', 348500);
    const id = restating(info(348500));
    expect(reasonOf(() => refer(id, purchase, false))).toBe('not_certain');
    refer(id, purchase);
    expect(reasonOf(() => refer(id, other))).toBe('entry_linked');
    const twin = save(bill([section(cardA, info(1, { description: 'Twin' }))], {
      statement_date: '2027-01-04', period_from: '2026-12-06', period_to: '2027-01-04',
    }));
    expect(refused(() => link(twin, pair(twin, 0, other, true))).details).toMatchObject({ reason: 'blocked' });
  });

  it('refuses a reference to a hidden transaction or another amount', () => {
    const purchase = pay('m1', 348500);
    const id = restating(info(348500), info(100, { description: 'Other' }));
    expect(reasonOf(() => link(id, pair(id, 2, purchase, true)))).toBe('amount_differs');
    setTransaction(purchase, 'hidden = 1');
    expect(reasonOf(() => refer(id, purchase))).toBe('hidden');
  });

  it('deletes a statement with a reference, whose links are none', () => {
    const purchase = pay('m1', 348500);
    const id = restating(info(348500));
    refer(id, purchase);
    const { plan, done } = remove(id);
    expect([plan.would_delete.links, done.links]).toEqual([0, 0]);
    for (const table of ['ledger_statement_matches', 'ledger_statement_entries', 'ledger_statement_versions']) {
      expect(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()).toBe(0);
    }
  });
});
