/**
 * Settlements of linked purchases: the billed amount of an entry over the value of its transaction, and its
 * undoing. A settlement adds nothing to the facts of a transaction; its value stays stored under it.
 */
import type { Adjustment, AdjustResult } from './adjustments';
import { evidenceOf, moneyOf, readDecided, settledValues, withoutTrace, writeOverride, type DecidedRow } from './overrides';
import { formatAmount, minorDigits } from './money';
import { settlementFit } from './settlement-fit';
import { entryFactsOf, type BlockCode, type ComparisonItem, type StatementComparison } from './statement-comparison';
import { pairDays, type EntryFacts } from './statement-match';
import type { CurrentStatement, StatementHost } from './statement-store';

export type SettlementRefusal = [
  list: 'stale' | 'not_linked' | 'hidden' | 'marked_duplicate' | 'no_change' | 'not_settleable' | 'blocked' | 'needs_owner',
  more: Record<string, unknown>,
];

interface Offer { item: ComparisonItem; facts: EntryFacts }

/** The linked entries of a call as the ledger is before it. */
export interface Offers { base: string; entries: Map<string, Offer> }

/** What no yes of the owner lifts. */
const FOR_EVERYONE: readonly BlockCode[] = ['draft', 'overlap', 'correction_pending'];

interface Judged extends Offer { adjustment: Adjustment; row: DecidedRow; base: string; blocked: BlockCode[] }

type Check = (judged: Judged) => SettlementRefusal | false;

const shownAmount = ({ override, value }: DecidedRow): number | null => override.settlement?.amount ?? value.base_amount;

/** Of the entry of the active link, in the order in which a settlement is refused. */
const CHECKS: readonly Check[] = [
  ({ row }) => row.hidden && ['hidden', {}],
  ({ row }) => row.duplicate_of !== null && ['marked_duplicate', { duplicate_of: row.duplicate_of }],
  ({ row, facts, base }) => shownAmount(row) === facts.billed
    && ['no_change', { billed_amount: formatAmount(facts.billed, minorDigits(base)) }],
  ({ row, facts, base }) => {
    const { amount, currency } = row.shown;
    const fit = settlementFit(facts, { amount, currency, direction: row.own.direction }, base);
    return !fit.fits && ['not_settleable', { because: fit.because }];
  },
  ({ blocked }) => {
    const codes = blocked.filter((code) => FOR_EVERYONE.includes(code));
    return codes.length > 0 && ['blocked', { blocked_by: codes }];
  },
  ({ adjustment, blocked }) => !adjustment.owner_confirmed && blocked.length > 0 && ['needs_owner', { blocked_by: blocked }],
];

function refusedUndoing(row: DecidedRow): SettlementRefusal | undefined {
  return row.override.settlement === null ? ['no_change', {}] : undefined;
}

export class StatementSettlements {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { current(owner: string, statementId: string): CurrentStatement },
    private readonly comparison: StatementComparison,
  ) {}

  /** One comparison for each statement that the links of the rows name, as the ledger is before the call. */
  read(owner: string, adjustments: readonly Adjustment[], rows: readonly DecidedRow[]): Offers {
    const statements = new Set(adjustments.flatMap(({ operation }, index) => {
      const link = rows[index].link;
      return operation === 'set_settlement' && link ? [link.statement_id] : [];
    }));
    const entries = new Map([...statements].flatMap((id) => this.offersOf(owner, id)));
    return { base: this.host.settings(owner).base_currency, entries };
  }

  private offersOf(owner: string, statementId: string): Array<[string, Offer]> {
    const current = this.statements.current(owner, statementId);
    const { timezone } = this.host.source(current.account.source);
    const facts = entryFactsOf(current, { timezone, currency: current.statement.currency, merchantOf: this.host.merchantOf(owner) });
    const byId = new Map(facts.map((entry) => [entry.entry_id, entry]));
    return this.comparison.compare(owner, statementId).items.flatMap((item): Array<[string, Offer]> => (
      item.entry ? [[item.entry.entry_id, { item, facts: byId.get(item.entry.entry_id)! }]] : []
    ));
  }

  refusalOf(offers: Offers, adjustment: Adjustment, row: DecidedRow): SettlementRefusal | undefined {
    if (row.revision !== adjustment.expected_revision) return ['stale', { current_revision: row.revision }];
    if (adjustment.operation === 'unset_settlement') return refusedUndoing(row);
    // One answer for every link that is not the row's own, so that it says nothing about the others.
    if (row.link === null || row.link.link_id !== adjustment.link_id) return ['not_linked', {}];
    const offer = offers.entries.get(row.link.entry_id)!;
    const judged = { ...offer, adjustment, row, base: offers.base, blocked: offer.item.automatic_action!.blocked_by };
    for (const check of CHECKS) {
      const found = check(judged);
      if (found) return found;
    }
    return undefined;
  }

  apply(owner: string, offers: Offers, adjustment: Adjustment, row: DecidedRow): AdjustResult['adjusted'][number] {
    const { transaction_id: id, operation, reason, evidence } = adjustment;
    const settles = operation === 'set_settlement';
    if (settles) this.settle(owner, offers, adjustment, row);
    else this.takeBack(owner, row);
    const after = readDecided(this.sql, owner, id)!;
    const revision = this.host.adjusted(owner, id, {
      operation, actor: settles && !adjustment.owner_confirmed ? 'agent' : 'owner', reason, evidence,
      old_values: { ...moneyOf(row, offers.base) }, new_values: { ...moneyOf(after, offers.base) },
    });
    return { transaction_id: id, revision, hidden: row.hidden, ...settledValues(after, offers.base) };
  }

  private readonly sql = (text: string) => this.host.prepared(text);

  /** With the yes of the owner the message of now is the evidence, but for the account: another card stays reported. */
  private settle(owner: string, offers: Offers, { owner_confirmed: confirmed }: Adjustment, row: DecidedRow): void {
    const { facts } = offers.entries.get(row.link!.entry_id)!;
    const account = row.override.evidence?.account ?? (row.card ?? row.account)!;
    writeOverride(this.sql, owner, row.id, {
      ...row.override,
      settlement: { amount: facts.billed, entry: facts.entry_id, adopted: row.override.settlement?.adopted ?? null },
      evidence: confirmed ? evidenceOf(account, row.own, pairDays(facts)) : row.override.evidence,
    });
    this.remember(owner, row, false);
  }

  private takeBack(owner: string, row: DecidedRow): void {
    const bare = { ...row.override, settlement: null };
    writeOverride(this.sql, owner, row.id, row.link ? bare : withoutTrace(row.origin, bare));
    this.remember(owner, row, true);
  }

  /** Whether the owner took a settlement of the link back; a pair without a link remembers nothing. */
  private remember(owner: string, { link }: DecidedRow, reversed: boolean): void {
    if (!link) return;
    this.host.prepared('UPDATE ledger_statement_matches SET settlement_reversed = ? WHERE owner = ? AND link_id = ?')
      .run(reversed ? 1 : 0, owner, link.link_id);
  }
}
