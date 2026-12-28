import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { LedgerError } from './errors';
import { type IngestOutcome, type LedgerSource, LedgerStore, type RateAnswer } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import { type DecidedRow, type Prepared, readDecided, writeOverride } from './overrides';
import type { Statement, StatementEntry, StatementSection } from './statements';
import type { Comparison, ComparisonItem } from './statement-comparison';
import type { LinkPair } from './statement-links';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';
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

function setUp(): void {
  dir = mkdtempSync(join(tmpdir(), 'comparison-'));
  path = join(dir, 'bank.db');
  store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW });
  db = new Database(path);
  source = chat(ALICE, 'c-1');
  account = newAccount(ALICE, 'c-1', 'Bank');
  cardA = newCard(ALICE, account, 'A', 'x1111');
  cardB = newCard(ALICE, account, 'B', 'x2222');
  caughtUp(NOW);
}

function tearDown(): void {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
}

beforeEach(setUp);
afterEach(tearDown);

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

const ofA = (...entries: StatementEntry[]): string => save(bill([section(cardA, ...entries)]));
const compare = (id: string): Comparison => store.bankStatements.comparison.compare(ALICE, id);
const items = (id: string): ComparisonItem[] => compare(id).items;

const entryId = (id: string, index = 0): string => items(id)[index].entry!.entry_id;

function correction(transaction: string, change: { amount?: number; date?: string; identifier?: string } = {}): void {
  const { amount = 12000, date = '2026-12-10', identifier = 'x1111' } = change;
  db.prepare(`
    INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, account_identifier, merchant_code)
    VALUES (?, ?, ?, 1, ?, 'THB', 'out', ?, ?, 'Starbucks')
  `).run(`p-${transaction}`, ALICE, transaction, amount, date, identifier);
}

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
const reasonsOf = (call: () => unknown): unknown[] => (refused(call).details!.refused as Array<{ reason: string }>).map(({ reason }) => reason);

/** The message of a transaction, read again with other facts. */
function readAgain(id: string, change: Partial<Record<'amount' | 'date' | 'account_identifier' | 'merchant_code', string | number>>): void {
  const record = db.prepare('SELECT id, message_id, created_at_ms, text FROM ledger_messages WHERE transaction_id = ?').get(id) as {
    id: number; message_id: string; created_at_ms: number; text: string;
  };
  const facts = { ...read(id).own, account_identifier: 'x1111', merchant_code: 'Starbucks', ...change };
  store.publishRefresh(ALICE, [], [{
    source, message: { id: record.message_id, createdAtMs: record.created_at_ms, text: record.text, imported: false },
    record: record.id, possibleDuplicates: [],
    result: { facts: facts as never, account: { amount: null, currency: null, balance: null }, reversal: false },
  }], [], [], [source]);
}

function remove(id: string) {
  const plan = store.bankStatements.planDeletion(ALICE, id);
  const done = store.bankStatements.delete(ALICE, id, { token: plan.confirm_token, expectedRevision: plan.current_revision }, {});
  return { plan, done };
}

const at = (day: string, time: string): number => Date.parse(`${day}T${time}+07:00`);
const late = (): string => pay('m1', 12000, { date: '2026-12-11', occurred_at: at('2026-12-11', '00:20:00') });

