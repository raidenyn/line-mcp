import { describe, expect, it } from 'vitest';
import { amountBound, convertAmount, exactMinor, formatAmount, minorDigits, parseAmount, perDay, rateText, readDecimal } from './money';

describe('parseAmount', () => {
  it.each([
    // zero, two, three and four minor digits
    ['1,234', 'JPY', 1234, null],
    ['1,234.50', 'THB', 123450, null],
    ['1.234', 'KWD', 1234, null],
    ['1.2345', 'CLF', 12345, null],
    // half up, exactly where floating point fails
    ['1.005', 'THB', 101, null],
    ['1.004', 'THB', 100, null],
    ['0.5', 'JPY', 1, null],
    ['0.999', 'THB', 100, null],
    // signs and spacing
    ['-125.50', 'THB', 12550, '-'],
    ['−100', 'THB', 10000, '-'],
    ['+50', 'THB', 5000, '+'],
    ['1 234.50', 'THB', 123450, null],
    ['.5', 'THB', 50, null],
    ['100฿', 'THB', 10000, null],
    // Intl reports no minor digits for these; ISO 4217 has two
    ['1.25', 'HUF', 125, null],
    ['1.25', 'IDR', 125, null],
    ['1.25', 'constructor', 125, null],
  ])('reads %s %s as %i', (captured, currency, amount, sign) => {
    expect(parseAmount(captured, minorDigits(currency))).toEqual({ amount, sign });
  });

  it.each(['N/A', '', '-', '99999999999999999.00'])('refuses %j', (captured) => {
    expect(parseAmount(captured, 2)).toBeNull();
  });
});

describe('formatAmount', () => {
  it.each([
    [1234, 'JPY', '1234'],
    [123450, 'THB', '1234.50'],
    [5, 'THB', '0.05'],
    [0, 'THB', '0.00'],
    [1234, 'KWD', '1.234'],
    [12345, 'CLF', '1.2345'],
    [123450n, 'THB', '1234.50'],
    [-5, 'THB', '-0.05'],
    [-123450n, 'THB', '-1234.50'],
    [-7n, 'JPY', '-7'],
  ])('writes %i %s as %s', (amount, currency, text) => {
    expect(formatAmount(amount, minorDigits(currency))).toBe(text);
  });
});

describe('amountBound', () => {
  it.each([
    ['100', 2, 10000n, 10000n],
    ['99.505', 2, 9951n, 9950n],
    ['99.500', 2, 9950n, 9950n],
    ['0.5', 0, 1n, 0n],
    ['99999999999999.9999', 4, 999999999999999999n, 999999999999999999n],
  ])('reads %s with %i digits', (decimal, digits, min, max) => {
    expect([amountBound(decimal, digits, 'min'), amountBound(decimal, digits, 'max')]).toEqual([min, max]);
  });
});

describe('convertAmount', () => {
  it.each([
    [1000, 2, 33.835, 2, 33835],
    [1000, 0, 0.21164, 2, 21164],
    [100, 2, 1.005, 2, 101],
    [1234, 3, 110.5, 2, 13636],
    [100, 2, 1e-7, 2, 0],
    [10_000_000_000, 2, 1e-7, 2, 1000],
    [0, 2, 33.8, 2, 0],
    [Number.MAX_SAFE_INTEGER, 2, 2, 2, null],
  ])('converts %i with %i digits at %f into %i digits', (amount, from, rate, to, result) => {
    expect(convertAmount(amount, from, rate, to)).toBe(result);
  });
});

describe('rateText', () => {
  it.each([
    [33.835, '33.835'], [34, '34'], [1e-7, '0.0000001'], [1.25e-7, '0.000000125'], [1e21, '1000000000000000000000'],
  ])('writes %f as %s', (rate, text) => {
    expect(rateText(rate)).toBe(text);
  });
});

describe('readDecimal', () => {
  it.each([
    ['1,234.50', '1234.50'], [' −20 ', '-20'], ['.5', '0.5'], ['+7.', '7'], ['N/A', null], ['', null],
  ])('reads %j as %j', (captured, text) => {
    expect(readDecimal(captured)).toBe(text);
  });
});

describe('perDay', () => {
  it.each([
    [10n, 4, 3n], [-10n, 4, -3n], [9n, 4, 2n], [-9n, 4, -2n], [0n, 7, 0n], [5n, 1, 5n], [2n ** 70n + 1n, 2, 2n ** 69n + 1n],
  ])('%s over %s days is %s, a half away from zero', (amount, days, expected) => {
    expect(perDay(amount, days)).toBe(expected);
  });
});

describe('exactMinor', () => {
  it.each<[string, bigint | null]>([
    ['12', 1200n], ['12.3', 1230n], ['12.34', 1234n], ['12.345', null], ['.5', null], ['1.', null], ['-1', null], ['', null],
    ['90071992547409.92', 9007199254740992n],
  ])('reads %s exactly', (text, minor) => {
    expect(exactMinor(text, 2)).toBe(minor);
  });
});
