/** The closing of a statement that is resolved and exact, which only this module writes. */
import { LedgerError } from './errors';
import type { Finding } from './statement-closure';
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
  ) {}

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
