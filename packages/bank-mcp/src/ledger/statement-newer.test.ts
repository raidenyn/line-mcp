import { describe, expect, it } from 'vitest';

import { formatAmount } from './money';
import { compareVersions } from './statement-newer';
import type { StatementEntryRecord } from './statement-store';
import type { Statement, StatementEntry } from './statements';

interface Line extends StatementEntry {
  id: string;
}

interface Part {
  card: string | null;
  entries: Line[];
}

type Header = Partial<Omit<Statement, 'sections'>>;

const line = (id: string, billed: number, more: Partial<StatementEntry> = {}): Line => ({
  id, page: 1, transaction_date: '2026-12-10', transaction_time: null, posting_date: '2026-12-11', description: 'Coffee',
  direction: 'debit', billed_amount: billed, original_amount: null, original_currency: null, ...more,
});

const abroad = (id: string, billed: number, more: Partial<StatementEntry> = {}): Line =>
  line(id, billed, { original_amount: 10000, original_currency: 'USD', ...more });

const sumOf = (entries: readonly Line[]): number => Number(entries.reduce(
  (sum, entry) => (entry.informational ? sum
    : sum + (entry.direction === 'debit' ? 1n : -1n) * BigInt(entry.billed_amount)), 0n));

/** A version whose balances are the sums of its posted entries, unless a header or section says otherwise. */
function version(parts: Part[], header: Header = {}, balances: Array<Partial<Statement['sections'][number]>> = []) {
  const sections = parts.map(({ card, entries }, at) => ({
    card_id: card, opening_balance: 0, closing_balance: sumOf(entries), entries, ...balances[at],
  }));
  const statement: Statement = {
    account_id: 'a-1', statement_date: '2027-01-05', currency: 'THB', bank_reference: null,
    period_from: '2026-12-06', period_to: '2027-01-05', period_basis: 'statement', page_count: 1, pages: [1],
    opening_balance: 0, closing_balance: sumOf(parts.flatMap(({ entries }) => entries)), sections, ...header,
  };
  const entries: StatementEntryRecord[] = parts.flatMap(({ card, entries: lines }, section) => lines.map(({
    id, billed_amount, original_amount, ...rest
  }) => ({
    ...rest, entry_id: id, section, card_id: card, billed_amount: formatAmount(billed_amount, 2),
    original_amount: original_amount === null ? null : formatAmount(original_amount, 2),
  })));
  return { statement, entries };
}

const tea = (id = 'tea', more: Partial<StatementEntry> = {}): Line => line(id, 5000, { description: 'Tea', ...more });
const refund = (id: string, billed: number): Line =>
  abroad(id, billed, { description: 'Refund', direction: 'credit', original_amount: 2000 });

/** Two purchases on one card: 100.00 USD billed at 3,485.00, and a tea of 50.00. */
const base = () => version([{ card: 'c-1', entries: [abroad('buy', 348500), tea()] }]);
const next = (buy: Line, more: Line = tea('tea2'), header: Header = {}) =>
  version([{ card: 'c-1', entries: [{ ...buy, id: 'buy2' }, more] }], header);

const outcome = (active: ReturnType<typeof version>, staged: ReturnType<typeof version>) => {
  const found = compareVersions(active, staged);
  return { differences: found.differences, changed: [...found.changed].sort() };
};