describe('links certain pairs', () => {
  it('links two pairs as the agent, and the next comparison shows both', () => {
    const first = pay('m1', 12000);
    const second = pay('m2', 5000);
    const id = ofA(line(12000), line(5000));
    const linked = link(id, pair(id, 1, second), pair(id, 0, first));
    expect(linked.map(({ transaction_id: transaction }) => transaction)).toEqual([second, first]);
    expect(linked[1]).toEqual({
      entry_id: entryId(id, 0), transaction_id: first, link_id: expect.any(String), link_revision: 1, revision: row(first).revision,
      date: '2026-12-10', occurred_at: null, account_id: account, card_id: cardA,
    });
    expect(items(id).map(({ result, reasons }) => [result, reasons])).toEqual([['prior_decision', ['linked']], ['prior_decision', ['linked']]]);
    expect(items(id)[0].link).toEqual({ link_id: linked[1].link_id, revision: 1 });
    expect(rows()).toHaveLength(2);
    expect(history(first)).toMatchObject([{
      operation: 'link', actor: 'agent', evidence: `Statement entry ${entryId(id, 0)}`,
      old_values: { linked: false, date: '2026-12-10' }, new_values: { linked: true, date: '2026-12-10' },
    }]);
  });

  it.each<[string, Partial<StatementEntry>, string, number | null, boolean]>([
    ['a late alert', { transaction_time: '23:55' }, '2026-12-10', at('2026-12-10', '23:55:00'), true],
    ['a day only', {}, '2026-12-10', null, true],
    ['the day of the alert without a time', { transaction_date: '2026-12-11' }, '2026-12-11', at('2026-12-11', '00:20:00'), true],
    ['a posting date only', { transaction_date: null, posting_date: '2026-12-12' }, '2026-12-11', at('2026-12-11', '00:20:00'), false],
  ])('lays over %s what is printed', (_name, printed, date, instant, dated) => {
    const id = ofA(line(12000, printed));
    const transaction = late();
    link(id, pair(id, 0, transaction, true));
    expect(row(transaction)).toMatchObject({
      date, occurred_at: instant,
      overrides: { purchase: dated ? { date: '2026-12-11', occurred_at: at('2026-12-11', '00:20:00') } : null, assigned: false },
    });
    expect(history(transaction)).toMatchObject([{ actor: 'owner', reason: 'mine' }]);
  });
});

describe('refuses what is not certain', () => {
  const unsure = (id: string, transaction: string) => refused(() => link(id, pair(id, 0, transaction)));

  it('one of two equal alerts, until the owner says which', () => {
    const first = pay('m1', 12000);
    pay('m2', 12000);
    const id = ofA(line(12000));
    expect(unsure(id, first)).toMatchObject({
      code: 'conflict', details: { refused: [{ field: 'links[0]', reason: 'not_certain', result: 'ambiguous' }] },
    });
    expect(link(id, pair(id, 0, first, true))).toHaveLength(1);
  });

  it('an alert in the billing currency, whose amounts stay', () => {
    const transaction = pay('m1', 34900);
    const id = ofA(line(35000, { original_amount: 1000, original_currency: 'USD' }));
    expect(unsure(id, transaction).code).toBe('conflict');
    link(id, pair(id, 0, transaction, true));
    expect(row(transaction)).toMatchObject({ amount: 34900, base_amount: 34900 });
  });

  it('another candidate than the certain one', () => {
    pay('m1', 12000);
    const other = pay('m2', 12000, { code: 'Kiosk', date: '2026-12-11' });
    const id = ofA(line(12000));
    expect(unsure(id, other)).toMatchObject({ details: { refused: [{ reason: 'not_certain', result: 'matched' }] } });
  });

  it('a pair that a gap of the evidence blocks, and a rejected pairing', () => {
    const transaction = pay('m1', 12000, { date: '2026-12-31' });
    const id = ofA(line(12000, { transaction_date: '2026-12-30', posting_date: '2026-12-31' }));
    expect(unsure(id, transaction)).toMatchObject({ details: { refused: [{ reason: 'not_certain', blocked_by: ['near_cutoff'] }] } });
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction, true));
    unlink(id, linkId);
    expect(unsure(id, transaction)).toMatchObject({ details: { refused: [{ reason: 'not_certain', reasons: ['pairing_rejected'] }] } });
  });
});

