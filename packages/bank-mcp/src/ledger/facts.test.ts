import { describe, expect, it } from 'vitest';
import type { TemplateMatch } from '../transaction-parser';
import { readFacts } from './facts';

function match(captures: Record<string, string> = {}): TemplateMatch {
  return {
    template: { pattern: 'x', amount_sign: 'debit' },
    captures: { original_amount: '10', original_currency: 'USD', ...captures },
  };
}

const read = (captures?: Record<string, string>) =>
  readFacts(match(captures), { บาท: 'THB' }, Date.parse('2026-06-01T03:00:00Z'), 'Asia/Bangkok');

describe('readFacts: reversal', () => {
  // A template file edited by hand may hold anything; only `true` is the hint.
  it.each([[true, true], [false, false], [undefined, false], ['yes', false]])('reads the hint %j as %j', (reversal, expected) => {
    const { template, captures } = match();
    const hinted = { template: { ...template, reversal: reversal as boolean | undefined }, captures };
    expect(readFacts(hinted, {}, 0, 'Asia/Bangkok')?.reversal).toBe(expected);
  });
});

describe('readFacts: original currency', () => {
  // A currency breakdown selects its rows with the stored text, which the filter trims.
  it('trims the code that an alias names', () => {
    const facts = readFacts(match({ original_currency: 'Baht' }), { Baht: ' thb ' }, 0, 'Asia/Bangkok')?.facts;
    expect(facts?.currency).toBe('THB');
  });

  it('reads nothing when the message names no currency', () => {
    expect(read({ original_currency: '  ' })).toBeNull();
  });
});

describe('readFacts: account figures', () => {
  it('reads the amount, currency and balance of the account', () => {
    expect(read({ amount: '352.00', currency: 'บาท', balance: '10,000.00' })?.account)
      .toEqual({ amount: 35200, currency: 'THB', balance: '10000.00' });
  });

  it('keeps the amount without its sign and writes the currency in upper case', () => {
    expect(read({ amount: '-352', currency: 'thb' })?.account).toEqual({ amount: 35200, currency: 'THB', balance: null });
  });

  it.each([
    [{ amount: '352' }, { amount: null, currency: null, balance: null }],
    [{ currency: ' THB ' }, { amount: null, currency: 'THB', balance: null }],
    [{ currency: '  ', amount: '1' }, { amount: null, currency: null, balance: null }],
    [{ currency: 'THB', amount: 'N/A', balance: 'n/a' }, { amount: null, currency: 'THB', balance: null }],
  ])('reads %j', (captures, account) => {
    expect(read(captures)?.account).toEqual(account);
  });

  it('leaves the facts as they are without the three captures', () => {
    expect(read({ amount: '352', currency: 'THB', balance: '1' })?.facts).toEqual(read()?.facts);
  });
});
