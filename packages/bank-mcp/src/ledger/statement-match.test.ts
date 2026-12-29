import { describe, expect, it } from 'vitest';

import {
  addDays, type EntryFacts, matchStatement, type MatchInput, nearEnd, pairDays, rejectionKey, type RowFacts, searchDays,
} from './statement-match';

const PERIOD = { from: '2026-12-06', to: '2027-01-05' };
const NOON = Date.parse('2026-12-10T12:00:00Z');
const minutes = (count: number): number => NOON + count * 60_000;

const entry = (change: Partial<EntryFacts> = {}): EntryFacts => ({
  entry_id: 'e1', section: 0, card_id: 'card-a', transaction_date: '2026-12-10', transaction_time: null,
  posting_date: '2026-12-10', occurred_at: null, description: 'Starbucks Silom', direction: 'out', billed: 12000,
  amount: 12000, currency: 'THB', merchant: null, informational: false, original_printed: false, ...change,
});

const row = (change: Partial<RowFacts> = {}): RowFacts => ({
  id: 't1', seq: Number((change.id ?? 't1').slice(1)), date: '2026-12-10', occurred_at: null, amount: 12000, currency: 'THB',
  own_amount: change.amount ?? 12000, own_currency: change.currency ?? 'THB', direction: 'out', base_amount: change.amount ?? 12000, merchant_code: 'Starbucks', merchant: null, account: 'bank',
  card: 'card-a', origin: 'line', revision: 1, hidden: false, duplicate_of: null, hold: false, correction: null,
  linked_entry: null, evidence_changed: false, late: [], decided: null, ...change,
});

const e = (id: string, change: Partial<EntryFacts> = {}): EntryFacts => entry({ entry_id: id, ...change });
const t = (id: string, change: Partial<RowFacts> = {}): RowFacts => row({ id, ...change });
const proposal = (change: Partial<NonNullable<RowFacts['correction']>> = {}): NonNullable<RowFacts['correction']> => ({
  id: 'p1', date: '2026-12-10', amount: 12000, currency: 'THB', direction: 'out', merchant_code: 'Starbucks', merchant: null,
  same_account: true, ...change,
});

interface More {
  period?: MatchInput['period']; sections?: MatchInput['sections']; rejected?: Array<[string, string]>;
  window?: MatchInput['window']; kept?: MatchInput['kept'];
}

const sectionsOf = (entries: readonly EntryFacts[]): MatchInput['sections'] => {
  const cards: Array<{ card_id: string | null }> = [];
  for (const { section, card_id } of entries) cards[section] = { card_id };
  return cards;
};

const match = (entries: readonly EntryFacts[], rows: readonly RowFacts[], more: More = {}) => matchStatement({
  account: 'bank', sections: more.sections ?? sectionsOf(entries), period: more.period === undefined ? PERIOD : more.period,
  entries, rows, rejected: new Set((more.rejected ?? []).map(([entryId, rowId]) => rejectionKey(entryId, rowId))),
  window: more.window, kept: more.kept,
});

type Line = [result: string, reasons: string[], rows: string[]];

/** Every entry as `[result, reasons, rows]`, and the transactions left. */
const run = (entries: readonly EntryFacts[], rows: readonly RowFacts[], more: More = {}) => {
  const result = match(entries, rows, more);
  return {
    entries: Object.fromEntries(result.entries.map((one): [string, Line] => [one.entry_id, [one.result, one.reasons, one.rows]])),
    left: result.left.map((one) => [one.row, one.result, one.reasons]),
  };
};

const only = (result: string, reasons: string[] = [], rows: string[] = []) =>
  ({ entries: { e1: [result, reasons, rows] }, left: [] });

describe('rows asked for on other days', () => {
  const window = { from: '2026-12-01', to: '2027-01-10' };
  const early = '2026-12-02';
  const unassigned = t('t2', { date: early, account: null, card: null, amount: 5000 });
  const carded = t('t3', { date: early, amount: 6000 });
  const elsewhere = t('t4', { date: '2026-09-01', card: 'card-x', account: 'other', amount: 7000 });
  const left = (more: More): string[] => match([e('e1')], [t('t1'), unassigned, carded, elsewhere], more).left.map(({ row: id }) => id);

  it('leaves them out without a window and without kept rows', () => {
    expect(left({})).toEqual([]);
  });

  it('names an unassigned row of the window, and none of a card', () => {
    expect(left({ window })).toEqual(['t2']);
  });

  it('names a kept row on any day and card', () => {
    expect(left({ kept: new Set(['t3', 't4']) })).toEqual(['t3', 't4']);
  });

  it('does not name a kept row that an entry names', () => {
    expect(left({ kept: new Set(['t1']) })).toEqual([]);
  });
});

