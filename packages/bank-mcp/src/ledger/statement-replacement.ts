/**
 * Replacing the version in force of an open statement by its staged one. The review reads only: which links and
 * references need the owner, which lines disappear and which are new, and a token of all that a switch builds on. The
 * switch writes, in one database transaction, the statement and every link as that review and the owner say.
 */
import { createHash, randomUUID } from 'crypto';
import { LedgerError } from './errors';
import { EVIDENCE_CHANGED } from './filter-sql';
import type { LedgerTransaction, WriteKeys } from './ledger-store';
import {
  eitherAdopted, eitherSettled, moneyOf, parseOverride, readDecided, settledValues, shownValues, writeOverride, type DecidedRow, type Settlement,
  renewCorrection, type SettledValues, stillAccepted } from './overrides';
import { canonicalJson } from './request-hash';
import type { StatementInvestigations } from './investigations';
import { openInvestigations, type OpenInvestigations } from './open-investigations';
import { automaticOf, type Automatic } from './statement-automatic';
import { entryFactsOf, type StatementComparison } from './statement-comparison';
import { FACT_CHECKS, laidOver, withoutLink, writeMatch, type Facing, type StatementLinks } from './statement-links';
import { couldPair, type EntryFacts } from './statement-match';
import { compareVersions, type Newer } from './statement-newer';
import { REPLACING } from './statement-store';
import type { StatementOverlaps } from './statement-overlaps';
import { correspond, entryKey, type Correspondence, type VersionEntry } from './statement-versions';
import type {
  StagedContent, StatementEntryRecord, StatementHost, VersionContent,
} from './statement-store';

export type ReviewReason = 'entry_changed' | 'entries_alike' | 'evidence_changed';

/** A link or a reference of the version in force; without reasons it is kept. */
export interface ReviewedMatch {
  link_id: string;
  revision: number;
  kind: 'link' | 'reference';
  entry_id: string;
  transaction_id: string;
  partner: string | null;
  reasons: ReviewReason[];
  candidates: string[];
}

export type ReviewItem =
  | {
    kind: 'link' | 'reference'; link_id: string; reasons: ReviewReason[]; entry: StatementEntryRecord; transaction: LedgerTransaction;
    added_from_statement: boolean; candidates: StatementEntryRecord[]; candidates_total: number;
  }
  | { kind: 'entry_removed' | 'entry_added'; entry: StatementEntryRecord };

export interface Review {
  head: Record<string, unknown>;
  items: ReviewItem[];
  token: string;
  blocked_by: Array<'draft'>;
  matches: ReviewedMatch[];
  correspondence: Correspondence;
}

export type Decision = { link_id: string; entry_id: string } | { link_id: string; drop: true };

export interface Confirmation {
  token: string;
  expectedRevision: number;
  reason: string;
  decisions: readonly Decision[];
  overlapIds: readonly string[];
}

export type MovedMatch = {
  kind: 'link' | 'reference'; old_link_id: string; entry_id: string; transaction_id: string; link_id: string; link_revision: number;
  revision: number; date: string; occurred_at: number | null; account_id: string | null; card_id: string | null;
} & Partial<SettledValues>;

export type DroppedMatch = {
  kind: 'link' | 'reference'; link_id: string; transaction_id: string; revision: number; still_counted: boolean;
} & Partial<SettledValues>;

export interface ActivatedStatement {
  statement_id: string;
  version_id: string;
  version: number;
  previous_version_id: string;
  revision: number;
  kept: number;
  moved: MovedMatch[];
  dropped: DroppedMatch[];
  overlaps_confirmed: string[];
}

/** Who says which of two bills is the newer one: the bill itself, or the owner. */
export type OrderBasis = 'printed' | 'owner';

/** A payment that an automatic switch settled at the billed amount of the newer bill. */
export type SettledMatch = {
  old_link_id: string; link_id: string; link_revision: number; entry_id: string; transaction_id: string; revision: number;
  /** The value that the payment counted with before. */
  old_base_amount: string | null;
} & SettledValues;

export interface AutomaticallyActivated extends ActivatedStatement {
  order_basis: OrderBasis;
  settled: SettledMatch[];
}

const CANDIDATES_SHOWN = 10;

export interface MatchRow {
  link_id: string;
  revision: number;
  state: 'active' | 'reference';
  entry_id: string;
  transaction_id: string;
  transaction_revision: number;
  origin: string;
  hidden: number;
  duplicate_of: string | null;
  evidence_changed: number;
  correction_id: string | null;
}

