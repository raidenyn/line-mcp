/** A category as the tools show it. It is named by its name, never by an id. */
export interface LedgerCategory {
  name: string;
  /** Every owner has it from the start; it cannot be renamed or deleted. */
  built_in: boolean;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface CategoryRow extends Omit<LedgerCategory, 'built_in'> {
  /** What `category_id` of a transaction holds, and the order in which the owner added them. */
  id: number;
  built_in: number;
}

/** The built-in category for money moved between the owner's own accounts. */
export const INTERNAL_TRANSFER = 'internal transfer';

export const CATEGORY_ROWS = `
  SELECT id, name, built_in, revision, created_at, updated_at
  FROM ledger_categories`;

export function toCategory({ id: _id, built_in: builtIn, name, ...times }: CategoryRow): LedgerCategory {
  return { name, built_in: builtIn === 1, ...times };
}
