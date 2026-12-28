import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import { LedgerError } from './errors';
import { type IngestOutcome, type LedgerSource, LedgerStore, type RateAnswer } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import type { Statement, StatementEntry, StatementSection } from './statements';
import type { Comparison, ComparisonItem } from './statement-comparison';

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

/** A message that no template reads, or one that failed. */
const unread = (id: string, day: string, text: string, more: Publish = {}): void =>
  publish(id, more.result ?? null, { at: noon(day), text, ...more });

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
const blocked = (id: string): string[] => items(id)[0].automatic_action!.blocked_by;
const gaps = (id: string): unknown => compare(id).head.gaps;

const entryId = (id: string, index = 0): string => items(id)[index].entry!.entry_id;

function match(entry: string, transaction: string, state: 'active' | 'rejected' = 'active'): void {
  db.prepare(`
    INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)
  `).run(ALICE, entry, transaction, state);
}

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

const setSource = (change: string): void => {
  db.prepare(`UPDATE ledger_sources SET ${change} WHERE source_id = 'c-1'`).run();
};

const ERROR = `last_error = '{"code":"unavailable","message":"offline","at":1}'`;

describe('reads one source of one owner', () => {
  it('leaves other owners and sources out', () => {
    const bobs = chat(BOB, 'c-bob');
    newAccount(BOB, 'c-bob', 'Bank');
    pay('b1', 12000, { owner: BOB, to: bobs });
    const second = chat(ALICE, 'c-2');
    newCard(ALICE, newAccount(ALICE, 'c-2', 'Savings'), 'S', 'x1111');
    pay('s1', 12000, { to: second });
    const id = ofA(line(12000));
    expect(items(id).map((item) => [item.result, item.transactions.length])).toEqual([['statement_only', 0]]);
    expect(compare(id).head.scope).toEqual({
      account_id: account, cards: [cardA], covers_account: false, from: '2026-12-05', to: '2027-01-05',
    });
  });

  it('has no days without a complete one and a period', () => {
    const id = ofA(line(12000, { transaction_date: '12-10', posting_date: null }));
    const statement = bill([section(cardA, line(12000, { transaction_date: '12-10', posting_date: null }))],
      { period_from: null, period_to: null, period_basis: null, statement_date: '2027-01-04' });
    expect(compare(save(statement)).head.scope).toMatchObject({ from: null, to: null });
    expect(compare(id).head.scope).toMatchObject({ from: '2026-12-06', to: '2027-01-05' });
  });

  it('refuses an unknown statement, also of another owner', () => {
    const id = ofA(line(12000));
    chat(BOB, 'c-bob');
    expect(() => store.bankStatements.comparison.compare(BOB, id)).toThrow(expect.objectContaining({ code: 'not_found' }));
    expect(() => store.bankStatements.comparison.source(BOB, id)).toThrow(expect.objectContaining({ code: 'not_found' }));
    expect(store.bankStatements.comparison.source(ALICE, id)).toMatchObject({ source_id: 'c-1' });
  });
});

describe('blocks the whole statement', () => {
  const head = (id: string) => compare(id).head.automatic_actions;

  it('is free after a catch-up past the last day', () => {
    caughtUp(noon('2027-01-06'));
    expect(head(ofA(line(12000)))).toEqual({ allowed: true, blocked_by: [] });
  });

  it('a draft', () => {
    const id = save(bill([section(cardA, line(12000))], { page_count: 2 }));
    expect(head(id)).toEqual({ allowed: false, blocked_by: ['draft'] });
    expect(blocked(id)).toEqual(['draft']);
  });

  it('an overlap', () => {
    const id = ofA(line(12000));
    save(bill([section(cardA, line(500))], { statement_date: '2027-01-04' }));
    expect(head(id)).toEqual({ allowed: false, blocked_by: ['overlap'] });
  });

  it('a failed refresh', () => {
    const id = ofA(line(12000));
    setSource(ERROR);
    expect(head(id)).toEqual({ allowed: false, blocked_by: ['refresh_failed'] });
  });

  it.each([null, noon('2027-01-04')])('a last catch-up of %s', (at) => {
    const id = ofA(line(12000));
    setSource(`last_caught_up_at = ${at}`);
    expect(head(id)).toEqual({ allowed: false, blocked_by: ['not_caught_up'] });
    expect(gaps(id)).toContainEqual({ code: 'not_caught_up' });
  });
});

