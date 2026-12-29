/**
 * Overlapping statements that the owner confirmed to be two bills. A confirmation holds while both statements cover
 * what they covered when it was given, so nothing has to clear one: it is compared at each read.
 */
import { LedgerError } from './errors';
import type { WriteKeys } from './ledger-store';
import { canonicalJson } from './request-hash';
import type { StatementComparison } from './statement-comparison';
import type { Target } from './statement-links';
import type { AutomaticActions, CurrentStatement, StatementHost } from './statement-store';
import type { Coverage } from './statements';

export type Covered = { id: string; coverage: Coverage };

export interface ConfirmedOverlaps {
  statement_id: string;
  confirmed: string[];
  automatic_actions: AutomaticActions;
}

interface ReviewRow {
  one: string;
  other: string;
  one_coverage: string;
  other_coverage: string;
}

export const coverageText = ({ account, cards, statement_date, period_from, period_to }: Coverage): string =>
  canonicalJson({ account, cards: [...cards].sort(), statement_date, period_from, period_to });

/** The two statements in the order of the key, each with its coverage. */
const inOrder = (own: Covered, other: Covered): [Covered, Covered] => (own.id < other.id ? [own, other] : [other, own]);

const holds = (row: ReviewRow | undefined, own: Covered, other: Covered): boolean => {
  const [one, two] = inOrder(own, other);
  return row !== undefined && row.one_coverage === coverageText(one.coverage) && row.other_coverage === coverageText(two.coverage);
};

export class StatementOverlaps {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { current(owner: string, statementId: string): CurrentStatement; blockedBy(owner: string, statementId: string): AutomaticActions['blocked_by'] },
    private readonly comparison: StatementComparison,
  ) {}

  /** Of `others`, the ids whose overlap with `own` is confirmed for the coverage both have now. */
  reviewed(owner: string, own: Covered, others: readonly Covered[]): Set<string> {
    const find = this.host.prepared(`
      SELECT one, other, one_coverage, other_coverage FROM ledger_statement_overlap_reviews
      WHERE owner = ? AND one = ? AND other = ?
    `);
    return new Set(others.filter((other) => {
      const [one, two] = inOrder(own, other);
      return holds(find.get(owner, one.id, two.id) as ReviewRow | undefined, own, other);
    }).map(({ id }) => id));
  }

  /** Keeps the yes of the owner for `own` and each of `others`; inside a write. */
  store(owner: string, own: Covered, others: readonly Covered[], reason: string): void {
    const insert = this.host.prepared(`
      INSERT OR REPLACE INTO ledger_statement_overlap_reviews
        (one, other, owner, one_coverage, other_coverage, reason, reviewed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const other of others) {
      const [one, two] = inOrder(own, other);
      insert.run(one.id, two.id, owner, coverageText(one.coverage), coverageText(two.coverage), reason, this.host.now());
    }
  }

  confirm(owner: string, target: Target, call: { ids: readonly string[]; reason: string }, keys: WriteKeys): ConfirmedOverlaps {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites('Confirming overlaps');
      this.comparison.requireCurrent(owner, target.statementId, target.token);
      const { record, coverage, overlaps } = this.statements.current(owner, target.statementId);
      const others = call.ids.map((id, index) => {
        const found = overlaps.find((overlap) => overlap.id === id);
        if (!found) {
          throw new LedgerError('not_found', 'The statement does not overlap with this one.', {
            details: { field: `overlap_ids[${index}]` },
          });
        }
        return found;
      });
      this.store(owner, { id: record.statement_id, coverage }, others, call.reason);
      const blocked = this.statements.blockedBy(owner, target.statementId);
      return {
        statement_id: record.statement_id, confirmed: [...call.ids],
        automatic_actions: { allowed: blocked.length === 0, blocked_by: blocked },
      };
    });
  }
}
