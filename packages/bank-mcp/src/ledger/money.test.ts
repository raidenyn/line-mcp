import { describe, expect, it } from 'vitest';
import { amountBound, formatAmount, minorDigits, parseAmount } from './money';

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