describe('refuses what cannot be linked', () => {
  const confirmed = (id: string, transaction: string) => () => link(id, pair(id, 0, transaction, true));

  it('an entry or a transaction that has a link', () => {
    const first = pay('m1', 12000);
    const second = pay('m2', 12000);
    const id = ofA(line(12000));
    const other = save(bill([section(cardB, line(12000))], { statement_date: '2027-01-04' }));
    const [{ link_id: linkId }] = link(id, pair(id, 0, first, true));
    expect(refused(confirmed(id, second)).details).toMatchObject({ refused: [{ reason: 'entry_linked', link_id: linkId }] });
    expect(refused(confirmed(other, first)).details)
      .toMatchObject({ refused: [{ reason: 'transaction_linked', link_id: linkId, statement_id: id }] });
  });

  it.each<[string, (id: string) => void]>([
    ['wrong_account', (id) => setTransaction(id, "account_identifier = 'x2222'")],
    ['hidden', (id) => setTransaction(id, 'hidden = 1, amount = 1')],
    ['marked_duplicate', (id) => setTransaction(id, `duplicate_of = '${pay('copy', 1)}'`)],
    ['correction_pending', (id) => correction(id)],
    ['direction_differs', (id) => setTransaction(id, "direction = 'in', amount = 1")],
    ['amount_differs', (id) => setTransaction(id, 'amount = 999')],
    ['not_compared', (id) => setTransaction(id, "date = '2026-08-01'")],
  ])('%s', (reason, change) => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    change(transaction);
    expect(reasonsOf(confirmed(id, transaction))).toEqual([reason]);
  });

  it('a transaction of another source', () => {
    const second = chat(ALICE, 'c-2');
    const transaction = pay('s1', 12000, { to: second });
    const id = ofA(line(12000));
    expect(reasonsOf(confirmed(id, transaction))).toEqual(['wrong_source']);
  });

  it('but not a row whose card is not clear', () => {
    store.updateAccount(ALICE, account, { identifier: 'a0000' }, {});
    const ofAccount = pay('m1', 12000, { account: 'a0000' });
    const ofCard = pay('m2', 500);
    const id = save(bill([section(cardA, line(12000)), section(null, line(500))]));
    link(id, pair(id, 0, ofAccount, true), pair(id, 1, ofCard, true));
    expect(row(ofAccount)).toMatchObject({ account: { id: account }, card: null });
    expect(row(ofCard)).toMatchObject({ card: { id: cardA } });
  });

  it('a draft and an overlap, whatever the owner says', () => {
    const transaction = pay('m1', 12000);
    const draft = save(bill([section(cardA, line(12000))], { page_count: 2 }));
    expect(refused(confirmed(draft, transaction)).details).toEqual({ reason: 'blocked', blocked_by: ['draft'] });
    save(bill([section(cardA, line(500))], { statement_date: '2027-01-04' }));
    expect(refused(confirmed(draft, transaction)).details).toEqual({ reason: 'blocked', blocked_by: ['draft', 'overlap'] });
  });

  it('stores nothing of a batch with one bad pair', () => {
    const ids = [pay('m1', 100), pay('m2', 200), pay('m3', 999)];
    const id = ofA(line(100), line(200), line(300));
    expect(refused(() => link(id, ...ids.map((transaction, index) => pair(id, index, transaction, true)))).details)
      .toMatchObject({ refused: [{ field: 'links[2]', reason: 'amount_differs' }] });
  });

  it('an id that is not of this statement or owner', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    const good = pair(id, 0, transaction);
    const draft = bill([section(cardB, line(1))], { statement_date: '2027-01-04', page_count: 2 });
    const other = save(draft);
    const earlier = entryId(other);
    save(bill([section(cardB, line(2))], { statement_date: '2027-01-04', page_count: 2 }), other);
    const bobs = chat(BOB, 'c-bob');
    newAccount(BOB, 'c-bob', 'Bank');
    const theirs = pay('b1', 12000, { owner: BOB, to: bobs });
    for (const [sent, field] of [
      [{ ...good, entry_id: 'nobody' }, 'entry_id'], [{ ...good, entry_id: earlier }, 'entry_id'], [{ ...good, entry_id: entryId(other) }, 'entry_id'],
      [{ ...good, transaction_id: 'nobody' }, 'transaction_id'], [{ ...good, transaction_id: theirs }, 'transaction_id'],
    ] as const) {
      const error = refused(() => link(id, good, sent));
      expect(error).toMatchObject({ code: 'not_found', details: { field: `links[1].${field}` } });
      expect(Object.keys(error.details!)).toEqual(['field']);
    }
  });
});

describe('gives an account to a row without one', () => {
  it('the card of the section, or the account of a section without a card', () => {
    const first = pay('m1', 12000, { account: 'x9999' });
    const second = pay('m2', 500, { account: null });
    const id = save(bill([section(cardA, line(12000)), section(null, line(500))]));
    link(id, pair(id, 0, first, true), pair(id, 1, second, true));
    expect(row(first)).toMatchObject({
      card: { id: cardA }, account: { id: account }, account_identifier: 'x9999', overrides: { assigned: true },
    });
    expect(row(second)).toMatchObject({ card: null, account: { id: account }, overrides: { assigned: true } });
  });

  it('but an added payment keeps its own', () => {
    const added = store.addTransactions(ALICE, [{
      account_id: account, card_id: null, date: '2026-12-10', time: null, description: 'Lunch', direction: 'out', amount: 12000, currency: 'THB',
    }], [], {}).rows[0].id;
    const id = ofA(line(12000));
    link(id, pair(id, 0, added, true));
    expect(row(added)).toMatchObject({ card: null, account: { id: account }, overrides: { assigned: false } });
  });
});