const MATCHES = `
  SELECT m.link_id, m.revision, m.state, m.entry AS entry_id, m.transaction_id, t.revision AS transaction_revision,
    t.origin, t.hidden, t.duplicate_of, ${EVIDENCE_CHANGED} AS evidence_changed, c.id AS correction_id
  FROM ledger_statement_matches m
  JOIN ledger_transactions t ON t.id = m.transaction_id
  LEFT JOIN ledger_corrections c ON c.transaction_id = t.id AND c.decision = 'pending'
  WHERE m.owner = ? AND m.state IN ('active', 'reference') AND m.link_id IS NOT NULL
    AND m.entry IN (SELECT value FROM json_each(?))`;

/** What the two versions and the matches of the one in force say. */
interface Compared {
  staged: StagedContent;
  /** What the two versions differ in beyond billed amounts of foreign purchases, and whether that is all. */
  newer: Newer;
  automatic: Automatic;
  correspondence: Correspondence;
  rows: MatchRow[];
  matches: ReviewedMatch[];
  before: Map<string, StatementEntryRecord>;
  after: Map<string, StatementEntryRecord>;
}

const byId = (version: VersionContent): Map<string, StatementEntryRecord> =>
  new Map(version.entries.map((entry) => [entry.entry_id, entry]));

const keyed = (version: VersionContent): VersionEntry[] =>
  version.entries.map((entry) => ({ entry_id: entry.entry_id, key: entryKey(entry) }));

function reasonsOf(row: MatchRow, { partner, alike }: Correspondence): ReviewReason[] {
  const reasons: ReviewReason[] = [];
  if (!partner.has(row.entry_id)) reasons.push(alike.has(row.entry_id) ? 'entries_alike' : 'entry_changed');
  if (row.state === 'active' && row.evidence_changed === 1) reasons.push('evidence_changed');
  return reasons;
}

/** The amount that is compared: the original one of a purchase abroad. */
const amountOf = (entry: StatementEntryRecord, billing: string): string =>
  canonicalJson(entry.original_currency !== null && entry.original_amount !== null
    ? [entry.original_amount, entry.original_currency] : [entry.billed_amount, billing]);

/** Whether an entry of the staged version could be the one a match stood for. */
function mayBe(old: StatementEntryRecord, entry: StatementEntryRecord, { active, next }: StagedContent): boolean {
  return entry.card_id === old.card_id && entry.direction === old.direction
    && (entry.informational === true) === (old.informational === true)
    && (amountOf(entry, next.statement.currency) === amountOf(old, active.statement.currency)
      || entry.description === old.description);
}

function compared(staged: StagedContent, rows: MatchRow[]): Omit<Compared, 'newer' | 'automatic'> {
  const correspondence = correspond(keyed(staged.active), keyed(staged.next));
  const before = byId(staged.active);
  const reviewed = rows.map((row) => ({ row, reasons: reasonsOf(row, correspondence) }));
  const taken = new Set(reviewed.filter(({ reasons }) => reasons.length === 0)
    .map(({ row }) => correspondence.partner.get(row.entry_id)!));
  const free = staged.next.entries.filter((entry) => !taken.has(entry.entry_id));
  const order = new Map(staged.active.entries.map(({ entry_id }, index) => [entry_id, index]));
  const matches = reviewed.map(({ row, reasons }): ReviewedMatch => ({
    link_id: row.link_id, revision: row.revision, kind: row.state === 'active' ? 'link' : 'reference',
    entry_id: row.entry_id, transaction_id: row.transaction_id, partner: correspondence.partner.get(row.entry_id) ?? null, reasons,
    candidates: reasons.length === 0 ? []
      : free.filter((entry) => mayBe(before.get(row.entry_id)!, entry, staged)).map(({ entry_id }) => entry_id),
  })).sort((a, b) => order.get(a.entry_id)! - order.get(b.entry_id)! || a.link_id.localeCompare(b.link_id));
  return { staged, correspondence, rows, matches, before, after: byId(staged.next) };
}

