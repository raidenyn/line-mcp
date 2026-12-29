/**
 * Links of statement entries to transactions that are there already. A link lays the printed purchase day and, on a
 * row without one, the account of the bill over a transaction, and keeps what was there, so that an unlink puts
 * exactly that back. Neither adds nor removes a transaction.
 */
import { randomUUID } from 'crypto';
import { LedgerError } from './errors';
import type { WriteKeys } from './ledger-store';
import {
  eitherAdopted, eitherSettled, evidenceOf, moneyOf, parseOverride, purchaseOf, readDecided, sameOriginal, shownValues, stillAccepted, storedOverride, withoutTrace,
  writeOverride, type DecidedRow, type Named,
  type MoneyValues, type Override,
  type Prepared as SqlOf, renewCorrection,
} from './overrides';
import { openInvestigations } from './open-investigations';
import { entryFactsOf, type Comparison, type ComparisonItem, type StatementComparison } from './statement-comparison';
import { pairDays, relationOf, type EntryFacts } from './statement-match';
import type { CurrentStatement, StatementHost } from './statement-store';
import { isDay } from './validation';

export interface LinkPair { entry_id: string; transaction_id: string; owner_confirmed: boolean; reason: string | null }
export interface Target { statementId: string; token: string }

export interface LinkedPair {
  entry_id: string; transaction_id: string; link_id: string; link_revision: number; revision: number;
  date: string; occurred_at: number | null; account_id: string | null; card_id: string | null;
}
export interface LinkAnswer { statement_id: string; linked: LinkedPair[] }
export type UnlinkAnswer = { statement_id: string } & LinkedPair;

export type PairRefusal = 'entry_linked' | 'transaction_linked' | 'wrong_source' | 'wrong_account' | 'hidden'
  | 'marked_duplicate' | 'correction_pending' | 'direction_differs' | 'amount_differs' | 'not_compared' | 'not_certain'
  | 'under_investigation';

/** `active`: a link. `reference`: an informational entry that names a transaction and changes nothing of it. */
export type MatchState = 'active' | 'reference';

export interface ActiveLink {
  link_id: string; revision: number; entry_id: string; transaction_id: string; replaced: Override;
  /** As the entry prints it, complete or not. */
  transaction_date: string | null;
}

export const LINK_WRITES = 'Linking and unlinking statement entries';
const CERTAIN = 'The comparison gives this as the only pair that fits.';
const DELETED = 'The statement was deleted.';

/** An entry, the transaction it would be linked to and the account of the statement. */
export interface Facing { entry: EntryFacts; row: DecidedRow; account: string }

/** One pair of a call with all that says whether it fits, as the ledger is before the call. */
interface Prepared extends Facing {
  pair: LinkPair;
  item: ComparisonItem;
  source: number;
  /** An item of the comparison names the transaction. */
  compared: boolean;
  /** The open investigation of the entry or the transaction. */
  investigation: string | undefined;
}

type Check = (prepared: Prepared) => [PairRefusal, Record<string, unknown>?] | false;

/** Whether the comparison would link exactly these two by itself. */
function certain({ item, row }: Prepared): boolean {
  const { action, allowed } = item.automatic_action!;
  return action === 'link' && allowed && item.transactions.length === 1 && item.transactions[0].id === row.id;
}

type FactCheck = (pair: Facing) => ReturnType<Check>;

/** Whether a settlement lies over the row that the link did not find there. */
const settledSince = ({ settlement }: Override, replaced: Override): boolean =>
  settlement !== null && (settlement.amount !== replaced.settlement?.amount || settlement.entry !== replaced.settlement?.entry
    || !sameOriginal(settlement.adopted, replaced.settlement.adopted));

/** The checks of the facts of a pair that an acceptance of changed evidence asks too. */
export const wrongAccount: FactCheck = ({ row, entry, account }) =>
  relationOf(row, entry.card_id, account) === null && ['wrong_account'];
export const directionDiffers: FactCheck = ({ row, entry }) => row.own.direction !== entry.direction && ['direction_differs'];
export const amountDiffers: FactCheck = ({ row, entry }) =>
  row.shown.currency === entry.currency && row.shown.amount !== entry.amount && ['amount_differs'];

/** Whether the facts of the two fit; a link and a move of one share these, in this order. */
export const FACT_CHECKS: readonly FactCheck[] = [
  wrongAccount,
  ({ row }) => row.hidden && ['hidden'],
  ({ row }) => row.duplicate_of !== null && ['marked_duplicate', { duplicate_of: row.duplicate_of }],
  ({ row }) => row.correction && ['correction_pending'],
  directionDiffers,
  amountDiffers,
];

