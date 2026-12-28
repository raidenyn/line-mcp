/** What a `correct` lays over a payment, and why one is refused; needs no store. */
import type { CorrectionInput } from './adjustments';
import { FIRST_ADDED_DAY, exactAmount } from './additions';
import { instantAt } from './dates';
import { invalidArgument } from './errors';
import { minorDigits } from './money';
import type { Correction, DecidedRow, Override } from './overrides';
import { valueOf } from './valuation';

export type CorrectionRefusal = [
  list: 'stale' | 'linked' | 'hidden' | 'marked_duplicate' | 'correction_pending' | 'settled' | 'paired' | 'no_change',
  more: Record<string, unknown>,
];

export interface CorrectionContext {
  timezone: string;
  lastDay: string;
  base: string;
  storedRate(date: string, currency: string): number | null;
}

export interface PlannedCorrection {
  corrected: Correction | null;
  override: Override;
}

/** What a row is that no correction goes over, but for the pair. */
function stateRefusal(row: DecidedRow): CorrectionRefusal | undefined {
  if (row.link !== null) return ['linked', { link_id: row.link.link_id, statement_id: row.link.statement_id }];
  if (row.hidden) return ['hidden', {}];
  if (row.duplicate_of !== null) return ['marked_duplicate', { duplicate_of: row.duplicate_of }];
  if (row.correction) return ['correction_pending', {}];
  return row.override.settlement === null ? undefined : ['settled', {}];
}

export function refuseCorrection(row: DecidedRow, expected: number, otherSide: () => string | undefined): CorrectionRefusal | undefined {
  if (row.revision !== expected) return ['stale', { current_revision: row.revision }];
  const found = stateRefusal(row);
  if (found) return found;
  const pair = otherSide();
  return pair === undefined ? undefined : ['paired', { refund_pair: pair }];
}

const minute = (instant: number): number => Math.floor(instant / 60_000);

/** The instant of a named day and time; the own or shown one of that minute, more exact, when only the minute is named. */
function instantOfTime(row: DecidedRow, date: string, time: string, timezone: string): number {
  const named = instantAt(timezone, date, time);
  if (time.length > 'HH:MM'.length) return named;
  const known = [row.own.occurred_at, row.shown.occurred_at].find((at) => at !== null && minute(at) === minute(named));
  return known ?? named;
}

/** The corrected day after the call; `null` for the own day and instant. */
function plannedDay(row: DecidedRow, input: CorrectionInput, context: CorrectionContext, field: string): Correction['day'] {
  const { date, time } = input;
  if (date === null) return row.corrected?.day ?? null;
  if (date < FIRST_ADDED_DAY || date > context.lastDay) {
    throw invalidArgument(`${field}.date`, `${field}.date must be from ${FIRST_ADDED_DAY} to ${context.lastDay}`);
  }
  if (time === null) return date === row.own.date ? null : { date, occurred_at: null };
  const occurred = instantOfTime(row, date, time, context.timezone);
  return date === row.own.date && occurred === row.own.occurred_at ? null : { date, occurred_at: occurred };
}

/** The money at the rate of a day; an amount that the message states is not used. */
function valued(amount: number, currency: string, day: string, context: CorrectionContext): NonNullable<Correction['money']> {
  const rate = context.storedRate(day, currency);
  const value = valueOf({ amount, currency }, null, context.base, rate);
  return { amount, currency, value_date: day, ...value };
}

/** The amount and currency named; `undefined` without an amount. */
function namedMoney(row: DecidedRow, input: CorrectionInput, field: string): { amount: number; currency: string } | undefined {
  if (input.amount === null) return undefined;
  const currency = input.currency ?? row.shown.currency;
  const digits = minorDigits(currency);
  const amount = exactAmount(input.amount, digits);
  if (amount === null) {
    throw invalidArgument(`${field}.amount`, `${field}.amount must have at most ${digits} digits after the point for ${currency}`);
  }
  return { amount, currency };
}

/** `day` is the one that the row shows after the call. */
function plannedMoney(
  row: DecidedRow, input: CorrectionInput, day: string, context: CorrectionContext, field: string,
): Correction['money'] {
  const stored = row.corrected?.money ?? null;
  const named = namedMoney(row, input, field);
  if (named && named.amount === row.own.amount && named.currency === row.own.currency) return null;
  const same = !named || (stored !== null && named.amount === stored.amount && named.currency === stored.currency);
  if (!same) return valued(named.amount, named.currency, day, context);
  // Without a value, a named day asks its rate, also when a purchase day showed it already.
  const anew = stored !== null && stored.base_amount === null && input.date !== null && day !== stored.value_date;
  return anew ? valued(stored.amount, stored.currency, day, context) : stored;
}

const asCorrection = (money: Correction['money'], day: Correction['day']): Correction | null =>
  (money === null && day === null ? null : { money, day });

export function plannedCorrection(
  row: DecidedRow, input: CorrectionInput, context: CorrectionContext, field: string,
): PlannedCorrection | 'no_change' {
  const day = plannedDay(row, input, context, field);
  // A named day takes the purchase date away, so that the named one shows.
  const dated = input.date !== null;
  const override = dated ? { ...row.override, purchase_date: null, purchase_at: null } : row.override;
  const shownDay = override.purchase_date ?? day?.date ?? row.own.date;
  const corrected = asCorrection(plannedMoney(row, input, shownDay, context, field), day);
  const purchaseGoes = dated && row.override.purchase_date !== null;
  if (!purchaseGoes && JSON.stringify(corrected) === JSON.stringify(row.corrected)) return 'no_change';
  return { corrected, override };
}