/** The matches to decide, then the entries that disappear without one of them, then the new ones. */
function itemsOf({ correspondence, matches, rows, before, after }: Compared, transactions: ReadonlyMap<string, LedgerTransaction>): ReviewItem[] {
  const decided = matches.filter(({ reasons }) => reasons.length > 0);
  const named = new Set(decided.map(({ entry_id }) => entry_id));
  const row = new Map(rows.map((one) => [one.link_id, one]));
  return [
    ...decided.map((match): ReviewItem => {
      const { origin, hidden, duplicate_of } = row.get(match.link_id)!;
      return {
        kind: match.kind, link_id: match.link_id, reasons: match.reasons, entry: before.get(match.entry_id)!,
        transaction: transactions.get(match.transaction_id)!,
        added_from_statement: origin === 'statement' && hidden === 0 && duplicate_of === null,
        candidates: match.candidates.slice(0, CANDIDATES_SHOWN).map((id) => after.get(id)!),
        candidates_total: match.candidates.length,
      };
    }),
    ...correspondence.removed.filter((id) => !named.has(id)).map((id): ReviewItem => ({ kind: 'entry_removed', entry: before.get(id)! })),
    ...correspondence.added.map((id): ReviewItem => ({ kind: 'entry_added', entry: after.get(id)! })),
  ];
}

/** The pairings the owner rejected of entries of the version in force. */
const REJECTED = `
  SELECT entry, transaction_id, revision FROM ledger_statement_matches
  WHERE owner = ? AND state = 'rejected' AND entry IN (SELECT value FROM json_each(?))
  ORDER BY entry, transaction_id`;

const conflict = (message: string, reason: string, details: Record<string, unknown> = {}): LedgerError =>
  new LedgerError('conflict', message, {
    action: 'Review the staged version again and show the owner what differs.',
    details: { reason, ...details },
  });

const unknown = (field: string): LedgerError =>
  new LedgerError('not_found', 'No such thing in this review.', { details: { field } });

/** A match that needs the owner, with what the owner decided. */
interface Decided { match: ReviewedMatch; entryId: string | null }

/** The decision for every match that needs one; `not_found`, `not_in_review` and `undecided` in this order. */
function decisionsOf(matches: readonly ReviewedMatch[], decisions: readonly Decision[]): Decided[] {
  const byLink = new Map(matches.map((match) => [match.link_id, match]));
  const found = decisions.map((decision, index): Decided => {
    const match = byLink.get(decision.link_id);
    if (!match) throw unknown(`decisions[${index}].link_id`);
    if (match.reasons.length === 0) throw conflict('A link that is kept needs no decision.', 'not_in_review', { link_id: match.link_id });
    return { match, entryId: 'entry_id' in decision ? decision.entry_id : null };
  });
  const named = new Set(decisions.map(({ link_id }) => link_id));
  const open = matches.filter((match) => match.reasons.length > 0 && !named.has(match.link_id)).map(({ link_id }) => link_id);
  if (open.length > 0) throw conflict('Some links have no decision.', 'undecided', { link_ids: open });
  return found;
}

/** The overlapping statements named, as coverage to confirm; every unconfirmed one has to be named. */
function requireOverlaps({ staged }: Compared, ids: readonly string[]) {
  const named = ids.map((id, index) => {
    const found = staged.overlaps.find(({ shown }) => shown.statement_id === id);
    if (!found) throw unknown(`overlap_ids[${index}]`);
    return { id, coverage: found.coverage };
  });
  const open = staged.overlaps.filter(({ shown }) => shown.reviewed !== true && !ids.includes(shown.statement_id))
    .map(({ shown }) => shown.statement_id);
  if (open.length > 0) throw conflict('The staged version overlaps with other statements.', 'overlap_unreviewed', { statement_ids: open });
  return named;
}

function requireEntries({ after }: Compared, decisions: readonly Decision[]): void {
  const index = decisions.findIndex((decision) => 'entry_id' in decision && !after.has(decision.entry_id));
  if (index !== -1) throw unknown(`decisions[${index}].entry_id`);
}

/** Every match with its partner: without a difference beyond billed amounts there is one for every entry. */
function keptAll(found: Compared): Compared {
  const { correspondence } = found.newer;
  return {
    ...found, correspondence,
    matches: found.matches.map((match) => ({ ...match, partner: correspondence.partner.get(match.entry_id)!, reasons: [], candidates: [] })),
  };
}

function requireAutomatic({ allowed, blocked_by }: Automatic): void {
  if (allowed) return;
  throw new LedgerError('conflict', 'The newer bill cannot be put in force without the owner.', {
    action: 'Show the owner the review and go on with their decisions.',
    details: { reason: 'not_automatic', blocked_by },
  });
}

/** A match of the version in force as it was before the switch. */
interface OldMatch {
  entry: string; transaction_id: string; state: 'active' | 'reference'; created_at: number; updated_at: number;
  link_id: string; replaced: string | null; settlement_reversed: number; added: number;
}

interface Rejected { entry: string; transaction_id: string }