describe('days', () => {
  it('counts days over months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('takes the days of a pair and of a search from the printed days', () => {
    expect(pairDays(entry())).toEqual({ from: '2026-12-09', to: '2026-12-11' });
    expect(searchDays(entry())).toEqual({ from: '2026-12-05', to: '2026-12-15' });
    const posted = entry({ transaction_date: null });
    expect(pairDays(posted)).toEqual({ from: '2026-12-05', to: '2026-12-11' });
    expect(searchDays(posted)).toEqual({ from: '2026-10-26', to: '2026-12-15' });
    const undated = entry({ transaction_date: null, posting_date: null });
    expect([pairDays(undated), searchDays(undated)]).toEqual([null, null]);
  });

  it('is near the end from the fifth day before the last one', () => {
    expect([nearEnd('2026-12-31', PERIOD), nearEnd('2026-12-30', PERIOD)]).toEqual([true, false]);
  });
});

describe('pairs what is certain', () => {
  it.each(['2026-12-09', '2026-12-10', '2026-12-11'])('matches an alert of %s', (date) => {
    expect(run([entry()], [row({ date })])).toEqual(only('matched', [], ['t1']));
  });

  it('names an alert two days apart', () => {
    expect(run([entry()], [row({ date: '2026-12-12' })])).toEqual(only('ambiguous', ['date_differs'], ['t1']));
  });

  it.each<[string, string, string[], string[]]>([
    ['2026-12-05', 'matched', [], ['t1']],
    ['2026-12-11', 'matched', [], ['t1']],
    ['2026-12-04', 'ambiguous', ['date_differs'], ['t1']],
    ['2026-10-26', 'ambiguous', ['date_differs'], ['t1']],
  ])('with a posting date only, an alert of %s', (date, result, reasons, rows) => {
    expect(run([entry({ transaction_date: null })], [row({ date })]).entries.e1).toEqual([result, reasons, rows]);
  });

  it('does not search 46 days back', () => {
    expect(run([entry({ transaction_date: null })], [row({ date: '2026-10-25' })])).toEqual(only('statement_only'));
  });
});

describe('never pairs by order', () => {
  const two = [e('e1', { transaction_time: '12:00', occurred_at: minutes(0) }),
    e('e2', { transaction_time: '12:20', occurred_at: minutes(20) })];

  it.each([10, 20])('tells two equal purchases apart by times %i minutes from them', (apart) => {
    const times = apart === 10 ? [minutes(2), minutes(22)] : [minutes(20), minutes(40)];
    const rows = [t('t1', { occurred_at: times[0] }), t('t2', { occurred_at: times[1] })];
    const expected = apart === 10
      ? { e1: ['matched', ['same_time'], ['t1']], e2: ['matched', ['same_time'], ['t2']] }
      : { e1: ['ambiguous', ['several_candidates'], ['t1', 't2']], e2: ['ambiguous', ['several_candidates'], ['t1', 't2']] };
    expect(run(two, rows).entries).toEqual(expected);
  });

  it('matches the same price on two days, each with the alert of its day', () => {
    const entries = [e('e1'), e('e2', { transaction_date: '2026-12-11', posting_date: '2026-12-11' })];
    expect(run(entries, [t('t1', { date: '2026-12-11' }), t('t2')]).entries).toEqual({
      e1: ['matched', ['same_day'], ['t2']], e2: ['matched', ['same_day'], ['t1']],
    });
  });

  it('leaves two equal purchases of one day open', () => {
    expect(run([e('e1'), e('e2')], [t('t1'), t('t2')]).entries).toEqual({
      e1: ['ambiguous', ['several_candidates'], ['t1', 't2']], e2: ['ambiguous', ['several_candidates'], ['t1', 't2']],
    });
  });

  it('leaves one alert for two entries open', () => {
    expect(run([e('e1'), e('e2')], [t('t1')])).toEqual({
      entries: { e1: ['ambiguous', ['several_candidates'], ['t1']], e2: ['ambiguous', ['several_candidates'], ['t1']] }, left: [],
    });
  });

  it('leaves one entry with two alerts open', () => {
    expect(run([entry()], [t('t1'), t('t2')])).toEqual(only('ambiguous', ['several_candidates'], ['t1', 't2']));
  });
});

