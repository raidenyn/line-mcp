/**
 * The owner's word that a decision about a transaction still holds although its message changed: what the message
 * says now becomes the evidence of a link, an assignment, a hiding and a duplicate mark. Nothing that the row shows
 * changes, and no source is asked.
 */
import type { Adjustment, AdjustResult } from './adjustments';
import { renewMessages, writeOverride, type DecidedRow, type Evidence } from './overrides';
import { entryFactsOf } from './statement-comparison';
import { amountDiffers, directionDiffers, wrongAccount, type Facing } from './statement-links';
import type { CurrentStatement, StatementHost } from './statement-store';

export type AcceptanceRefusal = [
  list: 'stale' | 'correction_pending' | 'no_change' | 'wrong_account' | 'direction_differs' | 'amount_differs',
  more: Record<string, unknown>,
];

/** The entry of the link of each accepted row, with the account of its statement, by transaction. */
export type LinkedEntries = ReadonlyMap<string, Pick<Facing, 'entry' | 'account'>>;

const LINK_FACTS = [wrongAccount, directionDiffers, amountDiffers];

/** The refusals of a link of this pair that the facts alone give, asked of the row as it is with its link. */
function refusedOfLink(entries: LinkedEntries, row: DecidedRow): AcceptanceRefusal | undefined {
  const found = entries.get(row.id);
  if (!found) return undefined;
  for (const check of LINK_FACTS) {
    const refused = check({ ...found, row });
    if (refused) return [refused[0] as AcceptanceRefusal[0], { link_id: row.link!.link_id }];
  }
  return undefined;
}

/**
 * What a decision rests on once the message of now is accepted; the days of a pair of the entry stay. So does the
 * card of the decision, unless the row is tied to another one: a message that names it again is not reported.
 */
function acceptedEvidence({ message, own, override }: DecidedRow, old: Evidence): Evidence {
  const { amount, currency, direction, date } = own;
  return {
    ...old,
    account: override.direct_account ?? old.account,
    ...(old.amount === null ? {} : { amount, currency, direction, date }),
    accepted: message,
  };
}

export class EvidenceAcceptance {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { current(owner: string, statementId: string): CurrentStatement },
  ) {}

  /** The entries of the links of the accepted rows, read before the call writes anything. */
  read(owner: string, adjustments: readonly Adjustment[], rows: readonly DecidedRow[]): LinkedEntries {
    const linked = rows.filter((row, index) => adjustments[index].operation === 'accept_evidence' && row.link !== null);
    const statements = new Set(linked.map((row) => row.link!.statement_id));
    const entries = new Map([...statements].flatMap((id) => this.entriesOf(owner, id)));
    return new Map(linked.map((row) => [row.id, entries.get(row.link!.entry_id)!]));
  }

  private entriesOf(owner: string, statementId: string): Array<[string, Pick<Facing, 'entry' | 'account'>]> {
    const current = this.statements.current(owner, statementId);
    const { timezone } = this.host.source(current.account.source);
    const facts = entryFactsOf(current, { timezone, currency: current.statement.currency, merchantOf: this.host.merchantOf(owner) });
    return facts.map((entry) => [entry.entry_id, { entry, account: current.account.id }]);
  }

  refusalOf(entries: LinkedEntries, adjustment: Adjustment, row: DecidedRow): AcceptanceRefusal | undefined {
    if (row.revision !== adjustment.expected_revision) return ['stale', { current_revision: row.revision }];
    if (row.correction) return ['correction_pending', {}];
    if (!row.evidence_changed) return ['no_change', {}];
    return refusedOfLink(entries, row);
  }

  apply(owner: string, adjustment: Adjustment, row: DecidedRow): AdjustResult['adjusted'][number] {
    const { transaction_id: id, operation, reason, evidence } = adjustment;
    const prepared = (sql: string) => this.host.prepared(sql);
    // A call names a transaction once, so the row that was judged is still the stored one.
    const { evidence: decided } = row.override;
    if (decided) writeOverride(prepared, owner, id, { ...row.override, evidence: acceptedEvidence(row, decided) });
    renewMessages(prepared, owner, id);
    const revision = this.host.adjusted(owner, id, {
      operation, actor: 'owner', reason, evidence, old_values: { evidence_changed: true }, new_values: { evidence_changed: false },
    });
    return { transaction_id: id, revision, hidden: row.hidden, evidence_changed: false };
  }
}
