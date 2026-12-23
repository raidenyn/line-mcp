import { z } from 'zod';
import type { RegexExecutorPort } from './regex-executor';

export const TransactionTemplateSchema = z.object({
  pattern: z.string().describe('JS regex with named capture groups: original_amount, original_currency (required); amount, currency, merchant, date, balance, account (optional)'),
  amount_sign: z.enum(['debit', 'credit']).optional().describe('Sign to apply to original_amount when not already signed in the captured value'),
  date_format: z.string().optional().describe('Format hint for the captured date group, e.g. "DD/MM" or "DD/MM/YYYY HH:mm"'),
});
export type TransactionTemplate = z.infer<typeof TransactionTemplateSchema>;

/**
 * Capture groups transaction parsing consumes. Only these cross the worker
 * boundary, so a template cannot amplify its reply with unrelated groups.
 */
const TRANSACTION_CAPTURES = [
  'original_amount',
  'original_currency',
  'amount',
  'currency',
  'merchant',
  'date',
  'balance',
  'account',
] as const;

/** The first template that reads a message, with what it captured. */
export interface TemplateMatch<T extends TransactionTemplate = TransactionTemplate> {
  template: T;
  captures: Record<string, string | undefined> & { original_amount: string; original_currency: string };
}

/**
 * Finds the first template, in saved order, that captures an original amount
 * and currency. A template that fails to run throws `RegexExecutionError`.
 */
export async function matchTemplate<T extends TransactionTemplate>(
  regex: RegexExecutorPort,
  text: string,
  templates: readonly T[],
): Promise<TemplateMatch<T> | null> {
  for (const [index, template] of templates.entries()) {
    const name = 'name' in template && typeof template.name === 'string' ? ` "${template.name}"` : ` #${index + 1}`;
    const match = await regex.exec(
      template.pattern, 's', text, `transaction template${name}`, TRANSACTION_CAPTURES,
    );
    const { original_amount, original_currency } = match?.groups ?? {};
    if (!original_amount || !original_currency) continue;
    return { template, captures: { ...match?.groups, original_amount, original_currency } };
  }
  return null;
}

export function expandUntilBound(until: string): string {
  if (until.length === 10) return until + 'T23:59:59.999Z';
  // YYYY-MM: expand to end of month (day 31 is lexicographically ≥ any real day)
  if (until.length === 7) return until + '-31T23:59:59.999Z';
  return until;
}