describe('sees rivals', () => {
  const rivalled = (other: RowFacts, more: More = {}) => run([entry()], [t('t1'), other], more).entries.e1;

  it.each<[string, RowFacts, string[]]>([
    ['unassigned', t('t2', { account: null, card: null }), ['unassigned', 'several_candidates']],
    ['without a merchant', t('t2', { merchant_code: null }), ['merchant_missing', 'several_candidates']],
    ['of the account without a card', t('t2', { card: null }), ['card_unclear', 'several_candidates']],
    ['with a proposed correction to the facts', t('t2', { amount: 5000, merchant_code: null, correction: proposal() }),
      ['correction_pending', 'several_candidates']],
  ])('a row that is %s', (_, other, reasons) => {
    expect(rivalled(other)).toEqual(['ambiguous', reasons, ['t1', 't2']]);
  });

  it.each<[string, RowFacts, More]>([
    ['hidden', t('t2', { merchant_code: null, hidden: true }), {}],
    ['marked as a duplicate', t('t2', { merchant_code: null, duplicate_of: 't9' }), {}],
    ['linked elsewhere', t('t2', { merchant_code: null, linked_entry: 'old' }), {}],
    ['rejected', t('t2', { merchant_code: null }), { rejected: [['e1', 't2']] }],
    ['of another merchant', t('t2', { merchant_code: 'Amazon', date: '2026-12-13' }), {}],
  ])('a row that is %s is none', (_, other, more) => {
    expect(rivalled(other, more)).toEqual(['matched', [], ['t1']]);
  });

  it('a hold is no rival but is no pair either', () => {
    expect(rivalled(t('t2', { merchant_code: null, hold: true }))).toEqual(['matched', [], ['t1']]);
    expect(run([entry()], [row({ hold: true })])).toEqual(only('ambiguous', ['authorization_hold'], ['t1']));
  });

  it('a row that could be of the account section makes both entries ambiguous', () => {
    const entries = [e('e1'), e('e2', { section: 1, card_id: null })];
    expect(run(entries, [t('t1')]).entries).toEqual({
      e1: ['ambiguous', ['several_candidates'], ['t1']], e2: ['ambiguous', ['card_unclear', 'several_candidates'], ['t1']],
    });
  });

  it.each([false, true])('a fallen pair makes its row a rival of another group (reversed: %s)', (reversed) => {
    const entries = [e('e1'), e('e2', { section: 1, card_id: null, transaction_date: '2026-12-12', posting_date: '2026-12-12' })];
    // t1 could be of the account section, so the pair of e1 falls; only then does t1 stand beside the pair of e2.
    const rows = [t('t1', { date: '2026-12-11' }), t('t2', { date: '2026-12-13', card: null })];
    const found = run(reversed ? [...entries].reverse() : entries, rows,
      { sections: [{ card_id: 'card-a' }, { card_id: null }] }).entries;
    expect(found).toEqual({
      e1: ['ambiguous', ['card_unclear', 'date_differs', 'several_candidates'], ['t1', 't2']],
      e2: ['ambiguous', ['card_unclear', 'several_candidates'], ['t1', 't2']],
    });
  });
});

describe('keeps the merchant apart', () => {
  it.each<[string | null, string]>([['Amazon', 'merchant_differs'], [null, 'merchant_missing']])(
    'describes the difference of %s', (code, reason) => {
      expect(run([entry()], [row({ merchant_code: code })])).toEqual(only('description_difference', [reason], ['t1']));
    });

  it('keeps the transaction of a doubtful pair a candidate of another entry', () => {
    const entries = [e('e1'), e('e2', { transaction_date: '2026-12-12', posting_date: '2026-12-12' })];
    expect(run(entries, [row({ merchant_code: 'Amazon' })]).entries).toEqual({
      e1: ['description_difference', ['merchant_differs'], ['t1']],
      e2: ['ambiguous', ['date_differs', 'merchant_differs', 'several_candidates'], ['t1']],
    });
  });

  it('counts a rival whatever its merchant', () => {
    const found = run([entry()], [t('t1', { merchant_code: 'Amazon' }), t('t2', { merchant_code: 'Tops', card: null })]);
    expect(found.entries.e1).toEqual(['ambiguous', ['card_unclear', 'merchant_differs', 'several_candidates'], ['t1', 't2']]);
  });
});