describe('blocks an entry', () => {
  it('for a message that failed, or waits to be read again, in the days of the search', () => {
    const id = ofA(line(12000));
    unread('f', '2026-12-15', 'anything', { result: 'failed' });
    expect(blocked(id)).toEqual(['failed_read']);
    expect(items(id)[0].messages).toEqual([{ message_id: 'f', sent_at: noon('2026-12-15'), read: 'failed', raw_text: 'anything' }]);
    db.prepare("UPDATE ledger_messages SET read_failed_at = NULL, reread_due = 1 WHERE message_id = 'f'").run();
    expect(blocked(id)).toEqual(['deferred_read']);
  });

  it('for the failed re-read of the own message of a pair, whenever it was sent', () => {
    const transaction = pay('m1', 12000, { at: noon('2026-10-11') });
    db.prepare("UPDATE ledger_messages SET reread_failed_at = 1 WHERE transaction_id = ?").run(transaction);
    const id = ofA(line(12000));
    expect(items(id)[0].result).toBe('matched');
    expect(blocked(id)).toEqual(['failed_read']);
  });

  it.each<[string, string, string[]]>([
    ['the billed amount', 'ใช้จ่าย 120.00 บาท', ['unparsed_message']],
    ['a word of the description', 'your silom receipt', ['unparsed_message']],
    ['neither', 'a new offer for you', []],
  ])('for an unread message with %s', (_, text, codes) => {
    const id = ofA(line(12000));
    unread('u', '2026-12-10', text);
    expect(items(id)[0].result).toBe('statement_only');
    expect(blocked(id)).toEqual(codes);
    expect(items(id)[0].messages_total).toBe(codes.length);
  });

  it('for the original amount of a purchase abroad', () => {
    const id = ofA(line(349500, { original_amount: 1000, original_currency: 'USD', description: 'Kiosk' }));
    unread('u', '2026-12-10', 'spent USD 10.00');
    expect(blocked(id)).toEqual(['unparsed_message']);
  });

  it('for a card without an identifier', () => {
    store.updateCard(ALICE, cardA, { identifier: null }, {});
    expect(blocked(ofA(line(12000)))).toEqual(['card_unidentified']);
  });

  it('for a posting outside the period', () => {
    expect(blocked(ofA(line(12000, { transaction_date: '2026-12-03', posting_date: '2026-12-04' })))).toEqual(['outside_period']);
  });

  it('for a link near the end of the period, unless the day is the printed one', () => {
    pay('m1', 12000, { date: '2026-12-31' });
    pay('m2', 5000, { date: '2027-01-01' });
    const id = ofA(line(12000, { transaction_date: '2026-12-30', posting_date: '2026-12-31' }),
      line(5000, { transaction_date: '2027-01-01', posting_date: '2027-01-02' }));
    expect(items(id).map((item) => [item.result, item.automatic_action])).toEqual([
      ['matched', { action: 'link', allowed: false, blocked_by: ['near_cutoff'] }],
      ['matched', { action: 'link', allowed: true, blocked_by: [] }],
    ]);
  });

  it('for messages unread up to the last millisecond of the last search day', () => {
    const id = ofA(line(12000));
    const end = Date.parse('2026-12-16T00:00:00+07:00') - 1;
    setSource(`unread_since = ${end}`);
    expect(blocked(id)).toEqual(['unread_messages']);
    setSource(`unread_since = ${end + 1}`);
    expect(blocked(id)).toEqual([]);
  });

  it('places a message on the day of the source', () => {
    const id = ofA(line(12000));
    unread('f', '2026-12-10', 'x', { result: 'failed', at: Date.parse('2026-12-15T17:30:00Z') });
    expect(blocked(id)).toEqual([]);
  });

  it('says of a standalone account only what can apply', () => {
    const own = store.addStandaloneAccount(ALICE, { name: 'Cash', identifier: null }, {}).account.id;
    const id = save(bill([section(null, line(12000, { posting_date: '2026-12-01' }))], { account_id: own }));
    expect(compare(id).head.automatic_actions).toEqual({ allowed: true, blocked_by: [] });
    expect(blocked(id)).toEqual(['outside_period']);
    expect(gaps(id)).toEqual([{ code: 'outside_period' }]);
  });
});

