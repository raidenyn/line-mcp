import { describe, expect, it } from 'vitest';
import { bucketsBetween } from './buckets';
import type { TimeBucket } from './figures';

const between = (unit: TimeBucket, from: string, to: string, most = 100): string[] => (
  bucketsBetween(unit, from, to, most).map(({ days }) => `${days!.from}..${days!.to}`)
);

describe('bucketsBetween', () => {
  it.each<[TimeBucket, string, string, string[]]>([
    ['day', '2028-02-28', '2028-03-01', ['2028-02-28..2028-02-28', '2028-02-29..2028-02-29', '2028-03-01..2028-03-01']],
    // 2026-06-05 is a Friday
    ['week', '2026-06-05', '2026-06-13', ['2026-06-05..2026-06-05', '2026-06-06..2026-06-12', '2026-06-13..2026-06-13']],
    ['month', '2028-01-31', '2028-03-01', ['2028-01-31..2028-01-31', '2028-02-01..2028-02-29', '2028-03-01..2028-03-01']],
    ['quarter', '2025-11-15', '2026-04-01', ['2025-11-15..2025-12-31', '2026-01-01..2026-03-31', '2026-04-01..2026-04-01']],
    ['year', '2024-12-31', '2026-01-01', ['2024-12-31..2024-12-31', '2025-01-01..2025-12-31', '2026-01-01..2026-01-01']],
    // the years 0 to 99 are years of their own, and the last year ends the calendar
    ['year', '0098-05-01', '0100-01-01', ['0098-05-01..0098-12-31', '0099-01-01..0099-12-31', '0100-01-01..0100-01-01']],
    ['month', '9999-12-01', '9999-12-31', ['9999-12-01..9999-12-31']],
    ['week', '2026-06-08', '2026-06-08', ['2026-06-08..2026-06-08']],
    ['day', '2026-06-08', '2026-06-07', []],
  ])('%s from %s to %s', (unit, from, to, expected) => {
    expect(between(unit, from, to)).toEqual(expected);
  });

  it('stops at the most buckets asked for', () => {
    expect(between('day', '0001-01-01', '9999-12-31', 2)).toEqual(['0001-01-01..0001-01-01', '0001-01-02..0001-01-02']);
  });
});
