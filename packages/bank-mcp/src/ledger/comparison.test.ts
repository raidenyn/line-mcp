import { describe, expect, it } from 'vitest';
import { daysPassed, previousPeriod, sameSpan } from './comparison';

const days = (text: string): { from: string; to: string } => ({ from: text.split('..')[0], to: text.split('..')[1] });

describe('previousPeriod', () => {
  it.each([
    ['a day', '2026-03-01..2026-03-01', '2026-02-28..2026-02-28'],
    ['a week', '2026-05-30..2026-06-05', '2026-05-23..2026-05-29'],
    ['a month', '2026-03-01..2026-03-31', '2026-02-01..2026-02-28'],
    ['a February', '2028-02-01..2028-02-29', '2028-01-01..2028-01-31'],
    ['a January', '2026-01-01..2026-01-31', '2025-12-01..2025-12-31'],
    ['a quarter', '2026-01-01..2026-03-31', '2025-10-01..2025-12-31'],
    ['a year', '2025-01-01..2025-12-31', '2024-01-01..2024-12-31'],
    ['10 days', '2026-03-05..2026-03-14', '2026-02-23..2026-03-04'],
    // As long as a month, a quarter or a year, but none.
    ['31 other days', '2026-03-02..2026-04-01', '2026-01-30..2026-03-01'],
    ['two months', '2026-05-01..2026-06-30', '2026-03-01..2026-04-30'],
    ['three other months', '2026-02-01..2026-04-30', '2025-11-04..2026-01-31'],
    ['the last month', '9999-12-01..9999-12-31', '9999-11-01..9999-11-30'],
    ['the second month', '0000-02-01..0000-02-29', '0000-01-01..0000-01-31'],
  ])('compares %s: %s', (_name, period, expected) => {
    expect(previousPeriod(days(period))).toEqual(days(expected));
  });

  it('has none for an open end or before the first day of the calendar', () => {
    expect(previousPeriod({ from: null, to: '2026-06-30' })).toBeNull();
    expect(previousPeriod({ from: '2026-06-01', to: null })).toBeNull();
    expect(previousPeriod(days('0000-01-01..0000-01-31'))).toBeNull();
    expect(previousPeriod(days('0001-01-01..9999-12-31'))).toBeNull();
  });
});

describe('sameSpan', () => {
  const span = (period: string, today: string): unknown => sameSpan(days(period), previousPeriod(days(period)), today);

  it.each([
    ['2026-06-01..2026-06-30', '2026-06-01', '2026-05-01..2026-05-01'],
    ['2026-06-01..2026-06-30', '2026-06-10', '2026-05-01..2026-05-10'],
    ['2026-03-01..2026-03-31', '2026-03-31', '2026-02-01..2026-02-28'],
    ['2026-02-01..2026-02-28', '2026-02-28', '2026-01-01..2026-01-28'],
    ['2024-01-01..2024-12-31', '2024-12-31', '2023-01-01..2023-12-31'],
  ])('of %s on %s', (period, today, expected) => {
    expect(span(period, today)).toEqual(days(expected));
  });

  it('has none unless today is in a compared period', () => {
    expect(span('2026-06-01..2026-06-30', '2026-05-31')).toBeNull();
    expect(span('2026-06-01..2026-06-30', '2026-07-01')).toBeNull();
    expect(sameSpan({ from: '2026-06-01', to: null }, null, '2026-06-10')).toBeNull();
  });
});

describe('daysPassed', () => {
  it.each([
    ['2026-06-01', '2026-06-30', 10], ['2026-06-01', '2026-06-05', 5], ['2026-06-10', '2026-06-30', 1], ['2026-05-31', null, 11],
    ['2026-06-11', '2026-06-30', null], ['2026-06-11', null, null], [null, '2026-06-30', null], ['2026-06-08', '2026-06-07', null],
  ])('from %s to %s on 2026-06-10: %s', (from, to, expected) => {
    expect(daysPassed({ from, to }, '2026-06-10')).toBe(expected);
  });
});
