import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import Database from 'better-sqlite3';

import type { Adjustment } from './adjustments';
import { LedgerError } from './errors';
import type { TransactionFilter } from './filter';
import { type LedgerSource, LedgerStore, type LedgerTransaction } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';

const NOW = Date.parse('2027-01-10T05:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';
const ZONE = 'Asia/Bangkok';

let dir: string;
let store: LedgerStore;
let db: Database.Database;
let clock: number;
let chats: LedgerSource[];
let wallet: string;
let sent: number;

const noon = (day: string): number => Date.parse(`${day}T12:00:00+07:00`);

function chat(owner: string, chatId: string): LedgerSource {
  store.addSource(owner, {
    provider: 'line', source_id: chatId, base_currency: 'THB', owner_timezone: ZONE, review_from: '2026-01-01',
  }, {});
  return store.listSources(owner).sources.at(-1)!;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'refunds-'));
  clock = NOW;
  sent = 0;
  store = new LedgerStore(join(dir, 'bank.db'), { steps: FINISHED_SCHEMA, now: () => clock });
  db = new Database(join(dir, 'bank.db'));
  chats = [chat(ALICE, 'c-1'), chat(ALICE, 'c-2')];
  wallet = store.addStandaloneAccount(ALICE, { name: 'Cash', identifier: null }, {}).account.id;
});