describe('lists the gaps whatever the result', () => {
  it('for ambiguous entries', () => {
    store.updateCard(ALICE, cardA, { identifier: null }, {});
    pay('m1', 12000, { account: null });
    unread('f', '2026-12-10', 'x', { result: 'failed' });
    unread('g', '2026-12-11', 'y', { result: 'failed' });
    setSource(`unread_since = ${noon('2026-12-10')}`);
    const id = ofA(line(12000), line(12000));
    expect(items(id).map(({ result }) => result)).toEqual(['ambiguous', 'ambiguous']);
    expect(gaps(id)).toEqual([
      { code: 'unread_messages', since: noon('2026-12-10') }, { code: 'failed_read', messages: 2 },
      { code: 'card_unidentified', card_id: cardA },
    ]);
  });
});

describe('does the arithmetic of the links only', () => {
  it('adds up the linked transactions of each section', () => {
    const spent = pay('m1', 11500);
    pay('m2', 5000);
    const unvalued = pay('m3', 300, { currency: 'USD', date: '2026-12-12' });
    const id = ofA(line(12000), line(5000), line(10000, { description: 'Abroad', transaction_date: '2026-12-12' }));
    match(entryId(id, 0), spent);
    match(entryId(id, 2), unvalued);
    const arithmetic = compare(id).head.arithmetic as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect([arithmetic.entries, arithmetic.linked_entries, arithmetic.unvalued]).toEqual([3, 2, 1]);
    expect(arithmetic.linked[0]).toMatchObject({ place: 'sections[0]', debits: '115.00', expected_closing_balance: '115.00' });
    expect(arithmetic.extracted).toEqual((store.bankStatements.version(ALICE, id, store.bankStatements.versionId(ALICE, id), 50)
      .version as { checks: unknown }).checks);
  });

  it('gives the difference to the billed amount and keeps the base amount', () => {
    const transaction = pay('m1', 1000, { currency: 'USD', rates: [{ date: '2026-12-10', currency: 'USD', rate: 34.5 }] });
    const id = ofA(line(35000, { original_amount: 1000, original_currency: 'USD' }));
    expect(items(id)[0]).toMatchObject({
      result: 'settlement_difference', settlement: { billed_amount: '350.00', base_amount: '345.00', difference: '-5.00' },
    });
    expect(db.prepare('SELECT base_amount FROM ledger_transactions WHERE id = ?').pluck().get(transaction)).toBe(34500);
  });
});

const abroad = (more: Partial<StatementEntry> = {}): StatementEntry =>
  line(349500, { original_amount: 10000, original_currency: 'USD', ...more });
const dollars = (more: Payment = {}): string =>
  pay('m1', 10000, { currency: 'USD', rates: [{ date: more.date ?? '2026-12-10', currency: 'USD', rate: 34.85 }], ...more });

