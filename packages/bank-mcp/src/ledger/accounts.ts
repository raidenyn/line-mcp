import type { SourceProvider } from './source-port';

/** An account of a source, as the owner keeps it. */
export interface LedgerAccount {
  id: string;
  provider: SourceProvider;
  source_id: string;
  name: string;
  /** The text a template captures as `account`; `null` matches no transaction. */
  identifier: string | null;
  revision: number;
  created_at: number;
  updated_at: number;
}

/** A card under an account of the same source. */
export interface LedgerCard extends LedgerAccount {
  account_id: string;
}

export type AccountKind = 'account' | 'card';

/** Accounts and cards share one table; a card is a row with a parent. */
export interface AccountRow extends LedgerAccount {
  /** The ledger's own number of the source. */
  source: number;
  /** The order in which the owner added them. */
  seq: number;
  parent: string | null;
}

export const ACCOUNT_ROWS = `
  SELECT a.id, s.provider, s.source_id, a.name, a.identifier, a.revision, a.created_at, a.updated_at,
         a.source, a.seq, a.parent
  FROM ledger_accounts a
  JOIN ledger_sources s ON s.id = a.source`;

export const kindOf = (row: AccountRow): AccountKind => (row.parent === null ? 'account' : 'card');

/** The record as the tools show it. */
export function toAccount({ source: _source, seq: _seq, parent, ...account }: AccountRow): LedgerAccount | LedgerCard {
  return parent === null ? account : { ...account, account_id: parent };
}
