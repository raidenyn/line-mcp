import type { TemplateMatch } from '../transaction-parser';
import { readDate } from './dates';
import { minorDigits, parseAmount } from './money';

/** What a bank message says about one transaction, in its original currency. */
export interface TransactionFacts {
  /** Non-negative integer in the currency's minor unit. */
  amount: number;
  currency: string;
  direction: 'in' | 'out';
  /** Calendar day `YYYY-MM-DD` in the source's timezone. */
  date: string;
  /** Epoch milliseconds, or `null` when the message states only a day. */
  occurred_at: number | null;
  account_identifier: string | null;
  merchant_code: string | null;
}

/** A currency as the ledger stores it: a three-letter code in upper case, other text as it is. */
export function currencyCode(text: string): string {
  return /^[a-z]{3}$/i.test(text) ? text.toUpperCase() : text;
}

/**
 * Turns a template's captures into facts. `null` when the captured amount is
 * not a number the ledger can store.
 */
export function readFacts(
  match: TemplateMatch,
  aliases: Record<string, string>,
  createdAtMs: number,
  timezone: string,
): TransactionFacts | null {
  const { template, captures } = match;
  const captured = captures.original_currency.trim();
  const currency = currencyCode(Object.hasOwn(aliases, captured) ? aliases[captured] : captured);
  const parsed = parseAmount(captures.original_amount, minorDigits(currency));
  if (!parsed) return null;

  const outgoing = parsed.sign === null ? template.amount_sign === 'debit' : parsed.sign === '-';
  return {
    amount: parsed.amount,
    currency,
    direction: outgoing ? 'out' : 'in',
    ...readDate(captures.date, template.date_format, createdAtMs, timezone),
    account_identifier: captures.account?.trim() || null,
    merchant_code: captures.merchant?.trim().replace(/\s+/g, ' ') || null,
  };
}
