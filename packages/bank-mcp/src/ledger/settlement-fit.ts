/** Whether the billed amount of an entry can lie over the value of a transaction, and what only the owner can say. */
import type { EntryFacts, RowFacts } from './statement-match';

export type SettlementFit =
  | { fits: false; because: 'direction_differs' | 'currency_differs' | 'amount_differs' }
  | { fits: true; asks: 'original_in_base' | 'original_missing' | null };

type Misfit = Extract<SettlementFit, { fits: false }>['because'];

const misses = (because: Misfit): SettlementFit => ({ fits: false, because });

/**
 * The amounts of the row are those of its message, never the shown value. An original printed in another currency
 * than the base one says which transaction it was. Without it, only a row in the base currency can be checked.
 */
export function settlementFit(entry: EntryFacts, row: Pick<RowFacts, 'amount' | 'currency' | 'direction'>, base: string): SettlementFit {
  if (row.direction !== entry.direction) return misses('direction_differs');
  if (entry.original_printed && entry.currency !== base) {
    if (row.currency !== entry.currency) return misses('currency_differs');
    return row.amount === entry.amount ? { fits: true, asks: null } : misses('amount_differs');
  }
  if (row.currency === base && row.amount !== entry.amount) return misses('amount_differs');
  return { fits: true, asks: entry.original_printed ? 'original_in_base' : 'original_missing' };
}