/** A statement of one entry with a link to a transaction that the owner confirmed. */
function linked(entry: StatementEntry = abroad(), transaction: string = dollars(), more: Partial<Statement> = {}) {
  const id = save(bill([section(cardA, entry)], more));
  store.bankStatements.links.link(ALICE, { statementId: id, token: compare(id).token }, [
    { entry_id: entryId(id), transaction_id: transaction, owner_confirmed: true, reason: 'mine' },
  ], {});
  return { id, transaction };
}

const action = (id: string) => items(id)[0].automatic_action;
const SETTLE = { action: 'settle', allowed: true, blocked_by: [] };
const heldBy = (...blocked_by: string[]) => ({ action: 'settle', allowed: false, blocked_by });
const settled = (transaction: string): void => setTransaction(transaction, "settled_amount = 349500, settled_entry = 'e'");
const reversed = (): void => {
  db.prepare('UPDATE ledger_statement_matches SET settlement_reversed = 1').run();
};
const baht = () => linked(line(101000, { original_amount: 100000, original_currency: 'THB' }), pay('m1', 100000));

describe('offers to settle a linked purchase', () => {
  it('that does not show the billed amount, with a value or without one', () => {
    const { id, transaction } = linked();
    expect(action(id)).toEqual(SETTLE);
    setTransaction(transaction, 'base_amount = NULL, fx_rate = NULL');
    expect(action(id)).toEqual(SETTLE);
  });

  it('once: the settled one has no action and no difference', () => {
    const { id, transaction } = linked();
    settled(transaction);
    expect(items(id)[0]).toMatchObject({
      settlement: { difference: '0.00' }, automatic_action: { action: null, allowed: false, blocked_by: [] },
    });
    expect((compare(id).head.arithmetic as { linked: object[] }).linked[0]).toMatchObject({ debits: '3495.00' });
  });

  it.each<[string, string]>([
    ['shows the billed amount', 'base_amount = 349500'],
    ['is hidden', 'hidden = 1'],
    ['is marked as a duplicate', 'duplicate_of = id'],
    ['has another foreign currency', "currency = 'EUR'"],
  ])('not when the transaction %s', (_, change) => {
    const { id, transaction } = linked();
    setTransaction(transaction, change);
    expect(action(id)).toEqual({ action: null, allowed: false, blocked_by: [] });
  });
});

describe('blocks a settlement', () => {
  it.each<[string, (made: { transaction: string }) => void]>([
    ['refresh_failed', () => setSource(ERROR)],
    ['not_caught_up', () => caughtUp(noon('2026-12-12'))],
    ['unread_messages', () => setSource(`unread_since = ${noon('2026-12-10')}`)],
    ['failed_read', () => db.prepare('UPDATE ledger_messages SET reread_failed_at = 1').run()],
    ['deferred_read', () => db.prepare('UPDATE ledger_messages SET reread_due = 1').run()],
    ['evidence_changed', ({ transaction }) => setTransaction(transaction, "account_identifier = 'x2222'")],
    ['correction_pending', ({ transaction }) => correction(transaction)],
    ['settlement_reversed', reversed],
  ])('by %s', (code, change) => {
    const made = linked();
    change(made);
    expect(action(made.id)).toEqual(heldBy(code));
  });

  it('by a draft', () => {
    const id = save(bill([section(cardA, abroad())], { page_count: 2 }));
    match(entryId(id), dollars());
    expect(action(id)).toEqual(heldBy('draft'));
  });

  it('by an original in the base currency', () => {
    expect(action(baht().id)).toEqual(heldBy('original_in_base'));
  });

  it('by a missing original', () => {
    expect(action(linked(line(349500)).id)).toEqual(heldBy('original_missing'));
  });

  it('by every code in its order', () => {
    const { id, transaction } = linked(line(349500));
    setSource(ERROR);
    db.prepare('UPDATE ledger_messages SET reread_failed_at = 1').run();
    correction(transaction);
    reversed();
    expect(action(id)).toEqual(heldBy('refresh_failed', 'failed_read', 'correction_pending', 'original_missing', 'settlement_reversed'));
  });

  it('by the boundary that the day of its message gives, not the printed one', () => {
    const made = linked(abroad({ transaction_date: '2026-12-24', posting_date: '2026-12-25' }), dollars({ date: '2026-12-25' }),
      { period_to: '2026-12-25' });
    expect(action(made.id)).toEqual(heldBy('near_cutoff'));
    expect(gaps(made.id)).toEqual([{ code: 'near_cutoff' }]);
    settled(made.transaction);
    expect(gaps(made.id)).toEqual([]);
  });

  it('and names no code of one pair in the gaps', () => {
    const { id, transaction } = linked(line(349500));
    correction(transaction);
    reversed();
    expect(gaps(id)).toEqual([]);
  });

  it('with a token that changes with the reversal', () => {
    const { id } = linked();
    const before = compare(id).token;
    reversed();
    expect(compare(id).token).not.toBe(before);
  });
});

