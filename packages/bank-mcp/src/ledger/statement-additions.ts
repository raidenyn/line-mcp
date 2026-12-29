/**
 * Entries of a saved statement that the ledger does not have, added as transactions. Only a verified absence is
 * added: the comparison of the ledger as it is now says so for every entry, inside the write that stores them.
 */
import { FIRST_ADDED_DAY, ADDING } from './additions';
import { LedgerError } from './errors';
import type { AddedTransactions, WriteKeys } from './ledger-store';
import { openInvestigations, type OpenInvestigations } from './open-investigations';
import { readDecided } from './overrides';
import {
  entryFactsOf, type BlockCode, type Comparison, type ComparisonItem, type StatementComparison,
} from './statement-comparison';
import { searchDays, type EntryFacts } from './statement-match';
import { writeMatch, type StatementLinks, type Target } from './statement-links';
import type { CurrentStatement, NewStatementRow, StatementHost } from './statement-store';

/**
 * One entry of a call, with the purchase day the owner gives for one that prints none, and with their reason when they
 * say that no payment in the ledger is this posting.
 */
export interface AddedEntry { entry_id: string; date: string | null; owner_confirmed: boolean; reason: string | null }

export type EntryRefusal = 'under_investigation' | 'entry_linked' | 'added_before' | 'not_addable' | 'date_missing' | 'date_printed' | 'date_outside';

/** One entry of a call with all that says whether it can be added, as the ledger is before the call. */
interface Prepared {
  date: string | null;
  entry: EntryFacts;
  item: ComparisonItem;
  /** The last day a payment of the source can have. */
  lastDay: string;
  /** The open investigation of the entry or of a transaction that its item names. */
  investigation: string | undefined;
  confirmed: boolean;
  reason: string | null;
  /** The payment that an addition stored for this entry, while it counts and has no link. */
  addedBefore: string | undefined;
  /** The codes of `add`, whatever the result. */
  blocks: readonly BlockCode[];
}

/** What the owner's word lifts. */
const LIFTED: readonly BlockCode[] = ['outside_period', 'unparsed_message', 'failed_read', 'deferred_read'];

type Check = (prepared: Prepared) => [EntryRefusal, Record<string, unknown>?] | false;

/** The searched days of an entry, cut to the days a payment can be added for. */
function acceptedDays({ entry, lastDay }: Prepared): { from: string; to: string } {
  const searched = searchDays(entry)!;
  return {
    from: searched.from > FIRST_ADDED_DAY ? searched.from : FIRST_ADDED_DAY,
    to: searched.to < lastDay ? searched.to : lastDay,
  };
}

function outsideDays(prepared: Prepared): ReturnType<Check> {
  if (prepared.date === null) return false;
  const { from, to } = acceptedDays(prepared);
  return (prepared.date < from || prepared.date > to) && ['date_outside', { from, to }];
}

function notAddable({ item, entry, confirmed, blocks }: Prepared): ReturnType<Check> {
  const { action, allowed, blocked_by } = item.automatic_action!;
  const refused = (codes: readonly BlockCode[]): ReturnType<Check> =>
    ['not_addable', { result: item.result, reasons: item.reasons, blocked_by: codes }];
  if (!confirmed) return !(action === 'add' && allowed) && refused(blocked_by);
  const kept = blocks.filter((code) => !LIFTED.includes(code));
  return (entry.informational || kept.length > 0) && refused(kept);
}

/** In the order in which an entry is refused: the first that holds is its reason. */
const CHECKS: readonly Check[] = [
  ({ investigation }) => investigation !== undefined && ['under_investigation', { investigation_id: investigation }],
  // A reference is no link: an informational entry is refused as not addable.
  ({ item, entry }) => !entry.informational && item.link !== null && ['entry_linked', { link_id: item.link.link_id, transaction_id: item.transactions[0]?.id }],
  ({ confirmed, addedBefore }) => confirmed && addedBefore !== undefined && ['added_before', { transaction_id: addedBefore }],
  notAddable,
  ({ entry, date }) => entry.transaction_date === null && date === null && ['date_missing'],
  ({ entry, date }) => entry.transaction_date !== null && date !== null && ['date_printed'],
  outsideDays,
];

const investigationOf = (open: OpenInvestigations, entryId: string, item: ComparisonItem): string | undefined =>
  open.entries.get(entryId) ?? item.transactions.map(({ id }) => open.rows.get(id)).find((found) => found !== undefined);

function refusalOf(prepared: Prepared, index: number): Record<string, unknown> | undefined {
  for (const check of CHECKS) {
    const found = check(prepared);
    if (!found) continue;
    const [reason, more] = found;
    return { field: `entries[${index}]`, entry_id: prepared.entry.entry_id, reason, ...more };
  }
  return undefined;
}

function requireAddable(entries: readonly Prepared[]): void {
  const refused = entries.map(refusalOf).filter((found) => found !== undefined);
  if (refused.length === 0) return;
  throw new LedgerError('conflict', 'An entry cannot be added, so nothing was stored.', {
    action: 'Compare again and show the owner the refused entries.',
    details: { refused },
  });
}

