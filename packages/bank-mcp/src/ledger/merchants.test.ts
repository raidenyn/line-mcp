import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from 'better-sqlite3';
import { LedgerStore } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import { MerchantRules, type MerchantInput, type Reclassified } from './merchants';

const NOW = Date.parse('2026-06-05T16:00:00Z');
const ALICE = 'u-alice';
const BOB = 'u-bob';

const TAXI = { id: 1, name: 'Taxi' };
const FOOD = { id: 2, name: 'Food' };

describe('MerchantRules', () => {
  const matches = (pattern: string, code: string): boolean =>
    new MerchantRules([{ id: 7, name: 'Shop', patterns: [pattern], categories: [FOOD] }]).classify(code).state === 'auto';

  it.each([
    ['Grab', 'GRAB'], ['  7-11   bangkok ', '7-11 Bangkok'], ['ПРОДУКТЫ*', 'Продукты 24'], ['ΚΑΦΕΣ*', 'ΚΑΦΕΣΑ'], ['Cafe\u0301', 'CAF\u00c9'],
    ['grab*', 'Grab'], ['grab*', 'GRAB_1234'], ['*bangkok', '7-11 BANGKOK'], ['7*bang*', '7-11 BANGKOK'], ['a**b', 'ab'],
    ['*ab*ab*', 'xabab'], ['sq *coffee', 'SQ *COFFEE'], ['a.c', 'A.C'], ['50% [off]', '50% [OFF]'],
  ])('%j matches %j', (pattern, code) => {
    expect(matches(pattern, code)).toBe(true);
  });

  it.each([
    ['Grab', 'Grab_1234'], ['Grab', 'My Grab'], ['grab *', 'grab'], ['*bangkok', 'bangkok 7-11'], ['ab*ba', 'aba'], ['*ab*ab*', 'xabb'],
    ['a*b*c', 'acb'], ['a.c', 'abc'], ['a_c', 'abc'], ['a?c', 'abc'],
  ])('%j does not match %j', (pattern, code) => {
    expect(matches(pattern, code)).toBe(false);
  });

  it('decides a pattern with many wildcards without trying every split', () => {
    // Trying every split would not end within the time limit of a test.
    expect(matches(`${'a*'.repeat(99)}b`, 'a'.repeat(100_000))).toBe(false);
  });

  it('gives the three outcomes', () => {
    const rules = new MerchantRules([
      { id: 1, name: 'Cafe', patterns: ['cafe*', '*cafe'], categories: [FOOD] },
      { id: 2, name: 'Grab', patterns: ['grab*'], categories: [TAXI, FOOD] },
      { id: 3, name: 'Grab food', patterns: ['grabfood*'], categories: [FOOD] },
    ]);
    const unidentified = { state: 'unidentified', merchant: null, category: null, suggested: [] };
    // Two patterns of one merchant are one match.
    expect(rules.classify('Cafe cafe')).toEqual({ state: 'auto', merchant: { id: 1, name: 'Cafe' }, category: FOOD, suggested: [] });
    expect(rules.classify('GRAB_1')).toEqual({ state: 'suggested', merchant: { id: 2, name: 'Grab' }, category: null, suggested: [TAXI, FOOD] });
    for (const code of ['GRABFOOD_1', 'Elsewhere', null]) expect(rules.classify(code)).toEqual(unidentified);
  });
});