const OLD_MATCHES = `
  SELECT entry, transaction_id, state, created_at, updated_at, link_id, replaced, settlement_reversed, added FROM ledger_statement_matches
  WHERE owner = ? AND state IN ('active', 'reference') AND entry IN (SELECT value FROM json_each(?))`;

/**
 * A settled transaction moved to another entry counts at its billed amount when the entry prints the amount and
 * currency that the transaction shows, and loses the settlement otherwise. An adoption stays with it.
 */
function movedSettlement(before: DecidedRow, entry: EntryFacts): Settlement | null {
  const { own, shown, override: { settlement } } = before;
  if (settlement === null || !entry.original_printed) return null;
  const agrees = entry.amount === shown.amount && entry.currency === shown.currency && entry.direction === own.direction;
  return agrees ? { amount: entry.billed, entry: entry.entry_id, adopted: settlement.adopted } : null;
}

/** An adopted original moves only to an entry that prints it, also when the entry prints no original at all. */
function otherOriginal({ row, entry }: Facing): boolean {
  if (!row.override.settlement?.adopted) return false;
  return !entry.original_printed || entry.amount !== row.shown.amount || entry.currency !== row.shown.currency;
}

type Reject = (entry: string, id: string, added?: number) => unknown;

/** One switch: the writes of an activation in their order, inside its write. */
class Switch {
  private readonly old: Map<string, OldMatch>;
  private readonly rejected: Rejected[];
  /** The rejected pairs that an addition made, as `entry transaction`. */
  private readonly additions: ReadonlySet<string>;
  private readonly account: string;
  private readonly facts: Map<string, EntryFacts>;
  private readonly open: OpenInvestigations;
  /** The entries of the newer version that are the partners of investigated ones. */
  private readonly held: ReadonlyMap<string, string>;
  private readonly sql = (text: string) => this.host.prepared(text);

  constructor(
    private readonly host: StatementHost,
    private readonly links: StatementLinks,
    private readonly owner: string,
    private readonly found: Compared,
    private readonly decided: readonly Decided[],
    private readonly reason: string,
    private readonly investigations: Pick<StatementInvestigations, 'carry'>,
  ) {
    const ids = JSON.stringify(found.staged.active.entries.map(({ entry_id }) => entry_id));
    this.old = new Map((this.sql(OLD_MATCHES).all(owner, ids) as OldMatch[]).map((match) => [match.link_id, match]));
    this.rejected = this.sql(REJECTED).all(owner, ids) as Rejected[];
    this.additions = new Set(this.sql(`
      SELECT entry || ' ' || transaction_id FROM ledger_statement_matches
      WHERE owner = ? AND state = 'rejected' AND added = 1 AND entry IN (SELECT value FROM json_each(?))
    `).pluck().all(owner, ids) as string[]);
    const { statement } = found.staged.next;
    this.account = found.staged.accountId;
    const { source } = this.host.account(owner, 'account', this.account, 'account_id');
    const facts = entryFactsOf(found.staged.next, {
      timezone: this.host.source(source).timezone, currency: statement.currency, merchantOf: this.host.merchantOf(owner),
    });
    this.facts = new Map(facts.map((entry) => [entry.entry_id, entry]));
    this.open = openInvestigations(this.sql, owner);
    const { partner } = found.correspondence;
    this.held = new Map([...this.open.entries].flatMap(([entry, id]): Array<[string, string]> => {
      const next = partner.get(entry);
      return next === undefined ? [] : [[next, id]];
    }));
  }

  run(
    putInForce: () => number, confirmOverlaps: () => void, overlapIds: readonly string[],
    afterKeep: (links: ReadonlyMap<string, string>) => void = () => {},
  ): ActivatedStatement {
    const { staged, matches } = this.found;
    const dropped = this.decided.filter(({ entryId }) => entryId === null);
    const bare = this.bareRows(dropped);
    const before = new Map(this.decided.map(({ match }) => [match.link_id, this.row(match.transaction_id)]));
    this.supersede(dropped);
    this.restore(before);
    this.requireFitting();
    const kept = matches.filter(({ reasons }) => reasons.length === 0);
    afterKeep(this.keep(kept));
    const { moved, gone } = this.settle(before);
    this.carryRejected(dropped, bare);
    this.investigations.carry(this.owner, this.found.correspondence.partner, staged.active.entries.map(({ entry_id }) => entry_id));
    const revision = putInForce();
    confirmOverlaps();
    return {
      statement_id: staged.record.statement_id, version_id: staged.next.version_id, version: staged.next.summary.version,
      previous_version_id: staged.active.version_id, revision, kept: kept.length, moved, dropped: gone,
      overlaps_confirmed: [...overlapIds],
    };
  }