describe('knows the relation', () => {
  it.each<[string, Partial<RowFacts>]>([
    ['another card', { card: 'card-b' }],
    ['another account', { account: 'savings', card: null }],
    ['the opposite direction', { direction: 'in' }],
  ])('names no row of %s', (_, change) => {
    expect(run([entry()], [row(change)]).entries.e1).toEqual(['statement_only', [], []]);
  });

  it.each<[string, Partial<RowFacts>, Partial<EntryFacts>, string]>([
    ['unassigned', { account: null, card: null }, {}, 'unassigned'],
    ['of the account without a card', { card: null }, {}, 'card_unclear'],
    ['of a card, for the account section', {}, { card_id: null }, 'card_unclear'],
  ])('doubts a row that is %s', (_, change, printed, reason) => {
    expect(run([entry(printed)], [row(change)])).toEqual(only('ambiguous', [reason], ['t1']));
  });

  it('matches each card with its own alert', () => {
    const entries = [e('e1'), e('e2', { section: 1, card_id: 'card-b' })];
    expect(run(entries, [t('t1', { card: 'card-b' }), t('t2')]).entries).toEqual({
      e1: ['matched', [], ['t2']], e2: ['matched', [], ['t1']],
    });
  });
});

describe('collects candidates', () => {
  it('matches a purchase before the period', () => {
    const printed = entry({ transaction_date: '2026-12-03', posting_date: '2026-12-06' });
    expect(run([printed], [row({ date: '2026-12-03' })])).toEqual(only('matched', [], ['t1']));
  });

  it('names an alert four days apart, also of another merchant', () => {
    expect(run([entry()], [row({ date: '2026-12-14', merchant_code: 'Amazon' })]))
      .toEqual(only('ambiguous', ['date_differs', 'merchant_differs'], ['t1']));
  });

  it('calls another amount of the day and merchant an amount difference', () => {
    expect(run([entry()], [row({ amount: 25000 })])).toEqual(only('amount_difference', ['amount_differs'], ['t1']));
  });

  it('takes a near amount without a merchant', () => {
    const found = run([entry({ amount: 349500, billed: 349500 })], [row({ amount: 348500, merchant_code: null })]);
    expect(found).toEqual(only('ambiguous', ['amount_differs', 'merchant_missing'], ['t1']));
  });

  it('takes 10 % exactly and no more', () => {
    const other = { merchant_code: 'Amazon' };
    expect(run([entry()], [row({ ...other, amount: 13200 })]).entries.e1[2]).toEqual(['t1']);
    expect(run([entry()], [row({ ...other, amount: 13201 })]).entries.e1).toEqual(['statement_only', [], []]);
  });

  it('keeps a near amount of another merchant to the days of a pair when a purchase date is printed', () => {
    const near = row({ amount: 12100, merchant_code: 'Amazon', date: '2026-11-28' });
    expect(run([entry({ transaction_date: null })], [near]).entries.e1[2]).toEqual(['t1']);
    expect(run([entry()], [row({ amount: 12100, date: '2026-12-13' })]).entries.e1).toEqual(['statement_only', [], []]);
  });

  const abroad = { amount: 10000, currency: 'USD', billed: 349500 };

  it('compares an estimate in baht as another currency', () => {
    expect(run([entry(abroad)], [row({ amount: 348500 })])).toEqual(only('ambiguous', ['currency_differs'], ['t1']));
  });

  it.each<[string, Partial<RowFacts>, string[]]>([
    ['without a value and another merchant', { base_amount: null, merchant_code: 'Amazon' }, ['t1']],
    ['of the merchant', { base_amount: 100 }, ['t1']],
    ['of another merchant and value', { base_amount: 100, merchant_code: 'Amazon' }, []],
  ])('takes another currency %s', (_, change, rows) => {
    expect(run([entry(abroad)], [row({ amount: 200, currency: 'EUR', ...change })]).entries.e1[2]).toEqual(rows);
  });

  it('keeps a foreign row 12 days earlier for a posting date only', () => {
    const found = run([entry({ ...abroad, transaction_date: null })],
      [row({ amount: 200, currency: 'EUR', base_amount: null, merchant_code: 'Amazon', date: '2026-11-28' })]);
    expect(found.entries.e1[2]).toEqual(['t1']);
  });

  it('turns an amount difference of two entries ambiguous', () => {
    expect(run([e('e1'), e('e2')], [row({ amount: 25000 })]).entries).toEqual({
      e1: ['ambiguous', ['amount_differs', 'several_candidates'], ['t1']],
      e2: ['ambiguous', ['amount_differs', 'several_candidates'], ['t1']],
    });
  });

  it('says that an entry without a complete day cannot be compared', () => {
    const undated = entry({ transaction_date: null, posting_date: null });
    expect(run([undated], [row()]).entries.e1).toEqual(['ambiguous', ['date_incomplete'], []]);
  });

  it('leaves a duplicate out beside the transaction it duplicates', () => {
    const found = run([entry()], [row({ date: '2026-12-12' }), t('t2', { date: '2026-12-12', duplicate_of: 't1' })]);
    expect(found).toEqual({ entries: { e1: ['ambiguous', ['date_differs'], ['t1']] }, left: [['t2', 'prior_decision', ['marked_duplicate']]] });
  });
});

