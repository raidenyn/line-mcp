import { describe, expect, it } from 'vitest';
import { instantAt } from './dates';
import type { CorrectionInput } from './adjustments';
import type { Correction, DecidedRow, Override } from './overrides';
import { type CorrectionContext, plannedCorrection, refuseCorrection } from './payment-correction';

const ZONE = 'Asia/Bangkok';
const at = (day: string, time: string): number => instantAt(ZONE, day, time);
const RATES: Record<string, number> = { '2026-12-10': 33.835, '2026-12-09': 34 };
const context: CorrectionContext = {
  timezone: ZONE, lastDay: '2027-01-11', base: 'THB', storedRate: (date) => RATES[date] ?? null,
};

const NO_OVERRIDE: Override = { purchase_date: null, purchase_at: null, direct_account: null, evidence: null, settlement: null };

interface Given {
  own?: [number, string]; day?: string; at?: number | null; corrected?: Correction | null; purchase?: string;
  more?: Partial<DecidedRow>;
}

/** A row as `readDecided` gives it: own values, a correction over them and a purchase date over both. */
function row({ own = [12000, 'THB'], day = '2026-12-10', at: occurred = at('2026-12-10', '14:32:27'), corrected = null, purchase, more }: Given = {}): DecidedRow {
  const [amount, currency] = own;
  const facts = { amount, currency, direction: 'out' as const, date: day, occurred_at: occurred };
  const money = corrected?.money;
  const shownDay = purchase ? { date: purchase, occurred_at: null } : corrected?.day ?? { date: day, occurred_at: occurred };
  const value = money ? { base_amount: money.base_amount, fx_rate: money.fx_rate } : { base_amount: amount, fx_rate: null };
  return {
    id: 't', source: 1, origin: 'line', revision: 3, hidden: false, duplicate_of: null, correction: false, evidence_changed: false,
    message: { identifier: null, record: null }, own: facts, corrected, account: null, card: null, value,
    own_value: { base_amount: amount, fx_rate: null }, link: null,
    shown: { ...shownDay, amount: money?.amount ?? amount, currency: money?.currency ?? currency },
    override: { ...NO_OVERRIDE, purchase_date: purchase ?? null },
    ...more,
  };
}

const input = (more: Partial<CorrectionInput>): CorrectionInput => ({ amount: null, currency: null, date: null, time: null, ...more });
const plan = (given: Given, more: Partial<CorrectionInput>) => plannedCorrection(row(given), input(more), context, 'f');
const planned = (given: Given, more: Partial<CorrectionInput>) => {
  const found = plan(given, more);
  if (found === 'no_change') throw new Error('no_change');
  return found;
};

const money = (amount: number, currency = 'USD', more: Partial<NonNullable<Correction['money']>> = {}): Correction['money'] =>
  ({ amount, currency, value_date: '2026-12-10', base_amount: 33835, fx_rate: 33.835, ...more });
const usd = money(1000)!;
const unvalued = money(1000, 'USD', { base_amount: null, fx_rate: null })!;

describe('the money of a correction', () => {
  it('is its own base amount in the base currency', () => {
    expect(planned({}, { amount: '125.00' }).corrected).toEqual({
      money: { amount: 12500, currency: 'THB', value_date: '2026-12-10', base_amount: 12500, fx_rate: null }, day: null,
    });
  });

  it('is converted at the stored rate of the shown day', () => {
    expect(planned({}, { amount: '10.00', currency: 'USD' }).corrected!.money).toEqual(usd && { ...usd, base_amount: 33835 });
  });

  it('takes the rate of the new day when the day is named too', () => {
    expect(planned({}, { amount: '10.00', currency: 'USD', date: '2026-12-09' }).corrected!.money)
      .toEqual(money(1000, 'USD', { value_date: '2026-12-09', base_amount: 34000, fx_rate: 34 }));
  });

  it('stays through another day', () => {
    expect(planned({ corrected: { money: usd, day: null } }, { date: '2026-12-09' }).corrected!.money).toEqual(usd);
  });

  it.each<[string, Partial<CorrectionInput>]>([
    ['the day only', { date: '2026-12-09' }],
    ['the amount named again', { amount: '10.00', currency: 'USD', date: '2026-12-09' }],
  ])('without a value is valued by the new day, with %s', (_name, more) => {
    expect(planned({ corrected: { money: unvalued, day: null } }, more).corrected!.money)
      .toEqual(money(1000, 'USD', { value_date: '2026-12-09', base_amount: 34000, fx_rate: 34 }));
  });

  it('takes the rate of a named day that only a purchase day showed already', () => {
    const given = { corrected: { money: unvalued, day: null }, purchase: '2026-12-09' };
    expect(planned(given, { date: '2026-12-09' }).corrected!.money)
      .toEqual(money(1000, 'USD', { value_date: '2026-12-09', base_amount: 34000, fx_rate: 34 }));
  });

  it('goes away with the own amount and currency', () => {
    const corrected = { money: money(12500, 'THB', { base_amount: 12500, fx_rate: null }), day: null };
    expect(planned({ corrected }, { amount: '120.00' }).corrected).toBeNull();
  });

  it('keeps the shown currency without one', () => {
    const corrected = { money: money(35000, 'THB', { base_amount: 35000, fx_rate: null }), day: null };
    expect(planned({ own: [1000, 'USD'], corrected }, { amount: '360' }).corrected!.money)
      .toMatchObject({ amount: 36000, currency: 'THB' });
  });

  it('refuses more digits than its currency has', () => {
    expect(() => plan({ own: [1000, 'JPY'] }, { amount: '10.5' }))
      .toThrow(expect.objectContaining({ code: 'invalid_argument', details: { field: 'f.amount' } }));
  });
});

