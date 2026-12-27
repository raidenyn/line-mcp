import { describe, expect, it } from 'vitest';

import { type Fit, type MerchantText, merchantFit, significantWords } from './merchant-words';

describe('significantWords', () => {
  it.each<[string, string[]]>([
    ['STARBUCKS SILOM BANGKOK', ['starbucks', 'silom']],
    ['The Payment 1234 TH', []],
    ['ＣＡＦＥ ＡＭＡＺＯＮ', ['cafe', 'amazon']],
    ['ร้านกาแฟ สีลม', ['ร้านกาแฟ', 'สีลม']],
    ['Cafe CAFE 12 cafe', ['cafe']],
  ])('%s', (text, words) => {
    expect(significantWords(text)).toEqual(words);
  });
});

const named = (text: string | null, merchant: number | null = null): MerchantText => ({ text, merchant });

const expectFit = (a: MerchantText, b: MerchantText, fit: Fit): void => {
  expect(merchantFit(a, b)).toBe(fit);
  expect(merchantFit(b, a)).toBe(fit);
};

describe('merchantFit', () => {
  it.each<[MerchantText, MerchantText, Fit]>([
    [named('STARBUCKS SILOM BANGKOK'), named('Starbucks Coffee'), 'same'],
    [named('GRAB*A-123'), named('GrabTaxi'), 'same'],
    [named('7 ELEVEN'), named('7-Eleven'), 'same'],
    [named('Alpha', 3), named('Omega', 3), 'same'],
    [named('Alpha', 3), named('Omega', 4), 'other'],
    [named('COFFEE SHOP SILOM'), named('ร้านกาแฟ สีลม'), 'other'],
    [named('TOPS BANGKOK'), named('BIG C BANGKOK'), 'other'],
    [named('ABC'), named('ABCDEF'), 'other'],
    [named(null), named('Omega'), 'unknown'],
    [named('   '), named('Omega'), 'unknown'],
    [named(null, 3), named('Omega', 3), 'unknown'],
    [named('***'), named('---'), 'unknown'],
  ])('%j and %j', expectFit);

  it('compares short names whole', () => {
    expectFit(named('7-11'), named('7 11'), 'same');
    expectFit(named('7-11'), named('7-12'), 'other');
    expectFit(named('7-11'), named('KFC'), 'other');
  });
});