/** A purchase of 3,485.00 THB, or of another amount of baht, with a link to the entry of 100.00 USD. */
const bahtPaid = (amount = 348500, entry: StatementEntry = abroad()) => linked(entry, pay('m1', amount));
const adopted = (transaction: string): void =>
  setTransaction(transaction, "settled_amount = 349500, settled_entry = 'e', adopted_amount = 10000, adopted_currency = 'USD'");

describe('offers to adopt the original of the bill', () => {
  it.each([348500, 349500])('for a baht alert of %i, never by itself', (amount) => {
    const { id } = bahtPaid(amount);
    expect(action(id)).toEqual(heldBy('original_unconfirmed'));
    expect(gaps(id)).toEqual([]);
  });

  it.each<[string, string]>([
    ['is hidden', 'hidden = 1'],
    ['is marked as a duplicate', 'duplicate_of = id'],
    ['was added from a statement', "origin = 'statement'"],
  ])('not when the transaction %s', (_, change) => {
    const { id, transaction } = bahtPaid();
    setTransaction(transaction, change);
    expect(action(id)).toEqual({ action: null, allowed: false, blocked_by: [] });
  });

  it('not once it is adopted', () => {
    const { id, transaction } = bahtPaid();
    adopted(transaction);
    expect(action(id)).toEqual({ action: null, allowed: false, blocked_by: [] });
  });

  it('and then settles another billed amount of the same original by itself', () => {
    const { id, transaction } = bahtPaid(348500, abroad({ billed_amount: 350000 }));
    adopted(transaction);
    expect(action(id)).toEqual(SETTLE);
  });

  it('with every other code of a settlement in its order', () => {
    const { id, transaction } = bahtPaid();
    setSource(ERROR);
    db.prepare('UPDATE ledger_messages SET reread_failed_at = 1').run();
    correction(transaction);
    reversed();
    expect(action(id)).toEqual(
      heldBy('refresh_failed', 'failed_read', 'correction_pending', 'original_unconfirmed', 'settlement_reversed'),
    );
    expect((gaps(id) as Array<{ code: string }>).map(({ code }) => code)).toEqual(['refresh_failed', 'failed_read']);
  });

  it('with the boundary that the day of its message gives', () => {
    const made = linked(abroad({ transaction_date: '2026-12-24', posting_date: '2026-12-25' }), pay('m1', 348500, { date: '2026-12-25' }),
      { period_to: '2026-12-25' });
    expect(action(made.id)).toEqual(heldBy('near_cutoff', 'original_unconfirmed'));
  });
});

