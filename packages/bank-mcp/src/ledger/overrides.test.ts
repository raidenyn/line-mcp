import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { EVIDENCE_CHANGED, HAS_OVERRIDE } from './filter-sql';
import type { TransactionFilter } from './filter';
import { type LedgerSource, LedgerStore, RATE_RETRY_MS, type TransactionQuery } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import { type DecidedRow, type Override, type Prepared, evidenceOf, parseOverride, purchaseOf, readDecided, refuseRevert, reverted, assigned, shownValues, storedOverride, withoutTrace, writeOverride, moneyOf, settledValues, rememberMessage, forgetMessage, writeCorrection, renewMessages, type Correction, type Evidence, type MessageDecision } from './overrides';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const ALICE = 'u-alice';
const ZONE = 'Asia/Bangkok';

const at = (day: string, time: string): number => Date.parse(`${day}T${time}+07:00`);

let dir: string;
let store: LedgerStore;
let db: Database.Database;
let prepared: Prepared;
let source: LedgerSource;
let account: string;
let cardA: string;
let cardB: string;
let paid: string;
let added: string;

function pay(id: string, identifier: string | null, date: string): string {
  const facts = {
    amount: 12000, currency: 'THB', direction: 'out' as const, date, occurred_at: at(date, '00:20:00'),
    account_identifier: identifier, merchant_code: 'Starbucks',
  };
  store.publishRefresh(ALICE, [], [{
    source, message: { id, createdAtMs: at(date, '00:20:00'), text: `PAY ${id}`, imported: false }, record: null,
    possibleDuplicates: [], result: { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
  }], [], [], [source]);
  return db.prepare('SELECT transaction_id FROM ledger_messages WHERE message_id = ?').pluck().get(id) as string;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'overrides-'));
  const path = join(dir, 'bank.db');
  store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW });
  db = new Database(path);
  prepared = (sql) => db.prepare(sql);
  store.addSource(ALICE, { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: ZONE, review_from: '2026-01-01' }, {});
  source = store.listSources(ALICE).sources[0];
  account = store.addAccount(ALICE, { source_id: 'c-1', name: 'Bank', identifier: null }, {}).account.id;
  cardA = store.addCard(ALICE, { account_id: account, name: 'A', identifier: 'x1111' }, {}).card.id;
  cardB = store.addCard(ALICE, { account_id: account, name: 'B', identifier: 'x2222' }, {}).card.id;
  paid = pay('m-1', 'x1111', '2026-12-11');
  added = store.addTransactions(ALICE, [{
    account_id: account, card_id: null, date: '2026-12-11', time: null, description: 'Lunch', direction: 'out', amount: 100, currency: 'THB',
  }], [], {}).rows[0].id;
});