describe('takes what is settled', () => {
  describe('with a copy of an alert that is marked as its duplicate', () => {
    const coffees = [e('e1'), e('e2', { transaction_date: '2026-12-12', posting_date: '2026-12-12' })];
    const copy = t('t2', { duplicate_of: 't1' });

    it('finds the second coffee missing when the original is matched', () => {
      expect(run(coffees, [row(), copy])).toEqual({
        entries: { e1: ['matched', [], ['t1']], e2: ['statement_only', [], []] },
        left: [['t2', 'prior_decision', ['marked_duplicate']]],
      });
    });

    it('finds it missing when the original is linked', () => {
      expect(run(coffees, [row({ linked_entry: 'e1' }), copy]).entries.e2).toEqual(['statement_only', [], []]);
    });

    it('keeps a marked row of another amount', () => {
      expect(run(coffees, [row(), t('t2', { date: '2026-12-12', duplicate_of: 't1', amount: 12500 })]).entries.e2[0])
        .toBe('prior_decision');
    });

    it('keeps the copy whose pairing with the entry was rejected', () => {
      expect(run(coffees, [row(), copy], { rejected: [['e2', 't2']] }).entries.e2)
        .toEqual(['prior_decision', ['pairing_rejected'], ['t2']]);
    });
  });

  describe('with a copy of an alert whose original was adopted', () => {
    const dollar = { amount: 10000, currency: 'USD', billed: 349500, original_printed: true };
    const purchases = [e('e1', dollar), e('e2', { ...dollar, transaction_date: '2026-12-12', posting_date: '2026-12-12' })];
    const baht = { amount: 348500, currency: 'THB', base_amount: 348500 };
    const adopted = row({ ...baht, amount: 10000, currency: 'USD', own_amount: 348500, own_currency: 'THB', base_amount: 349500, linked_entry: 'e1' });

    it('adds nothing beside the adopted one, which its message repeats', () => {
      expect(run(purchases, [adopted, t('t2', { ...baht, duplicate_of: 't1' })]).entries.e2).toEqual(['statement_only', [], []]);
    });

    it('keeps a copy that agrees by neither pair of amounts', () => {
      const other = t('t2', { ...baht, date: '2026-12-12', amount: 348000, base_amount: 348000, duplicate_of: 't1' });
      expect(run(purchases, [adopted, other]).entries.e2[2]).toEqual(['t2']);
    });
  });

  it('finds the second coffee without an alert', () => {
    const entries = [e('e1'), e('e2', { transaction_date: '2026-12-12', posting_date: '2026-12-12' })];
    expect(run(entries, [row()]).entries).toEqual({ e1: ['matched', [], ['t1']], e2: ['statement_only', [], []] });
  });

  it('takes a linked row from every other entry', () => {
    expect(run([e('e1'), e('e2')], [row({ linked_entry: 'e2' })]).entries).toEqual({
      e1: ['statement_only', [], []], e2: ['prior_decision', ['linked'], ['t1']],
    });
  });

  it('keeps a rejected row that is linked to another entry', () => {
    expect(run([e('e1'), e('e2')], [row({ linked_entry: 'e2' })], { rejected: [['e1', 't1']] }).entries).toEqual({
      e1: ['prior_decision', ['pairing_rejected'], ['t1']], e2: ['prior_decision', ['linked'], ['t1']],
    });
  });
});

