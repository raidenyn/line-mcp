/** The payments that the owner left to another bill, which only this module writes. */
import type Database from 'better-sqlite3';

export type DeferredTo = 'next_bill' | 'elsewhere';

/** One element of `deferrals` of a row. */
export interface DeferralRecord { statement_id: string; to: DeferredTo; reason: string; deferred_at: number }

type Sql = (text: string) => Database.Statement;

/** The deferrals of these rows, by transaction, in the order of deferring. */
export function deferralsOf(sql: Sql, owner: string, ids: readonly string[]): Map<string, DeferralRecord[]> {
  const found = sql(`
    SELECT transaction_id, statement AS statement_id, kind AS "to", reason, deferred_at FROM ledger_statement_deferrals
    WHERE owner = ? AND transaction_id IN (SELECT value FROM json_each(?)) ORDER BY deferred_at, statement
  `).all(owner, JSON.stringify(ids)) as Array<DeferralRecord & { transaction_id: string }>;
  const byRow = new Map<string, DeferralRecord[]>();
  for (const { transaction_id: id, ...record } of found) byRow.set(id, [...byRow.get(id) ?? [], record]);
  return byRow;
}