/** In the order in which a pair is refused: the first that holds is its reason. */
const CHECKS: readonly Check[] = [
  ({ investigation }) => investigation !== undefined && ['under_investigation', { investigation_id: investigation }],
  ({ item }) => item.link !== null && ['entry_linked', { link_id: item.link.link_id }],
  ({ row, entry }) => !entry.informational && row.link !== null && ['transaction_linked', { link_id: row.link.link_id, statement_id: row.link.statement_id }],
  ({ row, source }) => row.source !== source && ['wrong_source'],
  ...FACT_CHECKS,
  ({ compared }) => !compared && ['not_compared'],
  (prepared) => !prepared.pair.owner_confirmed && !certain(prepared) && ['not_certain', {
    result: prepared.item.result, reasons: prepared.item.reasons, blocked_by: prepared.item.automatic_action!.blocked_by,
  }],
];

function refusalOf(prepared: Prepared, index: number): Record<string, unknown> | undefined {
  for (const check of CHECKS) {
    const found = check(prepared);
    if (!found) continue;
    const [reason, more] = found;
    const { entry_id, transaction_id } = prepared.pair;
    return { field: `links[${index}]`, entry_id, transaction_id, reason, ...more };
  }
  return undefined;
}

function requireFitting(pairs: readonly Prepared[]): void {
  const refused = pairs.map(refusalOf).filter((found) => found !== undefined);
  if (refused.length === 0) return;
  throw new LedgerError('conflict', 'A pair cannot be linked, so nothing was stored.', {
    action: 'Show the owner the refused pairs. A pair that is not certain can be sent with owner_confirmed and their reason.',
    details: { refused },
  });
}

/** What a link lays over the transaction of a pair. */
export function laidOver({ entry, row, account }: Facing, accepted: Named | null = stillAccepted(row)): Override {
  const { purchase_date, purchase_at, direct_account } = row.override;
  const unassigned = row.origin === 'line' && row.account === null;
  const direct = unassigned ? entry.card_id ?? account : direct_account;
  const decided = unassigned ? direct! : (row.card ?? row.account)!;
  return {
    ...(purchaseOf(entry, row) ?? { purchase_date, purchase_at }),
    direct_account: direct,
    evidence: evidenceOf(decided, row.own, pairDays(entry), accepted),
    settlement: row.override.settlement,
  };
}

/** The transaction as it would be without its active link, of whatever statement; inside a write, which it leaves as it was. */
export function withoutLink(sql: SqlOf, owner: string, id: string): DecidedRow {
  const row = readDecided(sql, owner, id)!;
  if (row.link === null) return row;
  const replaced = sql('SELECT replaced FROM ledger_statement_matches WHERE owner = ? AND link_id = ?')
    .pluck().get(owner, row.link.link_id) as string;
  writeOverride(sql, owner, id, parseOverride(replaced));
  const bare = readDecided(sql, owner, id)!;
  writeOverride(sql, owner, id, row.override);
  return bare;
}

const unknown = (field: string): LedgerError =>
  new LedgerError('not_found', 'No such entry of this statement or transaction.', { details: { field } });

/** Makes the pair of an entry and a transaction active; `replaced` is what an unlink of a link puts back. */
export function writeMatch(
  host: Pick<StatementHost, 'prepared' | 'now'>, owner: string, entry: string, id: string, replaced: Override | null,
  { state = 'active', reversed = false, added = false }: { state?: MatchState; reversed?: boolean; added?: boolean } = {},
): { link_id: string; revision: number } {
  return host.prepared(`
    INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at, link_id, replaced, settlement_reversed, added)
    VALUES (@owner, @entry, @id, @state, @now, @now, @link_id, @replaced, @reversed, @added)
    ON CONFLICT (entry, transaction_id) DO UPDATE SET state = excluded.state, link_id = COALESCE(link_id, excluded.link_id),
      revision = revision + 1, replaced = excluded.replaced, updated_at = excluded.updated_at,
      settlement_reversed = excluded.settlement_reversed, added = MAX(added, excluded.added)
    RETURNING link_id, revision
  `).get({
    owner, entry, id, state, now: host.now(), link_id: randomUUID(), replaced: replaced === null ? null : storedOverride(replaced),
    reversed: reversed ? 1 : 0, added: added ? 1 : 0,
  }) as { link_id: string; revision: number };
}

/** Throws `stale_link` unless the link or reference is there with that revision. */
function requireUnlinkable(found: { state: string; revision: number }, expected: number): void {
  const active = found.state === 'active' || found.state === 'reference';
  if (active && found.revision === expected) return;
  throw new LedgerError('conflict', 'The link has changed since it was read.', {
    action: 'Compare again and show the owner what differs.',
    details: { reason: 'stale_link', current_revision: found.revision, active },
  });
}