  /**
   * Moves and drops what the owner decided, and answers in the order of the decisions. Links go first, so that
   * the answer for a reference shows its payment as the switch leaves it.
   */
  private settle(before: ReadonlyMap<string, DecidedRow>): { moved: MovedMatch[]; gone: DroppedMatch[] } {
    const links = this.decided.filter(({ match }) => match.kind === 'link');
    const references = this.decided.filter(({ match }) => match.kind === 'reference');
    const done = new Map([...links, ...references].map((one) => [one, one.entryId === null
      ? this.drop(one.match, before.get(one.match.link_id)!)
      : this.move(one, before.get(one.match.link_id)!)]));
    const answers = (moving: boolean) => this.decided.filter(({ entryId }) => (entryId !== null) === moving)
      .map((one) => done.get(one)!);
    return { moved: answers(true) as MovedMatch[], gone: answers(false) as DroppedMatch[] };
  }

  private row(id: string): DecidedRow {
    return readDecided(this.sql, this.owner, id)!;
  }

  /** The transactions of the rejected pairings and of the dropped links as they are without a link. */
  private bareRows(dropped: readonly Decided[]): Map<string, DecidedRow> {
    const ids = [...this.rejected.map(({ transaction_id }) => transaction_id), ...dropped.map(({ match }) => match.transaction_id)];
    return new Map([...new Set(ids)].map((id) => [id, withoutLink(this.sql, this.owner, id)]));
  }

  /** Ends every match of the version in force, which frees the unique indexes. */
  private supersede(dropped: readonly Decided[]): void {
    const gone = new Set(dropped.map(({ match }) => match.link_id));
    const end = this.sql(`
      UPDATE ledger_statement_matches SET state = ?, revision = revision + 1, replaced = NULL, updated_at = ?
      WHERE owner = ? AND entry = ? AND transaction_id = ?
    `);
    for (const match of this.old.values()) {
      end.run(gone.has(match.link_id) ? 'rejected' : 'superseded', this.host.now(), this.owner, match.entry, match.transaction_id);
    }
  }

  /**
   * The transaction of every moved or dropped link as it was before its first link. A moved one keeps its settlement
   * until it is laid again, so that the amounts that the owner saw are judged.
   */
  private restore(before: ReadonlyMap<string, DecidedRow>): void {
    for (const { match, entryId } of this.decided) {
      const { state, replaced } = this.old.get(match.link_id)!;
      if (state !== 'active') continue;
      const stored = parseOverride(replaced!);
      writeOverride(this.sql, this.owner, match.transaction_id,
        entryId === null ? stored : { ...stored, settlement: before.get(match.link_id)!.override.settlement });
    }
  }

  private requireFitting(): void {
    const taken = new Set(this.found.matches.filter(({ reasons }) => reasons.length === 0).map(({ partner }) => partner!));
    const refused = this.decided.flatMap((one, index) => this.refusalOf(one, index, taken));
    if (refused.length === 0) return;
    throw conflict('A link cannot be moved, so nothing was changed.', 'refused', { refused });
  }

  /** The first reason why a move does not fit, for a move. */
  private refusalOf({ match, entryId }: Decided, index: number, taken: ReadonlySet<string>): Array<Record<string, unknown>> {
    if (entryId === null) return [];
    const found = this.reasonAgainst(match, this.facts.get(entryId)!, taken);
    return found ? [{
      field: `decisions[${index}]`, link_id: match.link_id, entry_id: entryId, transaction_id: match.transaction_id, ...found,
    }] : [];
  }

  private reasonAgainst(match: ReviewedMatch, entry: EntryFacts, taken: ReadonlySet<string>): Record<string, unknown> | undefined {
    const investigation = this.open.rows.get(match.transaction_id) ?? this.held.get(entry.entry_id);
    if (investigation !== undefined) return { reason: 'under_investigation', investigation_id: investigation };
    if (taken.has(entry.entry_id)) return { reason: 'entry_linked' };
    if ((match.kind === 'reference') !== entry.informational) return { reason: 'other_kind' };
    const pair: Facing = { entry, row: this.row(match.transaction_id), account: this.account };
    for (const check of FACT_CHECKS) {
      const found = check(pair);
      if (found) return { reason: found[0], ...found[1] };
    }
    return match.kind === 'link' && otherOriginal(pair) ? { reason: 'amount_differs' } : undefined;
  }

