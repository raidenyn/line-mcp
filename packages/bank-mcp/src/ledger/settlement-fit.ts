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

export type AdoptionFit =
  | { fits: true }
  | { fits: false; because: 'direction_differs' | 'added_from_statement' | 'corrected_amount' | 'payment_foreign' | 'original_not_foreign' };

type NoAdoption = Extract<AdoptionFit, { fits: false }>['because'];

/**
 * Whether a payment that says only the base currency can take the original of an entry. The amounts are not compared:
 * the owner says that the two are one payment, and has said so for the link before.
 */
export function adoptionFit(
  entry: EntryFacts, row: {
    direction: 'in' | 'out'; origin: RowFacts['origin']; own_currency: string; corrected_amount: boolean;
  }, base: string,
): AdoptionFit {
  const reasons: Array<[NoAdoption, boolean]> = [
    ['direction_differs', row.direction !== entry.direction],
    ['added_from_statement', row.origin === 'statement'],
    ['corrected_amount', row.corrected_amount],
    ['payment_foreign', row.own_currency !== base],
    ['original_not_foreign', !entry.original_printed || entry.currency === base],
  ];
  const because = reasons.find(([, holds]) => holds)?.[0];
  return because === undefined ? { fits: true } : { fits: false, because };
}

/** The row shows the original of the entry already. */
export function showsOriginal(entry: EntryFacts, row: { amount: number; currency: string }): boolean {
  return entry.original_printed && row.amount === entry.amount && row.currency === entry.currency;
}
