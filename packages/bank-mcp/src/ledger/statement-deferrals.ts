/** The payments that the owner left to another bill, which only this module writes. */
import type Database from 'better-sqlite3';
import { LedgerError } from './errors';
import { NAMED_RECORD } from './filter-sql';
import { openInvestigations } from './open-investigations';
import type { ComparisonItem, StatementComparison } from './statement-comparison';
import { relationOf, type RowFacts } from './statement-match';
import type { CurrentStatement, StatementHost } from './statement-store';
import type { WriteKeys } from './ledger-store';

export type DeferredTo = 'next_bill' | 'elsewhere';

/** One element of `deferrals` of a row. */
export interface DeferralRecord { statement_id: string; to: DeferredTo; reason: string; deferred_at: number }

type Sql = (text: string) => Database.Statement;

/** The name of the guard of these writes. */
export const DEFERRING = 'Deferring payments';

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

/** A saved statement with a known period, as the next one of another is chosen. */
export interface CoveredBill { statement_id: string; cards: ReadonlyArray<string | null>; from: string; to: string }

/** The bill that a payment deferred by `deferring` is on. `bills` have a known period and are in the order of saving. */
export function nextCovered(
  account: string, bills: readonly CoveredBill[], deferring: string, row: Pick<RowFacts, 'account' | 'card'>,
): string | null {
  const own = bills.find((bill) => bill.statement_id === deferring);
  if (!own) return null;
  const later = bills.filter((bill) => bill.to > own.to && bill.cards.some((card) => relationOf(row, card, account) !== null));
  // The sort is stable, so that the first saved wins of two with the same days.
  later.sort((a, b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from));
  return later[0]?.statement_id ?? null;
}

/** The payments that this statement deferred, by id. */
export function ownDeferrals(sql: Sql, statementId: string): Map<string, DeferredTo> {
  const found = sql('SELECT transaction_id, kind FROM ledger_statement_deferrals WHERE statement = ?').all(statementId) as Array<{
    transaction_id: string; kind: DeferredTo;
  }>;
  return new Map(found.map(({ transaction_id, kind }) => [transaction_id, kind]));
}

const RECORD = `
  LEFT JOIN ledger_accounts a ON a.id = `;
const ACCOUNT_AND_CARD = `
  CASE WHEN a.id IS NULL THEN NULL ELSE COALESCE(a.parent, a.id) END AS account,
  CASE WHEN a.parent IS NULL THEN NULL ELSE a.id END AS card`;

const BILLS = `
  SELECT s.id AS statement_id, s.account, s.cards, v.period_from AS "from", v.period_to AS "to"
  FROM ledger_statements s JOIN ledger_statement_versions v ON v.statement = s.id AND v.version = s.current_version
  WHERE s.owner = ? AND v.period_from IS NOT NULL AND v.period_to IS NOT NULL ORDER BY s.seq`;

const TO_THE_NEXT = `
  SELECT d.statement, d.transaction_id, s.account AS bill_account, ${ACCOUNT_AND_CARD}
  FROM ledger_statement_deferrals d
  JOIN ledger_statements s ON s.id = d.statement
  JOIN ledger_transactions t ON t.id = d.transaction_id
  ${RECORD}COALESCE(t.direct_account, ${NAMED_RECORD})
  WHERE d.owner = @owner AND d.kind = 'next_bill' AND d.statement <> @statement
    AND s.account = (SELECT account FROM ledger_statements WHERE id = @statement)`;

/** The payments that other statements of its account deferred to this one. */
export function deferredTo(sql: Sql, owner: string, statementId: string): Set<string> {
  const rows = sql(TO_THE_NEXT).all({ owner, statement: statementId }) as Array<
    Pick<RowFacts, 'account' | 'card'> & { statement: string; transaction_id: string; bill_account: string }>;
  if (rows.length === 0) return new Set();
  const bills = (sql(BILLS).all(owner) as Array<Omit<CoveredBill, 'cards'> & { account: string; cards: string }>)
    .map((bill) => ({ ...bill, cards: (JSON.parse(bill.cards) as string[]).map((card) => card || null) }));
  const of = bills.filter((bill) => bill.account === rows[0].bill_account);
  return new Set(rows.filter((row) => nextCovered(row.bill_account, of, row.statement, row) === statementId)
    .map((row) => row.transaction_id));
}

/**
 * What the payments `@ids` show without a link, without what a deleted statement left and without a settlement. The record
 * of a bank message is that of the owner's last assignment unless it was reverted, else the one its identifier names.
 */