describe('undoes a link exactly', () => {
  it.each<[string, string | null, string | null, string | null]>([
    ['seconds', '2026-12-10', '23:55:10', null],
    ['the minute of the alert', '2026-12-10', '12:00', null],
    ['another minute', '2026-12-10', '12:30', null],
    ['the shown day', '2026-12-10', null, null],
    ['the own day under another one', '2026-12-10', null, '2026-12-09'],
    ['another day', '2026-12-09', null, null],
    ['no day', null, null, null],
  ])('of %s', (_name, day, time, moved) => {
    for (const [message, identifier, amount] of [['m1', 'x1111', 12000], ['m2', 'x9999', 500]] as const) {
      const transaction = pay(message, amount, { account: identifier, occurred_at: noon('2026-12-10') });
      if (moved) writeOverride(prepared, ALICE, transaction, { ...read(transaction).override, purchase_date: moved });
      const printed = { transaction_date: day, transaction_time: time, posting_date: '2026-12-11' };
      const id = ofA(line(amount, printed));
      const before = read(transaction);
      const [first] = link(id, pair(id, 0, transaction, true));
      unlink(id, first.link_id);
      expect(read(transaction)).toEqual({ ...before, revision: before.revision + 2 });
      expect(items(id)[0].reasons).toContain('pairing_rejected');
      const [again] = link(id, pair(id, 0, transaction, true));
      expect(again).toMatchObject({ link_id: first.link_id, link_revision: 3 });
      remove(id);
    }
  });

  it('and leaves the card the owner had assigned', () => {
    const transaction = pay('m1', 12000, { account: 'x9999' });
    store.adjustTransactions(ALICE, [{
      transaction_id: transaction, expected_revision: 1, operation: 'assign', target: { kind: 'card', id: cardA }, reason: 'r', evidence: 'e',
    }], {});
    const before = read(transaction);
    const id = ofA(line(12000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction, true));
    expect(unlink(id, linkId)).toMatchObject({ card_id: cardA, link_revision: 2 });
    expect(read(transaction)).toEqual({ ...before, revision: before.revision + 2 });
  });
});

describe('refuses a stale unlink', () => {
  it('after a new link, and of one taken back', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction));
    unlink(id, linkId);
    expect(refused(() => unlink(id, linkId, 2))).toMatchObject({ code: 'conflict', details: { reason: 'stale_link', current_revision: 2, active: false } });
    link(id, pair(id, 0, transaction, true));
    expect(refused(() => unlink(id, linkId, 1)).details).toEqual({ reason: 'stale_link', current_revision: 3, active: true });
  });

  it('but not one of another statement or owner', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    const other = save(bill([section(cardB, line(1))], { statement_date: '2027-01-04' }));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction));
    expect(refused(() => unlink(other, linkId))).toMatchObject({ code: 'not_found', details: { field: 'link_id' } });
    chat(BOB, 'c-bob');
    expect(() => links().unlink(BOB, target(id), { link_id: linkId, expected_revision: 1, reason: 'r' }, {})).toThrow(LedgerError);
  });

  it('works on a statement that overlaps and has gaps', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction));
    save(bill([section(cardA, line(500))], { statement_date: '2027-01-04' }));
    publish('f', 'failed', { at: noon('2026-12-10'), text: 'anything' });
    expect(unlink(id, linkId)).toMatchObject({ transaction_id: transaction });
  });
});

describe('keeps what a link does not touch', () => {
  it('a categorised transaction with a tag and a comment, and no entry in the change log or the trace', () => {
    const transaction = pay('m1', 12000);
    store.addCategory(ALICE, 'Food', {});
    store.addTag(ALICE, 'Trip', {});
    store.classify(ALICE, {
      answers: [{ transaction_id: transaction, category: 'Food' }], tags: [{ add: ['Trip'], remove: [], transaction_ids: [transaction] }],
      comments: [{ transaction_id: transaction, text: 'lunch' }],
    }, {});
    const id = ofA(line(12000));
    const logs = () => ['ledger_changes', 'ledger_classification_trace'].map((name) => db.prepare(`SELECT * FROM ${name}`).all());
    const before = logs();
    const first = row(transaction);
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction));
    unlink(id, linkId);
    const last = row(transaction);
    // Nothing but the revision and the history remembers the link.
    expect(last).toEqual({ ...first, revision: first.revision + 2, adjustments: last.adjustments });
    expect(logs()).toEqual(before);
  });
});

