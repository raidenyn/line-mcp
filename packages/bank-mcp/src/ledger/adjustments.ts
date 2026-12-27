/** One stored adjustment of a transaction, as `list_transactions` shows it. */
export interface AdjustmentRecord {
  operation: string;
  actor: string;
  reason: string;
  evidence: string;
  at: number;
  /** The revision of the transaction after it. */
  revision: number;
  old_values: { hidden: boolean };
  new_values: { hidden: boolean };
}