afterEach(() => {
  db.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Payment { date?: string; currency?: string; direction?: 'in' | 'out'; to?: number; owner?: string; code?: string }

/** A row of a bank message; its id. */
function pay(amount: number, more: Payment = {}): string {
  const { date = '2026-12-10', currency = 'THB', direction = 'out', to = 0, owner = ALICE, code = 'Shop' } = more;
  const source = owner === ALICE ? chats[to] : store.listSources(owner).sources[0];
  const facts = { amount, currency, direction, date, occurred_at: null, account_identifier: null, merchant_code: code };
  const id = `m${sent += 1}`;
  store.publishRefresh(owner, [], [{
    source, message: { id, createdAtMs: noon(date), text: `PAY ${id}`, imported: false }, record: null, possibleDuplicates: [],
    result: { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
  }], [], [], [source]);
  return db.prepare('SELECT transaction_id FROM ledger_messages WHERE message_id = ?').pluck().get(id) as string;
}

const credit = (amount: number, more: Payment = {}): string => pay(amount, { direction: 'in', ...more });
const purchaseAndRefund = (): [string, string] => [pay(50000), credit(50000, { to: 1, date: '2026-12-20' })];

const row = (id: string): LedgerTransaction => store.listTransactions(ALICE, {
  resolved: store.resolveFilter(ALICE, {}), ids: [id], order: 'ingest', limit: 1, text: false, changes: true, adjustments: true,
}).rows[0];
const revision = (id: string): number => row(id)?.revision ?? 1;

const adjustment = (id: string, operation: Adjustment['operation'], more: Partial<Adjustment> = {}): Adjustment => ({
  transaction_id: id, expected_revision: revision(id), operation, target: null, refund: null, reason: 'r', evidence: 'e', ...more,
});
const pairing = (purchase: string, refund: string, more: Partial<Adjustment> = {}): Adjustment =>
  adjustment(purchase, 'pair_refund', { refund: { id: refund, expected_revision: revision(refund) }, ...more });
const adjust = (...entries: Adjustment[]) => store.adjustTransactions(ALICE, entries, {}).adjusted;
const pair = (purchase: string, refund: string) => adjust(pairing(purchase, refund));
const unpair = (id: string) => adjust(adjustment(id, 'unpair_refund'));
const pairs = (): unknown[] => db.prepare('SELECT purchase, credit, paired_at FROM ledger_refund_pairs').all();
const figures = () => store.figures(ALICE, { resolved: store.resolveFilter(ALICE, {}) }, ['currency']);
const state = (): unknown[] => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'ledger%' ORDER BY name")
  .pluck().all() as string[]).map((name) => db.prepare(`SELECT * FROM ${name}`).all());

function refused(call: () => unknown): Record<string, unknown> {
  const before = state();
  try {
    call();
  } catch (error) {
    expect(state()).toEqual(before);
    expect((error as LedgerError).code).toBe('conflict');
    return (error as LedgerError).details!;
  }
  throw new Error('the call was not refused');
}

describe('pairs and undoes', () => {
  it('a purchase and its refund of another source, with their histories and new revisions', () => {
    const [purchase, refund] = purchaseAndRefund();
    const before = figures();
    expect(pair(purchase, refund)).toEqual([
      { transaction_id: purchase, revision: 2, hidden: false, refund: { transaction_id: refund, revision: 2 } },
    ]);
    expect(pairs()).toEqual([{ purchase, credit: refund, paired_at: NOW }]);
    expect(row(purchase).refund_pair).toEqual({ transaction_id: refund, date: '2026-12-20', fits: true });
    expect(row(refund).refund_pair).toEqual({ transaction_id: purchase, date: '2026-12-10', fits: true });
    expect(row(purchase).adjustments!.map((one) => [one.operation, one.old_values, one.new_values])).toEqual([
      ['pair_refund', { refund_pair: null }, { refund_pair: refund }],
    ]);
    expect(row(refund).adjustments!.map((one) => [one.operation, one.old_values, one.new_values])).toEqual([
      ['pair_refund', { refund_pair: null }, { refund_pair: purchase }],
    ]);

    expect(unpair(purchase)).toEqual([
      { transaction_id: purchase, revision: 3, hidden: false, refund: { transaction_id: refund, revision: 3 } },
    ]);
    expect(pairs()).toEqual([]);
    expect([row(purchase).refund_pair, row(refund).refund_pair]).toEqual([null, null]);
    expect(row(refund).adjustments!.map((one) => one.operation)).toEqual(['pair_refund', 'unpair_refund']);
    expect(figures()).toEqual(before);
  });

  it('undone by the credit, and paired again', () => {
    const [purchase, refund] = purchaseAndRefund();
    pair(purchase, refund);
    expect(unpair(refund)).toEqual([
      { transaction_id: refund, revision: 3, hidden: false, refund: { transaction_id: purchase, revision: 3 } },
    ]);
    pair(purchase, refund);
    expect(pairs()).toHaveLength(1);
    expect(revision(purchase)).toBe(4);
  });

  it('finds both rows by changed_since', () => {
    const [purchase, refund] = purchaseAndRefund();
    pay(7);
    clock += 3 * 86_400_000;
    pair(purchase, refund);
    const found = store.listTransactions(ALICE, {
      resolved: store.resolveFilter(ALICE, { changed_since: '2027-01-13' }), order: 'ingest', limit: 10, text: false, changes: false,
    }).rows;
    expect(found.map((one) => one.id)).toEqual([purchase, refund]);
  });

  it('changes no fact, category, comment, change or trace', () => {
    store.addCategory(ALICE, 'Food', {});
    const [purchase, refund] = purchaseAndRefund();
    store.classify(ALICE, { answers: [{ transaction_id: purchase, category: 'Food' }], comments: [{ transaction_id: refund, text: 't' }] }, {});
    const moves = new Set(['revision', 'refund_pair', 'adjustments', 'counts_in_totals']);
    const facts = (id: string) => Object.fromEntries(Object.entries(row(id)).filter(([key]) => !moves.has(key)));
    const before = [facts(purchase), facts(refund)];
    pair(purchase, refund);
    expect([facts(purchase), facts(refund)]).toEqual(before);
  });
});

describe('refuses what is no full refund', () => {
  it.each<[string, (purchase: string) => void]>([
    ['hidden', (id) => db.prepare('UPDATE ledger_transactions SET hidden = 1 WHERE id = ?').run(id)],
    ['duplicate', (id) => db.prepare('UPDATE ledger_transactions SET duplicate_of = ? WHERE id = ?').run(pay(1), id)],
    ['reversal', (id) => db.prepare('UPDATE ledger_transactions SET reversal = 1 WHERE id = ?').run(id)],
    ['refunded', (id) => db.prepare('UPDATE ledger_transactions SET refunded = 1 WHERE id = ?').run(id)],
    ['internal_transfer', (id) => db.prepare(
      'UPDATE ledger_transactions SET category_id = (SELECT id FROM ledger_categories WHERE owner = ? AND built_in = 1) WHERE id = ?',
    ).run(ALICE, id)],
  ])('one that is left out as %s', (because, mark) => {
    const [purchase, refund] = purchaseAndRefund();
    mark(purchase);
    expect(refused(() => pair(purchase, refund))).toEqual({
      left_out: [{ field: 'adjustments[0]', transaction_id: purchase, because }],
    });
  });

  it.each<[string, () => [string, string], string]>([
    ['two outgoing', () => [pay(500), pay(500)], 'direction'],
    ['the sides swapped', () => [credit(500), pay(500)], 'direction'],
    ['another currency', () => [pay(500), credit(500, { currency: 'USD' })], 'currency'],
    ['a partial refund', () => [pay(50000), credit(20000)], 'amount'],
  ])('%s', (_, make, because) => {
    const [purchase, refund] = make();
    expect(refused(() => pair(purchase, refund))).toEqual({
      not_refund: [{ field: 'adjustments[0]', transaction_id: purchase, refund_id: refund, because }],
    });
  });

  it('a stale side, the purchase first', () => {
    const [purchase, refund] = purchaseAndRefund();
    const stale = { refund: { id: refund, expected_revision: 9 } };
    expect(refused(() => adjust(pairing(purchase, refund, stale)))).toEqual({
      stale: [{ field: 'adjustments[0]', transaction_id: refund, current_revision: 1 }],
    });
    expect(refused(() => adjust(pairing(purchase, refund, { ...stale, expected_revision: 8 })))).toEqual({
      stale: [{ field: 'adjustments[0]', transaction_id: purchase, current_revision: 1 }],
    });
  });

  it('a second refund of a paired purchase, and a second purchase of its refund', () => {
    const [purchase, refund] = purchaseAndRefund();
    const other = credit(50000);
    const second = pay(50000);
    pair(purchase, refund);
    expect(refused(() => pair(purchase, other))).toEqual({
      paired: [{ field: 'adjustments[0]', transaction_id: purchase, refund_pair: refund }],
    });
    expect(refused(() => pair(second, refund))).toEqual({
      paired: [{ field: 'adjustments[0]', transaction_id: refund, refund_pair: purchase }],
    });
  });

  it('an undo of no pair, and of one pair by both sides', () => {
    const [purchase, refund] = purchaseAndRefund();
    expect(refused(() => unpair(purchase))).toEqual({ not_paired: [{ field: 'adjustments[0]', transaction_id: purchase }] });
    pair(purchase, refund);
    expect(refused(() => adjust(adjustment(purchase, 'unpair_refund'), adjustment(refund, 'unpair_refund')))).toEqual({
      not_paired: [{ field: 'adjustments[1]', transaction_id: refund }],
    });
    expect(pairs()).toHaveLength(1);
  });

  it('with the whole call, so a hide that fits is not done either', () => {
    const [added] = store.addTransactions(ALICE, [{
      account_id: wallet, card_id: null, date: '2026-12-10', time: null, description: 'Lunch', direction: 'out', amount: 100, currency: 'THB',
    }], [], {}).rows;
    const [purchase, refund] = [pay(500), credit(400)];
    expect(refused(() => adjust(adjustment(added.id, 'hide'), pairing(purchase, refund)))).toMatchObject({
      not_refund: [{ field: 'adjustments[1]' }],
    });
    expect(row(added.id).hidden).toBe(false);
  });

  it('knows no transaction of another owner', () => {
    chat(BOB, 'c-bob');
    const purchase = pay(500);
    const theirs = credit(500, { owner: BOB });
    const before = state();
    expect(() => adjust(pairing(purchase, theirs))).toThrow(expect.objectContaining({
      code: 'not_found', details: { field: 'adjustments[0].refund_id' },
    }));
    expect(state()).toEqual(before);
  });
});

describe('shows the other side', () => {
  it('with its shown day', () => {
    const [purchase, refund] = purchaseAndRefund();
    db.prepare("UPDATE ledger_transactions SET purchase_date = '2026-12-05' WHERE id = ?").run(purchase);
    pair(purchase, refund);
    expect(row(refund).refund_pair).toEqual({ transaction_id: purchase, date: '2026-12-05', fits: true });
  });

  it('says that the two no longer fit after a side changed', () => {
    const [purchase, refund] = purchaseAndRefund();
    pair(purchase, refund);
    db.prepare('UPDATE ledger_transactions SET amount = 49999 WHERE id = ?').run(refund);
    expect([row(purchase).refund_pair!.fits, row(refund).refund_pair!.fits]).toEqual([false, false]);
    expect(row(purchase).counts_in_totals).toBe(true);
  });

  it('is asked for only by an owner with a pair', () => {
    const [purchase, refund] = purchaseAndRefund();
    expect(store.hasRefundPairs(ALICE)).toBe(false);
    pair(purchase, refund);
    expect([store.hasRefundPairs(ALICE), store.hasRefundPairs(BOB)]).toEqual([true, false]);
  });
});

interface Days { from: string | null; to: string | null }

/** `counts_in_totals` of the rows, as a list of the period shows them. */
function counts(period: Days, ids: readonly string[], filter: TransactionFilter = {}): boolean[] {
  const resolved = store.resolveFilter(ALICE, {
    ...filter, date_from: period.from ?? undefined, date_to: period.to ?? undefined,
  });
  const found = store.listTransactions(ALICE, {
    resolved, ids, order: 'ingest', limit: ids.length, text: false, changes: false, adjustments: false,
  }).rows;
  return ids.map((id) => found.find((one) => one.id === id)!.counts_in_totals);
}

const DECEMBER: Days = { from: '2026-12-01', to: '2026-12-31' };

describe('judges by the requested period', () => {
  it('cancels with both sides inside, also on its first and last day, and not a day outside', () => {
    const sides = [pay(50000, { date: '2026-12-01' }), credit(50000, { date: '2026-12-31' })];
    pair(sides[0], sides[1]);
    expect(counts(DECEMBER, sides)).toEqual([false, false]);
    expect(counts({ from: '2026-12-02', to: '2026-12-31' }, sides.slice(1))).toEqual([true]);
    expect(counts({ from: '2026-12-01', to: '2026-12-30' }, sides.slice(0, 1))).toEqual([true]);
    expect(counts({ from: '2026-12-01', to: null }, sides)).toEqual([false, false]);
    expect(counts({ from: null, to: '2026-12-31' }, sides)).toEqual([false, false]);
    expect(counts({ from: null, to: null }, sides)).toEqual([false, false]);
  });

  it('takes the period from report_period, whatever the days of the filter', () => {
    const [purchase, refund] = [pay(50000, { date: '2026-11-20' }), credit(50000)];
    pair(purchase, refund);
    expect(counts(DECEMBER, [refund])).toEqual([true]);
    expect(counts(DECEMBER, [refund], { report_period: { from: '2026-01-01', to: '2026-12-31' } })).toEqual([false]);
    expect(counts({ from: null, to: null }, [purchase], { report_period: DECEMBER })).toEqual([true]);
  });

  it('judges a pair by the owner\'s day', () => {
    store.updateSettings(ALICE, { timezone: 'Europe/Berlin' }, {});
    const [purchase, refund] = [pay(50000, { date: '2026-12-10' }), credit(50000, { date: '2027-01-01' })];
    // 02:00 in Bangkok on 1 January is still December in Berlin.
    db.prepare('UPDATE ledger_transactions SET occurred_at = ? WHERE id = ?').run(Date.parse('2027-01-01T02:00:00+07:00'), refund);
    pair(purchase, refund);
    expect(counts(DECEMBER, [purchase, refund])).toEqual([false, false]);
  });

  it('counts neither side over all days, and both again with a hidden other side', () => {
    const [purchase, refund] = purchaseAndRefund();
    pair(purchase, refund);
    expect([row(purchase).counts_in_totals, row(refund).counts_in_totals]).toEqual([false, false]);
    db.prepare('UPDATE ledger_transactions SET hidden = 1 WHERE id = ?').run(refund);
    expect(row(purchase).counts_in_totals).toBe(true);
  });
});

describe('no longer cancels', () => {
  it('counts both sides again when an amount changed, and says so on the rows', () => {
    const [purchase, refund] = purchaseAndRefund();
    pair(purchase, refund);
    db.prepare('UPDATE ledger_transactions SET amount = 40000 WHERE id = ?').run(purchase);
    expect([row(purchase), row(refund)].map((one) => [one.counts_in_totals, one.refund_pair?.fits]))
      .toEqual([[true, false], [true, false]]);
  });

  it('counts the other side when one is a marked duplicate, and leaves a refunded one as a pair', () => {
    const [purchase, refund] = purchaseAndRefund();
    const copy = credit(50000);
    pair(purchase, refund);
    store.classify(ALICE, { duplicates: [{ transaction_id: refund, duplicate_of: copy }] }, {});
    expect(row(purchase).counts_in_totals).toBe(true);
    store.classify(ALICE, { duplicates: [{ transaction_id: refund, duplicate_of: null }] }, {});
    store.classify(ALICE, { answers: [{ transaction_id: purchase, refunded: true }] }, {});
    expect([row(purchase).counts_in_totals, row(refund).counts_in_totals]).toEqual([false, false]);
  });
});

describe('tags what the list shows', () => {
  it('tags the rows of a filter with counts_in_totals, pairs judged by the same period', () => {
    const [purchase, refund] = [pay(50000, { date: '2026-11-20' }), credit(50000)];
    const other = pay(100, { date: '2026-12-10' });
    pair(purchase, refund);
    const tagged = (name: string, period: Days): string[] => {
      store.addTag(ALICE, name, {});
      store.classify(ALICE, { tags: [{
        add: [name], remove: [],
        filter: { date_from: period.from!, date_to: period.to!, counts_in_totals: true },
      }] }, {});
      return [purchase, refund, other].filter((id) => row(id).tags.includes(name));
    };
    expect(tagged('december', DECEMBER)).toEqual([refund, other]);
    expect(tagged('both', { from: '2026-11-01', to: '2026-12-31' })).toEqual([other]);
  });
});
