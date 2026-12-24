import { bucketStart } from './buckets';
import { dayMs, dayText } from './dates';
import type { Period } from './period';

const DAY_MS = 86_400_000;
/** The first day that a filter can name. */
const FIRST_DAY = dayMs('0000-01-01');
/** The units whose length varies; a day or a week before is the same number of days before. */
const CALENDAR_UNITS = ['month', 'quarter', 'year'] as const;

/** A period with both ends. */
export interface Days {
  from: string;
  to: string;
}

/**
 * What a period is compared with: a calendar month, quarter or year with the one before it, any other period with the
 * same number of days just before it. `null` for an open end, and when no such days exist.
 */
export function previousPeriod({ from, to }: Period): Days | null {
  if (from === null || to === null) return null;
  const start = dayMs(from);
  const next = dayMs(to) + DAY_MS;
  const unit = CALENDAR_UNITS.find((each) => bucketStart(each, start) === start && bucketStart(each, start, 1) === next);
  const before = unit ? bucketStart(unit, start, -1) : start - (next - start);
  return before < FIRST_DAY ? null : { from: dayText(before), to: dayText(start - DAY_MS) };
}

/**
 * The first days of the previous period, as many as have passed in this one, today included, but never more than it
 * has. `null` unless today is in the period.
 */
export function sameSpan({ from, to }: Period, previous: Days | null, today: string): Days | null {
  if (previous === null || from === null || to === null || today < from || today > to) return null;
  const last = dayMs(previous.from) + dayMs(today) - dayMs(from);
  return { from: previous.from, to: dayText(Math.min(last, dayMs(previous.to))) };
}

/** How many days of a period have passed, today included; `null` when none has, or without a first day. */
export function daysPassed({ from, to }: Period, today: string): number | null {
  const last = to !== null && to < today ? to : today;
  return from === null || last < from ? null : (dayMs(last) - dayMs(from)) / DAY_MS + 1;
}