describe('returns prior decisions', () => {
  it.each<[string, Partial<RowFacts>, More]>([
    ['hidden', { hidden: true }, {}],
    ['marked_duplicate', { duplicate_of: 't9' }, {}],
    ['linked_elsewhere', { linked_entry: 'old' }, {}],
    ['pairing_rejected', {}, { rejected: [['e1', 't1']] }],
  ])('%s', (reason, change, more) => {
    expect(run([entry()], [row(change)], more)).toEqual(only('prior_decision', [reason], ['t1']));
  });

  it('says of a linked entry that its evidence changed and a correction waits', () => {
    const correction = {
      id: 'p1', date: '2026-12-10', amount: 12000, currency: 'THB', direction: 'out' as const, merchant_code: 'Starbucks', merchant: null,
      same_account: true,
    };
    const linked = row({ linked_entry: 'e1', evidence_changed: true, correction });
    expect(run([entry()], [linked])).toEqual(only('prior_decision', ['linked', 'evidence_changed', 'correction_pending'], ['t1']));
  });

  it('adds a possible double of a linked entry last', () => {
    const linked = row({ linked_entry: 'e1', evidence_changed: true, correction: proposal(), late: ['t2'] });
    expect(run([entry()], [linked]))
      .toEqual(only('prior_decision', ['linked', 'evidence_changed', 'correction_pending', 'possible_double'], ['t1']));
  });

  it('lists an alert outside the period that is late for a linked row, and no other', () => {
    const rows = [
      t('t1', { linked_entry: 'e1', origin: 'statement', late: ['t2'] }),
      t('t2', { date: '2027-01-06', late: ['t1'] }),
      t('t3', { date: '2027-01-06', late: ['t4'] }),
      t('t4', { date: '2027-01-06', origin: 'statement', linked_entry: 'other', late: ['t3'] }),
    ];
    expect(run([entry()], rows).left).toEqual([['t2', 'ledger_only', ['near_cutoff', 'possible_double']]]);
  });

  it('names a linked entry whatever its facts', () => {
    const linked = row({ amount: 99, date: '2026-11-01', linked_entry: 'e1' });
    expect(run([entry()], [linked])).toEqual(only('prior_decision', ['linked'], ['t1']));
  });

  it('keeps a rejected row of another card and day', () => {
    const far = row({ card: 'card-b', date: '2027-01-19', direction: 'in', amount: 1 });
    expect(run([entry()], [far], { rejected: [['e1', 't1']] })).toEqual(only('prior_decision', ['pairing_rejected'], ['t1']));
  });

  it('doubts a hidden row beside one two days off', () => {
    const found = run([entry()], [t('t1', { hidden: true }), t('t2', { date: '2026-12-12' })]);
    expect(found.entries.e1).toEqual(['ambiguous', ['hidden', 'date_differs', 'several_candidates'], ['t1', 't2']]);
  });

  it('matches beside a hidden row of the day', () => {
    const found = run([entry()], [t('t1', { hidden: true }), t('t2')]);
    expect(found).toEqual({ entries: { e1: ['matched', [], ['t2']] }, left: [['t1', 'prior_decision', ['hidden']]] });
  });
});