export const BARE_FACTS = `
  SELECT t.id AS transaction_id, COALESCE(t.corrected_amount, t.amount) AS amount,
    COALESCE(t.corrected_currency, t.currency) AS currency, t.direction, COALESCE(t.corrected_date, t.date) AS date,
    ${ACCOUNT_AND_CARD}
  FROM ledger_transactions t
  ${RECORD}CASE WHEN t.origin <> 'line' THEN t.direct_account ELSE COALESCE((
      SELECT CASE WHEN h.operation = 'assign'
        THEN COALESCE(json_extract(h.new_values, '$.card_id'), json_extract(h.new_values, '$.account_id')) END
      FROM ledger_adjustments h WHERE h.transaction_id = t.id AND h.operation IN ('assign', 'revert')
      ORDER BY h.revision DESC LIMIT 1
    ), ${NAMED_RECORD}) END
  WHERE t.id IN (SELECT value FROM json_each(@ids))`;

const CHANGED = ['amount', 'currency', 'direction', 'date', 'account', 'card'].map((name) => `f.${name} IS NOT d.${name}`).join(' OR ');

const END_CHANGED = `
  DELETE FROM ledger_statement_deferrals AS d WHERE d.owner = @owner AND (
    EXISTS (SELECT 1 FROM (${BARE_FACTS}) f WHERE f.transaction_id = d.transaction_id AND (${CHANGED}))
    OR EXISTS (
      SELECT 1 FROM ledger_statement_matches m
      JOIN ledger_statement_entries n ON n.id = m.entry
      JOIN ledger_statement_versions v ON v.id = n.version
      WHERE m.transaction_id = d.transaction_id AND m.state = 'active' AND v.statement = d.statement))`;

export interface DeferredPayment { transaction_id: string; expected_revision: number }

export interface Deferring { statementId: string; comparisonToken: string; transactions: DeferredPayment[]; reason: string }

export interface Deferred {
  statement_id: string;
  deferred: Array<{ transaction_id: string; revision: number; to: DeferredTo; deferred_at: number }>;
}

export interface Undeferred { statement_id: string; undeferred: Array<{ transaction_id: string; revision: number }> }

/** What the refusals of one payment are judged by. */
interface Judged {
  revision: number;
  expected: number;
  investigation: string | undefined;
  deferred: DeferredTo | undefined;
  /** The item of a transaction that no entry names, else that of an entry that names it. */
  item: ComparisonItem | undefined;
  to: DeferredTo;
  current: CurrentStatement;
}

type Refusal = [reason: string, more?: Record<string, unknown>];
type Check = (judged: Judged) => Refusal | false;

const stale: Check = ({ revision, expected }) => revision !== expected && ['stale', { current_revision: revision }];

const isLeftOver = (item: ComparisonItem | undefined): boolean => item?.entry === null && item.result === 'ledger_only';

const notLedgerOnly: Check = ({ item }) => {
  if (isLeftOver(item)) return false;
  return ['not_ledger_only', item && { result: item.result, reasons: item.reasons }];
};

/** A payment of a card or account of a section, with a day in the period. */
function belongsHere({ item, current }: Judged): boolean {
  const [row] = item!.transactions;
  const { sections, period_from, period_to } = current.statement;
  const at = { account: row.account_id, card: row.card_id };
  const own = sections.some(({ card_id }) => relationOf(at, card_id, current.account.id) === 'own');
  return own && period_from !== null && period_to !== null && row.date >= period_from && row.date <= period_to;
}

const DEFER_CHECKS: readonly Check[] = [
  stale,
  ({ investigation }) => investigation !== undefined && ['under_investigation', { investigation_id: investigation }],
  ({ deferred }) => deferred !== undefined && ['already_deferred', { to: deferred }],
  notLedgerOnly,
  ({ to, item }) => to === 'next_bill' && item!.transactions[0].account_id === null && ['unassigned'],
  (judged) => judged.to === 'elsewhere' && belongsHere(judged) && ['belongs_here'],
];

const UNDEFER_CHECKS: readonly Check[] = [stale, ({ deferred }) => deferred === undefined && ['not_deferred']];

function firstRefusal(checks: readonly Check[], judged: Judged): Refusal | undefined {
  for (const check of checks) {
    const found = check(judged);
    if (found) return found;
  }
  return undefined;
}

const itemNaming = (items: readonly ComparisonItem[], id: string): ComparisonItem | undefined => {
  const naming = items.filter((item) => item.transactions.some((row) => row.id === id));
  return naming.find((item) => item.entry === null) ?? naming[0];
};

