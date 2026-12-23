import { describe, expect, it } from 'vitest';
import { balanceDisagrees, needsRate, valueOf, type AccountEntry, type Valuation } from './valuation';

const account = (amount: number | null, currency: string | null) => ({ amount, currency, balance: null });

describe('valueOf', () => {
  it.each([
    ['the own amount in the base currency', { amount: 10_000, currency: 'THB' }, null, 5, { base_amount: 10_000, fx_rate: null }],
    ['the stated amount', { amount: 1000, currency: 'USD' }, account(35_200, 'THB'), 33.835, { base_amount: 35_200, fx_rate: null }],
    ['a stated amount in another currency', { amount: 1000, currency: 'USD' }, account(900, 'EUR'), 33.835, { base_amount: 33_835, fx_rate: 33.835 }],
    ['no rate', { amount: 1000, currency: 'USD' }, null, null, { base_amount: null, fx_rate: null }],
    ['a result above the safe limit', { amount: Number.MAX_SAFE_INTEGER, currency: 'USD' }, null, 2, { base_amount: null, fx_rate: null }],
  ])('takes %s', (_name, facts, figures, rate, value) => {
    expect(valueOf(facts, figures, 'THB', rate)).toEqual(value);
  });
});

describe('needsRate', () => {
  it.each([
    ['THB', null, false], ['USD', null, true], ['USD', account(1, 'THB'), false],
    ['USD', account(null, 'THB'), true], ['USD', account(1, 'EUR'), true],
  ])('%s with %j', (currency, figures, needed) => {
    expect(needsRate({ currency }, figures, 'THB')).toBe(needed);
  });
});

/** A stored transaction of the account, a THB purchase unless said otherwise. */
function e(at: number, amount: number, balance: string | null, extra: Partial<AccountEntry> = {}): AccountEntry {
  return { at, date: '2026-06-01', amount, currency: 'THB', balance, balance_currency: null, ...extra };
}

describe('balanceDisagrees', () => {
  // The step 100.00 of the newer one proves that the balance is in THB.
  const earlier = [e(2, 10_000, '10000.00'), e(1, 5_000, '10100.00')];
  const entry = e(3, 1000, '9000.00', { currency: 'USD' });
  const value: Valuation = { base_amount: 33_835, fx_rate: 33.835 };
  const check = (
    changes: Partial<AccountEntry> = {}, before: AccountEntry[] = earlier, valued: Valuation = value,
  ): boolean => balanceDisagrees({ ...entry, ...changes }, valued, before, 'THB');

  it('flags a wide disagreement', () => expect(check()).toBe(true));

  it.each([
    ['a small one', '9650.00'],
    ['an outstanding debt that rises', '10338.35'],
    ['a step of 15% at most', '9610.90'],
  ])('does not flag %s', (_name, balance) => expect(check({ balance })).toBe(false));

  it('flags just above 15%', () => expect(check({ balance: '9610.89' })).toBe(true));

  it.each([
    ['without a rate', check({}, earlier, { base_amount: 33_835, fx_rate: null })],
    ['with a base amount of zero', check({}, earlier, { base_amount: 0, fx_rate: 33.835 })],
    ['without a balance', check({ balance: null })],
    ['when the one before has no balance', check({}, [e(2, 10_000, null), earlier[1]])],
    ['without an earlier one', check({}, [])],
    ['at the same time as the one before', check({ at: 2 })],
    ['before the one before', check({ at: 1.5 })],
    ['on an earlier date', check({ date: '2026-05-31' })],
    ['without proof of the balance currency', check({}, [earlier[0], e(1, 5_000, '10200.00')])],
    ['when another one names another currency', check({}, [earlier[0], e(1, 10_000, '10100.00', { balance_currency: 'USD' })])],
    ['when only a zero amount equals its step', check({}, [e(2, 0, '10000.00'), e(1, 5_000, '10000.00')])],
    ['for an account in another currency', check(
      { balance: '990.00' }, [e(2, 1000, '1000.00', { currency: 'USD' }), e(1, 1000, '1010.00', { currency: 'USD' })])],
  ])('makes no check %s', (_name, result) => expect(result).toBe(false));

  it('accepts the currency a message names as proof', () => {
    const unproven = [earlier[0], e(1, 5_000, '10200.00')];
    expect(check({ balance_currency: 'THB' }, unproven)).toBe(true);
    expect(check({}, [earlier[0], { ...unproven[1], balance_currency: 'THB' }])).toBe(true);
  });
});
