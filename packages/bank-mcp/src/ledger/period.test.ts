import { describe, expect, it } from 'vitest';
import { presetPeriod, type PeriodPreset } from './period';

describe('presetPeriod', () => {
  // Friday 2026-01-02, 23:30 in Bangkok.
  const FRIDAY = Date.parse('2026-01-02T16:30:00Z');

  it.each<[PeriodPreset, string, string]>([
    ['today', '2026-01-02', '2026-01-02'],
    ['yesterday', '2026-01-01', '2026-01-01'],
    ['this_week', '2025-12-27', '2026-01-02'],
    ['previous_week', '2025-12-20', '2025-12-26'],
    ['this_month', '2026-01-01', '2026-01-31'],
    ['previous_month', '2025-12-01', '2025-12-31'],
    ['this_year', '2026-01-01', '2026-12-31'],
    ['previous_year', '2025-01-01', '2025-12-31'],
  ])('%s', (preset, from, to) => {
    expect(presetPeriod(preset, 'Asia/Bangkok', FRIDAY)).toEqual({ from, to });
  });

  it('starts a new week on Saturday, in the given timezone', () => {
    const later = FRIDAY + 3_600_000;
    expect(presetPeriod('this_week', 'Asia/Bangkok', later)).toEqual({ from: '2026-01-03', to: '2026-01-09' });
    expect(presetPeriod('this_week', 'UTC', later)).toEqual({ from: '2025-12-27', to: '2026-01-02' });
  });

  it('ends February in a leap year', () => {
    expect(presetPeriod('previous_month', 'UTC', Date.parse('2028-03-31T00:00:00Z'))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});
