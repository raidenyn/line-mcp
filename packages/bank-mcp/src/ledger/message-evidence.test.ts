import { describe, expect, it } from 'vitest';

import { isHold, statesAmount } from './message-evidence';

describe('isHold', () => {
  it.each(['Authorization hold THB 1', 'authorisation HOLD', 'Pre-authorized 500', 'Hold placed', 'กันวงเงิน 500 บาท'])(
    'is one: %s', (text) => {
      expect(isHold(text)).toBe(true);
    });

  it.each(['authorized 500 at Cafe', 'authorization code 123', 'household 20', 'Holder'])('is none: %s', (text) => {
    expect(isHold(text)).toBe(false);
  });
});

describe('statesAmount reads amounts of any script and currency', () => {
  it.each([
    '120.00', '฿120', '120 บาท', '๑๒๐.๐๐', '120,00', 'ใช้จ่าย 10/12 14:30 120.00 บาท', 'card 1111 120.00', '120.00 1,500.00',
  ])('finds 120.00 in %s', (text) => {
    expect(statesAmount(text, 12000, 2)).toBe(true);
  });

  it.each(['1120.00', '120.005', '120.50', '12000', 'no number'])('finds no 120.00 in %s', (text) => {
    expect(statesAmount(text, 12000, 2)).toBe(false);
  });

  it.each(['1,234,567.00', '1.234.567,00', '1 234 567'])('finds 1234567.00 in %s', (text) => {
    expect(statesAmount(text, 123456700, 2)).toBe(true);
  });

  it('follows the decimal places of the currency', () => {
    expect(statesAmount('จ่าย 1,500 เยน', 1500, 0)).toBe(true);
    expect(statesAmount('1.500', 1500, 3)).toBe(true);
  });

  it.each(['ใช้จ่าย 1,200.00 JPY', 'JPY 1200.00', '1.200,00 JPY'])(
    'reads an amount without decimals that is printed with zeros: %s', (text) => {
      expect(statesAmount(text, 1200, 0)).toBe(true);
    });

  it('keeps a group of three zeros as thousands, and refuses other surplus digits', () => {
    expect(statesAmount('1,000', 1, 0)).toBe(false);
    expect(statesAmount('1,200.50 JPY', 1200, 0)).toBe(false);
  });
});