describe('the comparison token', () => {
  const token = (id: string): string => compare(id).token;

  /** A statement with one candidate, and what each change does to it. */
  const setUp = () => {
    pay('m0', 12000);
    return ofA(line(12000, { transaction_date: '2026-12-10' }), line(777, { description: 'Kiosk' }));
  };

  it.each<[string, (id: string) => void]>([
    ['a new alert that fits', () => { pay('n', 12000); }],
    ['one that is ledger_only', () => { pay('n', 999, { date: '2026-12-25' }); }],
    ['hide', () => setTransaction(transactionOf('m0'), 'hidden = 1')],
    ['a raised revision', () => setTransaction(transactionOf('m0'), 'revision = 2')],
    ['a link', (id) => match(entryId(id), transactionOf('m0'))],
    ['a rejection', (id) => match(entryId(id), transactionOf('m0'), 'rejected')],
    ['a pending correction', () => correction(transactionOf('m0'))],
    ['an overlap', () => { save(bill([section(cardA, line(500))], { statement_date: '2027-01-04' })); }],
    ['last_error', () => setSource(ERROR)],
    ['unread_since', () => setSource(`unread_since = ${noon('2026-12-10')}`)],
    ['an identifier given to a card', () => { store.updateCard(ALICE, cardA, { identifier: null }, {}); }],
  ])('changes with %s', (_, change) => {
    const id = setUp();
    const before = token(id);
    change(id);
    expect(token(id)).not.toBe(before);
  });

  it('changes with a second version of a draft and with the eleventh candidate', () => {
    const draft = bill([section(cardA, line(12000))], { page_count: 2 });
    const id = save(draft);
    const before = token(id);
    save({ ...draft, page_count: 3 }, id);
    expect(token(id)).not.toBe(before);
    for (let index = 0; index < 10; index += 1) pay(`c${index}`, 12000);
    const ten = token(id);
    pay('c10', 12000);
    expect(token(id)).not.toBe(ten);
  });

  it('stays with what is no part of a comparison', () => {
    const id = setUp();
    const before = token(id);
    expect(token(id)).toBe(before);
    setTransaction(transactionOf('m0'), "comment = 'mine', category_id = 1, state = 'checked'");
    db.prepare('INSERT INTO ledger_tags (owner, name, name_key, revision, created_at, updated_at) VALUES (?, ?, ?, 1, 1, 1)').run(ALICE, 't', 't');
    pay('o', 12000, { to: chat(ALICE, 'c-2') });
    store.close();
    store = new LedgerStore(path, { steps: FINISHED_SCHEMA, now: () => NOW });
    expect(token(id)).toBe(before);
  });

  it('refuses a stale one inside a write', () => {
    const id = setUp();
    const current = token(id);
    const write = (value: string) => store.write(ALICE, {}, () => store.bankStatements.comparison.requireCurrent(ALICE, id, value));
    expect(write(current).token).toBe(current);
    const before = db.prepare('SELECT * FROM ledger_statements').all();
    expect(() => write('old')).toThrow(LedgerError);
    expect(() => write('old')).toThrow(expect.objectContaining({ code: 'conflict', details: { reason: 'stale_comparison' } }));
    expect(db.prepare('SELECT * FROM ledger_statements').all()).toEqual(before);
  });
});