describe('keeps its date and account through new facts', () => {
  const linked = (identifier: string | null = 'x1111'): { transaction: string; id: string } => {
    const transaction = pay('m1', 12000, { account: identifier });
    const id = ofA(line(12000, { transaction_date: '2026-12-09' }));
    link(id, pair(id, 0, transaction, true));
    return { transaction, id };
  };

  it.each<[string, Parameters<typeof readAgain>[1], boolean]>([
    ['another merchant code', { merchant_code: 'Other' }, false],
    ['a day within the days of the pair', { date: '2026-12-08' }, false],
    ['a day outside them', { date: '2026-12-13' }, true],
    ['another amount', { amount: 999 }, true],
    ['the identifier of another card', { account_identifier: 'x2222' }, true],
  ])('%s', (name, change, changed) => {
    const { transaction, id } = linked();
    readAgain(transaction, change);
    // Without an assignment the card stays the one that the message names.
    const card = name.endsWith('another card') ? cardB : cardA;
    expect(row(transaction)).toMatchObject({ date: '2026-12-09', card: { id: card }, evidence_changed: changed });
    expect(items(id)[0].reasons).toEqual(changed ? ['linked', 'evidence_changed'] : ['linked']);
  });

  it('proposes a correction on a checked one', () => {
    const { transaction, id } = linked();
    setTransaction(transaction, "state = 'checked'");
    readAgain(transaction, { date: '2026-12-13' });
    expect(row(transaction)).toMatchObject({ date: '2026-12-09', evidence_changed: false });
    expect(items(id)[0].reasons).toEqual(['linked', 'correction_pending']);
  });

  it('and takes the identifier of the same card as no change', () => {
    const { transaction, id } = linked('x9999');
    store.updateCard(ALICE, cardA, { identifier: 'x9999' }, {});
    expect(row(transaction).evidence_changed).toBe(false);
    unlink(id, items(id)[0].link!.link_id);
    expect(read(transaction)).toMatchObject({ card: cardA, override: { direct_account: null } });
  });
});

describe('keeps what a deleted statement set', () => {
  const evidence = (): number => db.prepare('SELECT COUNT(*) FROM ledger_decided_evidence').pluck().get() as number;

  it('the date and the account, with a step in the history and a higher revision', () => {
    const transaction = pay('m1', 12000, { account: 'x9999' });
    const id = ofA(line(12000, { transaction_date: '2026-12-09' }));
    link(id, pair(id, 0, transaction, true));
    const before = row(transaction);
    const { plan, done } = remove(id);
    expect(plan).toMatchObject({ would_delete: { links: 1 }, warnings: [expect.any(String), expect.any(String), expect.stringContaining('revert')] });
    expect(done).toMatchObject({ links: 1 });
    expect(row(transaction)).toMatchObject({
      date: before.date, card: before.card, amount: before.amount, statement_links: [], revision: before.revision + 1,
    });
    expect(history(transaction).map(({ operation }) => operation)).toEqual(['link', 'statement_deleted']);
    expect(history(transaction)[1]).toMatchObject({ actor: 'owner', old_values: { linked: true }, new_values: { linked: false } });
    expect(evidence()).toBe(1);
  });

  it.each([[false, 0], [true, 1]])('and of a link that laid nothing only the evidence from before: assigned %s', (assigned, kept) => {
    const transaction = pay('m1', 12000, { account: assigned ? 'x9999' : 'x1111' });
    if (assigned) {
      store.adjustTransactions(ALICE, [{
        transaction_id: transaction, expected_revision: 1, operation: 'assign', target: { kind: 'card', id: cardA }, reason: 'r', evidence: 'e',
      }], {});
    }
    const before = read(transaction).override;
    const id = ofA(line(12000, { transaction_date: null, posting_date: '2026-12-11' }));
    link(id, pair(id, 0, transaction, true));
    remove(id);
    expect(read(transaction).override).toEqual(before);
    expect(evidence()).toBe(kept);
  });

  it('changes no transaction for a rejected pairing', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction));
    unlink(id, linkId);
    const before = row(transaction);
    const { plan, done } = remove(id);
    expect([plan.would_delete.links, plan.warnings.length, done.links]).toEqual([0, 2, 0]);
    expect(row(transaction)).toEqual(before);
  });

  it('refuses the confirmation after a link between the two calls', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    const plan = store.bankStatements.planDeletion(ALICE, id);
    link(id, pair(id, 0, transaction));
    expect(refused(() => store.bankStatements.delete(ALICE, id, { token: plan.confirm_token, expectedRevision: plan.current_revision }, {})))
      .toMatchObject({ code: 'conflict', details: { reason: 'stale_token' } });
  });
});