  /** A new match of the partner with a new link id; what it replaced and its times stay. */
  private keep(kept: readonly ReviewedMatch[]): Map<string, string> {
    const insert = this.sql(`
      INSERT INTO ledger_statement_matches (
        owner, entry, transaction_id, state, created_at, updated_at, link_id, replaced, settlement_reversed, added)
      VALUES (@owner, @entry, @transaction_id, @state, @created_at, @updated_at, @link_id, @replaced, @settlement_reversed, @added)
    `);
    return new Map(kept.map((match) => {
      const old = this.old.get(match.link_id)!;
      const linkId = randomUUID();
      insert.run({ ...old, owner: this.owner, entry: match.partner, link_id: linkId });
      return [match.link_id, linkId];
    }));
  }

  /**
   * Settles the payment of every link whose entry is billed anew, at the new amount, also when its row shows that
   * amount already: the payment then rests on the bill. In the order of the entries of the version that was in force.
   */
  settleChanged(links: ReadonlyMap<string, string>, newer: Newer, orderBasis: OrderBasis): SettledMatch[] {
    return this.found.matches
      .filter(({ kind, entry_id }) => kind === 'link' && newer.changed.has(entry_id))
      .map((match) => this.settleNewer(match, links.get(match.link_id)!, orderBasis));
  }

  private settleNewer(match: ReviewedMatch, linkId: string, orderBasis: OrderBasis): SettledMatch {
    const id = match.transaction_id;
    const entry = this.facts.get(match.partner!)!;
    const before = this.row(id);
    writeOverride(this.sql, this.owner, id, {
      ...before.override,
      settlement: { amount: entry.billed, entry: entry.entry_id, adopted: before.override.settlement?.adopted ?? null },
    });
    const after = this.row(id);
    const base = this.host.settings(this.owner).base_currency;
    const adopted = eitherAdopted(before, after);
    const revision = this.host.adjusted(this.owner, id, {
      operation: 'set_settlement', actor: 'agent', reason: this.reason, evidence: `Statement entry ${entry.entry_id}`,
      order_basis: orderBasis, old_values: { ...moneyOf(before, base, adopted) }, new_values: { ...moneyOf(after, base, adopted) },
    });
    return {
      old_link_id: match.link_id, link_id: linkId, link_revision: 1, entry_id: entry.entry_id, transaction_id: id, revision,
      old_base_amount: settledValues(before, base, false).base_amount, ...settledValues(after, base, adopted),
    };
  }

  private move({ match, entryId }: Decided, before: DecidedRow): MovedMatch {
    const entry = entryId!;
    const id = match.transaction_id;
    const state = match.kind === 'link' ? 'active' : 'reference';
    const old = this.old.get(match.link_id)!;
    const replaced = state === 'active' ? parseOverride(old.replaced!) : null;
    if (state === 'active') {
      const facts = this.facts.get(entry)!;
      writeOverride(this.sql, this.owner, id, {
        ...laidOver({ entry: facts, row: this.row(id), account: this.account }, stillAccepted(before)),
        settlement: movedSettlement(before, facts),
      });
      renewCorrection(this.sql, this.owner, before);
    }
    const made = writeMatch(this.host, this.owner, entry, id, replaced, {
      state, reversed: old.settlement_reversed === 1, added: old.added === 1,
    });
    const after = this.row(id);
    const revision = state === 'reference' ? after.revision : this.links.history(this.owner, 'relink', {
      id, link_id: made.link_id, entry_id: entry, reason: this.reason,
    }, before, after);
    return {
      kind: match.kind, old_link_id: match.link_id, entry_id: entry, transaction_id: id, link_id: made.link_id,
      link_revision: made.revision, revision, ...shownValues(after), ...this.settled(before, after),
    };
  }

  /** The four fields of a row that a switch took or gave a settlement. */
  private settled(before: DecidedRow, after: DecidedRow): Partial<SettledValues> {
    return eitherSettled(before, after)
      ? settledValues(after, this.host.settings(this.owner).base_currency, eitherAdopted(before, after)) : {};
  }

  private drop(match: ReviewedMatch, before: DecidedRow): DroppedMatch {
    const id = match.transaction_id;
    const after = this.row(id);
    const revision = match.kind === 'reference' ? after.revision : this.links.history(this.owner, 'unlink', {
      id, link_id: match.link_id, reason: this.reason,
    }, before, after);
    return {
      kind: match.kind, link_id: match.link_id, transaction_id: id, revision,
      still_counted: after.origin === 'statement' && !after.hidden && after.duplicate_of === null, ...this.settled(before, after),
    };
  }

