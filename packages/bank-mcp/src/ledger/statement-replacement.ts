/**
 * Replacing the version in force of an open statement by its staged one. The review reads only: which links and
 * references need the owner, which lines disappear and which are new, and a token of all that a switch builds on.
 */
import { createHash } from 'crypto';
import { LedgerError } from './errors';
import { EVIDENCE_CHANGED } from './filter-sql';
import { canonicalJson } from './request-hash';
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
    kind: 'link' | 'reference'; link_id: string; reasons: ReviewReason[]; entry: StatementEntryRecord; transaction: unknown;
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

const CANDIDATES_SHOWN = 10;

interface MatchRow {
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

function compared(staged: StagedContent, rows: MatchRow[]): Compared {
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
function itemsOf({ correspondence, matches, rows, before, after }: Compared, transactions: ReadonlyMap<string, unknown>): ReviewItem[] {
  const decided = matches.filter(({ reasons }) => reasons.length > 0);
  const named = new Set(decided.map(({ entry_id }) => entry_id));
  const row = new Map(rows.map((one) => [one.link_id, one]));
  return [
    ...decided.map((match): ReviewItem => {
      const { origin, hidden, duplicate_of } = row.get(match.link_id)!;
      return {
        kind: match.kind, link_id: match.link_id, reasons: match.reasons, entry: before.get(match.entry_id)!,
        transaction: transactions.get(match.transaction_id),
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

export class StatementReplacement {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { staged(owner: string, statementId: string): StagedContent },
  ) {}

  review(owner: string, statementId: string): Review {
    return this.host.read(() => this.work(owner, statementId));
  }

  /** Throws `conflict` when `token` is not that of the review of the ledger as it is now. */
  requireCurrent(owner: string, statementId: string, token: string): Review {
    const review = this.review(owner, statementId);
    if (review.token !== token) {
      throw new LedgerError('conflict', 'The review has changed since it was read.', {
        action: 'Review the staged version again and show the owner what differs.',
        details: { reason: 'stale_token' },
      });
    }
    return review;
  }

  private work(owner: string, statementId: string): Review {
    const staged = this.statements.staged(owner, statementId);
    const ids = JSON.stringify(staged.active.entries.map(({ entry_id }) => entry_id));
    const found = compared(staged, this.host.prepared(MATCHES).all(owner, ids) as MatchRow[]);
    const decided = found.matches.filter(({ reasons }) => reasons.length > 0);
    const rows = this.host.answer(owner, [...new Set(decided.map(({ transaction_id }) => transaction_id))]).rows;
    const items = itemsOf(found, new Map(rows.map((row) => [row.id, row])));
    const blocked_by: Review['blocked_by'] = staged.next.state === 'draft' ? ['draft'] : [];
    return {
      head: this.headOf(found, decided.length, blocked_by),
      items,
      token: this.tokenOf(owner, found, this.host.prepared(REJECTED).all(owner, ids)),
      blocked_by,
      matches: found.matches,
      correspondence: found.correspondence,
    };
  }

  private headOf({ staged, correspondence, matches }: Compared, toReview: number, blockedBy: Review['blocked_by']) {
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
    };
  }

  private tokenOf(owner: string, { staged, rows }: Compared, rejected: unknown[]): string {
    const { record, next, overlaps } = staged;
    const about = [
      'activation', owner, record.statement_id, record.revision, next.version_id,
      rows.map((row) => [row.link_id, row.state, row.revision, row.transaction_revision, row.evidence_changed, row.correction_id]).sort(),
      rejected,
      overlaps.map(({ shown, revision }) => [shown.statement_id, revision, shown.reviewed === true]).sort(),
    ];
    return createHash('sha256').update(canonicalJson(about)).digest('hex');
  }
}
