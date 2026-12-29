/**
 * Settlements of linked purchases: the billed amount of an entry over the value of its transaction, and its
 * undoing. A settlement adds nothing to the facts of a transaction; its value stays stored under it.
 */
import type { Adjustment, AdjustResult } from './adjustments';
import { eitherAdopted, evidenceOf, moneyOf, readDecided, renewCorrection, settledValues, withoutTrace, writeOverride, type DecidedRow } from './overrides';
import { formatAmount, minorDigits } from './money';
import { openInvestigations, type OpenInvestigations } from './open-investigations';
import { adoptionFit, settlementFit, showsOriginal } from './settlement-fit';
import { entryFactsOf, type BlockCode, type ComparisonItem, type StatementComparison } from './statement-comparison';
import { pairDays, type EntryFacts } from './statement-match';
import type { CurrentStatement, StatementHost } from './statement-store';

export type SettlementRefusal = [
  list:
    | 'stale' | 'under_investigation' | 'not_linked' | 'hidden' | 'marked_duplicate' | 'no_change' | 'not_adoptable' | 'paired' | 'not_settleable' | 'blocked'
    | 'needs_owner',
  more: Record<string, unknown>,
];

interface Offer { item: ComparisonItem; facts: EntryFacts; blocked: BlockCode[] }

/** The linked entries of a call as the ledger is before it. */
export interface Offers { base: string; entries: Map<string, Offer>; open: OpenInvestigations }

/** What no yes of the owner lifts. */
const FOR_EVERYONE: readonly BlockCode[] = ['draft', 'overlap', 'correction_pending'];

interface Judged extends Offer {
  adjustment: Adjustment; row: DecidedRow; base: string; blocked: BlockCode[];
  /** The other side of a refund pair of the row. */
  otherSide: () => string | undefined;
}

type Check = (judged: Judged) => SettlementRefusal | false;

const shownValue = ({ override, value }: DecidedRow): number | null => override.settlement?.amount ?? value.base_amount;

const unchanged = (billed: number, base: string): SettlementRefusal => ['no_change', { billed_amount: formatAmount(billed, minorDigits(base)) }];

const OF_THE_ROW: readonly Check[] = [
  ({ row }) => row.hidden && ['hidden', {}],
  ({ row }) => row.duplicate_of !== null && ['marked_duplicate', { duplicate_of: row.duplicate_of }],
];

/** Of a settlement that takes the billed amount only. */
const OF_THE_BILLED_AMOUNT: readonly Check[] = [
  ({ row, facts, base }) => shownValue(row) === facts.billed && unchanged(facts.billed, base),
  ({ row, facts, base }) => {
    const { amount, currency } = row.shown;
    const fit = settlementFit(facts, { amount, currency, direction: row.own.direction }, base);
    return !fit.fits && ['not_settleable', { because: fit.because }];
  },
];

/** Of a settlement that also adopts the original of the entry. */
const OF_AN_ADOPTION: readonly Check[] = [
  ({ row, facts, base }) => {
    const adopted = row.override.settlement?.adopted;
    return !!adopted && showsOriginal(facts, adopted) && shownValue(row) === facts.billed && unchanged(facts.billed, base);
  },
  ({ row, facts, base }) => {
    const fit = adoptionFit(facts, {
      direction: row.own.direction, origin: row.origin, own_currency: row.own.currency, corrected_amount: row.corrected?.money != null,
    }, base);
    return !fit.fits && ['not_adoptable', { because: fit.because }];
  },
  ({ otherSide }) => {
    const other = otherSide();
    return other !== undefined && ['paired', { refund_pair: other }];
  },
];

const OF_THE_BLOCKS: readonly Check[] = [
  ({ blocked }) => {
    const codes = blocked.filter((code) => FOR_EVERYONE.includes(code));
    return codes.length > 0 && ['blocked', { blocked_by: codes }];
  },
  ({ adjustment, blocked }) => !adjustment.owner_confirmed && blocked.length > 0 && ['needs_owner', { blocked_by: blocked }],
];

/** Of the entry of the active link, in the order in which a settlement is refused. */
const checksOf = ({ adopt_original: adopts }: Adjustment): readonly Check[] =>
  [...OF_THE_ROW, ...(adopts ? OF_AN_ADOPTION : OF_THE_BILLED_AMOUNT), ...OF_THE_BLOCKS];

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
    return { base: this.host.settings(owner).base_currency, entries, open: openInvestigations(this.sql, owner) };
  }

  private offersOf(owner: string, statementId: string): Array<[string, Offer]> {
    const current = this.statements.current(owner, statementId);
    const { timezone } = this.host.source(current.account.source);
    const facts = entryFactsOf(current, { timezone, currency: current.statement.currency, merchantOf: this.host.merchantOf(owner) });
    const byId = new Map(facts.map((entry) => [entry.entry_id, entry]));
    const codes = this.comparison.settleCodes(owner, statementId);
    return this.comparison.compare(owner, statementId).items.flatMap((item): Array<[string, Offer]> => {
      if (!item.entry) return [];
      const { entry_id: id } = item.entry;
      return [[id, { item, facts: byId.get(id)!, blocked: codes.get(id) ?? [] }]];
    });
  }

  refusalOf(offers: Offers, adjustment: Adjustment, row: DecidedRow): SettlementRefusal | undefined {
    if (row.revision !== adjustment.expected_revision) return ['stale', { current_revision: row.revision }];
    if (adjustment.operation === 'unset_settlement') return refusedUndoing(row);
    const investigation = offers.open.rows.get(row.id);
    if (investigation !== undefined) return ['under_investigation', { investigation_id: investigation }];
    // One answer for every link that is not the row's own, so that it says nothing about the others.
    if (row.link === null || row.link.link_id !== adjustment.link_id) return ['not_linked', {}];
    const offer = offers.entries.get(row.link.entry_id)!;
    const judged = {
      ...offer, adjustment, row, base: offers.base,
      otherSide: () => this.host.otherSideOf(row.id),
    };
    for (const check of checksOf(adjustment)) {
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
    const adopted = eitherAdopted(row, after);
    const revision = this.host.adjusted(owner, id, {
      operation, actor: settles && !adjustment.owner_confirmed ? 'agent' : 'owner', reason, evidence,
      old_values: { ...moneyOf(row, offers.base, adopted) }, new_values: { ...moneyOf(after, offers.base, adopted) },
    });
    return { transaction_id: id, revision, hidden: row.hidden, ...settledValues(after, offers.base, adopted) };
  }

  private readonly sql = (text: string) => this.host.prepared(text);

  /** With the yes of the owner the message of now is the evidence, but for the account: another card stays reported. */
  private settle(owner: string, offers: Offers, { owner_confirmed: confirmed, adopt_original: adopts }: Adjustment, row: DecidedRow): void {
    const { facts } = offers.entries.get(row.link!.entry_id)!;
    const account = row.override.evidence?.account ?? (row.card ?? row.account)!;
    writeOverride(this.sql, owner, row.id, {
      ...row.override,
      settlement: {
        amount: facts.billed, entry: facts.entry_id,
        adopted: adopts ? { amount: facts.amount, currency: facts.currency } : row.override.settlement?.adopted ?? null,
      },
      evidence: confirmed ? evidenceOf(account, row.own, pairDays(facts), row.override.evidence?.accepted ?? null) : row.override.evidence,
    });
    if (confirmed) renewCorrection(this.sql, owner, row);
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
