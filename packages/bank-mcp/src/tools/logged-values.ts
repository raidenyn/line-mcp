import type { TransactionFacts } from '../ledger/facts';
import type { LoggedValues } from '../ledger/ledger-store';
import { formatAmount, minorDigits, rateText } from '../ledger/money';
import type { Valuation } from '../ledger/valuation';

/** Facts with their base amount as the tools answer them: amounts and rate as decimal text. */
export function toFactValues(
  { base_amount: baseAmount = null, fx_rate: rate = null, ...facts }: TransactionFacts & Partial<Valuation>, base: string,
): Record<string, unknown> {
  return {
    ...facts,
    amount: formatAmount(facts.amount, minorDigits(facts.currency)),
    base_amount: baseAmount === null ? null : formatAmount(baseAmount, minorDigits(base)),
    rate: rate === null ? null : rateText(rate),
  };
}

/** The values of a change log entry as the tools answer them. */
export function toLoggedValues(values: LoggedValues | null, base: string): Record<string, unknown> | null {
  return values && { ...toFactValues(values, base), reversal: values.reversal ?? false };
}