describe('LedgerStore merchants', () => {
  let store: LedgerStore;
  let now: number;
  let stored: number;
  const database = (): Database => (store as unknown as { db: Database }).db;

  /** Stores one transaction with a merchant code and returns its id. */
  function pay(code: string | null, owner = ALICE): string {
    const [source] = store.listSources(owner).sources;
    stored += 1;
    const at = NOW + stored;
    store.publishRefresh(owner, [], [{
      source, record: null, possibleDuplicates: [], message: { id: `m${stored}`, createdAtMs: at, text: `PAY ${stored}`, imported: false },
      result: {
        facts: {
          amount: 100, currency: 'THB', direction: 'out', date: '2026-06-05', occurred_at: at, account_identifier: null, merchant_code: code,
        },
        account: { amount: null, currency: null, balance: null },
        reversal: false,
      },
    }]);
    return database().prepare('SELECT id FROM ledger_transactions WHERE owner = ? ORDER BY seq DESC LIMIT 1').pluck().get(owner) as string;
  }
  const add = (name: string, patterns: string[], categories: string[], owner = ALICE): Reclassified =>
    store.addMerchant(owner, { name, patterns, categories }, {}).transactions;
  const update = (name: string, patch: Partial<MerchantInput>): Reclassified => store.updateMerchant(ALICE, name, patch, {}).transactions;
  const remove = (name: string): Reclassified => store.deleteMerchant(ALICE, name, {}).transactions;
  const counts = (state?: 'auto' | 'suggested' | 'unidentified', changed = 1): Reclassified =>
    ({ changed: state ? changed : 0, auto: 0, suggested: 0, unidentified: 0, ...(state ? { [state]: changed } : {}) });

  const row = (id: string): unknown => database().prepare(`
    SELECT t.state, m.name AS merchant, c.name AS category FROM ledger_transactions t
    LEFT JOIN ledger_merchants m ON m.id = t.merchant_id LEFT JOIN ledger_categories c ON c.id = t.category_id WHERE t.id = ?
  `).get(id);
  const trace = (id: string): unknown[] => database().prepare(`
    SELECT set_by, at, state, merchant, category FROM ledger_classification_trace WHERE transaction_id = ? ORDER BY id
  `).all(id);
  const everything = (): unknown[] => [
    'ledger_owners', 'ledger_merchants', 'ledger_merchant_patterns', 'ledger_merchant_categories', 'ledger_transactions',
    'ledger_classification_trace', 'ledger_changes', 'ledger_idempotency',
  ].map((table) => database().prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());

  const AUTO = { state: 'auto', merchant: 'Grab', category: 'Taxi' };
  const SUGGESTED = { state: 'suggested', merchant: 'Grab', category: null };
  const UNIDENTIFIED = { state: 'unidentified', merchant: null, category: null };

  beforeEach(() => {
    now = NOW;
    stored = 0;
    store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA, now: () => now });
    for (const owner of [ALICE, BOB]) {
      store.addSource(owner, { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC' }, {});
      for (const name of ['Taxi', 'Food']) store.addCategory(owner, name, {});
    }
  });

  afterEach(() => store.close());

  /** Every arrow between two open states in Appendix A of the RFC, and what else moves a transaction. */
  const ARROWS: Array<[string, () => void, () => Reclassified, Record<string, unknown>]> = [
    ['unidentified to suggested: merchant created', () => {}, () => add('Grab', ['grab*'], ['Taxi', 'Food']), SUGGESTED],
    ['unidentified to auto: merchant created with one category', () => {}, () => add('Grab', ['grab*'], ['Taxi']), AUTO],
    ['unidentified to suggested: pattern added', () => add('Grab', ['other'], ['Taxi', 'Food']),
      () => update('Grab', { patterns: ['other', 'grab*'] }), SUGGESTED],
    ['suggested to auto: merchant edited to one category', () => add('Grab', ['grab*'], ['Taxi', 'Food']),
      () => update('Grab', { categories: ['Taxi'] }), AUTO],
    ['auto to suggested: second category', () => add('Grab', ['grab*'], ['Taxi']), () => update('Grab', { categories: ['Taxi', 'Food'] }), SUGGESTED],
    ['auto to unidentified: pattern removed', () => add('Grab', ['grab*', 'x'], ['Taxi']), () => update('Grab', { patterns: ['x'] }), UNIDENTIFIED],
    ['auto to unidentified: ambiguous', () => add('Grab', ['grab*'], ['Taxi']), () => add('Rides', ['*1234'], ['Taxi']), UNIDENTIFIED],
    ['suggested to unidentified: pattern removed', () => add('Grab', ['grab*', 'x'], ['Taxi', 'Food']),
      () => update('Grab', { patterns: ['x'] }), UNIDENTIFIED],
    ['suggested to unidentified: ambiguous', () => add('Grab', ['grab*'], ['Taxi', 'Food']), () => add('Rides', ['*1234'], ['Taxi']), UNIDENTIFIED],
    ['auto to unidentified: merchant deleted', () => add('Grab', ['grab*'], ['Taxi']), () => remove('Grab'), UNIDENTIFIED],
    ['suggested to unidentified: merchant deleted', () => add('Grab', ['grab*'], ['Taxi', 'Food']), () => remove('Grab'), UNIDENTIFIED],
    ['unidentified to auto: the other match deleted', () => { add('Grab', ['grab*'], ['Taxi']); add('Rides', ['*1234'], ['Taxi']); },
      () => remove('Rides'), AUTO],
    ['auto to auto: another category', () => add('Grab', ['grab*'], ['Food']), () => update('Grab', { categories: ['Taxi'] }), AUTO],
  ];

  it.each(ARROWS)('%s', (_arrow, before, write, expected) => {
    const id = pay('GRAB_1234');
    const other = pay('Elsewhere');
    before();
    const earlier = trace(id);
    now += 1000;
    expect(write()).toEqual(counts(expected.state as 'auto'));
    expect(row(id)).toEqual(expected);
    expect(trace(id)).toEqual([...earlier, { set_by: 'auto', at: now, ...expected }]);
    expect(row(other)).toEqual(UNIDENTIFIED);
    expect(trace(other)).toHaveLength(1);
    // The change log is for facts only.
    expect(database().prepare('SELECT COUNT(*) FROM ledger_changes').pluck().get()).toBe(2);
  });

  it('counts what one write changed by the resulting state', () => {
    add('Grab', ['grab*'], ['Taxi']);
    pay('GRAB_1');
    pay('GRAB_2');
    pay('CAFE');
    pay(null);
    expect(update('Grab', { patterns: ['grab_2', 'cafe'] })).toEqual({ changed: 2, auto: 1, suggested: 0, unidentified: 1 });
  });

  it('changes no transaction with another name, other suggestions or the same values', () => {
    const id = pay('GRAB_1');
    add('Grab', ['grab*'], ['Taxi', 'Food']);
    const before = trace(id);
    expect(update('Grab', { categories: ['Food', 'internal transfer', 'Taxi'] })).toEqual(counts());
    expect(update('Grab', { name: 'GRAB' })).toEqual(counts());
    expect(row(id)).toEqual({ ...SUGGESTED, merchant: 'GRAB' });
    expect(trace(id)).toEqual(before);
    const [merchant] = store.merchantPage(ALICE, 10).merchants;
    expect(merchant).toMatchObject({ revision: 3, categories: ['Food', 'internal transfer', 'Taxi'] });
    now += 1000;
    expect(store.updateMerchant(ALICE, 'grab', { name: 'GRAB', patterns: ['grab*'], categories: ['food', 'Internal Transfer', 'taxi'] }, {}))
      .toEqual({ merchant, transactions: counts() });
    expect(store.merchantPage(ALICE, 10).merchants).toEqual([merchant]);
    // An answer after the rename is traced with the new name.
    store.classify(ALICE, { answers: [{ transaction_id: id, category: 'Food' }] }, {});
    expect(trace(id)).toEqual([...before, { set_by: 'owner', at: now, state: 'checked', merchant: 'GRAB', category: 'Food' }]);
  });

  it('touches no checked transaction, whatever the write', () => {
    add('Grab', ['grab*'], ['Taxi']);
    add('Cafe', ['cafe*'], ['Food', 'Taxi']);
    const ids = ['GRAB_1', 'CAFE', 'BOTH', null].map((code) => pay(code));
    store.classify(ALICE, { answers: [
      { transaction_id: ids[0], refunded: true }, { transaction_id: ids[1], category: 'internal transfer' },
      { transaction_id: ids[2], category: 'Food' }, { transaction_id: ids[3], category: 'Food' },
    ] }, {});
    expect(ids.map(row)).toEqual([
      { ...AUTO, state: 'checked' }, { state: 'checked', merchant: 'Cafe', category: 'internal transfer' },
      { state: 'checked', merchant: null, category: 'Food' }, { state: 'checked', merchant: null, category: 'Food' },
    ]);
    const checked = (): unknown[] => [
      database().prepare('SELECT * FROM ledger_transactions ORDER BY seq').all(),
      database().prepare('SELECT * FROM ledger_classification_trace ORDER BY id').all(),
    ];
    const before = checked();
    for (const write of [
      () => update('Grab', { categories: ['Food'] }), () => update('Grab', { categories: ['Food', 'Taxi'] }),
      () => update('Grab', { patterns: ['nothing'] }), () => update('Cafe', { patterns: ['*b', 'both', 'grab*'] }),
      () => add('Both', ['both'], ['Taxi']), () => add('Again', ['*o*'], ['Taxi']), () => remove('Again'), () => remove('Both'),
    ]) {
      expect(write()).toEqual(counts());
      expect(checked()).toEqual(before);
    }
    for (const name of ['Grab', 'Cafe']) {
      expect(() => remove(name)).toThrow(expect.objectContaining({ code: 'conflict', details: { uses: { transactions: 1 } } }));
    }
    expect(checked()).toEqual(before);
  });

  it('writes all of a merchant write or nothing', () => {
    add('Grab', ['grab*'], ['Taxi']);
    pay('GRAB_1');
    pay('GRAB_2');
    const before = everything();
    // The second transaction of the write fails.
    database().exec(`
      CREATE TEMP TRIGGER fail_second BEFORE INSERT ON ledger_classification_trace
      WHEN (SELECT merchant_code FROM ledger_transactions WHERE id = NEW.transaction_id) = 'GRAB_2'
      BEGIN SELECT RAISE(ABORT, 'injected'); END`);
    const keys = { idempotencyKey: 'k', requestHash: 'h', tool: 'manage_merchants' };
    for (const write of [
      () => store.updateMerchant(ALICE, 'Grab', { name: 'Cab', patterns: ['grab_*'], categories: ['Food'] }, keys),
      () => store.addMerchant(ALICE, { name: 'Rides', patterns: ['*_1', '*_2'], categories: ['Food'] }, keys),
      () => store.deleteMerchant(ALICE, 'Grab', keys),
    ]) {
      expect(write).toThrow('injected');
      expect(everything()).toEqual(before);
    }
    database().exec('DROP TRIGGER fail_second');
    expect(store.deleteMerchant(ALICE, 'Grab', keys)).toEqual({ deleted: 'Grab', transactions: counts('unidentified', 2) });
  });

  it('keeps a category that a merchant has', () => {
    add('Grab', ['grab*'], ['Taxi', 'Food']);
    const drop = (name: string): unknown => store.deleteCategory(ALICE, name, {});
    expect(() => drop('Taxi')).toThrow(expect.objectContaining({ code: 'conflict', details: { uses: { merchants: 1 } } }));
    update('Grab', { categories: ['Food'] });
    expect(drop('Taxi')).toEqual({ deleted: 'Taxi' });
    pay('GRAB_1');
    expect(() => drop('Food')).toThrow(expect.objectContaining({ code: 'conflict', details: { uses: { transactions: 1, merchants: 1 } } }));
  });

  it('applies a merchant to its own owner only', () => {
    const [mine, theirs] = [pay('GRAB_1'), pay('GRAB_1', BOB)];
    expect(add('Grab', ['grab*'], ['Taxi'])).toEqual(counts('auto'));
    expect([row(mine), row(theirs)]).toEqual([AUTO, UNIDENTIFIED]);
    expect(add('Grab', ['grab*'], ['Food', 'Taxi'], BOB)).toEqual(counts('suggested'));
    expect([row(mine), row(theirs)]).toEqual([AUTO, SUGGESTED]);
  });
});
