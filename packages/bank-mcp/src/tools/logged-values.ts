import type { LoggedValues } from '../ledger/ledger-store';
import { formatAmount, minorDigits, rateText } from '../ledger/money';

/** The values of a change log entry as the tools answer them: amounts and rate as decimal text. */
export function toLoggedValues(values: LoggedValues | null, base: string): Record<string, unknown> | null {
  if (values === null) return null;
  const { base_amount: baseAmount = null, fx_rate: rate = null, reversal = false, ...rest } = values;
  return {
    ...rest,
    reversal,
    amount: formatAmount(values.amount, minorDigits(values.currency)),
    base_amount: baseAmount === null ? null : formatAmount(baseAmount, minorDigits(base)),
    rate: rate === null ? null : rateText(rate),
  };
}