describe('after the same bill is saved again', () => {
  it('brings back what the earlier bill left, and revert what the message says', () => {
    const transaction = pay('m1', 12000, { account: 'x9999' });
    const statement = bill([section(cardA, line(12000, { transaction_date: '2026-12-09' }))]);
    const first = save(statement);
    link(first, pair(first, 0, transaction, true));
    remove(first);
    const left = read(transaction).override;
    const second = save(statement);
    const [{ link_id: linkId }] = link(second, pair(second, 0, transaction, true));
    unlink(second, linkId);
    expect(read(transaction).override).toEqual(left);
    store.adjustTransactions(ALICE, [{
      transaction_id: transaction, expected_revision: read(transaction).revision, operation: 'revert', target: null, reason: 'r', evidence: 'e',
    }], {});
    expect(row(transaction)).toMatchObject({ date: '2026-12-10', account: null, evidence_changed: false });
  });

  it('asks the owner again after changed evidence', () => {
    const transaction = pay('m1', 12000);
    const statement = bill([section(cardA, line(12000, { transaction_date: '2026-12-09' }))]);
    const first = save(statement);
    link(first, pair(first, 0, transaction, true));
    remove(first);
    readAgain(transaction, { date: '2026-11-01' });
    const second = save(statement);
    expect(items(second)[0]).toMatchObject({ result: 'matched', automatic_action: { allowed: false, blocked_by: ['evidence_changed'] } });
    expect(refused(() => link(second, pair(second, 0, transaction))).details)
      .toMatchObject({ refused: [{ reason: 'not_certain', blocked_by: ['evidence_changed'] }] });
    link(second, pair(second, 0, transaction, true));
    expect(row(transaction).evidence_changed).toBe(false);
  });
});

const settle = (id: string, amount: number, entry = 'e-old'): void => {
  db.prepare('UPDATE ledger_transactions SET settled_amount = ?, settled_entry = ? WHERE id = ?').run(amount, entry, id);
};
const reversed = (): number[] => db.prepare('SELECT settlement_reversed FROM ledger_statement_matches ORDER BY id')
  .pluck().all() as number[];

describe('keeps a settlement over a link', () => {
  it('through a link, and gives back that of before', () => {
    const transaction = pay('m1', 12000);
    settle(transaction, 12500);
    const id = ofA(line(12000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction));
    expect(read(transaction).override.settlement).toEqual({ amount: 12500, entry: 'e-old', adopted: null });
    unlink(id, linkId);
    expect(read(transaction).override.settlement).toEqual({ amount: 12500, entry: 'e-old', adopted: null });
  });

  it('and takes the settlement of this link away with it', () => {
    const transaction = pay('m1', 12000);
    const before = read(transaction).override;
    const id = ofA(line(12000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction));
    settle(transaction, 12500);
    unlink(id, linkId);
    expect(read(transaction).override).toEqual(before);
  });

  it('and keeps the evidence of a settlement after a deletion', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000, { transaction_date: null, posting_date: '2026-12-11' }));
    link(id, pair(id, 0, transaction, true));
    settle(transaction, 12500);
    remove(id);
    expect(read(transaction).override).toMatchObject({
      settlement: { amount: 12500, entry: 'e-old' }, evidence: { amount: 12000, account: cardA },
    });
  });

  it('and begins a new link without a reversal', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction));
    db.exec('UPDATE ledger_statement_matches SET settlement_reversed = 1');
    expect(read(transaction).link!.settlement_reversed).toBe(true);
    unlink(id, linkId);
    link(id, pair(id, 0, transaction, true));
    expect(reversed()).toEqual([0]);
    expect(read(transaction).link!.settlement_reversed).toBe(false);
  });

  it('and takes back a link that stored what it replaced without one', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction));
    db.exec("UPDATE ledger_statement_matches SET replaced = json_remove(replaced, '$.settlement')");
    unlink(id, linkId);
    expect(read(transaction).override.settlement).toBeNull();
  });
});