export class StatementAdditions {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { current(owner: string, statementId: string): CurrentStatement },
    private readonly comparison: StatementComparison,
    private readonly links: StatementLinks,
  ) {}

  /** Adds all entries or none; the rows of their transactions in the order of the call. */
  add(owner: string, target: Target, entries: readonly AddedEntry[], keys: WriteKeys): AddedTransactions {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(ADDING);
      const current = this.statements.current(owner, target.statementId);
      this.requireKnown(current, entries);
      const added = this.addedBefore(owner, target.statementId, entries);
      if (added) return this.host.answer(owner, added);
      const comparison = this.comparison.requireCurrent(owner, target.statementId, target.token);
      const prepared = this.prepare(owner, current, comparison, entries);
      requireAddable(prepared);
      return this.host.answer(owner, this.store(owner, current, prepared));
    });
  }

  private requireKnown({ entries: known }: CurrentStatement, entries: readonly AddedEntry[]): void {
    const ids = new Set(known.map(({ entry_id }) => entry_id));
    const unknown = entries.findIndex(({ entry_id }) => !ids.has(entry_id));
    if (unknown === -1) return;
    throw new LedgerError('not_found', 'No such entry of this statement.', { details: { field: `entries[${unknown}].entry_id` } });
  }

  /** The transactions of the entries, when every one of them was added before and still has its link. */
  private addedBefore(owner: string, statementId: string, entries: readonly AddedEntry[]): string[] | null {
    const links = new Map(this.links.active(owner, statementId).map((link) => [link.entry_id, link.transaction_id]));
    const ids = entries.flatMap(({ entry_id }) => {
      const id = links.get(entry_id);
      return id !== undefined && readDecided(this.sql, owner, id)!.origin === 'statement' ? [id] : [];
    });
    return ids.length === entries.length ? ids : null;
  }

  private prepare(
    owner: string, current: CurrentStatement, comparison: Comparison, entries: readonly AddedEntry[],
  ): Prepared[] {
    const { timezone } = this.host.source(current.account.source);
    const facts = entryFactsOf(current, { timezone, currency: current.statement.currency, merchantOf: this.host.merchantOf(owner) });
    const byId = new Map(facts.map((entry) => [entry.entry_id, entry]));
    const items = new Map(comparison.items.flatMap((item) => (item.entry ? [[item.entry.entry_id, item] as const] : [])));
    const lastDay = this.host.lastDay(current.account.source);
    const open = openInvestigations(this.sql, owner);
    const asked = new Set(entries.filter(({ owner_confirmed: yes }) => yes).map(({ entry_id }) => entry_id));
    const blocks = asked.size > 0 ? this.comparison.addingBlocks(owner, current.record.statement_id, asked) : new Map<string, BlockCode[]>();
    return entries.map(({ entry_id, date, owner_confirmed: confirmed, reason }) => {
      const item = items.get(entry_id)!;
      return {
        date, entry: byId.get(entry_id)!, item, lastDay, confirmed, reason, investigation: investigationOf(open, entry_id, item),
        addedBefore: this.unlinkedAddition(owner, entry_id), blocks: blocks.get(entry_id) ?? [],
      };
    });
  }

  /** One row and one active match for each entry, in the order of the call. */
  private store(owner: string, current: CurrentStatement, entries: readonly Prepared[]): string[] {
    const rows = entries.map((prepared) => rowOf(current, prepared));
    const ids = this.host.store(owner, rows);
    ids.forEach((id, index) => {
      writeMatch(this.host, owner, entries[index].entry.entry_id, id, {
        purchase_date: null, purchase_at: null, direct_account: rows[index].account, evidence: null, settlement: null,
      }, { added: true });
      if (entries[index].confirmed) this.keepApart(owner, id, entries[index]);
    });
    return ids;
  }

  private unlinkedAddition(owner: string, entry: string): string | undefined {
    return this.host.prepared(`
      SELECT m.transaction_id FROM ledger_statement_matches m
      JOIN ledger_transactions t ON t.id = m.transaction_id
      WHERE m.owner = ? AND m.entry = ? AND m.added = 1 AND t.hidden = 0 AND t.duplicate_of IS NULL AND NOT EXISTS (
        SELECT 1 FROM ledger_statement_matches x WHERE x.transaction_id = t.id AND x.state = 'active' AND x.link_id IS NOT NULL)
      ORDER BY m.transaction_id LIMIT 1
    `).pluck().get(owner, entry) as string | undefined;
  }

  /** Remembers every transaction that the entry names as another payment than the added one, and the owner's word. */
  private keepApart(owner: string, id: string, { entry: { entry_id: entry }, item, reason }: Prepared): void {
    const reject = this.host.prepared(`
      INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
      VALUES (?, ?, ?, 'rejected', ?, ?) ON CONFLICT DO NOTHING
    `);
    const apart = this.host.prepared('INSERT INTO ledger_distinct_payments (added, other, owner) VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
    const now = this.host.now();
    for (const { id: other } of item.transactions) {
      reject.run(owner, entry, other, now, now);
      apart.run(id, other, owner);
    }
    this.host.adjusted(owner, id, {
      operation: 'add_confirmed', actor: 'owner', reason: reason!, evidence: `Statement entry ${entry}`,
      old_values: { linked: false }, new_values: { linked: true },
    });
  }

  private readonly sql = (text: string) => this.host.prepared(text);
}

/** What a statement says of one entry, as a new row. */
function rowOf({ account }: CurrentStatement, { entry, date }: Prepared): NewStatementRow {
  return {
    source: account.source,
    account: entry.card_id ?? account.id,
    facts: {
      amount: entry.amount, currency: entry.currency, direction: entry.direction,
      date: entry.transaction_date ?? date!, occurred_at: entry.transaction_date === null ? null : entry.occurred_at,
      account_identifier: null, merchant_code: entry.description,
    },
    value: { base_amount: entry.billed, fx_rate: null },
  };
}
