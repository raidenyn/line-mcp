/**
 * What a row and every writer of a pair know about investigations. It imports no `statement-*` module, since most of
 * those import it; `investigations.ts` is the only writer of the table it reads.
 */
import type { Prepared } from './overrides';

export const OUTCOMES = ['corrected', 'hidden', 'duplicate', 'different_payments', 'confirmed'] as const;
export type Outcome = typeof OUTCOMES[number];

/** `investigation` of a row and of an answer, in the order of the answer. */
export interface InvestigationRecord {
  investigation_id: string;
  revision: number;
  statement_id: string | null;
  entry_id: string | null;
  reason: string;
  evidence: string;
  message_id: string | null;
  opened_at: number;
  opened_by: 'agent' | 'owner';
}

export interface Money {
  amount: number;
  currency: string;
}

/** Whether the message of a linked row says another amount than at the link, in the currency of the entry, that is not the entry's. */
export function amountChanged(entry: Money, own: Money, decided: Money | null): boolean {
  return decided !== null && own.currency === decided.currency && own.currency === entry.currency
    && own.amount !== decided.amount && own.amount !== entry.amount;
}

/** The ids of the open investigations, by transaction and by entry. */
export interface OpenInvestigations {
  rows: ReadonlyMap<string, string>;
  entries: ReadonlyMap<string, string>;
}

export function openInvestigations(sql: Prepared, owner: string): OpenInvestigations {
  const found = sql(`
    SELECT id, transaction_id, entry FROM ledger_investigations WHERE outcome IS NULL AND owner = ?
  `).all(owner) as Array<{ id: string; transaction_id: string; entry: string | null }>;
  return {
    rows: new Map(found.map(({ id, transaction_id: row }) => [row, id])),
    entries: new Map(found.flatMap(({ id, entry }): Array<[string, string]> => (entry === null ? [] : [[entry, id]]))),
  };
}

/** The open investigations of these rows, by transaction. */
export function investigationsOf(sql: Prepared, owner: string, ids: readonly string[]): Map<string, InvestigationRecord> {
  const found = sql(`
    SELECT i.transaction_id, i.id AS investigation_id, i.revision, v.statement AS statement_id, i.entry AS entry_id,
           i.reason, i.evidence, i.message_id, i.opened_at, i.opened_by
    FROM ledger_investigations i
    LEFT JOIN ledger_statement_entries n ON n.id = i.entry
    LEFT JOIN ledger_statement_versions v ON v.id = n.version
    WHERE i.transaction_id IN (SELECT value FROM json_each(?)) AND i.outcome IS NULL AND i.owner = ?
  `).all(JSON.stringify(ids), owner) as Array<InvestigationRecord & { transaction_id: string }>;
  return new Map(found.map(({ transaction_id: id, ...record }) => [id, record]));
}