export class StatementLinks {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { current(owner: string, statementId: string): CurrentStatement },
    private readonly comparison: StatementComparison,
  ) {}

  /** Links all pairs or none. */
  link(owner: string, target: Target, pairs: readonly LinkPair[], keys: WriteKeys): LinkAnswer {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(LINK_WRITES);
      const comparison = this.comparison.requireCurrent(owner, target.statementId, target.token);
      const current = this.statements.current(owner, target.statementId);
      this.requireUnblocked(current);
      const prepared = this.prepare(owner, current, comparison, pairs);
      requireFitting(prepared);
      return { statement_id: target.statementId, linked: prepared.map((one) => this.apply(owner, one)) };
    });
  }

  /** Puts back what the transaction had, and keeps the pairing as rejected. */
  unlink(
    owner: string, target: Target, link: { link_id: string; expected_revision: number; reason: string }, keys: WriteKeys,
  ): UnlinkAnswer {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(LINK_WRITES);
      this.comparison.requireCurrent(owner, target.statementId, target.token);
      const found = this.match(owner, target.statementId, link.link_id);
      requireUnlinkable(found, link.expected_revision);
      const { entry_id: entry, transaction_id: id } = found;
      const before = this.row(owner, id)!;
      if (found.state === 'active') writeOverride(this.sql, owner, id, parseOverride(found.replaced!));
      this.host.prepared(`
        UPDATE ledger_statement_matches SET state = 'rejected', revision = revision + 1, replaced = NULL, updated_at = ?
        WHERE owner = ? AND link_id = ?
      `).run(this.host.now(), owner, link.link_id);
      const after = this.row(owner, id)!;
      // A reference laid nothing over its transaction, so there is nothing to keep in its history.
      const revision = found.state === 'reference'
        ? after.revision
        : this.history(owner, 'unlink', { id, link_id: link.link_id, reason: link.reason }, before, after);
      return {
        statement_id: target.statementId, entry_id: entry, transaction_id: id, link_id: link.link_id,
        link_revision: found.revision + 1, revision, ...shownValues(after),
      };
    });
  }

  /** The active links of a statement, by id. */
  active(owner: string, statementId: string): ActiveLink[] {
    const rows = this.host.prepared(`
      SELECT m.link_id, m.revision, m.entry AS entry_id, m.transaction_id, m.replaced, e.transaction_date
      FROM ledger_statement_matches m
      JOIN ledger_statement_entries e ON e.id = m.entry
      JOIN ledger_statement_versions v ON v.id = e.version
      WHERE m.owner = ? AND v.statement = ? AND m.state = 'active' AND m.link_id IS NOT NULL
      ORDER BY m.link_id
    `).all(owner, statementId) as Array<Omit<ActiveLink, 'replaced'> & { replaced: string }>;
    return rows.map(({ replaced, ...link }) => ({ ...link, replaced: parseOverride(replaced) }));
  }

  /**
   * Called by the deletion of a statement before its matches go. The date, account and settlement stay, with the
   * evidence; a link that laid nothing over its transaction gives back the evidence from before it, unless a
   * settlement was made on it or the present evidence holds an accepted message.
   */
  release(owner: string, statementId: string): void {
    for (const link of this.active(owner, statementId)) {
      const { link_id, transaction_id: id, replaced, transaction_date: printed } = link;
      const before = this.row(owner, id)!;
      const dated = printed !== null && isDay(printed);
      if (!dated && before.override.direct_account === replaced.direct_account && !settledSince(before.override, replaced)) {
        const evidence = before.override.evidence?.accepted ? before.override.evidence : replaced.evidence;
        writeOverride(this.sql, owner, id, withoutTrace(before.origin, { ...before.override, evidence }));
      }
      this.history(owner, 'statement_deleted', { id, link_id, reason: DELETED }, before, before);
    }
  }

  private readonly sql = (text: string) => this.host.prepared(text);

  private requireUnblocked({ blocked }: CurrentStatement): void {
    if (blocked.length === 0) return;
    throw new LedgerError('conflict', 'Nothing of this statement can be linked.', {
      action: 'Tell the owner what blocks it: a draft is completed first; two overlapping statements that are two bills are confirmed with confirm_overlap, and of one bill saved twice one is deleted.',
      details: { reason: 'blocked', blocked_by: blocked },
    });
  }

  private row(owner: string, id: string): DecidedRow | undefined {
    return readDecided(this.sql, owner, id);
  }

  /** Each pair with what the comparison says of it; `not_found` for an id that does not belong here. */
  private prepare(owner: string, current: CurrentStatement, comparison: Comparison, pairs: readonly LinkPair[]): Prepared[] {
    const { timezone } = this.host.source(current.account.source);
    const facts = entryFactsOf(current, { timezone, currency: current.statement.currency, merchantOf: this.host.merchantOf(owner) });
    const entries = new Map(facts.map((entry) => [entry.entry_id, entry]));
    const items = new Map(comparison.items.flatMap((item) => (item.entry ? [[item.entry.entry_id, item] as const] : [])));
    const compared = new Set(comparison.items.flatMap((item) => item.transactions.map(({ id }) => id)));
    const open = openInvestigations(this.sql, owner);
    return pairs.map((pair, index) => {
      const entry = entries.get(pair.entry_id);
      if (!entry) throw unknown(`links[${index}].entry_id`);
      const row = this.row(owner, pair.transaction_id);
      if (!row) throw unknown(`links[${index}].transaction_id`);
      return {
        pair, entry, row, item: items.get(pair.entry_id)!, compared: compared.has(row.id),
        account: current.account.id, source: current.account.source,
        investigation: open.rows.get(row.id) ?? open.entries.get(entry.entry_id),
      };
    });
  }

  private apply(owner: string, prepared: Prepared): LinkedPair {
    const { pair, row } = prepared;
    const id = row.id;
    if (prepared.entry.informational) return this.refer(owner, prepared);
    writeOverride(this.sql, owner, id, laidOver(prepared));
    renewCorrection(this.sql, owner, row);
    const match = writeMatch(this.host, owner, pair.entry_id, id, row.override);
    const after = this.row(owner, id)!;
    const revision = this.history(owner, 'link', {
      id, link_id: match.link_id, entry_id: pair.entry_id, reason: pair.reason ?? CERTAIN, actor: pair.owner_confirmed ? 'owner' : 'agent',
    }, row, after);
    return {
      entry_id: pair.entry_id, transaction_id: id, link_id: match.link_id, link_revision: match.revision, revision,
      ...shownValues(after),
    };
  }

  /** A match with the state reference, which lays nothing over the transaction. */
  private refer(owner: string, { pair, row }: Prepared): LinkedPair {
    const match = writeMatch(this.host, owner, pair.entry_id, row.id, null, { state: 'reference' });
    return {
      entry_id: pair.entry_id, transaction_id: row.id, link_id: match.link_id, link_revision: match.revision,
      revision: row.revision, ...shownValues(row),
    };
  }

  /** One entry of the history of a transaction, with whether it was linked before and after. */
  history(
    owner: string, operation: 'link' | 'unlink' | 'relink' | 'statement_deleted',
    { id, link_id, entry_id, reason, actor = 'owner' }: {
      id: string; link_id: string; entry_id?: string; reason: string; actor?: 'owner' | 'agent';
    },
    before: DecidedRow, after: DecidedRow,
  ): number {
    // A move ends one link and makes another: the transaction was linked and stays so.
    const [was, is] = { link: [false, true], relink: [true, true], unlink: [true, false], statement_deleted: [true, false] }[operation];
    const money = this.moneyValues(owner, before, after);
    return this.host.adjusted(owner, id, {
      operation, actor, reason,
      evidence: entry_id === undefined ? `Link ${link_id}` : `Statement entry ${entry_id}`,
      old_values: { linked: was, ...shownValues(before), ...money(before) },
      new_values: { linked: is, ...shownValues(after), ...money(after) },
    });
  }

  private moneyValues(owner: string, before: DecidedRow, after: DecidedRow): (row: DecidedRow) => Partial<MoneyValues> {
    if (!eitherSettled(before, after)) return () => ({});
    const base = this.host.settings(owner).base_currency;
    const adopted = eitherAdopted(before, after);
    return (row) => moneyOf(row, base, adopted);
  }

  /** The match of a link id whose entry belongs to the statement. */
  private match(owner: string, statementId: string, linkId: string) {
    const found = this.host.prepared(`
      SELECT m.entry AS entry_id, m.transaction_id, m.state, m.revision, m.replaced
      FROM ledger_statement_matches m
      JOIN ledger_statement_entries e ON e.id = m.entry
      JOIN ledger_statement_versions v ON v.id = e.version
      WHERE m.owner = ? AND m.link_id = ? AND v.statement = ?
    `).get(owner, linkId, statementId) as
      { entry_id: string; transaction_id: string; state: string; revision: number; replaced: string | null } | undefined;
    if (!found) throw new LedgerError('not_found', 'No such link of this statement.', { details: { field: 'link_id' } });
    return found;
  }
}
