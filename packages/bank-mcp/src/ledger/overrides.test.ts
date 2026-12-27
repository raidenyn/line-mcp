import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { EVIDENCE_CHANGED, HAS_OVERRIDE } from './filter-sql';
import { type LedgerSource, LedgerStore } from './ledger-store';
import { type DecidedRow, type Override, type Prepared, evidenceOf, purchaseOf, readDecided, shownValues, writeOverride } from './overrides';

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
  store = new LedgerStore(path, { now: () => NOW });
  db = new Database(path);
  prepared = (sql) => db.prepare(sql);
  store.addSource(ALICE, { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: ZONE, review_from: '2026-01-01' }, {});
  source = store.listSources(ALICE).sources[0];
  account = store.addAccount(ALICE, { source_id: 'c-1', name: 'Bank', identifier: null }, {}).account.id;
  cardA = store.addCard(ALICE, { account_id: account, name: 'A', identifier: 'x1111' }, {}).card.id;
  store.addCard(ALICE, { account_id: account, name: 'B', identifier: 'x2222' }, {});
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
const bare: Override = { purchase_date: null, purchase_at: null, direct_account: null, evidence: null };

describe('what lies over a transaction', () => {
  it('reads and writes it', () => {
    const before = read(paid);
    expect(before).toMatchObject({ override: bare, link: null, card: cardA, account, hidden: false, correction: false });
    expect(before.shown).toEqual({ date: before.own.date, occurred_at: before.own.occurred_at });
    const override: Override = {
      purchase_date: '2026-12-10', purchase_at: at('2026-12-10', '23:55:00'), direct_account: cardA,
      evidence: evidenceOf(cardA, before.own, { from: '2026-12-09', to: '2026-12-11' }),
    };
    writeOverride(prepared, ALICE, paid, override);
    const after = read(paid);
    expect(after).toMatchObject({ override, account, card: cardA, revision: before.revision, own: before.own });
    expect(after.shown).toEqual({ date: '2026-12-10', occurred_at: at('2026-12-10', '23:55:00') });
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

describe('the printed day over the date', () => {
  const own = { amount: 1, currency: 'THB', direction: 'out' as const, date: '2026-12-11', occurred_at: at('2026-12-11', '00:20:00') };
  const row = (shown: DecidedRow['shown']): Pick<DecidedRow, 'own' | 'shown'> => ({ own, shown });
  const printed = (transaction_date: string | null, transaction_time: string | null) => ({
    transaction_date, transaction_time,
    occurred_at: transaction_date && transaction_time ? at(transaction_date, transaction_time.padEnd(8, ':00')) : null,
  });
  const same = (date: string, time: string | null): DecidedRow['shown'] => ({ date, occurred_at: time === null ? null : at(date, time) });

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
});