  /**
   * The rejected pairings, and each dropped link, over to the entries of the version that is now in force. Whether an
   * addition made a pair goes to the entry in its place only, also when that pair is there already.
   */
  private carryRejected(dropped: readonly Decided[], bare: ReadonlyMap<string, DecidedRow>): void {
    const insert = this.sql(`
      INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at, added)
      VALUES (?, ?, ?, 'rejected', ?, ?, ?) ON CONFLICT (entry, transaction_id) DO UPDATE SET added = MAX(added, excluded.added)
    `);
    const reject = (entry: string, id: string, added = 0) =>
      insert.run(this.owner, entry, id, this.host.now(), this.host.now(), added);
    this.carryPairings(reject, bare);
    this.carryDropped(reject, dropped, bare);
  }

  private carryPairings(reject: Reject, bare: ReadonlyMap<string, DecidedRow>): void {
    const { partner, added } = this.found.correspondence;
    const could = this.couldWith(bare);
    for (const { entry, transaction_id: id } of this.rejected) {
      const same = partner.get(entry);
      if (same !== undefined) reject(same, id, this.additions.has(`${entry} ${id}`) ? 1 : 0);
      else if (this.found.before.get(entry)!.informational !== true) added.filter((one) => could(one, id)).forEach((one) => reject(one, id));
    }
  }

  private carryDropped(reject: Reject, dropped: readonly Decided[], bare: ReadonlyMap<string, DecidedRow>): void {
    const { partner, added } = this.found.correspondence;
    const could = this.couldWith(bare);
    for (const { match } of dropped.filter((one) => one.match.kind === 'link')) {
      const { entry_id: entry, transaction_id: id } = match;
      const same = partner.get(entry);
      const made = this.old.get(match.link_id)!.added;
      if (same !== undefined && (made === 1 || could(same, id))) reject(same, id, made);
      added.filter((one) => could(one, id)).forEach((one) => reject(one, id));
    }
  }

  /** Whether an entry of the new version could be the payment, as it is bare or as it is now. */
  private couldWith(bare: ReadonlyMap<string, DecidedRow>): (entry: string, id: string) => boolean {
    // Each payment is read once: a switch can drop 500 links, and each is held against every new entry.
    const now = new Map([...bare.keys()].map((id) => [id, this.row(id)]));
    return (entry, id) => [bare, now].some((rows) => couldPair(this.facts.get(entry)!, rows.get(id)!, this.account));
  }
}