describe('keeps an adopted original over a link', () => {
  const adopt = (id: string, billed = 12500, entry = 'e-old'): void => {
    settle(id, billed, entry);
    db.prepare("UPDATE ledger_transactions SET adopted_amount = 10000, adopted_currency = 'USD' WHERE id = ?").run(id);
  };
  const adoption = { amount: 12500, entry: 'e-old', adopted: { amount: 10000, currency: 'USD' } };
  const dollars = (original_amount: number) => line(12500, { original_amount, original_currency: 'USD' });

  it('and gives back the adoption that lay there before', () => {
    const transaction = pay('m1', 12000);
    adopt(transaction);
    const id = ofA(dollars(10000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction, true));
    unlink(id, linkId);
    expect(read(transaction).override.settlement).toEqual(adoption);
  });

  it('and takes the adoption of this link away with it', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(dollars(10000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, transaction, true));
    adopt(transaction);
    unlink(id, linkId);
    expect(read(transaction).override.settlement).toBeNull();
  });

  it.each([[10000, true], [10100, false]])('and links an adopted row by its original: an entry of %i fits: %s', (amount, fits) => {
    const transaction = pay('m1', 12000);
    adopt(transaction);
    const id = ofA(dollars(amount));
    const call = () => link(id, pair(id, 0, transaction, true));
    if (fits) expect(call()).toHaveLength(1);
    else expect(reasonsOf(call)).toEqual(['amount_differs']);
  });

  it('and counts an adoption laid after the link as a settlement of since', () => {
    const transaction = pay('m1', 12000);
    settle(transaction, 12500);
    const id = ofA(line(12000, { transaction_date: null, posting_date: '2026-12-11' }));
    link(id, pair(id, 0, transaction, true));
    adopt(transaction);
    remove(id);
    expect(read(transaction).override).toMatchObject({ settlement: adoption, evidence: { amount: 12000, account: cardA } });
  });
});

describe('takes the longest call', () => {
  let current: ReturnType<typeof target>;
  let wanted: Parameters<ReturnType<typeof links>['link']>[2];

  let own: { dir: string; store: LedgerStore; db: Database.Database };

  // Preparing takes longer than the call, so it stands outside the test, on a ledger of its own.
  beforeAll(() => {
    setUp();
    own = { dir, store, db };
    const amounts = Array.from({ length: 500 }, (_, index) => 1000 + index);
    store.publishRefresh(ALICE, [], amounts.map((amount): IngestOutcome => ({
      source, message: { id: `n${amount}`, createdAtMs: noon('2026-12-10'), text: `PAY ${amount}`, imported: false }, record: null,
      possibleDuplicates: [],
      result: {
        facts: {
          amount, currency: 'THB', direction: 'out', date: '2026-12-10', occurred_at: null,
          account_identifier: 'x1111', merchant_code: 'Starbucks',
        },
        account: { amount: null, currency: null, balance: null }, reversal: false,
      },
    })), [], [], [source]);
    const id = ofA(...amounts.map((amount) => line(amount)));
    wanted = items(id).filter((item) => item.entry).map((item) => ({
      entry_id: item.entry!.entry_id, transaction_id: item.transactions[0].id, owner_confirmed: false, reason: null,
    }));
    current = target(id);
  });

  afterAll(() => {
    ({ dir, store, db } = own);
    tearDown();
  });

  it('links 500 pairs', () => {
    expect(own.store.bankStatements.links.link(ALICE, current, wanted, {}).linked).toHaveLength(500);
  });
});

describe('keeps one link for an entry and for a transaction', () => {
  it('and crosses two pairs after one is taken back', () => {
    const first = pay('m1', 12000);
    const second = pay('m2', 12000);
    const id = ofA(line(12000), line(12000));
    const [{ link_id: linkId }] = link(id, pair(id, 0, first, true));
    unlink(id, linkId);
    link(id, pair(id, 0, second, true), pair(id, 1, first, true));
    expect([row(first).statement_links[0].entry_id, row(second).statement_links[0].entry_id]).toEqual([entryId(id, 1), entryId(id, 0)]);
  });
});