export class StatementDeferrals {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { current(owner: string, statementId: string): CurrentStatement },
    private readonly comparison: StatementComparison,
  ) {}

  defer(owner: string, request: Deferring & { to: DeferredTo }, keys: WriteKeys): Deferred {
    return this.host.write(owner, keys, () => {
      const { statementId, to, reason } = request;
      const { items, current } = this.begin(owner, request);
      if (current.blocked.length > 0) {
        throw new LedgerError('conflict', 'A payment of this statement cannot be deferred now, so nothing was stored.', {
          action: 'Correct the draft or confirm the overlap first.',
          details: { reason: 'blocked', blocked_by: current.blocked },
        });
      }
      this.judge(owner, request, DEFER_CHECKS, { items, current, to });
      const deferredAt = this.host.now();
      const facts = this.host.prepared(BARE_FACTS)
        .all({ ids: JSON.stringify(request.transactions.map((one) => one.transaction_id)) }) as Array<Record<string, unknown>>;
      const insert = this.host.prepared(`
        INSERT INTO ledger_statement_deferrals
          (statement, transaction_id, owner, kind, reason, deferred_at, amount, currency, direction, date, account, card)
        VALUES (@statement, @transaction_id, @owner, @kind, @reason, @at, @amount, @currency, @direction, @date, @account, @card)
      `);
      const deferred = request.transactions.map(({ transaction_id }) => {
        insert.run({
          ...facts.find((one) => one.transaction_id === transaction_id), statement: statementId, owner, kind: to, reason, at: deferredAt,
        });
        const revision = this.record(owner, transaction_id, 'defer', reason, statementId, to);
        return { transaction_id, revision, to, deferred_at: deferredAt };
      });
      return { statement_id: statementId, deferred };
    });
  }

  undefer(owner: string, request: Deferring, keys: WriteKeys): Undeferred {
    return this.host.write(owner, keys, () => {
      const { statementId, reason } = request;
      const { items, current } = this.begin(owner, request);
      const kinds = ownDeferrals(this.sql, statementId);
      this.judge(owner, request, UNDEFER_CHECKS, { items, current, to: 'next_bill' });
      const end = this.host.prepared('DELETE FROM ledger_statement_deferrals WHERE statement = ? AND transaction_id = ?');
      const undeferred = request.transactions.map(({ transaction_id }) => {
        end.run(statementId, transaction_id);
        const revision = this.record(owner, transaction_id, 'undefer', reason, statementId, kinds.get(transaction_id)!);
        return { transaction_id, revision };
      });
      return { statement_id: statementId, undeferred };
    });
  }

  /** Ends each deferral whose payment shows other facts than when it was deferred, or is linked on the deferring statement. */
  endChanged(owner: string): void {
    const ids = this.host.prepared('SELECT DISTINCT transaction_id FROM ledger_statement_deferrals WHERE owner = ?')
      .pluck().all(owner) as string[];
    if (ids.length > 0) this.host.prepared(END_CHANGED).run({ owner, ids: JSON.stringify(ids) });
  }

  private readonly sql = (text: string) => this.host.prepared(text);

  /** The guard, the statement and the comparison that the token names. */
  private begin(owner: string, { statementId, comparisonToken }: Deferring): { items: ComparisonItem[]; current: CurrentStatement } {
    this.host.requireWrites(DEFERRING);
    this.host.settings(owner);
    const current = this.statements.current(owner, statementId);
    return { items: this.comparison.requireCurrent(owner, statementId, comparisonToken).items, current };
  }

  /** `not_found` for a payment of nobody here, else the refusals of all of them together. */
  private judge(
    owner: string, { statementId, transactions }: Deferring, checks: readonly Check[],
    bill: { items: readonly ComparisonItem[]; current: CurrentStatement; to: DeferredTo },
  ): void {
    const stored = this.host.prepared('SELECT revision FROM ledger_transactions WHERE owner = ? AND id = ?').pluck();
    const revisions = transactions.map(({ transaction_id }, index) => {
      const revision = stored.get(owner, transaction_id) as number | undefined;
      if (revision === undefined) {
        throw new LedgerError('not_found', 'No such transaction.', { details: { field: `transactions[${index}].transaction_id` } });
      }
      return revision;
    });
    const open = openInvestigations(this.sql, owner);
    const kinds = ownDeferrals(this.sql, statementId);
    const refused = transactions.flatMap(({ transaction_id, expected_revision }, index) => {
      const found = firstRefusal(checks, {
        revision: revisions[index], expected: expected_revision, investigation: open.rows.get(transaction_id),
        deferred: kinds.get(transaction_id), item: itemNaming(bill.items, transaction_id), to: bill.to, current: bill.current,
      });
      if (!found) return [];
      const [reason, more] = found;
      return [{ field: `transactions[${index}].transaction_id`, transaction_id, reason, ...more }];
    });
    if (refused.length === 0) return;
    throw new LedgerError('conflict', 'These payments do not fit, so nothing was stored.', {
      action: 'Show the owner why each one does not fit.',
      details: { refused },
    });
  }

  private record(owner: string, id: string, operation: 'defer' | 'undefer', reason: string, statement_id: string, to: DeferredTo): number {
    const deferred = operation === 'defer';
    return this.host.adjusted(owner, id, {
      operation, actor: 'owner', reason, evidence: `Statement ${statement_id}`,
      old_values: { deferred: !deferred, statement_id, to }, new_values: { deferred, statement_id, to },
    });
  }
}
