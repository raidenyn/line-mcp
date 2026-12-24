import { dayMs, dayText } from './dates';
import { isTimeBucket, type Breakdown, type FigureRow, type GroupValue, type Level, type TimeBucket } from './figures';
import { weekStart, type Period } from './period';

const DAY_MS = 86_400_000;

/** The UTC midnight of the first day of a month; `month` may lie outside 0 to 11. */
function monthStart(year: number, month: number): number {
  // Not `Date.UTC`, which reads the years 0 to 99 as 1900 to 1999.
  return new Date(0).setUTCFullYear(year, month, 1);
}

/** The first day of the bucket that holds `day`, or of the one `ahead` buckets later; a negative number goes back. */
export function bucketStart(unit: TimeBucket, day: number, ahead = 0): number {
  const date = new Date(day);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  switch (unit) {
    case 'day': return day + ahead * DAY_MS;
    case 'week': return weekStart(day) + ahead * 7 * DAY_MS;
    case 'month': return monthStart(year, month + ahead);
    case 'quarter': return monthStart(year, month - (month % 3) + ahead * 3);
    case 'year': return monthStart(year + ahead, 0);
  }
}

const bucketId = (unit: TimeBucket, day: number): string => dayText(bucketStart(unit, day));

/**
 * The buckets from the day `from` to the day `to` in time order, the first and the last cut to these days, but no
 * more than `most` of them.
 */
export function bucketsBetween(unit: TimeBucket, from: string, to: string, most: number): GroupValue[] {
  const buckets: GroupValue[] = [];
  const last = dayMs(to);
  let start = dayMs(from);
  while (start <= last && buckets.length < most) {
    const next = bucketStart(unit, start, 1);
    buckets.push({ id: bucketId(unit, start), name: null, days: { from: dayText(start), to: dayText(Math.min(next - DAY_MS, last)) } });
    start = next;
  }
  return buckets;
}

/** The buckets of a period. An open start is the first of `days`; an open end is today, or the last of `days` when that is later. */
function periodBuckets(unit: TimeBucket, { from, to }: Period, today: string, days: readonly string[], most: number): GroupValue[] {
  const sorted = [...days].sort();
  const start = from ?? sorted[0];
  const last = sorted.at(-1) ?? today;
  const end = to ?? (last > today ? last : today);
  return start === undefined ? [] : bucketsBetween(unit, start, end, most);
}

/**
 * Puts the days of a time breakdown into its buckets, and says for each breakdown how its groups are chosen. More
 * than `most` buckets are cut off: such an answer is refused.
 */
export function intoBuckets(
  found: readonly FigureRow[], breakdowns: readonly Breakdown[], period: Period, today: string, most: number,
): { rows: readonly FigureRow[]; levels: Level[] } {
  const unit = breakdowns.find(isTimeBucket);
  if (unit === undefined) return { rows: found, levels: breakdowns.map(() => null) };
  const field = breakdowns[0] === unit ? 'values' : 'within';
  const days = found.filter((row) => row.left_out === null).map((row) => row[field]![0].id);
  const buckets = periodBuckets(unit, period, today, days, most);
  return {
    rows: found.map((row) => ({ ...row, [field]: row[field]?.map(({ id }) => ({ id: bucketId(unit, dayMs(id)), name: null })) })),
    levels: breakdowns.map((breakdown) => (breakdown === unit ? buckets : null)),
  };
}
