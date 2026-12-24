import type { TemplateMatch, TransactionTemplate } from '../transaction-parser';
import { readDate } from './dates';
import { minorDigits, parseAmount, readDecimal } from './money';

/** What a bank message says about one transaction, in its original currency. */
export interface TransactionFacts {
  /** Non-negative integer in the currency's minor unit. */
  amount: number;
  currency: string;
  direction: 'in' | 'out';
  /** Calendar day `YYYY-MM-DD`, as `readDate` gives it. */
  date: string;
  /** Epoch milliseconds, or `null` when the message states only a day. */
  occurred_at: number | null;
  account_identifier: string | null;
  merchant_code: string | null;
}

/** What a message says about the account, which only the valuation reads. */
export interface AccountFigures {
  /** The amount in the account's currency, in its minor unit and without a sign. */
  amount: number | null;
  currency: string | null;
  /** The balance after the transaction as plain decimal text. */
  balance: string | null;
}

export interface MessageRead {
  facts: TransactionFacts;
  account: AccountFigures;
  /** The template says that its messages report a cancelled charge. */
  reversal: boolean;
}

/** A captured currency after the chat's aliases, as the ledger stores it. */
function captureCurrency(captured: string, aliases: Record<string, string>): string {
  const text = captured.trim();
  return currencyCode(Object.hasOwn(aliases, text) ? aliases[text].trim() : text);
}

function readAccount({ captures }: TemplateMatch, aliases: Record<string, string>): AccountFigures {
  const currency = captureCurrency(captures.currency ?? '', aliases) || null;
  const amount = currency === null ? null : parseAmount(captures.amount ?? '', minorDigits(currency))?.amount ?? null;
  return { amount, currency, balance: readDecimal(captures.balance ?? '') };
}

/** A currency as the ledger stores it: a three-letter code in upper case, other text as it is. */
export function currencyCode(text: string): string {
  return /^[a-z]{3}$/i.test(text) ? text.toUpperCase() : text;
}

/**
 * Turns a template's captures into facts and account figures. `null` when the
 * captured original amount is not a number the ledger can store, or when no
 * original currency is captured.
 */
export function readFacts(
  match: TemplateMatch<TransactionTemplate & { timezone?: string; reversal?: boolean }>,
  aliases: Record<string, string>,
  createdAtMs: number,
  timezone: string,
): MessageRead | null {
  const { template, captures } = match;
  const currency = captureCurrency(captures.original_currency, aliases);
  if (currency === '') return null;
  const parsed = parseAmount(captures.original_amount, minorDigits(currency));
  if (!parsed) return null;

  const outgoing = parsed.sign === null ? template.amount_sign === 'debit' : parsed.sign === '-';
  const facts: TransactionFacts = {
    amount: parsed.amount,
    currency,
    direction: outgoing ? 'out' : 'in',
    ...readDate(captures.date, template.date_format, createdAtMs, timezone, template.timezone),
    account_identifier: captures.account?.trim() || null,
    merchant_code: captures.merchant?.trim().replace(/\s+/g, ' ') || null,
  };
  return { facts, account: readAccount(match, aliases), reversal: template.reversal === true };
}