describe('the day of a correction', () => {
  const day = '2026-12-10';

  it('changes nothing with the minute of the own instant', () => {
    expect(plan({}, { date: day, time: '14:32' })).toBe('no_change');
  });

  it('takes named seconds', () => {
    expect(planned({}, { date: day, time: '14:32:00' }).corrected!.day).toEqual({ date: day, occurred_at: at(day, '14:32:00') });
  });

  it('is nothing on the own day without a time', () => {
    const corrected = { money: null, day: { date: '2026-12-09', occurred_at: null } };
    expect(planned({ corrected }, { date: day }).corrected).toBeNull();
  });

  it('is a day without an instant', () => {
    expect(planned({}, { date: '2026-12-09' }).corrected).toEqual({ money: null, day: { date: '2026-12-09', occurred_at: null } });
  });

  it('takes a purchase date over it away, also on its own day', () => {
    const found = planned({ purchase: '2026-12-08' }, { date: day });
    expect(found).toEqual({ corrected: null, override: NO_OVERRIDE });
  });

  it('changes nothing with the corrected values', () => {
    const corrected = { money: usd, day: { date: '2026-12-09', occurred_at: at('2026-12-09', '18:05:00') } };
    expect(plan({ corrected }, { amount: '10', currency: 'USD', date: '2026-12-09', time: '18:05' })).toBe('no_change');
  });

  it.each(['1999-12-31', '2027-01-12'])('refuses %s', (date) => {
    expect(() => plan({}, { date }))
      .toThrow(expect.objectContaining({ code: 'invalid_argument', details: { field: 'f.date' } }));
  });
});

describe('a refused correction', () => {
  const link = { link_id: 'l', revision: 1, entry_id: 'e', statement_id: 's', settlement_reversed: false };
  const all: Partial<DecidedRow> = {
    link, hidden: true, duplicate_of: 'd', correction: true,
    override: { ...NO_OVERRIDE, settlement: { amount: 1, entry: 'e', adopted: null } },
  };

  it('names the first reason of design 4', () => {
    let more: Partial<DecidedRow> = all;
    let pair: string | undefined = 'o';
    const refused = (expected = 3) => refuseCorrection(row({ more }), expected, () => pair);
    expect(refused(1)).toEqual(['stale', { current_revision: 3 }]);
    expect(refused()).toEqual(['linked', { link_id: 'l', statement_id: 's' }]);
    more = { ...more, link: null };
    expect(refused()).toEqual(['hidden', {}]);
    more = { ...more, hidden: false };
    expect(refused()).toEqual(['marked_duplicate', { duplicate_of: 'd' }]);
    more = { ...more, duplicate_of: null };
    expect(refused()).toEqual(['correction_pending', {}]);
    more = { ...more, correction: false };
    expect(refused()).toEqual(['settled', {}]);
    more = { ...more, override: NO_OVERRIDE };
    expect(refused()).toEqual(['paired', { refund_pair: 'o' }]);
    pair = undefined;
    expect(refused()).toBeUndefined();
  });
});