describe('the rest', () => {
  const tables = (): unknown[] => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' ORDER BY name")
    .pluck().all() as string[]).map((name) => db.prepare(`SELECT * FROM ${name}`).all());

  it('changes nothing', () => {
    pay('m1', 12000);
    unread('u', '2026-12-10', '120.00');
    const id = ofA(line(12000), line(777));
    const before = tables();
    compare(id);
    expect(tables()).toEqual(before);
  });

  it('deletes the matches of a statement with it', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000), line(12000));
    const other = save(bill([section(cardB, line(1))], { statement_date: '2027-01-04' }));
    match(entryId(id, 0), transaction);
    match(entryId(id, 1), transaction, 'rejected');
    match(entryId(other), transaction, 'rejected');
    const kept = db.prepare('SELECT * FROM ledger_transactions').all();
    const plan = store.bankStatements.planDeletion(ALICE, id);
    store.bankStatements.delete(ALICE, id, { token: plan.confirm_token, expectedRevision: plan.current_revision }, {});
    expect(db.prepare('SELECT entry FROM ledger_statement_matches').pluck().all()).toEqual([entryId(other)]);
    expect(db.prepare('SELECT * FROM ledger_transactions').all()).toEqual(kept);
  });

  it('shows a link with what waits on it, and puts both into the token', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    const before = compare(id).token;
    expect(items(id)[0].link).toBeNull();
    const [{ link_id: linkId }] = store.bankStatements.links.link(ALICE, { statementId: id, token: before }, [
      { entry_id: entryId(id), transaction_id: transaction, owner_confirmed: false, reason: null },
    ], {}).linked;
    const linked = compare(id);
    expect(linked.items[0]).toMatchObject({ reasons: ['linked'], link: { link_id: linkId, revision: 1 } });
    db.prepare("UPDATE ledger_statement_matches SET revision = 2").run();
    const revised = compare(id).token;
    setTransaction(transaction, "account_identifier = 'x2222'");
    correction(transaction, { identifier: 'x2222' });
    expect(items(id)[0].reasons).toEqual(['linked', 'evidence_changed', 'correction_pending']);
    expect(items(id)[0].transactions[0].evidence_changed).toBe(true);
    expect(new Set([before, linked.token, revised, compare(id).token]).size).toBe(4);
  });

  it('uses the merchants of the owner', () => {
    pay('m1', 12000, { code: 'Landlord' });
    const id = ofA(line(12000, { description: 'ACME HOLDINGS' }));
    expect(items(id)[0].result).toBe('description_difference');
    store.addMerchant(ALICE, { name: 'Rent', patterns: ['ACME*', 'Landlord'], categories: [] }, {});
    expect(items(id)[0].result).toBe('matched');
  });

  it('keeps the rows of a card that was moved to another account', () => {
    const transaction = pay('m1', 12000);
    const id = ofA(line(12000));
    store.updateCard(ALICE, cardA, { account_id: newAccount(ALICE, 'c-1', 'Other') }, {});
    expect(items(id)[0]).toMatchObject({ result: 'matched', transactions: [{ id: transaction, card_id: cardA }] });
  });

  it('shows a transaction with its facts and its text', () => {
    const transaction = pay('m1', 12000, { occurred_at: noon('2026-12-10'), text: 'PAY 120' });
    const [item] = items(ofA(line(12000)));
    expect(item.transactions).toEqual([{
      id: transaction, date: '2026-12-10', occurred_at: noon('2026-12-10'), amount: '120.00', currency: 'THB', direction: 'out',
      base_amount: '120.00', merchant_code: 'Starbucks', account_id: account, card_id: cardA, origin: 'line', revision: 1,
      hidden: false, duplicate_of: null, evidence_changed: false, possible_duplicates: [], raw_text: 'PAY 120', correction_id: null,
    }]);
    expect(item.transactions_total).toBe(1);
  });

  it('counts the results and lists what is left after the entries', () => {
    pay('m1', 12000);
    pay('m2', 900, { date: '2026-12-25', code: 'Tops' });
    const answer = compare(ofA(line(12000), line(777, { description: 'Kiosk' })));
    expect(answer.head.counts).toEqual({
      matched: 1, settlement_difference: 0, description_difference: 0, amount_difference: 0, ambiguous: 0, statement_only: 1,
      ledger_only: 1, prior_decision: 0,
    });
    expect(answer.items.map((item) => [item.result, item.entry === null, item.automatic_action?.action ?? null]))
      .toEqual([['matched', false, 'link'], ['statement_only', false, 'add'], ['ledger_only', true, null]]);
  });
});

