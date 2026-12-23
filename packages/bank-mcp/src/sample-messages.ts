import type { Message } from '@raidenyn/line-client';
import { invalidArgument } from './ledger/errors';
import { isDay } from './ledger/validation';
import { expandUntilBound } from './transaction-parser';

/** The place of a message in the sample order: its time in epoch milliseconds, then its id. */
export type SamplePosition = [number, string];

/** A year, month or day, with an optional time after the day. */
const ISO_DATE = /^\d{4}(-\d{2}(-\d{2}([T ].+)?)?)?$/;

export function parseSampleUntilBound(until: string): number {
  const monthOnly = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(until);
  if (monthOnly) {
    return Date.UTC(Number(monthOnly[1]), Number(monthOnly[2]), 0, 23, 59, 59, 999);
  }
  return new Date(expandUntilBound(until)).getTime();
}

/** Checks `since` or `until` and returns its instant. */
export function parseSampleDate(value: unknown, field: 'since' | 'until'): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && ISO_DATE.test(value)) {
    const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0];
    const ms = field === 'until' ? parseSampleUntilBound(value) : new Date(value).getTime();
    // The runtime reads 31 February as 3 March.
    if (Number.isFinite(ms) && (day === undefined || isDay(day))) return ms;
  }
  throw invalidArgument(field, `${field} must be an ISO 8601 date such as "2026-05-01"`);
}

function positionOf(message: Message): SamplePosition {
  return [parseInt(message.createdTime, 10), message.id];
}

/** By time, then by id in code unit order: the cache fixes no order for equal times. */
function compare([timeA, idA]: SamplePosition, [timeB, idB]: SamplePosition): number {
  return timeA - timeB || (idA < idB ? -1 : idA > idB ? 1 : 0);
}

export function filterSampleMessages(messages: Message[], untilMs?: number): Message[] {
  return messages
    .filter((message) => message.contentType === 0 && message.text)
    .filter((message) => untilMs === undefined || parseInt(message.createdTime, 10) <= untilMs)
    .sort((a, b) => compare(positionOf(a), positionOf(b)));
}

/** The first `count` of the sorted messages after `after`, and the position to continue from, if any follow. */
export function pageSampleMessages(
  sorted: Message[], count: number, after?: SamplePosition,
): { page: Message[]; last: SamplePosition | null } {
  const rest = after ? sorted.filter((message) => compare(positionOf(message), after) > 0) : sorted;
  const page = rest.slice(0, count);
  return { page, last: rest.length > count ? positionOf(page[page.length - 1]) : null };
}
