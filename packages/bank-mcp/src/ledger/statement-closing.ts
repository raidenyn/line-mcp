/** The closing of a statement that is resolved and exact, and its opening again, which only this module writes. */
import { LedgerError } from './errors';
import { type ClosedAs, type Finding, reasonsToOpen } from './statement-closure';
import type { StatementDeferrals } from './statement-deferrals';
import type { StatementComparison } from './statement-comparison';
import type { CurrentStatement, StatementHost } from './statement-store';
import type { WriteKeys } from './ledger-store';

/** The name of the guard of these writes. */
export const CLOSING = 'Closing statements';

/** The most items of a code that a refusal names. */
const ITEMS_MAX = 100;

export interface Closing { statementId: string; comparisonToken: string; expectedRevision: number }

export interface Closed { statement_id: string; state: 'reconciled'; closed_at: number; revision: number }

/** A finding as a refusal names it; `overlap` also names the other statements. */
function shown({ code, items }: Finding, current: CurrentStatement): Record<string, unknown> {
  const found = { code, count: items?.length ?? null, items: items?.slice(0, ITEMS_MAX) ?? null };
  if (code !== 'overlap') return found;
  return { ...found, statement_ids: current.overlaps.filter((other) => !other.reviewed).map((other) => other.id) };
}

export class StatementClosing {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { current(owner: string, statementId: string): CurrentStatement },
    private readonly comparison: StatementComparison,
    private readonly deferrals: StatementDeferrals,
  ) {}

  /**
   * Ends the deferrals that no longer hold and opens each closed statement that says something else than at its closing or
   * fails a condition. Call it inside the transaction that changed something. It asks no guard.
   */
  reviewClosed(owner: string): void {
    this.deferrals.endChanged(owner);
    const closed = this.host.prepared('SELECT id, closed_as FROM ledger_statements WHERE owner = ? AND closed_at IS NOT NULL')
      .all(owner) as Array<{ id: string; closed_as: string }>;
    for (const { id, closed_as } of closed) {
      const reasons = reasonsToOpen(JSON.parse(closed_as) as ClosedAs, this.comparison.standing(owner, id));
      if (reasons.length > 0) this.reopen(owner, id, reasons);
    }
  }

  /** A version put in force has set the state and raised the revision already. */
  private reopen(owner: string, id: string, reasons: readonly string[]): void {
    const now = this.host.now();
    this.host.prepared(`
      UPDATE ledger_statements SET state = 'open', closed_at = NULL, closed_as = NULL, reopened_at = ?, reopened_for = ?,
        revision = revision + CASE WHEN state = 'reconciled' THEN 1 ELSE 0 END, updated_at = ?
      WHERE owner = ? AND id = ?
    `).run(now, JSON.stringify(reasons), now, owner, id);
  }

  close(owner: string, request: Closing, keys: WriteKeys): Closed {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(CLOSING);
      this.host.settings(owner);
      const { statementId } = request;
      const current = this.statements.current(owner, statementId);
      const { revision, closed_at } = current.record;
      if (revision !== request.expectedRevision) {
        throw new LedgerError('conflict', 'The statement changed, so it was not closed.', {
          action: 'Compare again and show the owner what differs.',
          details: { current_revision: revision },
        });
      }
      const { findings, basis } = this.comparison.requireCurrent(owner, statementId, request.comparisonToken).standing;
      if (closed_at !== null) {
        throw new LedgerError('conflict', 'The statement is closed already.', { details: { reason: 'already_closed', closed_at } });
      }
      if (findings.length > 0) {
        throw new LedgerError('conflict', 'The statement cannot be closed yet, so nothing was stored.', {
          action: 'Show the owner each open item and how to resolve it.',
          details: { reason: 'not_closable', unresolved: findings.map((finding) => shown(finding, current)) },
        });
      }
      const now = this.host.now();
      const closed = this.host.prepared(`
        UPDATE ledger_statements SET state = 'reconciled', closed_at = ?, closed_as = ?, reopened_at = NULL, reopened_for = NULL,
          revision = revision + 1, updated_at = ?
        WHERE owner = ? AND id = ? RETURNING revision
      `).pluck().get(now, JSON.stringify(basis), now, owner, statementId) as number;
      return { statement_id: statementId, state: 'reconciled', closed_at: now, revision: closed };
    });
  }
}
