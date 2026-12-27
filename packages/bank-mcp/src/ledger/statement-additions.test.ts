import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { LedgerError } from './errors';
import { type IngestOutcome, type LedgerSource, LedgerStore, type WriteKeys } from './ledger-store';
import type { AddedEntry } from './statement-additions';
import type { ComparisonItem } from './statement-comparison';
import type { Statement, StatementEntry, StatementSection } from './statements';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const HOUR = 3_600_000;
const ALICE = 'u-alice';
const BOB = 'u-bob';
const ZONE = 'Asia/Bangkok';

let dir: string;
let path: string;
let clock: number;
let store: LedgerStore;
let db: Database.Database;
let source: LedgerSource;
let account: string;
let cardA: string;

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

const open = (reconciliationWrites = true): LedgerStore => new LedgerStore(path, { now: () => clock, reconciliationWrites });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'additions-'));
  path = join(dir, 'bank.db');
  clock = NOW;
  store = open();
  db = new Database(path);
  source = chat(ALICE, 'c-1');
  account = newAccount(ALICE, 'c-1', 'Bank');
  cardA = newCard(ALICE, account, 'A', 'x1111');
  setSource(`last_caught_up_at = ${NOW}`);
});

afterEach(() => {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const setSource = (change: string): void => {
  db.prepare(`UPDATE ledger_sources SET ${change} WHERE source_id = 'c-1'`).run();
};

function publish(id: string, result: IngestOutcome['result'], { at = NOW, text = `PAY ${id}` } = {}): void {
  store.publishRefresh(ALICE, [], [{
    source, message: { id, createdAtMs: at, text, imported: false }, record: null, possibleDuplicates: [], result,
  }], [], [], [source]);
}

/** A transaction read from a message of its day; its id. */
function pay(id: string, amount: number, { date = '2026-12-10', code = 'Starbucks' } = {}): string {
  const facts = {
    amount, currency: 'THB', direction: 'out' as const, date, occurred_at: null, account_identifier: 'x1111', merchant_code: code,
  };
  publish(id, { facts, account: { amount: null, currency: null, balance: null }, reversal: false }, { at: noon(date) });
  return db.prepare('SELECT transaction_id FROM ledger_messages WHERE message_id = ?').pluck().get(id) as string;
}

const line = (amount: number, more: Partial<StatementEntry> = {}): StatementEntry => ({
  page: 1, transaction_date: '2026-12-10', transaction_time: null, posting_date: '2026-12-11', description: 'Starbucks Silom',
  direction: 'debit', billed_amount: amount, original_amount: null, original_currency: null, ...more,
});

/** An entry that prints its posting day only. */
const fee = (amount: number, posting_date = '2026-12-12'): StatementEntry =>
  line(amount, { transaction_date: null, posting_date, description: 'Annual fee' });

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
function save(statement: Statement, statementId?: string, owner = ALICE): string {
  const preview = store.bankStatements.preview(owner, statement, statementId);
  return store.bankStatements.save(owner, statement, {
    validationToken: preview.validation_token!, statementId, expectedRevision: preview.current_revision ?? undefined,
  }, {}).statement_id;
}

const ofA = (...entries: StatementEntry[]): string => save(bill([section(cardA, ...entries)]));
const compare = (id: string, owner = ALICE) => store.bankStatements.comparison.compare(owner, id);
const items = (id: string, owner = ALICE): ComparisonItem[] => compare(id, owner).items;
const entryId = (id: string, index = 0, owner = ALICE): string => items(id, owner)[index].entry!.entry_id;
const entryIds = (id: string): string[] => items(id).flatMap((item) => (item.entry ? [item.entry.entry_id] : []));

const named = (entry_id: string, date: string | null = null): AddedEntry => ({ entry_id, date });
const addEntries = (statementId: string, entries: AddedEntry[], keys: WriteKeys = {}, token = compare(statementId).token) =>
  store.bankStatements.additions.add(ALICE, { statementId, token }, entries, keys);
/** Adds the entries at the given places of a statement. */
const addAt = (id: string, ...places: number[]) => addEntries(id, places.map((place) => named(entryId(id, place))));

const rows = () => store.listTransactions(ALICE, {
  resolved: store.resolveFilter(ALICE, {}), order: 'ingest', limit: 200, text: false, changes: true, adjustments: true,
}).rows;
const row = (id: string) => rows().find((one) => one.id === id)!;
const figures = () => store.figures(ALICE, { resolved: store.resolveFilter(ALICE, {}) }, ['day']);
const count = (table: string): number => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;

/** Everything the ledger holds, but the stored answers of the keys. */
const state = (): unknown[] => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' ORDER BY name")
  .pluck().all() as string[]).filter((name) => name !== 'ledger_idempotency').map((name) => db.prepare(`SELECT * FROM ${name}`).all());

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
type Refused = Array<Record<string, unknown>>;
const refusals = (call: () => unknown): Refused => refused(call).details!.refused as Refused;

function remove(id: string): void {
  const plan = store.bankStatements.planDeletion(ALICE, id);
  store.bankStatements.delete(ALICE, id, { token: plan.confirm_token, expectedRevision: plan.current_revision }, {});
}

const missing = () => [line(12000), line(12000), line(2500, { description: 'Fee' }), line(900, { direction: 'credit' })];

describe('adds missing postings', () => {
  it('stores one transaction with an active link for each entry', () => {
    const id = ofA(...missing());
    const before = figures();
    const { base_currency, rows: added } = addAt(id, 0, 1, 2, 3);
    expect(base_currency).toBe('THB');
    expect(new Set(added.map((one) => one.id)).size).toBe(4);
    expect(added.map((one) => [one.amount, one.direction, one.origin, one.revision])).toEqual([
      [12000, 'out', 'statement', 1], [12000, 'out', 'statement', 1], [2500, 'out', 'statement', 1], [900, 'in', 'statement', 1],
    ]);
    expect(added.map((one) => one.statement_links.map((link) => link.entry_id))).toEqual(entryIds(id).map((entry) => [entry]));
    expect(figures()).not.toEqual(before);
    expect(items(id).map((item) => [item.result, item.reasons])).toEqual(Array(4).fill(['prior_decision', ['linked']]));
    expect([count('ledger_transactions'), count('ledger_changes'), count('ledger_classification_trace')]).toEqual([4, 4, 4]);
    expect(rows().flatMap((one) => [one.changes!.map((change) => change.kind), one.adjustments])).toEqual(
      Array(4).fill([['new'], []]).flat(),
    );
    const matches = db.prepare('SELECT state, replaced FROM ledger_statement_matches').all() as Array<{ state: string; replaced: string }>;
    expect(matches.map((match) => [match.state, JSON.parse(match.replaced)])).toEqual(
      Array(4).fill(['active', { purchase_date: null, purchase_at: null, direct_account: cardA, evidence: null }]),
    );
  });

  it('adds the second of two equal purchases of which the ledger has one', () => {
    const paid = pay('m1', 12000);
    const id = ofA(line(12000), line(12000));
    const [first, second] = entryIds(id);
    const target = { statementId: id, token: compare(id).token };
    store.bankStatements.links.link(ALICE, target, [{ entry_id: first, transaction_id: paid, owner_confirmed: true, reason: 'mine' }], {});
    addEntries(id, [named(second)]);
    expect(rows().map((one) => one.statement_links.map((link) => link.entry_id))).toEqual([[first], [second]]);
  });
});

describe('stores what the bill prints', () => {
  it('keeps the billed value without a rate, and the original amount', () => {
    const id = ofA(
      line(34950, { original_amount: 1000, original_currency: 'USD', description: 'Kiosk' }),
      line(10300, { original_amount: 10000, original_currency: 'THB', description: 'Shop' }),
    );
    const [usd, thb] = addAt(id, 0, 1).rows;
    expect([usd.amount, usd.currency, usd.base_amount, usd.fx_rate]).toEqual([1000, 'USD', 34950, null]);
    expect([thb.amount, thb.currency, thb.base_amount, thb.fx_rate]).toEqual([10000, 'THB', 10300, null]);
    store.publishRefresh(ALICE, [], [], [], [{ date: '2026-12-10', currency: 'USD', rate: 40 }], [source]);
    expect(row(usd.id)).toEqual(expect.objectContaining({ base_amount: 34950, fx_rate: null }));
  });

  it('takes the printed day, with the instant of a printed time only', () => {
    const id = ofA(
      line(100, { transaction_time: '23:55', posting_date: '2026-12-12' }), line(200, { posting_date: '2026-12-12' }),
    );
    const added = addAt(id, 0, 1).rows;
    expect(added.map((one) => [one.date, one.occurred_at])).toEqual([
      ['2026-12-10', Date.parse('2026-12-10T23:55:00+07:00')], ['2026-12-10', null],
    ]);
  });

  it('takes the account of a section without a card, and answers in the order of the call', () => {
    // A section without a card needs every identifier of the account.
    store.updateAccount(ALICE, account, { identifier: 'x0000' }, {});
    const id = save(bill([section(null, line(100), line(200))]));
    const [first, second] = entryIds(id);
    const added = addEntries(id, [named(second), named(first)]).rows;
    expect(added.map((one) => [one.amount, one.account?.id, one.card])).toEqual([[200, account, null], [100, account, null]]);
  });

  it('categorises by the merchants, as every new row', () => {
    store.addCategory(ALICE, 'Food', {});
    store.addMerchant(ALICE, { name: 'Starbucks', patterns: ['Starbucks*'], categories: ['Food'] }, {});
    const id = ofA(line(100), line(200, { description: 'Kiosk' }));
    const added = addAt(id, 0, 1).rows;
    expect(added.map((one) => [one.merchant_code, one.state, one.category])).toEqual([
      ['Starbucks Silom', 'auto', 'Food'], ['Kiosk', 'unidentified', null],
    ]);
  });
});

describe('asks for a day that is not printed', () => {
  /** Caught up past a period that ends on 9 January, so the searched days can reach past tomorrow. */
  const late = (posting: string): string => save(bill([section(cardA, fee(2500, posting))], {
    statement_date: '2027-01-09', period_to: '2027-01-09',
  }));

  it('refuses without one and stores the given one', () => {
    const id = ofA(fee(2500));
    expect(refusals(() => addAt(id, 0))).toEqual([{ field: 'entries[0]', entry_id: entryId(id), reason: 'date_missing' }]);
    const [added] = addEntries(id, [named(entryId(id), '2026-12-11')]).rows;
    expect([added.date, added.occurred_at]).toEqual(['2026-12-11', null]);
  });

  it.each(['2026-10-28', '2026-12-17'])('takes %s, a day at the edge of the search', (day) => {
    const id = ofA(fee(2500));
    expect(addEntries(id, [named(entryId(id), day)]).rows[0].date).toBe(day);
  });

  it.each(['2026-10-27', '2026-12-18', '2026-10-13'])('refuses %s, a day that was not searched', (day) => {
    const id = ofA(fee(2500));
    expect(refusals(() => addEntries(id, [named(entryId(id), day)]))).toEqual([
      { field: 'entries[0]', entry_id: entryId(id), reason: 'date_outside', from: '2026-10-28', to: '2026-12-17' },
    ]);
  });

  it('refuses the day after tomorrow and takes tomorrow', () => {
    const id = late('2027-01-08');
    expect(refusals(() => addEntries(id, [named(entryId(id), '2027-01-12')]))).toEqual([
      { field: 'entries[0]', entry_id: entryId(id), reason: 'date_outside', from: '2026-11-24', to: '2027-01-11' },
    ]);
    expect(addEntries(id, [named(entryId(id), '2027-01-11')]).rows[0].date).toBe('2027-01-11');
  });

  it('refuses a day before 2000', () => {
    const id = save(bill([section(cardA, fee(2500, '2000-01-10'))], {
      statement_date: '2000-02-01', period_from: '2000-01-01', period_to: '2000-01-31',
    }));
    expect(refusals(() => addEntries(id, [named(entryId(id), '1999-12-31')]))).toEqual([
      { field: 'entries[0]', entry_id: entryId(id), reason: 'date_outside', from: '2000-01-01', to: '2000-01-15' },
    ]);
  });

  it.each(['2026-12-10', '2026-12-09'])('refuses %s for an entry that prints its day', (day) => {
    const id = ofA(line(100));
    expect(refusals(() => addEntries(id, [named(entryId(id), day)]))).toEqual([
      { field: 'entries[0]', entry_id: entryId(id), reason: 'date_printed' },
    ]);
  });
});

const notAddable = (id: string, call = () => addAt(id, 0)): Record<string, unknown> => {
  const [first] = refusals(call);
  expect(first).toMatchObject({ field: 'entries[0]', reason: 'not_addable' });
  return first;
};

describe('refuses what is not a verified absence', () => {
  it('a possible duplicate, and names that entry only', () => {
    pay('m1', 500, { date: '2026-12-10', code: 'Kiosk' });
    pay('m2', 500, { date: '2026-12-10', code: 'Kiosk' });
    const id = ofA(line(100), line(500, { description: 'Kiosk' }), line(200));
    const found = refused(() => addAt(id, 0, 1, 2));
    expect(found).toMatchObject({ code: 'conflict', action: expect.stringContaining('Compare') });
    expect(found.details!.refused).toEqual([
      expect.objectContaining({ field: 'entries[1]', reason: 'not_addable', result: 'ambiguous' }),
    ]);
    expect(JSON.stringify([found.message, found.action])).not.toContain('Kiosk');
  });

  it('a draft', () => {
    const id = save(bill([section(cardA, line(100))], { page_count: 2 }));
    expect(notAddable(id).blocked_by).toContain('draft');
  });

  it('an overlap', () => {
    const id = ofA(line(100));
    save(bill([section(cardA, line(500))], { statement_date: '2027-01-04' }));
    expect(notAddable(id).blocked_by).toContain('overlap');
  });

  it.each<[string, () => void]>([
    ['refresh_failed', () => setSource(`last_error = '{"code":"unavailable","message":"offline","at":1}'`)],
    ['unread_messages', () => setSource(`unread_since = ${noon('2026-12-10')}`)],
    ['failed_read', () => publish('f', 'failed', { at: noon('2026-12-10'), text: 'anything' })],
    ['unparsed_message', () => publish('u', null, { at: noon('2026-12-10'), text: 'spent 1.00' })],
    ['card_unidentified', () => store.updateCard(ALICE, cardA, { identifier: null }, {})],
  ])('with %s', (code, block) => {
    const id = ofA(line(100));
    block();
    expect(notAddable(id).blocked_by).toContain(code);
  });

  it('a posting outside the period', () => {
    const id = ofA(line(100, { transaction_date: '2026-12-03', posting_date: '2026-12-04' }));
    expect(notAddable(id).blocked_by).toContain('outside_period');
  });

  it('an entry whose link was taken back', () => {
    const id = ofA(line(100));
    const [added] = addAt(id, 0).rows;
    const [link] = added.statement_links;
    store.bankStatements.links.unlink(ALICE, { statementId: id, token: compare(id).token },
      { link_id: link.link_id, expected_revision: 1, reason: 'wrong' }, {});
    expect(notAddable(id)).toMatchObject({ result: 'prior_decision', reasons: expect.arrayContaining(['pairing_rejected']) });
    expect(rows()).toHaveLength(1);
  });

  it('gives each bad entry its first reason, at its place', () => {
    const id = ofA(fee(100, '2026-12-04'), line(200), line(300));
    const found = refusals(() => addEntries(id, [
      named(entryId(id, 0)), named(entryId(id, 1)), named(entryId(id, 2), '2026-12-10'),
    ]));
    expect(found.map((one) => [one.field, one.reason])).toEqual([['entries[0]', 'not_addable'], ['entries[2]', 'date_printed']]);
  });
});

describe('works on the comparison of now', () => {
  it('refuses after an alert that arrived since', () => {
    const id = ofA(line(100));
    const token = compare(id).token;
    pay('n', 100);
    expect(refused(() => addEntries(id, [named(entryId(id))], {}, token))).toMatchObject({
      code: 'conflict', details: { reason: 'stale_comparison' },
    });
    expect(rows()).toHaveLength(1);
  });

  it('adds one transaction for two calls with one token', () => {
    const id = ofA(line(100));
    const token = compare(id).token;
    const entries = [named(entryId(id))];
    const first = addEntries(id, entries, { idempotencyKey: 'one', requestHash: 'h' }, token);
    const second = addEntries(id, entries, { idempotencyKey: 'two', requestHash: 'h' }, token);
    expect(second.rows.map((one) => one.id)).toEqual(first.rows.map((one) => one.id));
    expect(rows()).toHaveLength(1);
  });

  it('stores nothing when one entry fails in the middle', () => {
    const id = ofA(line(100), line(200), line(300));
    db.exec(`
      CREATE TRIGGER third BEFORE INSERT ON ledger_statement_matches
      WHEN (SELECT COUNT(*) FROM ledger_statement_matches) = 2 BEGIN SELECT RAISE(ABORT, 'third'); END
    `);
    const before = state();
    expect(() => addAt(id, 0, 1, 2)).toThrow('third');
    expect(state()).toEqual(before);
  });
});

describe('answers a repeat with the rows', () => {
  const keys = { idempotencyKey: 'k', requestHash: 'h', tool: 'add_transactions' };

  it('two days later, as the rows are now', () => {
    const id = ofA(line(100), line(200));
    const token = compare(id).token;
    const entries = entryIds(id).map((entry) => named(entry));
    const first = addEntries(id, entries, keys, token);
    store.classify(ALICE, { comments: [{ transaction_id: first.rows[0].id, text: 'lunch' }] }, {});
    clock += 48 * HOUR;
    const again = addEntries(id, entries, keys, token);
    expect(again.rows.map((one) => [one.id, one.comment])).toEqual([[first.rows[0].id, 'lunch'], [first.rows[1].id, null]]);
    expect(rows()).toHaveLength(2);
  });

  it('with another key, an old token and a wrong date, in the order of the call', () => {
    const id = ofA(line(100), line(200), line(300));
    const old = compare(id).token;
    const [a, b, c] = entryIds(id);
    const first = addEntries(id, [named(a)]);
    const second = addEntries(id, [named(b), named(c)]);
    const again = addEntries(id, [named(c, '2027-09-09'), named(a), named(b)], { idempotencyKey: 'x', requestHash: 'y' }, old);
    expect(again.rows.map((one) => one.id)).toEqual([second.rows[1].id, first.rows[0].id, second.rows[0].id]);
    expect(rows()).toHaveLength(3);
  });

  it('refuses a call that names an added entry and an absent one', () => {
    const id = ofA(line(100), line(200));
    const [added] = addAt(id, 0).rows;
    const found = refusals(() => addAt(id, 0, 1));
    expect(found).toEqual([{
      field: 'entries[0]', entry_id: entryId(id, 0), reason: 'entry_linked',
      link_id: added.statement_links[0].link_id, transaction_id: added.id,
    }]);
  });

  it('is no repeat for an entry that is linked to an alert', () => {
    const paid = pay('m1', 100);
    const id = ofA(line(100));
    const target = { statementId: id, token: compare(id).token };
    store.bankStatements.links.link(ALICE, target, [{ entry_id: entryId(id), transaction_id: paid, owner_confirmed: true, reason: 'r' }], {});
    expect(refusals(() => addAt(id, 0))).toEqual([expect.objectContaining({ reason: 'entry_linked', transaction_id: paid })]);
  });
});

describe('keeps the facts after an unlink and a deletion', () => {
  const facts = (id: string) => {
    const { amount, currency, base_amount, date, occurred_at, account: held, card, category, tags, comment, origin } = row(id);
    return { amount, currency, base_amount, date, occurred_at, held, card, category, tags, comment, origin };
  };
  const added = () => {
    const id = ofA(line(100));
    const [one] = addAt(id, 0).rows;
    return { id, one };
  };

  it('unlinked', () => {
    const { id, one } = added();
    const before = [facts(one.id), figures()];
    const [link] = one.statement_links;
    store.bankStatements.links.unlink(ALICE, { statementId: id, token: compare(id).token },
      { link_id: link.link_id, expected_revision: 1, reason: 'wrong' }, {});
    expect([facts(one.id), figures()]).toEqual(before);
    expect(row(one.id).statement_links).toEqual([]);
  });

  it('hidden and restored', () => {
    const { one } = added();
    const before = [facts(one.id), figures()];
    const adjust = (operation: 'hide' | 'restore', expected_revision: number) => store.adjustTransactions(ALICE, [{
      transaction_id: one.id, expected_revision, operation, target: null, reason: 'r', evidence: 'e',
    }], {});
    adjust('hide', 1);
    expect(figures()).toEqual([]);
    adjust('restore', 2);
    expect([facts(one.id), figures()]).toEqual(before);
  });

  it('deleted, saved again and compared', () => {
    const { id, one } = added();
    const before = [facts(one.id), figures()];
    remove(id);
    expect([facts(one.id), figures()]).toEqual(before);
    const again = ofA(line(100));
    expect(items(again)[0].result).not.toBe('statement_only');
    expect(refusals(() => addAt(again, 0))).toEqual([expect.objectContaining({ reason: 'not_addable' })]);
    expect(rows()).toHaveLength(1);
  });
});

describe('knows only the entries of the statement', () => {
  const notFound = (id: string, other: string) => {
    const error = refused(() => addEntries(id, [named(entryId(id)), named(other)]));
    expect(error).toMatchObject({ code: 'not_found', details: { field: 'entries[1].entry_id' } });
    expect(JSON.stringify([error.message, error.details])).not.toContain(other);
    return error.message;
  };

  it('of this version, of this statement and of this owner', () => {
    const draft = bill([section(cardA, line(100))], { page_count: 2 });
    const id = save(draft);
    const old = entryId(id);
    save({ ...draft, page_count: 3 }, id);
    const other = save(bill([section(cardA, line(200))], {
      statement_date: '2026-11-05', period_from: '2026-10-06', period_to: '2026-11-05',
    }));
    chat(BOB, 'c-bob');
    const bobs = newAccount(BOB, 'c-bob', 'Bank');
    const theirs = save({ ...bill([section(null, line(100))]), account_id: bobs }, undefined, BOB);
    const messages = [old, entryId(other), entryId(theirs, 0, BOB), 'nobody'].map((unknown) => notFound(id, unknown));
    expect(new Set(messages).size).toBe(1);
  });
});

describe('refuses with the writes off', () => {
  it('also a repeat with a new key', () => {
    const id = ofA(line(100));
    const token = compare(id).token;
    const entries = [named(entryId(id))];
    addEntries(id, entries, {}, token);
    store.close();
    store = open(false);
    expect(refused(() => addEntries(id, entries, { idempotencyKey: 'new', requestHash: 'h' }, token))).toMatchObject({
      code: 'conflict', details: { reason: 'writes_disabled' },
    });
  });
});

describe('adds the longest call quickly', () => {
  function fill(): void {
    const outcomes = Array.from({ length: 5000 }, (_, index): IngestOutcome => ({
      source, message: { id: `bulk-${index}`, createdAtMs: noon('2026-06-01'), text: 'PAY', imported: false },
      record: null, possibleDuplicates: [],
      result: {
        facts: {
          amount: index + 1, currency: 'THB', direction: 'out', date: '2026-06-01', occurred_at: null,
          account_identifier: 'x1111', merchant_code: 'Old',
        },
        account: { amount: null, currency: null, balance: null }, reversal: false,
      },
    }));
    store.publishRefresh(ALICE, [], outcomes, [], [], [source]);
  }

  /** How long one call of 100 entries takes, on a statement of its own. */
  function timed(month: string, amount: number): number {
    const id = save(bill([section(cardA, ...Array.from({ length: 100 }, (_, index) => line(amount + index, {
      transaction_date: `${month}-10`, posting_date: `${month}-11`,
    })))], { statement_date: `${month}-25`, period_from: `${month}-01`, period_to: `${month}-25` }));
    const token = compare(id).token;
    const entries = entryIds(id).map((entry) => named(entry));
    const from = performance.now();
    expect(addEntries(id, entries, {}, token).rows).toHaveLength(100);
    return performance.now() - from;
  }

  it('beside 5,000 transactions', () => {
    fill();
    expect(Math.min(timed('2026-09', 700_000), timed('2026-11', 900_000))).toBeLessThan(5000);
  }, 60_000);
});