describe('doubts a pending correction', () => {
  it('takes the proposed amount', () => {
    const found = run([entry({ amount: 50000, billed: 50000 })],
      [row({ amount: 10000, merchant_code: null, correction: proposal({ amount: 50000, merchant_code: null }) })]);
    expect(found).toEqual(only('ambiguous', ['correction_pending'], ['t1']));
  });

  it.each<[string, Partial<RowFacts>]>([
    ['day', { date: '2026-11-01', correction: proposal() }],
    ['direction', { direction: 'in', correction: proposal() }],
    ['currency', { amount: 100, currency: 'USD', base_amount: 100, merchant_code: 'Amazon', correction: proposal() }],
  ])('takes a proposed %s', (_, change) => {
    expect(run([entry()], [row(change)]).entries.e1).toEqual(['ambiguous', ['correction_pending'], ['t1']]);
  });

  it('takes a proposal of another account identifier for a row of another card', () => {
    const other = row({ card: 'card-b', correction: proposal({ same_account: false }) });
    expect(run([entry()], [other]).entries.e1).toEqual(['ambiguous', ['correction_pending', 'card_unclear'], ['t1']]);
  });

  it('never makes a pair of the row', () => {
    expect(run([entry()], [row({ correction: proposal() })])).toEqual(only('ambiguous', ['correction_pending'], ['t1']));
  });
});

describe('lists the rest', () => {
  const rest = (rows: RowFacts[], more: More = {}) => run([entry({ amount: 1, billed: 1 })], rows, more).left;
  const unmatched = (change: Partial<RowFacts> = {}) => row({ date: '2026-12-20', merchant_code: 'Amazon', ...change });

  it.each<[string, Partial<RowFacts>, string, string[]]>([
    ['of the card', {}, 'ledger_only', []],
    ['unassigned', { account: null, card: null }, 'ledger_only', ['unassigned']],
    ['without a card', { card: null }, 'ledger_only', ['card_unclear']],
    ['a hold', { hold: true }, 'ledger_only', ['authorization_hold']],
    ['with a correction', { correction: proposal({ date: '2026-12-20', amount: 999 }) }, 'ledger_only', ['correction_pending']],
    ['of the last days', { date: '2026-12-31' }, 'ledger_only', ['near_cutoff']],
    ['hidden', { hidden: true }, 'prior_decision', ['hidden']],
    ['linked elsewhere', { linked_entry: 'old' }, 'prior_decision', ['linked_elsewhere']],
  ])('a transaction %s', (_, change, result, reasons) => {
    expect(rest([unmatched(change)])).toEqual([['t1', result, reasons]]);
  });

  it.each<[string, Partial<RowFacts>]>([
    ['before the period', { date: '2026-12-05' }],
    ['of a card the bill does not have', { card: 'card-b' }],
    ['of another account', { account: 'savings', card: null }],
  ])('leaves out a transaction %s', (_, change) => {
    expect(rest([unmatched(change)])).toEqual([]);
  });

  it('takes the days of the entries without a period', () => {
    const entries = [e('e1', { amount: 1 }), e('e2', { amount: 1, transaction_date: '2026-12-22' })];
    const found = run(entries, [t('t1', { date: '2026-12-20' }), t('t2', { date: '2026-12-23' })], { period: null });
    expect(found.left).toEqual([['t1', 'ledger_only', []]]);
  });

  it('takes a card without a section through a section for the account', () => {
    const other = unmatched({ card: 'card-b' });
    expect(rest([other], { sections: [{ card_id: 'card-a' }, { card_id: null }] })).toEqual([['t1', 'ledger_only', ['card_unclear']]]);
  });
});

describe('settles amounts', () => {
  it.each<[number | null, string, string[]]>([
    [11800, 'settlement_difference', ['settlement_differs']],
    [null, 'settlement_difference', ['not_valued']],
    [12000, 'matched', []],
  ])('with a base amount of %s', (base_amount, result, reasons) => {
    expect(run([entry()], [row({ base_amount })])).toEqual(only(result, reasons, ['t1']));
  });

  it.each<[number, string]>([[349500, 'matched'], [345000, 'settlement_difference']])(
    'compares a foreign purchase valued at %i with the billed amount', (base_amount, result) => {
      const printed = entry({ amount: 1000, currency: 'USD', billed: 349500 });
      expect(run([printed], [row({ amount: 1000, currency: 'USD', base_amount })]).entries.e1[0]).toBe(result);
    });

  it('says it also of a doubtful merchant', () => {
    expect(run([entry()], [row({ merchant_code: null, base_amount: null })]).entries.e1)
      .toEqual(['description_difference', ['merchant_missing', 'not_valued'], ['t1']]);
  });
});

/** A linear congruential generator: the same values in every run. */
const seeded = (seed: number) => {
  let state = seed;
  return (below: number): number => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
};

