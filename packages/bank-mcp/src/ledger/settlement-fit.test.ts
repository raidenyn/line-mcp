import { describe, expect, it } from 'vitest';
import { adoptionFit, type AdoptionFit, settlementFit, type SettlementFit, showsOriginal } from './settlement-fit';
import type { EntryFacts } from './statement-match';

type Money = [number, string];

/** An entry billed in baht, with its printed original when it has one. */
const entry = (original: Money | null, billed: number, direction: 'in' | 'out' = 'out'): EntryFacts => ({
  direction, billed, amount: original?.[0] ?? billed, currency: original?.[1] ?? 'THB', original_printed: original !== null,
} as EntryFacts);

const fits = (asks: 'original_in_base' | 'original_missing' | null = null): SettlementFit => ({ fits: true, asks });
const misses = (because: 'direction_differs' | 'currency_differs' | 'amount_differs'): SettlementFit => ({ fits: false, because });

describe('settlementFit', () => {
  it.each<[string, EntryFacts, Money, SettlementFit]>([
    ['the printed dollars', entry([10000, 'USD'], 349500), [10000, 'USD'], fits()],
    ['the printed yen', entry([700, 'JPY'], 16000), [700, 'JPY'], fits()],
    ['another amount of dollars', entry([10000, 'USD'], 349500), [10100, 'USD'], misses('amount_differs')],
    ['another foreign currency', entry([9000, 'EUR'], 349500), [10000, 'USD'], misses('currency_differs')],
    ['baht against printed dollars', entry([10000, 'USD'], 349500), [348000, 'THB'], misses('currency_differs')],
    ['an original in baht', entry([100000, 'THB'], 101000), [100000, 'THB'], fits('original_in_base')],
    ['the billed baht with an original in baht', entry([100000, 'THB'], 101000), [101000, 'THB'], misses('amount_differs')],
    ['dollars with an original in baht', entry([100000, 'THB'], 101000), [10000, 'USD'], fits('original_in_base')],
    ['dollars without a printed original', entry(null, 349500), [10000, 'USD'], fits('original_missing')],
    ['the billed baht without an original', entry(null, 349500), [349500, 'THB'], fits('original_missing')],
    ['other baht without an original', entry(null, 349500), [348000, 'THB'], misses('amount_differs')],
  ])('of %s', (_, printed, [amount, currency], result) => {
    expect(settlementFit(printed, { amount, currency, direction: 'out' }, 'THB')).toEqual(result);
  });

  it('says first that the direction differs', () => {
    expect(settlementFit(entry([10000, 'USD'], 349500), { amount: 10100, currency: 'EUR', direction: 'in' }, 'THB'))
      .toEqual(misses('direction_differs'));
  });
});

describe('adoptionFit', () => {
  const no = (because: Extract<AdoptionFit, { fits: false }>['because']): AdoptionFit => ({ fits: false, because });
  const dollars = entry([10000, 'USD'], 349500);
  it.each<[string, EntryFacts, string, 'line' | 'manual' | 'statement', 'in' | 'out', AdoptionFit]>([
    ['a baht alert', dollars, 'THB', 'line', 'out', { fits: true }],
    ['a baht payment as entered', dollars, 'THB', 'manual', 'out', { fits: true }],
    ['a credit', entry([10000, 'USD'], 349500, 'in'), 'THB', 'line', 'in', { fits: true }],
    ['the other direction, also of an added row', dollars, 'THB', 'statement', 'in', no('direction_differs')],
    ['an added row, also in another currency', dollars, 'EUR', 'statement', 'out', no('added_from_statement')],
    ['a foreign payment, also without an original', entry(null, 349500), 'EUR', 'line', 'out', no('payment_foreign')],
    ['no printed original', entry(null, 349500), 'THB', 'line', 'out', no('original_not_foreign')],
    ['an original in baht', entry([100000, 'THB'], 101000), 'THB', 'line', 'out', no('original_not_foreign')],
  ])('of %s', (_, printed, own_currency, origin, direction, result) => {
    expect(adoptionFit(printed, { direction, origin, own_currency, corrected_amount: false }, 'THB')).toEqual(result);
  });

  it.each<[string, 'line' | 'statement', AdoptionFit]>([
    ['a corrected baht payment', 'line', no('corrected_amount')],
    ['an added one that is corrected too', 'statement', no('added_from_statement')],
  ])('of %s', (_, origin, result) => {
    expect(adoptionFit(dollars, { direction: 'out', origin, own_currency: 'THB', corrected_amount: true }, 'THB')).toEqual(result);
  });
});

describe('showsOriginal', () => {
  it.each<[string, EntryFacts, Money, boolean]>([
    ['the same amount and currency', entry([10000, 'USD'], 349500), [10000, 'USD'], true],
    ['another amount', entry([10000, 'USD'], 349500), [10100, 'USD'], false],
    ['another currency', entry([10000, 'USD'], 349500), [10000, 'EUR'], false],
    ['no printed original, also at the billed amount', entry(null, 349500), [349500, 'THB'], false],
  ])('of %s', (_, printed, [amount, currency], result) => {
    expect(showsOriginal(printed, { amount, currency })).toBe(result);
  });
});
