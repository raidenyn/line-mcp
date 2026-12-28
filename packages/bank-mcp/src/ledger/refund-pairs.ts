/**
 * Pairs of a purchase and its full refund, stored by the owner. A row of the table is an active pair; who paired or
 * unpaired, when and why is in the history of both transactions.
 */
import type { Adjustment, AdjustmentValues, AdjustResult } from './adjustments';
import type { DecidedRow, Prepared } from './overrides';

export type PairRefusal = [
  list: 'stale' | 'paired' | 'left_out' | 'not_refund' | 'not_paired', id: string, more: Record<string, unknown>,
];

export type AdjustedRow = (owner: string, id: string, record: {
  operation: string; actor: 'owner'; reason: string; evidence: string;
  old_values: AdjustmentValues; new_values: AdjustmentValues;
}) => number;

interface Pair { purchase: string; credit: string }

/** Why a transaction is in no total whatever its pair, as the answer of a refusal names it. */
const LEFT_OUT = `
  SELECT t.reversal, t.refunded, EXISTS (
    SELECT 1 FROM ledger_categories b WHERE b.id = t.category_id AND b.owner = t.owner AND b.built_in = 1) AS internal
  FROM ledger_transactions t WHERE t.id = ?`;

export class RefundPairs {
  constructor(
    private readonly prepared: Prepared,
    private readonly now: () => number,
    private readonly adjusted: AdjustedRow,
  ) {}

  has(owner: string): boolean {
    return this.prepared('SELECT 1 FROM ledger_refund_pairs WHERE owner = ? LIMIT 1').get(owner) !== undefined;
  }

  /** `undone` holds the pairs that earlier entries of the call undo. */
  refusalOf(
    owner: string, adjustment: Adjustment, row: DecidedRow, refund: DecidedRow | null, undone: Set<string>,
  ): PairRefusal | undefined {
    if (adjustment.operation === 'unpair_refund') return this.undoRefusal(adjustment, row, undone);
    return this.stale(row, adjustment.expected_revision)
      ?? this.stale(refund!, adjustment.refund!.expected_revision)
      ?? this.paired(row.id) ?? this.paired(refund!.id)
      ?? this.leftOut(row) ?? this.leftOut(refund!)
      ?? noFullRefund(row, refund!);
  }

  /** Stores or removes the pair, with one entry in the history of each side. */
  apply(owner: string, adjustment: Adjustment): AdjustResult['adjusted'][number] {
    const { transaction_id: id, operation, refund, reason, evidence } = adjustment;
    const pairing = operation === 'pair_refund';
    const other = pairing ? refund!.id : this.otherSide(id)!;
    if (pairing) {
      this.prepared('INSERT INTO ledger_refund_pairs (purchase, credit, owner, paired_at) VALUES (?, ?, ?, ?)')
        .run(id, other, owner, this.now());
    } else {
      this.prepared('DELETE FROM ledger_refund_pairs WHERE owner = ? AND (purchase = ? OR credit = ?)').run(owner, id, id);
    }
    const step = (side: string, partner: string): number => this.adjusted(owner, side, {
      operation, actor: 'owner', reason, evidence,
      old_values: { refund_pair: pairing ? null : partner }, new_values: { refund_pair: pairing ? partner : null },
    });
    const revision = step(id, other);
    const hidden = this.prepared('SELECT hidden FROM ledger_transactions WHERE id = ?').pluck().get(id) === 1;
    return { transaction_id: id, revision, hidden, refund: { transaction_id: other, revision: step(other, id) } };
  }

  private undoRefusal(
    { expected_revision: expected }: Adjustment, row: DecidedRow, undone: Set<string>,
  ): PairRefusal | undefined {
    const stale = this.stale(row, expected);
    if (stale) return stale;
    const pair = this.pairOf(row.id);
    if (!pair || undone.has(pair.purchase)) return ['not_paired', row.id, {}];
    undone.add(pair.purchase);
    return undefined;
  }

  private stale(row: DecidedRow, expected: number): PairRefusal | undefined {
    return row.revision === expected ? undefined : ['stale', row.id, { current_revision: row.revision }];
  }

  private paired(id: string): PairRefusal | undefined {
    const other = this.otherSide(id);
    return other === undefined ? undefined : ['paired', id, { refund_pair: other }];
  }

  private leftOut(row: DecidedRow): PairRefusal | undefined {
    const because = this.reasonOf(row);
    return because === undefined ? undefined : ['left_out', row.id, { because }];
  }

  private reasonOf(row: DecidedRow): string | undefined {
    if (row.hidden) return 'hidden';
    if (row.duplicate_of !== null) return 'duplicate';
    const marks = this.prepared(LEFT_OUT).get(row.id) as { reversal: number; refunded: number; internal: number };
    if (marks.reversal) return 'reversal';
    if (marks.refunded) return 'refunded';
    return marks.internal ? 'internal_transfer' : undefined;
  }

  private pairOf(id: string): Pair | undefined {
    return this.prepared('SELECT purchase, credit FROM ledger_refund_pairs WHERE purchase = ? OR credit = ?')
      .get(id, id) as Pair | undefined;
  }

  private otherSide(id: string): string | undefined {
    const pair = this.pairOf(id);
    if (!pair) return undefined;
    return pair.purchase === id ? pair.credit : pair.purchase;
  }
}

/** A full refund comes in, for the same amount in the same currency, to a purchase that went out. */
function noFullRefund({ id, own, shown }: DecidedRow, refund: DecidedRow): PairRefusal | undefined {
  const differs: Array<[string, boolean]> = [
    ['direction', own.direction !== 'out' || refund.own.direction !== 'in'],
    ['currency', shown.currency !== refund.shown.currency],
    ['amount', shown.amount !== refund.shown.amount],
  ];
  const because = differs.find(([, holds]) => holds)?.[0];
  return because === undefined ? undefined : ['not_refund', id, { refund_id: refund.id, because }];
}