describe('settlingBlocks', () => {
  const blocksOf = (id: string, ...entries: string[]) => store.bankStatements.comparison
    .settlingBlocks(ALICE, id, new Set(entries.length > 0 ? entries : [entryId(id)]));
  const atBilled = () => {
    const made = linked();
    settled(made.transaction);
    return made;
  };
  const entryBlocks = (id: string) => blocksOf(id).entries.get(entryId(id));

  it('judges a settled purchase, which the comparison has no action for', () => {
    const { id } = atBilled();
    expect(action(id)!.action).toBeNull();
    expect(blocksOf(id).source).toEqual([]);
    expect(entryBlocks(id)).toEqual({ codes: [], fits: true });
  });

  it.each<[string, () => void]>([
    ['refresh_failed', () => setSource(ERROR)],
    ['not_caught_up', () => caughtUp(noon('2026-12-12'))],
  ])('names %s of the source', (code, change) => {
    const { id } = atBilled();
    change();
    expect(blocksOf(id).source).toEqual([code]);
    expect(entryBlocks(id)!.codes).toEqual([]);
  });

  it.each<[string, (made: { transaction: string }) => void]>([
    ['unread_messages', () => setSource(`unread_since = ${noon('2026-12-10')}`)],
    ['failed_read', () => db.prepare('UPDATE ledger_messages SET reread_failed_at = 1').run()],
    ['deferred_read', () => db.prepare('UPDATE ledger_messages SET reread_due = 1').run()],
    ['evidence_changed', ({ transaction }) => setTransaction(transaction, "account_identifier = 'x2222'")],
    ['correction_pending', ({ transaction }) => correction(transaction)],
    ['settlement_reversed', reversed],
  ])('names %s of an entry', (code, change) => {
    const made = atBilled();
    change(made);
    expect(blocksOf(made.id).source).toEqual([]);
    expect(entryBlocks(made.id)!.codes).toEqual([code]);
  });

  it('names near_cutoff of the day of the message', () => {
    const made = linked(abroad({ transaction_date: '2026-12-24', posting_date: '2026-12-25' }), dollars({ date: '2026-12-25' }),
      { period_to: '2026-12-25' });
    settled(made.transaction);
    expect(entryBlocks(made.id)!.codes).toEqual(['near_cutoff']);
  });

  it('does not name an unread message that could be the alert', () => {
    const { id } = atBilled();
    unread('u', '2026-12-10', 'spent USD 100.00');
    expect(entryBlocks(id)!.codes).toEqual([]);
  });

  it.each(['hidden = 1', 'duplicate_of = id'])('judges a row with %s like any other', (change) => {
    const { id, transaction } = atBilled();
    setTransaction(transaction, change);
    expect(entryBlocks(id)).toEqual({ codes: [], fits: true });
  });

  it('says that a settlement does not fit another original', () => {
    const { id, transaction } = atBilled();
    setTransaction(transaction, 'amount = 10100');
    expect(entryBlocks(id)!.fits).toBe(false);
  });

  it('says that a settlement fits a baht row only once it is adopted', () => {
    const { id, transaction } = bahtPaid();
    expect(entryBlocks(id)!.fits).toBe(false);
    adopted(transaction);
    expect(entryBlocks(id)!.fits).toBe(true);
  });

  it('answers only for the asked entries that have a link', () => {
    const transaction = dollars();
    const id = save(bill([section(cardA, abroad(), line(5000))]));
    match(entryId(id, 0), transaction);
    expect([...blocksOf(id, entryId(id, 0), entryId(id, 1)).entries.keys()]).toEqual([entryId(id, 0)]);
    expect([...blocksOf(id, entryId(id, 1)).entries.keys()]).toEqual([]);
  });

  it('leaves a draft and an overlap of the version in force out of the source', () => {
    const draft = save(bill([section(cardA, abroad())], { page_count: 2 }));
    expect(blocksOf(draft).source).toEqual([]);
    save(bill([section(cardA, line(500))], { statement_date: '2027-01-04', period_to: '2027-01-04' }));
    expect(blocksOf(draft).source).toEqual([]);
  });
});