describe('what may differ between two bills', () => {
  it('is the billed amount of a foreign purchase, with totals that follow', () => {
    expect(outcome(base(), next(abroad('buy', 349500)))).toEqual({ differences: [], changed: ['buy'] });
  });

  it('is the billed amount of a foreign credit, with totals that follow', () => {
    const active = version([{ card: 'c-1', entries: [refund('back', 69900)] }]);
    const staged = version([{ card: 'c-1', entries: [refund('back2', 69700)] }]);
    expect(outcome(active, staged)).toEqual({ differences: [], changed: ['back'] });
  });

  it('is the order and the pages', () => {
    const staged = version([{ card: 'c-1', entries: [tea('tea2', { page: 2 }), abroad('buy2', 348500)] }],
      { page_count: 2, pages: [1, 2] });
    expect(outcome(base(), staged)).toEqual({ differences: [], changed: [] });
    expect(compareVersions(base(), staged).correspondence).toEqual({
      partner: new Map([['buy', 'buy2'], ['tea', 'tea2']]), alike: new Set(), removed: [], added: [],
    });
  });

  it.each<[string, Line]>([
    ['another original amount', abroad('buy', 348500, { original_amount: 10100 })],
    ['another original currency', abroad('buy', 348500, { original_currency: 'EUR' })],
    ['another description', abroad('buy', 348500, { description: 'Other' })],
    ['another day', abroad('buy', 348500, { transaction_date: '2026-12-09' })],
    ['another posting day', abroad('buy', 348500, { posting_date: '2026-12-12' })],
    ['another time', abroad('buy', 348500, { transaction_time: '10:00' })],
    ['another direction', abroad('buy', 348500, { direction: 'credit' })],
    ['an entry that became informational', abroad('buy', 348500, { informational: true })],
  ])('is not %s', (_name, buy) => {
    expect(outcome(base(), next(buy)).differences).toContain('entries_changed');
  });

  it.each<[string, Line, Line]>([
    ['a baht entry billed anew', line('buy', 5000), line('buy2', 5100)],
    ['one with an original in baht billed anew', line('buy', 5000, { original_amount: 5000, original_currency: 'THB' }),
      line('buy2', 5100, { original_amount: 5000, original_currency: 'THB' })],
    ['an informational foreign entry billed anew', abroad('buy', 5000, { informational: true }),
      abroad('buy2', 5100, { informational: true })],
  ])('is not %s', (_name, before, after) => {
    const found = outcome(version([{ card: 'c-1', entries: [before] }]), version([{ card: 'c-1', entries: [after] }]));
    expect(found.differences).toContain('entries_changed');
  });

  it('is not an entry more or less, and names what has no partner', () => {
    const more = version([{ card: 'c-1', entries: [abroad('buy2', 348500), tea('tea2'), tea('x', { description: 'X' })] }]);
    expect(compareVersions(base(), more).differences).toEqual(['entries_changed']);
    expect(compareVersions(base(), more).correspondence).toMatchObject({ removed: [], added: ['x'] });
    const less = version([{ card: 'c-1', entries: [abroad('buy2', 348500)] }]);
    expect(compareVersions(base(), less).differences).toEqual(['entries_changed']);
    expect(compareVersions(base(), less).correspondence).toMatchObject({ removed: ['tea'], added: [] });
  });

  it('is not an entry under the other card', () => {
    const active = version([{ card: 'c-1', entries: [tea()] }, { card: 'c-2', entries: [abroad('buy', 348500)] }]);
    const staged = version([{ card: 'c-1', entries: [abroad('buy2', 348500)] }, { card: 'c-2', entries: [tea('tea2')] }]);
    expect(compareVersions(active, staged).differences).toContain('entries_changed');
  });

  it.each<[string, Header]>([
    ['the statement date', { statement_date: '2027-01-06' }], ['the reference', { bank_reference: 'R' }],
    ['the currency', { currency: 'EUR' }], ['the start of the period', { period_from: '2026-12-07' }],
    ['the end of the period', { period_to: '2027-01-04' }], ['the basis of the period', { period_basis: 'owner' }],
  ])('is not %s', (_name, header) => {
    expect(outcome(base(), next(abroad('buy', 348500), tea('tea2'), header)).differences).toContain('statement_changed');
  });

  it.each<[string, string | null]>([['a card more', 'c-2'], ['another card', 'c-3']])('is not %s', (name, card) => {
    const second = { card, entries: [] as Line[] };
    const first = { card: name === 'another card' ? 'c-9' : 'c-1', entries: [abroad('buy2', 348500), tea('tea2')] };
    const staged = version(name === 'another card' ? [first] : [first, second]);
    expect(compareVersions(base(), staged).differences).toContain('statement_changed');
  });

  const parts = (billed: number): Part[] => [{ card: 'c-1', entries: [abroad('buy2', billed), tea('tea2')] }];

  it.each<[string, ReturnType<typeof version>]>([
    ['opening and closing higher', version(parts(348500), { opening_balance: 500, closing_balance: 354000 })],
    ['opening and closing of a card higher', version(parts(348500), {}, [{ opening_balance: 500, closing_balance: 354000 }])],
    ['a closing balance that grew by more', version(parts(349500), { closing_balance: 354700 })],
    ['a closing balance of a card that grew by more', version(parts(349500), {}, [{ closing_balance: 354700 }])],
    ['an opening balance that only one version has', version(parts(348500), { opening_balance: null })],
    ['a closing balance that only one version has', version(parts(348500), {}, [{ closing_balance: null }])],
  ])('is not %s', (_name, staged) => {
    expect(compareVersions(base(), staged).differences).toEqual(['totals_changed']);
  });

  it('adds large amounts exactly', () => {
    const big = Number.MAX_SAFE_INTEGER;
    const entries = (billed: number, of: string): Line[] =>
      [line(`a${of}`, big), abroad(`b${of}`, billed), line(`c${of}`, big, { direction: 'credit', description: 'Back' })];
    const active = version([{ card: 'c-1', entries: entries(2, '') }]);
    const staged = version([{ card: 'c-1', entries: entries(5, '2') }]);
    expect(outcome(active, staged)).toEqual({ differences: [], changed: ['b'] });
  });

  it('names all differences in the order of their type', () => {
    const staged = version([{ card: 'c-1', entries: [abroad('buy2', 348500)] }],
      { bank_reference: 'R', opening_balance: 1 });
    expect(compareVersions(base(), staged).differences)
      .toEqual(['statement_changed', 'entries_changed', 'totals_changed']);
  });
});

describe('entries that say the same but for the billed amount', () => {
  const many = (prefix: string, ...billed: number[]) =>
    version([{ card: 'c-1', entries: billed.map((amount, at) => abroad(`${prefix}${at}`, amount)) }]);
  const found = (before: number[], after: number[]) => {
    const result = compareVersions(many('a', ...before), many('b', ...after));
    return {
      differences: result.differences, changed: [...result.changed].sort(),
      partner: [...result.correspondence.partner].sort(),
    };
  };

  it.each<[string, number[], number[], string[], string[], Array<[string, string]>]>([
    ['cannot be told apart at two new amounts', [34000, 34000], [34100, 34200], ['entries_alike'], ['a0', 'a1'], []],
    ['are all changed at one new amount', [34000, 34000], [34100, 34100], [], ['a0', 'a1'], [['a0', 'b0'], ['a1', 'b1']]],
    ['are unchanged in another order', [34000, 34100], [34100, 34000], [], [], [['a0', 'b1'], ['a1', 'b0']]],
    ['cannot say which one rose', [170, 170, 175], [170, 175, 175], ['entries_alike'], ['a0', 'a1', 'a2'], []],
    ['change only the one that differs', [34000, 34100], [34100, 34100], [], ['a0'], [['a0', 'b0'], ['a1', 'b1']]],
    ['of another number are another statement', [34000, 34000], [34000, 34000, 34000], ['entries_changed'], [], []],
  ])('%s', (_name, before, after, differences, changed, partner) => {
    expect(found(before, after)).toEqual({ differences, changed, partner });
  });
});