export class StatementReplacement {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: {
      staged(owner: string, statementId: string): StagedContent;
      requireActivatable(owner: string, statementId: string, expectedRevision: number): void;
      putInForce(owner: string, statementId: string): number;
    },
    private readonly links: StatementLinks,
    private readonly overlaps: StatementOverlaps,
    private readonly comparison: StatementComparison,
    private readonly investigations: StatementInvestigations,
  ) {}

  review(owner: string, statementId: string): Review {
    return this.host.read(() => this.work(owner, statementId).review);
  }

  /** Puts the staged version in force and settles every link, or changes nothing. */
  activate(owner: string, statementId: string, confirmation: Confirmation, keys: WriteKeys): ActivatedStatement {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(REPLACING);
      this.statements.requireActivatable(owner, statementId, confirmation.expectedRevision);
      const { found, review } = this.current(owner, statementId, confirmation.token);
      const decided = decisionsOf(review.matches, confirmation.decisions);
      const named = requireOverlaps(found, confirmation.overlapIds);
      requireEntries(found, confirmation.decisions);
      return new Switch(this.host, this.links, owner, found, decided, confirmation.reason, this.investigations).run(
        () => this.statements.putInForce(owner, statementId),
        () => this.overlaps.store(owner, { id: statementId, coverage: found.staged.coverage }, named, confirmation.reason),
        confirmation.overlapIds,
      );
    });
  }

  /**
   * Puts in force a staged version that differs only in the billed amounts of foreign purchases, keeps every link and
   * settles the payments of the changed ones, or changes nothing.
   */
  activateAutomatically(
    owner: string, statementId: string,
    confirmation: { token: string; expectedRevision: number; reason: string; orderBasis: OrderBasis },
    keys: WriteKeys,
  ): AutomaticallyActivated {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(REPLACING);
      this.statements.requireActivatable(owner, statementId, confirmation.expectedRevision);
      const { found } = this.current(owner, statementId, confirmation.token);
      requireAutomatic(found.automatic);
      const change = new Switch(this.host, this.links, owner, keptAll(found), [], confirmation.reason, this.investigations);
      let settled: SettledMatch[] = [];
      const activated = change.run(
        () => this.statements.putInForce(owner, statementId), () => {}, [],
        (links) => { settled = change.settleChanged(links, found.newer, confirmation.orderBasis); },
      );
      return { ...activated, order_basis: confirmation.orderBasis, settled };
    });
  }

  /** Throws `conflict` when `token` is not that of the review of the ledger as it is now. */
  requireCurrent(owner: string, statementId: string, token: string): Review {
    return this.host.read(() => this.current(owner, statementId, token).review);
  }

  private current(owner: string, statementId: string, token: string): { found: Compared; review: Review } {
    const work = this.work(owner, statementId);
    if (work.review.token !== token) {
      throw new LedgerError('conflict', 'The review has changed since it was read.', {
        action: 'Review the staged version again and show the owner what differs.',
        details: { reason: 'stale_token' },
      });
    }
    return work;
  }

  private work(owner: string, statementId: string): { found: Compared; review: Review } {
    const staged = this.statements.staged(owner, statementId);
    const ids = JSON.stringify(staged.active.entries.map(({ entry_id }) => entry_id));
    const found = this.judged(owner, staged, this.host.prepared(MATCHES).all(owner, ids) as MatchRow[]);
    const decided = found.matches.filter(({ reasons }) => reasons.length > 0);
    const rows = this.host.answer(owner, [...new Set(decided.map(({ transaction_id }) => transaction_id))]).rows;
    const items = itemsOf(found, new Map(rows.map((row) => [row.id, row])));
    const blocked_by: Review['blocked_by'] = staged.next.state === 'draft' ? ['draft'] : [];
    const review: Review = {
      head: this.headOf(found, decided.length, blocked_by),
      items,
      token: this.tokenOf(owner, found, this.host.prepared(REJECTED).all(owner, ids)),
      blocked_by,
      matches: found.matches,
      correspondence: found.correspondence,
    };
    return { found, review };
  }

  /** The two versions compared, with whether the staged one can be put in force without the owner. */
  private judged(owner: string, staged: StagedContent, rows: MatchRow[]): Compared {
    const newer = compareVersions(staged.active, staged.next);
    const changed = new Set(rows.filter(({ state, entry_id }) => state === 'active' && newer.changed.has(entry_id))
      .map(({ entry_id }) => entry_id));
    const blocks = this.comparison.settlingBlocks(owner, staged.record.statement_id, changed);
    const open = openInvestigations((text) => this.host.prepared(text), owner);
    return { ...compared(staged, rows), newer, automatic: automaticOf(staged, newer, rows, blocks, open) };
  }

  private headOf({ staged, correspondence, matches, automatic }: Compared, toReview: number, blockedBy: Review['blocked_by']) {
    const { record, active, next, overlaps } = staged;
    return {
      statement_id: record.statement_id,
      current_revision: record.revision,
      active: active.summary,
      staged: next.summary,
      changes: {
        unchanged: correspondence.partner.size, removed: correspondence.removed.length, added: correspondence.added.length,
      },
      links: { kept: matches.length - toReview, to_review: toReview },
      overlaps: overlaps.map(({ shown }) => shown),
      blocked_by: blockedBy,
      automatic,
    };
  }

  /** The open investigations of the entries in force and of their linked rows. */
  private investigationsIn(owner: string, { staged, rows }: Compared): string[] {
    const open = openInvestigations((text) => this.host.prepared(text), owner);
    const found = [
      ...staged.active.entries.map(({ entry_id }) => open.entries.get(entry_id)),
      ...rows.map(({ transaction_id }) => open.rows.get(transaction_id)),
    ];
    return [...new Set(found.filter((id) => id !== undefined))].sort();
  }

  private tokenOf(owner: string, found: Compared, rejected: unknown[]): string {
    const { staged, rows } = found;
    const investigations = this.investigationsIn(owner, found);
    const { record, next, overlaps } = staged;
    const about = [
      'activation', owner, record.statement_id, record.revision, next.version_id,
      rows.map((row) => [
        row.link_id, row.state, row.revision, row.transaction_revision, row.evidence_changed, row.correction_id,
        // A duplicate mark changes no revision.
        row.hidden, row.duplicate_of,
      ]).sort(),
      rejected,
      overlaps.map(({ shown, revision }) => [shown.statement_id, revision, shown.reviewed === true]).sort(),
      // Only when there is one, so that other tokens stay.
      ...investigations.length > 0 ? [investigations] : [],
    ];
    return createHash('sha256').update(canonicalJson(about)).digest('hex');
  }
}