const shuffled = <T>(values: readonly T[], next: (below: number) => number): T[] => {
  const left = [...values];
  return values.map(() => left.splice(next(left.length), 1)[0]);
};

describe('gives the same result for a shuffled input', () => {
  const next = seeded(7);
  const names = ['Alpha Shop', 'Bravo Cafe', 'Delta Mart'];
  const day = () => addDays('2026-12-08', next(10));
  const amount = () => [1000, 1100, 5000][next(3)];
  const entries = Array.from({ length: 30 }, (_, index) => {
    const date = day();
    const value = amount();
    return e(`e${index}`, { transaction_date: date, posting_date: date, amount: value, billed: value, description: names[next(3)] });
  });
  const rows = Array.from({ length: 40 }, (_, index) => t(`t${index}`, {
    date: day(), amount: amount(), merchant_code: next(8) === 0 ? null : names[next(3)],
    ...(next(10) === 0 ? { account: null, card: null } : {}), ...(index % 13 === 0 ? { linked_entry: `e${index}` } : {}),
  }));
  const rejected: Array<[string, string]> = Array.from({ length: 6 }, () => [`e${next(30)}`, `t${next(40)}`]);
  const byId = (found: ReturnType<typeof match>) => ({
    entries: [...found.entries].sort((a, b) => a.entry_id.localeCompare(b.entry_id)), left: found.left,
  });

  it('over 20 shuffles', () => {
    const expected = byId(match(entries, rows, { rejected }));
    expect(new Set(expected.entries.map(({ result }) => result)).size).toBeGreaterThan(3);
    for (let round = 0; round < 20; round += 1) {
      expect(byId(match(shuffled(entries, next), shuffled(rows, next), { rejected }))).toEqual(expected);
    }
  });
});

describe('takes a transaction that another decision holds by its amount', () => {
  const held = (change: Partial<RowFacts> = {}): RowFacts => row({ amount: 348500, linked_entry: 'elsewhere', ...change });
  const small = (change: Partial<EntryFacts> = {}): EntryFacts => entry({ amount: 1000, billed: 1000, ...change });
  const hidden = (change: Partial<RowFacts> = {}): RowFacts =>
    row({ amount: 105000, hidden: true, origin: 'statement', ...change });

  it.each<[string, RowFacts[], EntryFacts, string]>([
    ['a linked purchase and a small adjustment', [held()], small(), 'statement_only'],
    ['a linked purchase in another currency with a base amount',
      [held({ currency: 'USD', amount: 10000, base_amount: 348500 })], small(), 'statement_only'],
    ['a linked purchase in another currency without a base amount',
      [held({ currency: 'USD', amount: 10000, base_amount: null })], small(), 'prior_decision'],
    ['the exact amount four days later', [held()], small({ amount: 348500, billed: 348500, transaction_date: '2026-12-14' }),
      'prior_decision'],
    ['an amount within a tenth', [held()], small({ amount: 340000, billed: 340000 }), 'prior_decision'],
    ['a duplicate of a linked purchase',
      [held(), row({ id: 't2', amount: 348500, duplicate_of: 't1' })], small(), 'statement_only'],
    ['a hidden addition with another amount', [hidden()], small({ amount: 100000, billed: 100000 }), 'statement_only'],
    ['a hidden addition with the same amount', [hidden()], small({ amount: 105000, billed: 105000 }), 'prior_decision'],
    ['a hidden addition on the account without a card', [hidden({ card: null })], small({ amount: 105000, billed: 105000 }),
      'statement_only'],
    ['a hidden addition that is linked elsewhere', [hidden({ linked_entry: 'elsewhere' })],
      small({ amount: 100000, billed: 100000 }), 'statement_only'],
    ['a hidden manual payment, as before', [hidden({ origin: 'manual' })], small({ amount: 100000, billed: 100000 }),
      'prior_decision'],
    ['a purchase that is not linked, as before', [row({ amount: 348500 })], small(), 'amount_difference'],
  ])('%s', (_name, rows, one, result) => {
    expect(run([one], rows).entries.e1[0]).toBe(result);
  });

  it('names the hidden payment that could be the entry', () => {
    expect(run([small({ amount: 105000, billed: 105000 })], [hidden()]).entries.e1[1]).toContain('hidden');
  });
});
