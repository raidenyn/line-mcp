import type { LedgerTransaction } from '../ledger/ledger-store';
import { formatAmount, minorDigits, rateText } from '../ledger/money';
import { toFactValues, toLoggedValues } from './logged-values';
import { truncateRawText } from './raw-text';

/** What a row carries only on request. */
export interface RowParts {
  text?: boolean;
  changes?: boolean;
  adjustments?: boolean;
}

function changeLog({ changes }: LedgerTransaction, base: string): unknown {
  return changes.map(({ kind, at, old_values: before, new_values: after }) => ({
    kind, at, old_values: toLoggedValues(before, base), new_values: toLoggedValues(after, base),
  }));
}

/** The optional fields of a row, in their fixed order. */
function parts(row: LedgerTransaction, base: string, { text, changes, adjustments }: RowParts): Record<string, unknown> {
  return {
    ...(adjustments ? { adjustment_history: row.adjustments } : {}),
    ...(changes ? { changes: changeLog(row, base) } : {}),
    ...(text ? { raw_text: row.text === null ? null : truncateRawText(row.text) } : {}),
  };
}

/** A stored transaction as the tools show it: amounts as exact decimals. */
export function toRow(row: LedgerTransaction, base: string, wanted: RowParts = {}): Record<string, unknown> {
  const { amount, currency, correction, base_amount: baseAmount, fx_rate: rate } = row;
  return {
    id: row.id,
    provider: row.provider,
    source_id: row.source_id,
    date: row.date,
    occurred_at: row.occurred_at,
    first_seen_at: row.first_seen_at,
    amount: formatAmount(amount, minorDigits(currency)),
    currency,
    direction: row.direction,
    base_amount: baseAmount === null ? null : formatAmount(baseAmount, minorDigits(base)),
    rate: rate === null ? null : rateText(rate),
    converted: rate !== null,
    balance_mismatch: row.balance_mismatch,
    merchant_code: row.merchant_code,
    account_identifier: row.account_identifier,
    account: row.account,
    card: row.card,
    state: row.state,
    merchant: row.merchant,
    category: row.category,
    suggested_categories: row.suggested_categories,
    reversal: row.reversal,
    refunded: row.refunded,
    tags: row.tags,
    comment: row.comment,
    needs_review: row.needs_review,
    counts_in_totals: row.counts_in_totals,
    duplicate_of: row.duplicate_of,
    possible_duplicates: row.possible_duplicates,
    origin: row.origin,
    revision: row.revision,
    // No statement is reconciled yet, so no row has a link.
    statement_links: [],
    hidden: row.hidden,
    correction: correction && {
      id: correction.id,
      at: correction.at,
      old_values: toFactValues(correction.old_values, base),
      new_values: toFactValues(correction.new_values, base),
    },
    ...parts(row, base, wanted),
  };
}
