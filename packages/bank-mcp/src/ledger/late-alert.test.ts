import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { type LedgerSource, LedgerStore } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import type { TransactionFilter } from './filter';
import type { ComparisonItem } from './statement-comparison';
import { writeCorrection } from './overrides';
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

const open = (reconciliationWrites = true): LedgerStore => new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => clock, reconciliationWrites });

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

interface Payment {
  date?: string; code?: string | null; identifier?: string | null; currency?: string; direction?: 'in' | 'out';
  to?: LedgerSource; owner?: string;
}

let sent = 0;

/** An alert read from a message of its day; the id of its transaction. */
function pay(amount: number, more: Payment = {}): string {
  const {
    date = '2026-12-10', code = 'Starbucks', identifier = 'x1111', currency = 'THB', direction = 'out', to = source, owner = ALICE,
  } = more;
  const facts = { amount, currency, direction, date, occurred_at: null, account_identifier: identifier, merchant_code: code };
  const id = `m${sent += 1}`;
  store.publishRefresh(owner, [], [{
    source: to, message: { id, createdAtMs: noon(date), text: `PAY ${id}`, imported: false }, record: null, possibleDuplicates: [],
    result: { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
  }], [], [], [to]);
  return db.prepare('SELECT transaction_id FROM ledger_messages WHERE message_id = ?').pluck().get(id) as string;
}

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

const named = (entry_id: string, date: string | null = null) => ({ entry_id, date });
const addAt = (id: string, places: number[], date: string | null = null): string[] => store.bankStatements.additions.add(
  ALICE, { statementId: id, token: compare(id).token }, places.map((place) => named(entryId(id, place), date)), {},
).rows.map((row) => row.id);
/** An entry of card A, saved and added; the statement and the id of the row. */
function imported(entry: StatementEntry = line(12000), more: Partial<Statement> = {}, date: string | null = null) {
  const statement = bill([section(cardA, entry)], more);
  const id = save(statement);
  return { id, statement, row: addAt(id, [0], date)[0] };
}

const rows = (filter: TransactionFilter = {}) => store.listTransactions(ALICE, {
  resolved: store.resolveFilter(ALICE, filter), order: 'ingest', limit: 200, text: false, changes: false,
}).rows;
/** A row by its id, hidden and marked ones too. */
const row = (id: string) => store.listTransactions(ALICE, {
  resolved: store.resolveFilter(ALICE, {}), ids: [id], order: 'ingest', limit: 1, text: false, changes: false,
}).rows[0];
const hints = (...ids: string[]) => ids.map((id) => row(id).possible_duplicates);
const named2 = (added: string, alert: string): void => expect(hints(added, alert)).toEqual([[alert], [added]]);
const apart = (added: string, alert: string): void => expect(hints(added, alert)).toEqual([[], []]);

const link = (id: string, place: number, transaction: string) => store.bankStatements.links.link(
  ALICE, { statementId: id, token: compare(id).token },
  [{ entry_id: entryId(id, place), transaction_id: transaction, owner_confirmed: true, reason: 'mine' }], {},
).linked[0];
function unlink(id: string, transaction: string): void {
  const [found] = row(transaction).statement_links;
  store.bankStatements.links.unlink(ALICE, { statementId: id, token: compare(id).token },
    { link_id: found.link_id, expected_revision: found.revision, reason: 'wrong' }, {});
}
function remove(id: string): void {
  clock += HOUR;
  const plan = store.bankStatements.planDeletion(ALICE, id);
  store.bankStatements.delete(ALICE, id, { token: plan.confirm_token, expectedRevision: plan.current_revision }, {});
}
function hide(transaction: string): void {
  store.adjustTransactions(ALICE, [{
    transaction_id: transaction, expected_revision: row(transaction).revision, operation: 'hide', target: null, reason: 'r', evidence: 'e',
  }], {});
}

function merchants(): void {
  store.addCategory(ALICE, 'Food', {});
  store.addMerchant(ALICE, { name: 'Starbucks', patterns: ['Starbucks*'], categories: ['Food'] }, {});
  store.addMerchant(ALICE, { name: 'Kiosk', patterns: ['Kiosk*'], categories: ['Food'] }, {});
}

const dollars = () => line(349500, { original_amount: 10000, original_currency: 'USD' });
const credit = () => line(12000, { direction: 'credit' });
const annual = () => line(12000, { description: 'Annual fee' });

describe('names a late alert', () => {
  beforeEach(() => {
    merchants();
    store.updateAccount(ALICE, account, { identifier: 'x0000' }, {});
    newCard(ALICE, account, 'B', 'x2222');
  });

  it.each<[string, () => StatementEntry, number, Payment]>([
    ['the same day', line.bind(null, 12000), 12000, {}],
    ['the day before', line.bind(null, 12000), 12000, { date: '2026-12-09' }],
    ['the day after', line.bind(null, 12000), 12000, { date: '2026-12-11' }],
    ['the account without a card', line.bind(null, 12000), 12000, { identifier: 'x0000' }],
    ['no account', line.bind(null, 12000), 12000, { identifier: null }],
    ['another merchant, the same amount', line.bind(null, 12000), 12000, { code: 'Kiosk' }],
    ['baht for dollars, the same merchant', dollars, 348000, {}],
    ['baht for dollars, no merchant', dollars, 348000, { code: 'Somewhere' }],
    ['dollars without a base amount', dollars, 9000, { currency: 'USD' }],
    ['a base amount a tenth away', line.bind(null, 12000), 13200, {}],
    ['a credit', credit, 12000, { direction: 'in' }],
    ['a fee without a merchant', annual, 12000, { code: null }],
  ])('of %s', (_, entry, amount, alert) => {
    const { row: added } = imported(entry());
    named2(added, pay(amount, alert));
  });

  it.each<[string, () => StatementEntry, number, Payment]>([
    ['two days before', line.bind(null, 12000), 12000, { date: '2026-12-08' }],
    ['two days after', line.bind(null, 12000), 12000, { date: '2026-12-12' }],
    ['another card', line.bind(null, 12000), 12000, { identifier: 'x2222' }],
    ['the other direction', line.bind(null, 12000), 12000, { direction: 'in' }],
    ['a base amount a third higher', line.bind(null, 12000), 16000, {}],
    ['a tenth and one minor unit', line.bind(null, 12000), 13201, {}],
    ['baht for dollars of another merchant', dollars, 348000, { code: 'Kiosk' }],
  ])('not of %s', (_, entry, amount, alert) => {
    const { row: added } = imported(entry());
    apart(added, pay(amount, alert));
  });

  it('not of another source or owner', () => {
    const second = chat(ALICE, 'c-2');
    newCard(ALICE, newAccount(ALICE, 'c-2', 'Savings'), 'S', 'x1111');
    const bobs = chat(BOB, 'c-bob');
    newCard(BOB, newAccount(BOB, 'c-bob', 'Bank'), 'S', 'x1111');
    const { row: added } = imported();
    pay(12000, { to: second });
    pay(12000, { to: bobs, owner: BOB });
    expect(hints(added)).toEqual([[]]);
  });

  it('not of a hidden row, nor of a marked alert', () => {
    const { row: added } = imported();
    const alert = pay(12000);
    db.prepare('UPDATE ledger_transactions SET duplicate_of = ? WHERE id = ?').run(added, alert);
    expect(hints(added, alert)).toEqual([[], []]);
    db.prepare('UPDATE ledger_transactions SET duplicate_of = NULL WHERE id = ?').run(alert);
    named2(added, alert);
    hide(added);
    apart(added, alert);
  });

  it('not between two rows added by hand, nor two alerts', () => {
    const entry = {
      account_id: account, card_id: cardA, date: '2026-12-10', time: null, description: 'Starbucks', direction: 'out' as const,
      amount: 12000, currency: 'THB',
    };
    const [first, second] = store.addTransactions(ALICE, [entry, entry], [], {}).rows;
    apart(first.id, second.id);
    apart(pay(777), pay(777));
  });
});

describe('names a late alert of a settled purchase', () => {
  beforeEach(merchants);

  const settled = (): string => {
    const { row: added } = imported(line(30000));
    db.prepare('UPDATE ledger_transactions SET settled_amount = 35100, settled_entry = ? WHERE id = ?').run('e', added);
    return added;
  };

  it('by the billed amount', () => {
    const added = settled();
    named2(added, pay(35200));
  });

  it('and not by the first billed amount any more', () => {
    const added = settled();
    apart(added, pay(31000));
  });
});

const adoptBy = (alert: string, billed: number, original: number): void => {
  db.prepare(`UPDATE ledger_transactions SET settled_amount = ?, settled_entry = 'e', adopted_amount = ?, adopted_currency = 'USD'
    WHERE id = ?`).run(billed, original, alert);
};

describe('names a late alert whose original was adopted', () => {
  beforeEach(merchants);

  it('by what its message says, as before the adoption', () => {
    const { id, row: added } = imported(line(348500));
    unlink(id, added);
    const alert = pay(348500);
    named2(added, alert);
    adoptBy(alert, 500000, 10000);
    named2(added, alert);
  });

  it('by its own value within a tenth, when neither amount is the same', () => {
    const { id, row: added } = imported(dollars());
    unlink(id, added);
    const alert = pay(348000);
    adoptBy(alert, 500000, 9000);
    named2(added, alert);
  });
});

describe('keeps proven payments apart', () => {
  /** Two equal entries with a posting day only, an alert a day after the searched days, linked to the first. */
  const posted = () => line(12000, { transaction_date: null, posting_date: '2026-12-10' });
  const twoEqual = () => bill([section(cardA, posted(), posted())]);

  it('one linked to its alert and the other added, before and after the deletion', () => {
    const alert = pay(12000);
    const id = ofA(line(12000), line(12000));
    link(id, 0, alert);
    clock += HOUR;
    const [added] = addAt(id, [1]);
    apart(added, alert);
    remove(id);
    apart(added, alert);
  });

  it('not when the alert takes the entry of an unlinked added row, until it is hidden', () => {
    const { id, row: added } = imported();
    const alert = pay(12000);
    unlink(id, added);
    link(id, 0, alert);
    named2(added, alert);
    hide(added);
    apart(added, alert);
  });

  it('not when the other was added after the deletion', () => {
    const alert = pay(12000, { date: '2026-12-16' });
    const statement = twoEqual();
    const first = save(statement);
    expect(items(first).map((item) => item.result)).toEqual(['statement_only', 'statement_only', 'ledger_only']);
    link(first, 0, alert);
    remove(first);
    clock += HOUR;
    const second = save(statement);
    const [added] = addAt(second, [1], '2026-12-15');
    named2(added, alert);
    remove(second);
    named2(added, alert);
  });

  it('not when they were linked one after the other', () => {
    const { id, statement, row: added } = imported();
    remove(id);
    const alert = pay(12000);
    clock += HOUR;
    const again = save(statement);
    link(again, 0, alert);
    named2(added, alert);
    remove(again);
    named2(added, alert);
  });
});

describe('needs review', () => {
  const review = (value: boolean): string[] => rows({ needs_review: value }).map((one) => one.id);

  beforeEach(() => {
    merchants();
    setSource("review_from = '2026-12-31'");
  });

  it('a late alert before the review start, until it is answered or marked', () => {
    const { row: added } = imported();
    const alert = pay(12000);
    expect(review(true)).toEqual([alert]);
    expect(review(false)).toEqual([added]);
    expect(row(alert).needs_review).toBe(true);
    store.classify(ALICE, { answers: [{ transaction_id: alert, category: 'Food' }] }, {});
    expect(review(true)).toEqual([]);
    named2(added, alert);
  });

  it('not once it is marked, and never for a hidden added row', () => {
    const { row: added } = imported();
    const alert = pay(12000);
    store.classify(ALICE, { duplicates: [{ transaction_id: alert, duplicate_of: added }] }, {});
    expect(review(true)).toEqual([]);
    store.classify(ALICE, { duplicates: [{ transaction_id: alert, duplicate_of: null }] }, {});
    expect(review(true)).toEqual([alert]);
    hide(added);
    expect(review(true)).toEqual([]);
  });
});

const correct = (id: string, money: number | null, date: string | null = null): void => writeCorrection((sql) => db.prepare(sql), ALICE, id, {
  money: money === null ? null : { amount: money, currency: 'THB', value_date: '2026-12-10', base_amount: money, fx_rate: 1 },
  day: date === null ? null : { date, occurred_at: null },
});
const revert = (id: string): void => writeCorrection((sql) => db.prepare(sql), ALICE, id, null);

describe('names a late alert by its corrected values', () => {
  beforeEach(merchants);

  it('corrected to the amount and day of the purchase, until the correction is taken back', () => {
    const { row: added } = imported(line(12500));
    const alert = pay(20000, { date: '2026-12-08' });
    apart(added, alert);
    correct(alert, 12500, '2026-12-10');
    named2(added, alert);
    revert(alert);
    apart(added, alert);
  });

  it('not once its amount is corrected away', () => {
    const { row: added } = imported(line(12500));
    const alert = pay(12500);
    named2(added, alert);
    correct(alert, 20000);
    apart(added, alert);
  });

  it('not once its day is corrected away', () => {
    const { row: added } = imported(line(12500));
    const alert = pay(12500);
    correct(alert, null, '2026-12-06');
    apart(added, alert);
  });

  it('when the added purchase is corrected to it', () => {
    const { row: added } = imported(line(20000));
    const alert = pay(12500);
    apart(added, alert);
    correct(added, 12500);
    named2(added, alert);
  });

  it('and the unanswered alert has needs_review', () => {
    setSource("review_from = '2026-12-31'");
    const { row: added } = imported(line(12500));
    const alert = pay(20000);
    expect(row(alert).needs_review).toBe(false);
    correct(alert, 12500);
    expect(row(alert).needs_review).toBe(true);
    named2(added, alert);
  });
});

describe('comes after the copies of a message', () => {
  it('for an alert with both kinds', () => {
    const { row: added } = imported();
    const alert = pay(12000);
    const copy = pay(55, { date: '2026-12-25' });
    db.prepare('UPDATE ledger_messages SET duplicate_group = 1 WHERE transaction_id IN (?, ?)').run(alert, copy);
    expect(row(alert).possible_duplicates).toEqual([copy, added]);
    expect(row(copy).possible_duplicates).toEqual([alert]);
  });
});

const shown = (id: string) => items(id).map((item) => [
  item.result, item.reasons, item.transactions.map((one) => [one.id, one.possible_duplicates]),
]);

describe('shows it in a comparison', () => {
  it('on the entry and on the alert dated before the period, with another token', () => {
    const { id, row: added } = imported(line(12000, { transaction_date: '2026-12-06', posting_date: '2026-12-07' }));
    const before = compare(id).token;
    const alert = pay(12000, { date: '2026-12-05' });
    expect(shown(id)).toEqual([
      ['prior_decision', ['linked', 'possible_double'], [[added, [alert]]]],
      ['ledger_only', ['possible_double'], [[alert, [added]]]],
    ]);
    expect(compare(id).token).not.toBe(before);
  });

  it('for an alert one day beyond the searched days, and no other row of that day', () => {
    setSource(`last_caught_up_at = ${NOW}`);
    const posted = line(12000, { transaction_date: null, posting_date: '2026-12-25' });
    const { id, row: added } = imported(posted, { statement_date: '2026-12-25', period_to: '2026-12-25' }, '2026-12-30');
    const scope = compare(id).head.scope;
    const alert = pay(12000, { date: '2026-12-31' });
    pay(999, { date: '2026-12-31', code: 'Other' });
    expect(shown(id)).toEqual([
      ['prior_decision', ['linked', 'possible_double'], [[added, [alert]]]],
      ['ledger_only', ['near_cutoff', 'possible_double'], [[alert, [added]]]],
    ]);
    expect(compare(id).head.scope).toEqual(scope);
    expect(scope).toMatchObject({ to: '2026-12-30' });
  });
});