afterEach(() => {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const read = (id: string): DecidedRow => readDecided(prepared, ALICE, id)!;
const bare: Override = { purchase_date: null, purchase_at: null, direct_account: null, evidence: null, settlement: null };

describe('what lies over a transaction', () => {
  it('reads and writes it', () => {
    const before = read(paid);
    expect(before).toMatchObject({ override: bare, link: null, card: cardA, account, hidden: false, correction: false });
    expect(before.shown).toEqual({ date: before.own.date, occurred_at: before.own.occurred_at, amount: before.own.amount, currency: 'THB' });
    const override: Override = {
      purchase_date: '2026-12-10', purchase_at: at('2026-12-10', '23:55:00'), direct_account: cardA,
      evidence: evidenceOf(cardA, before.own, { from: '2026-12-09', to: '2026-12-11' }),
      settlement: { amount: 12500, entry: 'e-1', adopted: null },
    };
    writeOverride(prepared, ALICE, paid, override);
    const after = read(paid);
    expect(after).toMatchObject({ override, account, card: cardA, revision: before.revision, own: before.own });
    expect(after.shown).toMatchObject({ date: '2026-12-10', occurred_at: at('2026-12-10', '23:55:00') });
    expect(shownValues(after)).toEqual({ date: '2026-12-10', occurred_at: at('2026-12-10', '23:55:00'), account_id: account, card_id: cardA });
    writeOverride(prepared, ALICE, paid, bare);
    expect(db.prepare('SELECT * FROM ledger_decided_evidence').all()).toEqual([]);
  });

  it('finds no transaction of another owner and no unknown one', () => {
    expect(readDecided(prepared, 'u-bob', paid)).toBeUndefined();
    expect(readDecided(prepared, ALICE, 'nobody')).toBeUndefined();
  });

  it('has a link from a match with a link id only', () => {
    db.pragma('foreign_keys = OFF');
    db.prepare(`INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
      VALUES (?, 'e-1', ?, 'active', 1, 1)`).run(ALICE, paid);
    expect(read(paid).link).toBeNull();
    db.prepare("UPDATE ledger_statement_matches SET link_id = 'l-1'").run();
    expect(read(paid).link).toMatchObject({ link_id: 'l-1', revision: 1, entry_id: 'e-1' });
  });
});

describe('an adopted original', () => {
  const adopted = { amount: 10000, currency: 'USD' };
  const plain = { amount: 349500, entry: 'e-1', adopted: null };
  const adoption = { ...plain, adopted };
  const adopt = (id: string): void => writeOverride(prepared, ALICE, id, { ...read(id).override, settlement: adoption });

  it('is what the row shows, over what it says itself', () => {
    const before = read(paid);
    adopt(paid);
    expect(read(paid)).toMatchObject({ override: { settlement: adoption }, own: before.own, shown: adopted });
    writeOverride(prepared, ALICE, paid, bare);
    expect(read(paid).shown).toMatchObject({ amount: before.own.amount, currency: before.own.currency });
  });

  it('leaves the history values of a row as they were, and revert takes it where assign keeps it', () => {
    adopt(paid);
    const row_ = read(paid);
    expect(Object.keys(shownValues(row_))).toEqual(['date', 'occurred_at', 'account_id', 'card_id']);
    expect(reverted(row_).settlement).toBeNull();
    expect(assigned(row_, cardA).settlement).toEqual(adoption);
  });

  it('names amount and currency in history and answers only when an adoption lies on a side of the change', () => {
    adopt(paid);
    const row_ = read(paid);
    expect(Object.keys(moneyOf(row_, 'THB', false))).toEqual(['base_amount', 'rate', 'settled_entry']);
    expect(Object.keys(settledValues(row_, 'THB', false))).toEqual(['base_amount', 'rate', 'converted', 'settlement']);
    expect(moneyOf(row_, 'THB', true)).toMatchObject({ amount: '100.00', currency: 'USD' });
    expect(Object.keys(settledValues(row_, 'THB', true)).slice(0, 2)).toEqual(['amount', 'currency']);
  });

  it('keeps the stored form of a plain settlement, and reads it back without one', () => {
    const stored = storedOverride({ ...bare, settlement: plain });
    expect(stored).toBe('{"purchase_date":null,"purchase_at":null,"direct_account":null,"evidence":null,"settlement":{"amount":349500,"entry":"e-1"}}');
    expect(parseOverride(stored).settlement).toEqual(plain);
    expect(parseOverride(storedOverride({ ...bare, settlement: adoption })).settlement).toEqual(adoption);
  });
});

describe('an override stored without a settlement', () => {
  it('reads as one without', () => {
    const stored = JSON.stringify({ purchase_date: null, purchase_at: null, direct_account: null, evidence: null });
    expect(parseOverride(stored)).toEqual(bare);
  });
});

describe('the evidence once nothing lies over a transaction', () => {
  const evidence = evidenceOf('a', { amount: 1, currency: 'THB', direction: 'out', date: '2026-12-11', occurred_at: null }, null);
  const settlement = { amount: 1, entry: 'e-1', adopted: null };

  it.each<[DecidedRow['origin'], string | null, string | null, Override['settlement'], boolean]>([
    ['line', null, null, null, false],
    ['line', null, 'a', null, true],
    ['line', '2026-12-10', null, null, true],
    ['line', null, null, settlement, true],
    ['manual', null, 'a', null, false],
    ['statement', null, 'a', settlement, true],
  ])('keeps it for a %s row with date %s, account %s, settlement %o: %s', (origin, date, account_, found, kept) => {
    const override = { ...bare, purchase_date: date, direct_account: account_, settlement: found, evidence };
    expect(withoutTrace(origin, override).evidence).toEqual(kept ? evidence : null);
  });
});

describe('the printed day over the date', () => {
  const own = { amount: 1, currency: 'THB', direction: 'out' as const, date: '2026-12-11', occurred_at: at('2026-12-11', '00:20:00') };
  const row = (shown: DecidedRow['shown']): Pick<DecidedRow, 'own' | 'shown'> => ({ own, shown });
  const printed = (transaction_date: string | null, transaction_time: string | null) => ({
    transaction_date, transaction_time,
    occurred_at: transaction_date && transaction_time ? at(transaction_date, transaction_time.padEnd(8, ':00')) : null,
  });
  const same = (date: string, time: string | null): DecidedRow['shown'] =>
    ({ date, occurred_at: time === null ? null : at(date, time), amount: own.amount, currency: own.currency });

  it.each([
    ['no day', printed(null, null), same('2026-12-11', '00:20:00'), null],
    ['seconds', printed('2026-12-10', '23:55:10'), same('2026-12-10', '23:55:42'), at('2026-12-10', '23:55:10')],
    ['minutes that the shown instant is in', printed('2026-12-10', '23:55'), same('2026-12-10', '23:55:42'), at('2026-12-10', '23:55:42')],
    ['other minutes', printed('2026-12-10', '23:55'), same('2026-12-10', '23:56:00'), at('2026-12-10', '23:55:00')],
    ['the shown day', printed('2026-12-10', null), same('2026-12-10', '10:00:00'), at('2026-12-10', '10:00:00')],
    ['the shown day without a time', printed('2026-12-10', null), same('2026-12-10', null), null],
    ['the own day', printed('2026-12-11', null), same('2026-12-10', '10:00:00'), at('2026-12-11', '00:20:00')],
    ['another day', printed('2026-12-09', null), same('2026-12-10', '10:00:00'), null],
  ])('takes %s', (_name, facts, shown, instant) => {
    const expected = facts.transaction_date === null ? null : { purchase_date: facts.transaction_date, purchase_at: instant };
    expect(purchaseOf(facts, row(shown))).toEqual(expected);
  });
});

describe('changed evidence', () => {
  const changed = (): number => db.prepare(`SELECT ${EVIDENCE_CHANGED} FROM ledger_transactions t WHERE t.id = ?`).pluck().get(paid) as number;
  const decide = (days: boolean): void => {
    const { own } = read(paid);
    const evidence = evidenceOf(cardA, own, { from: '2026-12-09', to: '2026-12-11' });
    writeOverride(prepared, ALICE, paid, { ...bare, evidence: days ? evidence : { account: cardA, amount: null, currency: null, direction: null, date: null, day_from: null, day_to: null } });
  };
  const fact = (column: string, value: unknown): void => { db.prepare(`UPDATE ledger_transactions SET ${column} = ? WHERE id = ?`).run(value, paid); };

  it.each([
    ['amount', 1, 1], ['currency', 'USD', 1], ['direction', 'in', 1], ['date', '2026-12-13', 1], ['account_identifier', 'x2222', 1],
    ['account_identifier', null, 1], ['account_identifier', 'x9999', 1], ['date', '2026-12-09', 0], ['merchant_code', 'Other', 0],
  ])('is %s = %j -> %i after a link', (column, value, expected) => {
    decide(true);
    expect(changed()).toBe(0);
    fact(column, value);
    expect(changed()).toBe(expected);
  });

  it('keeps the day of the decision, and an unknown identifier with a direct account', () => {
    fact('date', '2026-12-20');
    decide(true);
    expect(changed()).toBe(0);
    fact('direct_account', cardA);
    fact('account_identifier', 'x9999');
    expect(changed()).toBe(0);
  });

  it.each([['account_identifier', 'x2222', 1], ['amount', 1, 0], ['date', '2026-12-30', 0]])(
    'with an assignment only is %s = %j -> %i', (column, value, expected) => {
      decide(false);
      fact(column, value);
      expect(changed()).toBe(expected);
    });

  it('is nothing without a decision', () => {
    fact('amount', 1);
    expect(changed()).toBe(0);
  });
});

describe('what counts as an override', () => {
  const has = (id: string): number => db.prepare(`SELECT ${HAS_OVERRIDE} FROM ledger_transactions t WHERE t.id = ?`).pluck().get(id) as number;

  it('is a purchase date, or the account of a transaction of a message', () => {
    expect([has(paid), has(added)]).toEqual([0, 0]);
    writeOverride(prepared, ALICE, added, { ...bare, purchase_date: '2026-12-10', direct_account: account });
    writeOverride(prepared, ALICE, paid, { ...bare, direct_account: cardA });
    expect([has(paid), has(added)]).toEqual([1, 1]);
  });

  it.each(['paid', 'added'])('is a settlement alone, for a %s row, which revert takes away and assign keeps', (kind) => {
    const id = kind === 'paid' ? paid : added;
    const settlement = { amount: 500, entry: 'e-1', adopted: null };
    writeOverride(prepared, ALICE, id, { ...read(id).override, settlement });
    expect(has(id)).toBe(1);
    const row_ = read(id);
    expect(refuseRevert(row_, row_.revision)).toBeUndefined();
    expect(reverted(row_).settlement).toBeNull();
    expect(assigned(row_, cardA).settlement).toEqual(settlement);
  });
});

type Query = Partial<Omit<TransactionQuery, 'resolved'>>;
const page = (filter: TransactionFilter = {}, more: Query = {}) => store.listTransactions(ALICE, {
  resolved: store.resolveFilter(ALICE, filter), order: 'date', limit: 200, text: false, changes: false, ...more,
});
const list = (filter: TransactionFilter = {}, more: Query = {}) => page(filter, more).rows;
const found = (filter: TransactionFilter = {}): string[] => list(filter).map(({ id }) => id);
const row = (id: string) => list({}, { ids: [id], changes: true })[0];
const set = (id: string, change: string): void => { db.prepare(`UPDATE ledger_transactions SET ${change} WHERE id = ?`).run(id); };
const lay = (id: string, date: string, time: number | null = null): void => {
  writeOverride(prepared, ALICE, id, { ...read(id).override, purchase_date: date, purchase_at: time });
};

/** The message of a transaction, read again with other facts. */
function readAgain(id: string, change: { date?: string; merchant_code?: string }): void {
  const record = db.prepare('SELECT id, message_id, created_at_ms, text FROM ledger_messages WHERE transaction_id = ?').get(id) as {
    id: number; message_id: string; created_at_ms: number; text: string;
  };
  const { own } = read(id);
  const facts = { ...own, occurred_at: null, account_identifier: 'x1111', merchant_code: 'Starbucks', ...change };
  store.publishRefresh(ALICE, [], [{
    source, message: { id: record.message_id, createdAtMs: record.created_at_ms, text: record.text, imported: false },
    record: record.id, possibleDuplicates: [],
    result: { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
  }], [], [], [source]);
}

const NOVEMBER = { date_from: '2026-11-01', date_to: '2026-11-30' };
const DECEMBER = { date_from: '2026-12-01', date_to: '2026-12-31' };

describe('a purchase in another month than its message', () => {
  const days = (filter: TransactionFilter): string[] => store.figures(ALICE, { resolved: store.resolveFilter(ALICE, filter) }, ['day'])
    .filter(({ left_out: reason }) => reason === null).map(({ values }) => values[0].id);

  it('shows it in another month', () => {
    const id = pay('m-2', 'x1111', '2026-12-01');
    const before = row(id);
    expect(before).toMatchObject({ overrides: { purchase: null, assigned: false }, statement_links: [], evidence_changed: false });
    lay(id, '2026-11-30');
    expect(list(NOVEMBER)).toMatchObject([{
      id, date: '2026-11-30', occurred_at: null, amount: before.amount, base_amount: before.base_amount, fx_rate: before.fx_rate,
      overrides: { purchase: { date: '2026-12-01', occurred_at: at('2026-12-01', '00:20:00') }, assigned: false },
    }]);
    expect(Object.keys(row(id)).filter((key) => /^(own_|has_purchase$|assigned$)/.test(key))).toEqual([]);
    expect(found(DECEMBER)).not.toContain(id);
    expect([days(NOVEMBER), days(DECEMBER)]).toEqual([['2026-11-30'], ['2026-12-11']]);
    expect(store.firstDay(ALICE, { resolved: store.resolveFilter(ALICE, {}) })).toBe('2026-11-30');
  });

  it('pages by the shown day', () => {
    const ids = ['05', '06', '07', '08', '09'].map((day) => pay(`m-${day}`, 'x1111', `2026-12-${day}`));
    lay(ids[3], '2026-11-20');
    lay(ids[4], '2026-11-19');
    const filter = { date_from: '2026-11-01', date_to: '2026-12-10' };
    const seen: string[] = [];
    let next = page(filter, { limit: 2 });
    for (;;) {
      seen.push(...next.rows.map(({ id }) => id));
      if (!next.last) break;
      next = page(filter, { limit: 2, after: next.last });
    }
    expect(seen).toEqual([ids[4], ids[3], ids[0], ids[1], ids[2]]);
  });

  it("puts a printed time into the bucket of the owner's day", () => {
    const id = pay('m-2', 'x1111', '2026-12-01');
    store.updateSettings(ALICE, { timezone: 'Europe/Berlin' }, {});
    lay(id, '2026-12-01', at('2026-12-01', '00:30:00'));
    expect(row(id).date).toBe('2026-12-01');
    expect(days(NOVEMBER)).toEqual(['2026-11-30']);
  });

  it('keeps the review start', () => {
    db.prepare("UPDATE ledger_sources SET review_from = '2026-12-01'").run();
    const before = pay('m-2', 'x1111', '2026-12-01');
    const after = pay('m-3', 'x1111', '2026-11-30');
    lay(before, '2026-11-30');
    lay(after, '2026-12-01');
    const review = found({ needs_review: true });
    expect([review.includes(before), review.includes(after)]).toEqual([false, true]);
    expect([row(before).needs_review, row(after).needs_review]).toEqual([false, true]);
  });

  it('keeps the days of the message in a correction', () => {
    lay(paid, '2026-12-10');
    set(paid, "state = 'checked'");
    readAgain(paid, { date: '2026-12-12' });
    const { correction } = row(paid);
    expect([row(paid).date, correction!.old_values.date]).toEqual(['2026-12-10', '2026-12-11']);
    store.classify(ALICE, { corrections: [{ correction_id: correction!.id, decision: 'accept' }] }, {});
    expect(row(paid)).toMatchObject({ date: '2026-12-10', overrides: { purchase: { date: '2026-12-12' } } });
  });

  it('keeps it through a new read', () => {
    lay(paid, '2026-12-10');
    readAgain(paid, { date: '2026-12-12' });
    expect(row(paid)).toMatchObject({ date: '2026-12-10', overrides: { purchase: { date: '2026-12-12' } } });
    readAgain(paid, { date: '2026-12-12', merchant_code: 'Other' });
    expect(row(paid).changes.at(-1)).toMatchObject({ kind: 'revised', old_values: { date: '2026-12-12' }, new_values: { date: '2026-12-12' } });
    writeOverride(prepared, ALICE, paid, bare);
    expect(row(paid)).toMatchObject({ date: '2026-12-12', overrides: { purchase: null } });
  });

  it('values it late at the rate of the day of the message', () => {
    const facts = {
      amount: 500, currency: 'USD', direction: 'out' as const, date: '2026-12-01', occurred_at: null,
      account_identifier: 'x1111', merchant_code: 'Shop',
    };
    store.publishRefresh(ALICE, [], [{
      source, message: { id: 'm-usd', createdAtMs: at('2026-12-01', '10:00:00'), text: 'PAY m-usd', imported: false }, record: null,
      possibleDuplicates: [], result: { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
    }], [], [], [source]);
    const id = db.prepare("SELECT transaction_id FROM ledger_messages WHERE message_id = 'm-usd'").pluck().get() as string;
    lay(id, '2026-11-30');
    expect(store.ratesToAsk(ALICE, [source], [])).toMatchObject([{ date: '2026-12-01', currency: 'USD' }]);
    store.publishRefresh(ALICE, [], [], [], [{ date: '2026-12-01', currency: 'USD', rate: 35 }], [source]);
    expect(row(id)).toMatchObject({ date: '2026-11-30', base_amount: 17500 });
  });

  it('compares by the shown day', () => {
    const id = pay('m-2', 'x1111', '2026-12-01');
    lay(id, '2026-11-30');
    db.prepare('UPDATE ledger_sources SET last_caught_up_at = ?').run(NOW);
    const entry = {
      page: 1, transaction_date: '2026-11-30', transaction_time: null, posting_date: '2026-12-01', description: 'Starbucks',
      direction: 'debit' as const, billed_amount: 12000, original_amount: null, original_currency: null,
    };
    const statement = {
      account_id: account, statement_date: '2026-12-05', currency: 'THB', bank_reference: null,
      period_from: '2026-11-06', period_to: '2026-12-05', period_basis: 'statement' as const, page_count: 1, pages: [1],
      opening_balance: 0, closing_balance: 12000,
      sections: [{ card_id: cardA, opening_balance: 0, closing_balance: 12000, entries: [entry] }],
    };
    const { validation_token: token } = store.bankStatements.preview(ALICE, statement);
    const statementId = store.bankStatements.save(ALICE, statement, { validationToken: token! }, {}).statement_id;
    const compared = () => store.bankStatements.comparison.compare(ALICE, statementId).items[0];
    expect(compared()).toMatchObject({ result: 'matched', transactions: [{ id, date: '2026-11-30' }] });
    db.prepare(`
      INSERT INTO ledger_corrections (id, owner, transaction_id, proposed_at, amount, currency, direction, date, account_identifier, merchant_code)
      VALUES ('p-1', ?, ?, 1, 12000, 'THB', 'out', '2026-12-20', 'x1111', 'Starbucks')
    `).run(ALICE, id);
    expect(compared()).toMatchObject({ result: 'ambiguous', reasons: expect.arrayContaining(['correction_pending']), transactions: [{ id }] });
  });
});

describe('changed evidence in lists', () => {
  /** A link's evidence over a checked transaction before the review start, whose message then says another amount. */
  function changed(message: string): string {
    const id = pay(message, 'x1111', '2026-12-01');
    writeOverride(prepared, ALICE, id, { ...bare, evidence: evidenceOf(cardA, read(id).own, null) });
    set(id, "state = 'checked', amount = 1");
    return id;
  }

  it('is on the review list, also as a marked duplicate or hidden', () => {
    db.prepare("UPDATE ledger_sources SET review_from = '2027-01-01'").run();
    const [open, hidden, marked] = ['m-2', 'm-3', 'm-4'].map(changed);
    set(hidden, 'hidden = 1');
    set(marked, `duplicate_of = '${open}'`);
    expect(found({ needs_review: true }).sort()).toEqual([open, hidden, marked].sort());
    expect(found()).not.toContain(marked);
    expect(row(open)).toMatchObject({ evidence_changed: true, needs_review: true });
    expect(found({ evidence_changed: true })).toEqual([open]);
    expect(found({ evidence_changed: false }).sort()).toEqual([paid, added].sort());
  });
});

const ASSIGNED = { amount: null, currency: null, direction: null, date: null, day_from: null, day_to: null };

const change = (values: Record<string, unknown>): void => {
  for (const [column, value] of Object.entries(values)) {
    db.prepare(`UPDATE ledger_transactions SET ${column} = ? WHERE id = ?`).run(value, paid);
  }
};
const reported = (): boolean =>
  db.prepare(`SELECT ${EVIDENCE_CHANGED} FROM ledger_transactions t WHERE t.id = ?`).pluck().get(paid) === 1;
const rename = (card: string, identifier: string): void => {
  db.prepare('UPDATE ledger_accounts SET identifier = ? WHERE id = ?').run(identifier, card);
};

describe('an accepted message beside the evidence', () => {
  const linked = (accepted: Evidence['accepted']): Evidence =>
    ({ ...evidenceOf(cardA, read(paid).own, { from: '2026-12-09', to: '2026-12-11' }), accepted });

  it('is read back as it was written, also when it names nothing', () => {
    for (const accepted of [{ identifier: 'x2222', record: cardB }, { identifier: null, record: null }, null]) {
      writeOverride(prepared, ALICE, paid, { ...bare, evidence: linked(accepted) });
      expect(read(paid).override.evidence!.accepted).toEqual(accepted);
    }
  });

  it('is kept in the stored form only when there is one', () => {
    const none: Override = { ...bare, evidence: linked(null) };
    const before = Object.fromEntries(Object.entries(none.evidence!).filter(([key]) => key !== 'accepted'));
    const stored = storedOverride(none);
    expect(stored).toBe(JSON.stringify({ purchase_date: null, purchase_at: null, direct_account: null, evidence: before }));
    expect(parseOverride(stored).evidence!.accepted).toBeNull();
    const accepted = { identifier: 'x2222', record: cardB };
    expect(parseOverride(storedOverride({ ...bare, evidence: linked(accepted) })).evidence!.accepted).toEqual(accepted);
  });
});

describe('the remembered message', () => {
  const rows = (): object[] => db.prepare('SELECT * FROM ledger_message_evidence ORDER BY transaction_id, decision').all() as object[];

  it('is one row for an alert and decision, with the present facts, and none for an added row', () => {
    rememberMessage(prepared, ALICE, paid, 'hidden');
    const first = {
      transaction_id: paid, decision: 'hidden', owner: ALICE, amount: 12000, currency: 'THB', direction: 'out', date: '2026-12-11',
      identifier: 'x1111', record: cardA,
    };
    expect(rows()).toEqual([first]);
    change({ amount: 1, account_identifier: 'x9999' });
    rememberMessage(prepared, ALICE, paid, 'hidden');
    expect(rows()).toEqual([{ ...first, amount: 1, identifier: 'x9999', record: null }]);
    rememberMessage(prepared, ALICE, added, 'hidden');
    rememberMessage(prepared, 'u-bob', paid, 'duplicate');
    expect(rows()).toHaveLength(1);
  });

  it('is forgotten by its decision only', () => {
    rememberMessage(prepared, ALICE, paid, 'hidden');
    rememberMessage(prepared, ALICE, paid, 'duplicate');
    forgetMessage(prepared, 'u-bob', paid, 'hidden');
    forgetMessage(prepared, ALICE, paid, 'duplicate');
    expect(rows()).toEqual([expect.objectContaining({ decision: 'hidden' })]);
  });
});

describe('changed evidence of a link with an accepted message', () => {
  const link = (accepted: Evidence['accepted']): void => {
    const evidence = { ...evidenceOf(cardA, read(paid).own, { from: '2026-12-09', to: '2026-12-11' }), accepted };
    writeOverride(prepared, ALICE, paid, { ...bare, direct_account: cardA, evidence });
    change({ account_identifier: accepted?.identifier ?? null });
  };
  const onB = (): void => link({ identifier: 'x2222', record: cardB });

  it.each<[Record<string, unknown>, boolean]>([
    [{}, false],
    [{ account_identifier: 'x1111' }, false],
    [{ account_identifier: 'x7777' }, true],
    [{ account_identifier: null }, true],
    [{ amount: 1 }, true],
    [{ currency: 'USD' }, true],
    [{ direction: 'in' }, true],
    [{ date: '2026-12-09' }, false],
    [{ date: '2026-12-01' }, true],
  ])('after %o: %s', (values, changed) => {
    onB();
    change(values);
    expect(reported()).toBe(changed);
  });

  it.each<[string | null, string | null, boolean]>([
    ['x7777', 'x7777', false], ['x7777', null, true], [null, null, false], [null, 'x7777', true],
  ])('accepted %s of no card, then %s: %s', (accepted, identifier, changed) => {
    link({ identifier: accepted, record: null });
    change({ account_identifier: identifier });
    expect(reported()).toBe(changed);
  });

  it.each<[Record<string, unknown>, boolean]>([
    [{ amount: 1 }, false],
    [{ account_identifier: 'x2222' }, false],
    [{ account_identifier: 'x1111' }, false],
    [{ account_identifier: null }, true],
  ])('of a row that is only assigned, after %o: %s', (values, changed) => {
    const evidence = { account: cardA, ...ASSIGNED, accepted: { identifier: 'x2222', record: cardB } };
    writeOverride(prepared, ALICE, paid, { ...bare, direct_account: cardA, evidence });
    change({ account_identifier: 'x2222', ...values });
    expect(reported()).toBe(changed);
  });
});

describe.each<[MessageDecision, () => Record<string, unknown>]>([
  ['hidden', () => ({ hidden: 1 })],
  ['duplicate', () => ({ duplicate_of: added })],
])('changed evidence of a %s alert', (decision, taken) => {
  const decide = (): void => {
    change(taken());
    rememberMessage(prepared, ALICE, paid, decision);
  };

  it.each<[Record<string, unknown>, boolean]>([
    [{}, false],
    [{ amount: 1 }, true],
    [{ currency: 'USD' }, true],
    [{ direction: 'in' }, true],
    [{ date: '2026-12-12' }, true],
    [{ account_identifier: 'x2222' }, true],
    [{ account_identifier: null }, true],
  ])('after %o: %s', (values, changed) => {
    decide();
    change(values);
    expect(reported()).toBe(changed);
  });

  it('follows the new identifier of its card', () => {
    decide();
    rename(cardA, 'x3333');
    change({ account_identifier: 'x3333' });
    expect(reported()).toBe(false);
  });

  it('keeps an identifier that a card gets later', () => {
    change({ account_identifier: 'x7777' });
    decide();
    rename(cardB, 'x7777');
    expect(reported()).toBe(false);
  });

  it('asks nothing once the decision is taken back', () => {
    decide();
    change({ amount: 1 });
    expect(reported()).toBe(true);
    change(decision === 'hidden' ? { hidden: 0 } : { duplicate_of: null });
    expect(reported()).toBe(false);
  });
});

type Money = NonNullable<Correction['money']>;
const dollars: Money = { amount: 500, currency: 'USD', value_date: '2026-12-09', base_amount: 17500, fx_rate: 35 };
const unvalued: Money = { ...dollars, base_amount: null, fx_rate: null };
const otherDay = { date: '2026-12-09', occurred_at: null };
const correct = (id: string, corrected: Correction | null): void => writeCorrection(prepared, ALICE, id, corrected);
const remembered = (id: string): unknown[] =>
  db.prepare('SELECT decision FROM ledger_message_evidence WHERE transaction_id = ? ORDER BY decision').pluck().all(id);

describe('a correction', () => {
  it.each<[string, Correction | null]>([
    ['both parts', { money: dollars, day: { date: '2026-12-09', occurred_at: at('2026-12-09', '10:00:00') } }],
    ['the money alone', { money: dollars, day: null }],
    ['the day alone, without an instant', { money: null, day: otherDay }],
    ['an amount without a value', { money: unvalued, day: null }],
    ['nothing', null],
  ])('reads back %s', (_name, corrected) => {
    correct(paid, { money: dollars, day: otherDay });
    correct(paid, corrected);
    expect(read(paid).corrected).toEqual(corrected);
  });

  it('leaves the stored form of what a link replaced as it was', () => {
    const stored = storedOverride(read(paid).override);
    correct(paid, { money: dollars, day: otherDay });
    expect(storedOverride(read(paid).override)).toBe(stored);
  });

  const DECEMBER_9 = { date: '2026-12-09', occurred_at: null };
  it.each<[string, string | null, Correction['day'], string]>([
    ['purchase date', '2026-12-08', DECEMBER_9, '2026-12-08'],
    ['corrected day', null, DECEMBER_9, '2026-12-09'],
    ['own day', null, null, '2026-12-11'],
  ])('shows the %s first', (_name, purchase, day, date) => {
    correct(paid, { money: dollars, day });
    if (purchase) lay(paid, purchase);
    expect(read(paid).shown.date).toBe(date);
    expect(read(paid).own.date).toBe('2026-12-11');
  });

  const adoption = { amount: 349500, entry: 'e-1', adopted: { amount: 10000, currency: 'USD' } };
  it.each<[string, boolean, Money | null, number, string]>([
    ['adopted', true, dollars, 10000, 'USD'],
    ['corrected', false, dollars, 500, 'USD'],
    ['own', false, null, 12000, 'THB'],
  ])('shows the %s amount first', (_name, adopted, money, amount, currency) => {
    correct(paid, { money, day: otherDay });
    if (adopted) writeOverride(prepared, ALICE, paid, { ...read(paid).override, settlement: adoption });
    expect(read(paid).shown).toMatchObject({ amount, currency });
    expect(read(paid).own).toMatchObject({ amount: 12000, currency: 'THB' });
  });

  it('has the value of the corrected amount, also when it has none, and keeps that of the message', () => {
    const own = read(paid).value;
    expect(own.base_amount).toBe(12000);
    correct(paid, { money: dollars, day: null });
    expect(read(paid)).toMatchObject({ value: { base_amount: 17500, fx_rate: 35 }, own_value: own });
    correct(paid, { money: unvalued, day: null });
    expect(read(paid)).toMatchObject({ value: { base_amount: null, fx_rate: null }, own_value: own });
    correct(paid, { money: null, day: otherDay });
    expect(read(paid)).toMatchObject({ value: own, own_value: own });
  });

  it('keeps what the message of an alert says, and forgets that one only', () => {
    rememberMessage(prepared, ALICE, paid, 'hidden');
    correct(paid, { money: dollars, day: null });
    expect(remembered(paid)).toEqual(['corrected', 'hidden']);
    correct(paid, null);
    expect(remembered(paid)).toEqual(['hidden']);
    correct(added, { money: dollars, day: null });
    expect(remembered(added)).toEqual([]);
  });
});

describe('changed evidence of a corrected alert', () => {
  const changed = (): number => db.prepare(`SELECT ${EVIDENCE_CHANGED} FROM ledger_transactions t WHERE t.id = ?`).pluck().get(paid) as number;

  it.each<[string, unknown]>([
    ['amount', 1], ['currency', 'USD'], ['direction', 'in'], ['date', '2026-12-12'], ['account_identifier', 'x2222'],
  ])('is there once %s is %j, until the message is taken again', (column, value) => {
    correct(paid, { money: dollars, day: otherDay });
    expect(changed()).toBe(0);
    set(paid, `${column} = '${value}'`);
    expect(changed()).toBe(1);
    renewMessages(prepared, ALICE, paid);
    expect(changed()).toBe(0);
  });

  it('is gone once all seven columns are empty', () => {
    correct(paid, { money: dollars, day: otherDay });
    set(paid, 'amount = 1');
    set(paid, ['amount', 'currency', 'value_date', 'base', 'rate', 'date', 'at'].map((column) => `corrected_${column} = NULL`).join(', '));
    expect(changed()).toBe(0);
  });
});

describe('lists of a corrected payment', () => {
  /** 120.00 THB of December, corrected to 5.00 USD of 30 November, worth 175.00. */
  const corrected = (money: Money = dollars): string => {
    correct(paid, { money, day: { date: '2026-11-30', occurred_at: null } });
    return paid;
  };

  it('has the corrected values, and keeps the message ones beside them', () => {
    const before = row(paid);
    expect(before.corrected).toBeNull();
    corrected();
    expect(row(paid)).toMatchObject({
      date: '2026-11-30', occurred_at: null, amount: 500, currency: 'USD', base_amount: 17500, fx_rate: 35,
      corrected: { original: {
        amount: 12000, currency: 'THB', date: '2026-12-11', occurred_at: at('2026-12-11', '00:20:00'), base_amount: 12000,
        fx_rate: before.fx_rate,
      } },
    });
  });

  it('has all six values of the message when only the day is corrected', () => {
    correct(paid, { money: null, day: otherDay });
    expect(row(paid)).toMatchObject({ amount: 12000, base_amount: 12000, date: '2026-12-09' });
    expect(Object.keys(row(paid).corrected!.original)).toEqual(['amount', 'currency', 'date', 'occurred_at', 'base_amount', 'fx_rate']);
  });

  it('orders, filters and counts by them', () => {
    corrected();
    expect(found()).toEqual([paid, added]);
    expect(found({ currency: 'USD' })).toEqual([paid]);
    expect(found({ currency: 'THB' })).toEqual([added]);
    expect(found({ amount_min: '5', amount_max: '5', currency: 'USD' })).toEqual([paid]);
    expect(found(NOVEMBER)).toEqual([paid]);
    expect(found({ has_override: true })).toEqual([paid]);
    expect(store.firstDay(ALICE, { resolved: store.resolveFilter(ALICE, {}) })).toBe('2026-11-30');
    const figures = store.figures(ALICE, { resolved: store.resolveFilter(ALICE, NOVEMBER) }, ['day']);
    expect(figures).toMatchObject([{ values: [{ id: '2026-11-30' }], outcome: 17500n }]);
  });

  it('counts an amount without a value as unvalued', () => {
    corrected(unvalued);
    expect(store.unvalued(ALICE, { resolved: store.resolveFilter(ALICE, {}) })).toEqual([{ currency: 'USD', count: 1, in: 0n, out: 500n }]);
  });

  it('has the value of the corrected amount under a settlement', () => {
    corrected();
    set(paid, "settled_amount = 18000, settled_entry = 'e'");
    expect(row(paid)).toMatchObject({
      base_amount: 18000, fx_rate: null,
      settlement: { billed_amount: 18000, valuation: { base_amount: 17500, fx_rate: 35 } },
      corrected: { original: { amount: 12000, base_amount: 12000 } },
    });
  });
});

describe('the rate of a corrected amount', () => {
  const eur: Money = { ...unvalued, currency: 'EUR' };
  const due = (): unknown[] => store.ratesToAsk(ALICE, [source], []);

  it('asks for its value day and currency, once beside a message that needs the same', () => {
    correct(paid, { money: unvalued, day: null });
    expect(due()).toEqual([{ date: '2026-12-09', currency: 'USD' }]);
    correct(added, { money: unvalued, day: null });
    expect(due()).toEqual([{ date: '2026-12-09', currency: 'USD' }]);
    correct(added, { money: eur, day: null });
    expect(due()).toHaveLength(2);
  });

  it('asks none for the base currency or a value that is there', () => {
    correct(paid, { money: { ...dollars, currency: 'THB', base_amount: 500, fx_rate: null }, day: null });
    correct(added, { money: dollars, day: null });
    expect(due()).toEqual([]);
  });

  it('does not ask again soon, nor for another owner', () => {
    correct(paid, { money: unvalued, day: null });
    store.publishRefresh(ALICE, [], [], [], [{ date: '2026-12-09', currency: 'USD', rate: null }], [source]);
    expect(due()).toEqual([]);
    expect(RATE_RETRY_MS).toBeGreaterThan(0);
  });

  it('stores the value once the rate is there, and logs one entry', () => {
    correct(paid, { money: unvalued, day: null });
    const before = row(paid).revision;
    store.publishRefresh(ALICE, [], [], [], [{ date: '2026-12-09', currency: 'USD', rate: 35 }], [source]);
    expect(row(paid)).toMatchObject({ base_amount: 17500, fx_rate: 35, revision: before + 1, corrected: { original: { base_amount: 12000 } } });
    const entry = row(paid).changes.at(-1)!;
    expect(entry).toMatchObject({ kind: 'valued', new_values: { amount: 500, currency: 'USD', base_amount: 17500 } });
    store.publishRefresh(ALICE, [], [], [], [], [source]);
    expect(row(paid).revision).toBe(before + 1);
  });
});
