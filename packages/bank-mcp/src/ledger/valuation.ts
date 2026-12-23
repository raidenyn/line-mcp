import type { AccountFigures, TransactionFacts } from './facts';
import { convertAmount, minorDigits, parseAmount } from './money';

/** A transaction's amount in the base currency, and the rate when one was applied. */
export interface Valuation {
  base_amount: number | null;
  fx_rate: number | null;
}

/** One transaction of an account as the cross-check sees it. */
export interface AccountEntry {
  /** The message time. */
  at: number;
  date: string;
  amount: number;
  currency: string;
  balance: string | null;
  /** The account currency the message names. */
  balance_currency: string | null;
}

/** A difference of this share of the base amount or less is no disagreement. */
const TOLERANCE_PERCENT = 15;

/** True when neither the own amount nor the stated one is in the base currency. */
export function needsRate(
  facts: Pick<TransactionFacts, 'currency'>, account: AccountFigures | null, base: string,
): boolean {
  return facts.currency !== base && !(account?.currency === base && account.amount !== null);
}

/** The base amount of a transaction: its own, else the stated one, else converted at `rate`. */
export function valueOf(
  facts: Pick<TransactionFacts, 'amount' | 'currency'>,
  account: AccountFigures | null,
  base: string,
  rate: number | null,
): Valuation {
  if (facts.currency === base) return { base_amount: facts.amount, fx_rate: null };
  if (account?.currency === base && account.amount !== null) return { base_amount: account.amount, fx_rate: null };
  if (rate !== null) {
    const converted = convertAmount(facts.amount, minorDigits(facts.currency), rate, minorDigits(base));
    if (converted !== null) return { base_amount: converted, fx_rate: rate };
  }
  return { base_amount: null, fx_rate: null };
}

/** A stored balance in minor units of the base currency, with its sign. */
function balanceUnits(balance: string | null, base: string): number | null {
  if (balance === null) return null;
  const parsed = parseAmount(balance, minorDigits(base));
  return parsed && (parsed.sign === '-' ? -parsed.amount : parsed.amount);
}

/** The size of the step between two balances, `null` when one is missing. */
function step(newer: string | null, older: string | null, base: string): number | null {
  const after = balanceUnits(newer, base);
  const before = balanceUnits(older, base);
  return after === null || before === null ? null : Math.abs(after - before);
}

/** True when the balances of the account are established to be in the base currency. */
function inBaseCurrency(entry: AccountEntry, earlier: readonly AccountEntry[], base: string): boolean {
  const named = [entry, ...earlier].flatMap(({ balance_currency: currency }) => currency ?? []);
  if (named.some((currency) => currency !== base)) return false;
  return named.length > 0 || earlier.some((newer, index) =>
    index + 1 < earlier.length
    && newer.currency === base
    && newer.amount > 0
    && step(newer.balance, earlier[index + 1].balance, base) === newer.amount);
}

/**
 * The balance cross-check of a transaction that is being stored: whether its
 * converted amount disagrees widely with the step of the balance. `earlier` are
 * the transactions of the same account, newest message first. Sizes are
 * compared without direction, since some cards state the outstanding debt.
 */
export function balanceDisagrees(
  entry: AccountEntry, value: Valuation, earlier: readonly AccountEntry[], base: string,
): boolean {
  const expected = value.base_amount;
  const previous = earlier[0];
  if (value.fx_rate === null || expected === null || expected <= 0 || previous === undefined) return false;
  if (previous.at >= entry.at || previous.date > entry.date) return false;
  const change = step(entry.balance, previous.balance, base);
  if (change === null || !inBaseCurrency(entry, earlier, base)) return false;
  return Math.abs(change - expected) * 100 > TOLERANCE_PERCENT * expected;
}
