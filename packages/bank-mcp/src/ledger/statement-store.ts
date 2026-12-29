/**
 * Saved bank statements: what a save would do, the save itself and the reads.
 * A statement keeps its versions; a version and its entries never change.
 * Saving one touches no transaction and no figure.
 */
import { StatementClosing } from './statement-closing';
import { StatementDeferrals } from './statement-deferrals';
import { createHash, randomUUID } from 'crypto';
import type Database from 'better-sqlite3';
import type { AccountKind, AccountRow } from './accounts';
import type { AdjustmentValues } from './adjustments';
import type { TransactionFacts } from './facts';
import { LedgerError, invalidArgument } from './errors';
import type { AddedTransactions, LedgerSettings, LedgerSource, WriteKeys } from './ledger-store';
import { formatAmount, minorDigits } from './money';
import { canonicalJson } from './request-hash';
import type { Valuation } from './valuation';
import { StatementAdditions } from './statement-additions';
import { StatementInvestigations } from './investigations';
import { StatementComparison } from './statement-comparison';
import { StatementLinks, type ActiveLink } from './statement-links';
import { EvidenceAcceptance } from './evidence-acceptance';
import { StatementSettlements } from './statement-settlements';
import { StatementOverlaps, type Covered } from './statement-overlaps';
import { StatementReplacement } from './statement-replacement';
import {
  cardsOf, checkStatement, contentHash, overlaps, requireDaysUpTo, saidBy, stateOf,
  type Check, type Coverage, type Problem, type Statement, type StatementEntry, type StatementSection, type Warning,
} from './statements';

/** What the store needs of the ledger. */
export interface StatementHost {
  prepared(sql: string): Database.Statement;
  now(): number;
  write<T>(owner: string, keys: WriteKeys, work: () => T): T;
  /** Throws `setup_required`. */
  settings(owner: string): LedgerSettings;
  /** Throws when the operator has turned these writes off; `what` names them. */
  requireWrites(what: string): void;
  /** Raises the revision of a transaction and keeps the step in its history; returns the new revision. */
  adjusted(owner: string, id: string, record: {
    order_basis?: string;
    operation: string; actor: 'owner' | 'agent'; reason: string; evidence: string;
    old_values: AdjustmentValues; new_values: AdjustmentValues;
  }): number;
  /** `not_found` without the sent id, or `invalid_argument` for the other kind. */
  account(owner: string, kind: AccountKind, id: string, field: string): AccountRow;
  /** The last day a payment of a source can have: tomorrow in its timezone. */
  lastDay(source: number): string;
  /** A source by the ledger's own number of it. */
  source(number: number): LedgerSource;
  /** The other side of the refund pair of a transaction. */
  otherSideOf(id: string): string | undefined;
  /** Which of the owner's merchants a text is, as their patterns are now. */
  merchantOf(owner: string): (text: string | null) => number | null;
  /** One database transaction, nested in a running one. */
  read<T>(work: () => T): T;
  /** New rows of origin `statement`, in the order given; their ids. */
  store(owner: string, rows: readonly NewStatementRow[]): string[];
  /** The rows as a list shows them, in the order of `ids`. */
  answer(owner: string, ids: readonly string[]): AddedTransactions;
}

/** The transaction of an entry that is added: what the statement says of it. */
export interface NewStatementRow {
  source: number;
  /** The card of the section, or the account of a section without one. */
  account: string;
  facts: TransactionFacts;
  /** The billed amount, which no rate replaces. */
  value: Valuation;
}

/** A saved statement as it is compared: its current version with its ids. */
export interface CurrentStatement {
  record: StatementRecord;
  account: AccountRow;
  versionId: string;
  statement: Statement;
  entries: StatementEntryRecord[];
  coverage: Coverage;
  overlaps: Array<{ id: string; revision: number; reviewed: boolean; coverage: Coverage }>;
  blocked: BlockedBy;
}

/** What `requireWrites` names when a replacement is refused. */
export const REPLACING = 'Replacing statements';

export interface StagedVersion {
  version_id: string;
  version: number;
  state: string;
  problems: Array<Problem['code']>;
  created_at: number;
}

/** A version with its entries, for a review. */
export interface VersionContent {
  version_id: string;
  statement: Statement;
  entries: StatementEntryRecord[];
  state: string;
  problems: Array<Problem['code']>;
  summary: VersionSummary;
}

export interface VersionSummary {
  version_id: string;
  version: number;
  state: string;
  problems: Array<Problem['code']>;
  statement_date: string;
  bank_reference: string | null;
  period_from: string | null;
  period_to: string | null;
  cards: Named[];
  entries: number;
}

/** A statement with its version in force and its staged one. */
export interface StagedContent {
  record: StatementRecord;
  accountId: string;
  active: VersionContent;
  next: VersionContent;
  /** Of the staged version. */
  coverage: Coverage;
  /** The staged version says what a version that was in force before says. */
  replay: boolean;
  overlaps: Array<{ shown: Overlap; revision: number; coverage: Coverage }>;
}

export interface StageTarget {
  statementId: string;
  expectedRevision: number;
  validationToken: string;
}

export interface StagedStatement {
  statement_id: string;
  revision: number;
  reused: boolean;
  staged: StagedVersion;
  overlaps: string[];
}

export interface Replacement {
  save_as: 'staged' | 'unchanged';
  validation_token: string;
}

export interface SaveTarget {
  validationToken: string;
  statementId?: string;
  expectedRevision?: number;
}

export type BlockedBy = Array<'draft' | 'overlap'>;

export interface Overlap {
  statement_id: string;
  statement_date: string;
  period_from: string | null;
  period_to: string | null;
  state: string;
  /** There when the owner confirmed that the two are different bills. */
  reviewed?: true;
}

export interface AutomaticActions {
  allowed: boolean;
  blocked_by: BlockedBy;
}

export interface StatementPreview {
  save_as: 'open' | 'draft' | 'unchanged' | null;
  statement_id: string | null;
  current_revision: number | null;
  state: 'open' | 'draft';
  problems: Problem[];
  warnings: Warning[];
  checks: Check[];
  overlaps: Overlap[];
  automatic_actions: AutomaticActions;
  entries: number;
  validation_token: string | null;
  replacement: Replacement | null;
}

export interface DeletionPlan {
  would_delete: { statement_id: string; statement_date: string; versions: number; entries: number; links: number };
  warnings: string[];
  confirm_token: string;
  current_revision: number;
}

export interface DeletedStatement {
  deleted: string;
  versions: number;
  entries: number;
  links: number;
  warnings: string[];
}

export interface SavedStatement {
  statement_id: string;
  version_id: string;
  version: number;
  revision: number;
  state: string;
  reused: boolean;
  problems: Array<Problem['code']>;
  overlaps: string[];
}

interface Named {
  id: string;
  name: string;
}

export interface StatementRecord {
  statement_id: string;
  account: Named;
  statement_date: string;
  bank_reference: string | null;
  period_from: string | null;
  period_to: string | null;
  period_basis: string | null;
  currency: string;
  cards: Named[];
  covers_account: boolean;
  state: string;
  /** A time only while the state is `reconciled`. */
  closed_at: number | null;
  /** Set from the time it is opened again until it is closed again. */
  reopened: { reasons: string[]; at: number } | null;
  revision: number;
  version_id: string;
  version: number;
  entries: number;
  problems: Array<Problem['code']>;
  overlaps: Overlap[];
  automatic_actions: AutomaticActions;
  created_at: number;
  updated_at: number;
  staged?: StagedVersion;
}

export interface StatementEntryRecord {
  entry_id: string;
  section: number;
  card_id: string | null;
  page: number;
  transaction_date: string | null;
  transaction_time: string | null;
  posting_date: string | null;
  description: string;
  direction: 'debit' | 'credit';
  billed_amount: string;
  original_amount: string | null;
  original_currency: string | null;
  informational?: true;
}

export interface StatementVersionPage {
  statement: StatementRecord;
  version: Record<string, unknown>;
  versions: Array<{ version_id: string; version: number; state: string; created_at: number }>;
  entries: StatementEntryRecord[];
}

/** A statement with what its current version says about days and content. */
interface StatementRow {
  seq: number;
  id: string;
  account: string;
  statement_date: string;
  /** JSON of the sorted card ids, `""` for the account itself. */
  cards: string;
  state: string;
  revision: number;
  created_at: number;
  updated_at: number;
  version_id: string;
  version: number;
  period_from: string | null;
  period_to: string | null;
  content_hash: string;
  problems: string;
  staged_version: number | null;
  closed_at: number | null;
  reopened_at: number | null;
  /** JSON of the reasons. */
  reopened_for: string | null;
}

/** An older version can open a closed statement and leave `closed_at`, which then says nothing. */
function closureFields(row: StatementRow): Pick<StatementRecord, 'closed_at' | 'reopened'> {
  return {
    closed_at: row.state === 'reconciled' ? row.closed_at : null,
    reopened: row.reopened_for === null
      ? null
      : { reasons: JSON.parse(row.reopened_for) as string[], at: row.reopened_at! },
  };
}

const DELETION_WARNINGS = [
  'Copies and backups of the ledger may still hold this statement.',
  'The server will no longer know that it was saved: a later import of it is compared from the start and is not recognised as a repeat.',
];

const LINK_WARNING =
  'The linked transactions keep the purchase date, account and settlement of this statement; revert of adjust_transactions takes them away.';
const WRITES = 'Saving and deleting statements';

const deletionWarnings = (links: readonly ActiveLink[]): string[] =>
  [...DELETION_WARNINGS, ...(links.length > 0 ? [LINK_WARNING] : [])];

/** Also the links, so a link or an unlink between the two calls of a deletion is seen. */
const deletionToken = (owner: string, { id, revision }: StatementRow, links: readonly ActiveLink[]): string =>
  createHash('sha256')
    .update(canonicalJson(['delete', owner, id, revision, links.map(({ link_id, revision: at }) => [link_id, at])]))
    .digest('hex');

interface VersionRow {
  id: string;
  version: number;
  statement_date: string;
  bank_reference: string | null;
  currency: string;
  period_from: string | null;
  period_to: string | null;
  period_basis: Statement['period_basis'];
  page_count: number;
  pages: string;
  opening_balance: number | null;
  closing_balance: number | null;
  state: string;
  problems: string;
  warnings: string;
  created_at: number;
}

interface SectionRow {
  id: number;
  position: number;
  card: string | null;
  opening_balance: number | null;
  closing_balance: number | null;
}

interface EntryRow extends Omit<StatementEntry, 'informational'> {
  informational: number;
  seq: number;
  id: string;
  section: number;
}

const STATEMENT_ROWS = `
  SELECT s.seq, s.id, s.account, s.statement_date, s.cards, s.state, s.revision, s.created_at, s.updated_at,
         s.staged_version, s.closed_at, s.reopened_at, s.reopened_for, v.id AS version_id, v.version, v.period_from, v.period_to, v.content_hash, v.problems
  FROM ledger_statements s
  JOIN ledger_statement_versions v ON v.statement = s.id AND v.version = s.current_version`;

const ENTRY_ROWS = `
  SELECT seq, id, section, page, transaction_date, transaction_time, posting_date, description, direction,
         billed_amount, original_amount, original_currency, informational
  FROM ledger_statement_entries WHERE owner = ? AND version = ?`;

/** A statement as a save would treat it. */
interface Plan {
  account: AccountRow;
  matched: StatementRow | undefined;
  hash: string;
  checked: ReturnType<typeof checkStatement>;
  state: 'open' | 'draft';
  overlaps: StatementRow[];
  saveAs: StatementPreview['save_as'];
  token: string | null;
  coverage: Coverage;
}

/** A staged version with the content that a stage is compared against. */
interface StagedRow extends StagedVersion {
  content_hash: string;
}

const coverageOf = (row: StatementRow): Coverage => ({
  account: row.account, cards: JSON.parse(row.cards) as string[], statement_date: row.statement_date,
  period_from: row.period_from, period_to: row.period_to,
});

const overlapOf = (
  { id, statement_date, period_from, period_to, state }: StatementRow, reviewed: ReadonlySet<string>,
): Overlap => ({
  statement_id: id, statement_date, period_from, period_to, state, ...(reviewed.has(id) ? { reviewed: true as const } : {}),
});

const coveredOf = (row: StatementRow): Covered => ({ id: row.id, coverage: coverageOf(row) });

/** How many overlaps still block. */
const unreviewed = (found: readonly StatementRow[], reviewed: ReadonlySet<string>): number =>
  found.filter(({ id }) => !reviewed.has(id)).length;

/** The statements of `rows` that overlap `own`, which is never one of them. */
function overlapping(rows: readonly StatementRow[], own: Coverage, ownId: string | undefined): StatementRow[] {
  return rows.filter((row) => row.id !== ownId && overlaps(own, coverageOf(row)));
}

function blockers(state: string, overlapCount: number): BlockedBy {
  const blocked: BlockedBy = state === 'draft' ? ['draft'] : [];
  return overlapCount > 0 ? [...blocked, 'overlap'] : blocked;
}

const automatic = (blocked: BlockedBy): AutomaticActions => ({ allowed: blocked.length === 0, blocked_by: blocked });

const problemCodes = (problems: readonly Problem[]): Array<Problem['code']> => [...new Set(problems.map(({ code }) => code))];

const stagedOf = ({ content_hash: _hash, ...staged }: StagedRow): StagedVersion => staged;

function saveAsOf(matched: StatementRow | undefined, hash: string, state: 'open' | 'draft'): StatementPreview['save_as'] {
  if (matched?.content_hash === hash) return 'unchanged';
  return matched === undefined || matched.state === 'draft' ? state : null;
}

/** `what` keeps the token of a save apart from the one of a replacement. */
function tokenOf(
  what: 'statement' | 'replacement', owner: string, hash: string, matched: StatementRow | undefined, found: readonly StatementRow[],
): string {
  const about = [
    what, owner, hash, matched ? [matched.id, matched.revision] : null,
    found.map(({ id, revision }) => [id, revision]).sort(),
  ];
  return createHash('sha256').update(canonicalJson(about)).digest('hex');
}

const statementExists = (details: Record<string, unknown>): LedgerError =>
  new LedgerError('conflict', 'A saved statement with this date, cards and reference exists already.', {
    action: 'Show the owner that statement with get. A draft is corrected with its statement_id and expected_revision.',
    details: { reason: 'statement_exists', ...details },
  });

const nothingStaged = (): LedgerError =>
  new LedgerError('conflict', 'Nothing is staged for this statement.', {
    action: 'Stage the changed statement with action stage.',
    details: { reason: 'nothing_staged' },
  });

const stale = (current: number): LedgerError =>
  new LedgerError('conflict', 'The statement has changed since it was read.', {
    action: 'Read it again and show the owner what differs.',
    details: { current_revision: current },
  });

/** The checks of a save that changes something, in the order the refusals are answered. */
function requireSavable(plan: Plan, target: SaveTarget): void {
  const { matched } = plan;
  if (target.expectedRevision !== undefined && matched && target.expectedRevision !== matched.revision) {
    throw stale(matched.revision);
  }
  if (plan.saveAs === null) {
    throw new LedgerError('conflict', 'The saved statement is open or closed and this one says something else.', {
      action: 'Stage the changed statement with action stage, or the owner can delete the saved one and save this one.',
      details: { reason: 'statement_open', statement_id: matched!.id },
    });
  }
  if (matched && (target.statementId === undefined || target.expectedRevision === undefined)) {
    throw statementExists({ statement_id: matched.id, current_revision: matched.revision });
  }
  if (target.validationToken !== plan.token) {
    throw new LedgerError('conflict', 'The validation_token is not that of this statement as the ledger is now.', {
      action: 'Preview again and show the owner what differs.',
      details: { reason: 'stale_token' },
    });
  }
}

const amountText = (amount: number | null, currency: string): string | null =>
  (amount === null ? null : formatAmount(amount, minorDigits(currency)));

const flagged = (informational: number): { informational?: true } => (informational === 1 ? { informational: true } : {});

function entryRecord(
  { seq: _seq, id, section: _section, billed_amount, original_amount, informational, ...sent }: EntryRow,
  section: SectionRow, currency: string,
): StatementEntryRecord {
  return {
    ...flagged(informational),
    entry_id: id, section: section.position, card_id: section.card, ...sent,
    billed_amount: formatAmount(billed_amount, minorDigits(currency)),
    original_amount: sent.original_currency === null ? null : amountText(original_amount, sent.original_currency),
  };
}

const sentEntry = ({ seq: _seq, id: _id, section: _section, informational, ...entry }: EntryRow): StatementEntry =>
  ({ ...entry, ...flagged(informational) });

/** A version as it was sent. */
function statementOf(accountId: string, row: VersionRow, sections: readonly SectionRow[], entries: readonly EntryRow[]): Statement {
  return {
    ...row, account_id: accountId, pages: JSON.parse(row.pages) as number[],
    sections: sections.map((section) => ({
      card_id: section.card, opening_balance: section.opening_balance, closing_balance: section.closing_balance,
      entries: entries.filter((entry) => entry.section === section.id).map(sentEntry),
    })),
  };
}

export class StatementStore {
  readonly comparison: StatementComparison;
  readonly links: StatementLinks;
  readonly investigations: StatementInvestigations;
  readonly settlements: StatementSettlements;
  readonly acceptances: EvidenceAcceptance;
  readonly additions: StatementAdditions;
  readonly deferrals: StatementDeferrals;
  readonly closing: StatementClosing;
  readonly overlapReviews: StatementOverlaps;
  readonly replacement: StatementReplacement;

  constructor(private readonly host: StatementHost) {
    this.comparison = new StatementComparison(host, this);
    this.links = new StatementLinks(host, this, this.comparison);
    this.investigations = new StatementInvestigations(host, this, this.comparison);
    this.settlements = new StatementSettlements(host, this, this.comparison);
    this.acceptances = new EvidenceAcceptance(host, this);
    this.deferrals = new StatementDeferrals(host, this, this.comparison);
    this.closing = new StatementClosing(host, this, this.comparison, this.deferrals);
    this.additions = new StatementAdditions(host, this, this.comparison, this.links);
    this.overlapReviews = new StatementOverlaps(host, this, this.comparison);
    this.replacement = new StatementReplacement(host, this, this.links, this.overlapReviews, this.comparison, this.investigations);
  }

  /** The current version of a statement with what a comparison needs; throws `setup_required` and `not_found`. */
  current(owner: string, statementId: string): CurrentStatement {
    this.host.settings(owner);
    const all = this.rows(owner);
    const row = this.require(all, statementId);
    const version = this.versionRow(owner, row.version_id);
    const sections = this.sections(owner, row.version_id);
    const entries = this.entryRows(owner, row.version_id);
    const found = overlapping(all, coverageOf(row), row.id);
    const reviewed = this.reviewedOf(owner, coveredOf(row), found);
    return {
      record: this.record(owner, row, all),
      coverage: coverageOf(row),
      account: this.host.account(owner, 'account', row.account, 'account_id'),
      versionId: row.version_id,
      statement: statementOf(row.account, version, sections, entries),
      entries: entries.map((entry) => entryRecord(entry, sections.find(({ id }) => id === entry.section)!, version.currency)),
      overlaps: found.map((other) => ({
        id: other.id, revision: other.revision, reviewed: reviewed.has(other.id), coverage: coverageOf(other),
      })),
      blocked: blockers(row.state, unreviewed(found, reviewed)),
    };
  }

  content(owner: string, accountId: string, versionId: string): VersionContent {
    const row = this.versionRow(owner, versionId);
    const sections = this.sections(owner, versionId);
    const entries = this.entryRows(owner, versionId);
    const problems = problemCodes(JSON.parse(row.problems) as Problem[]);
    return {
      version_id: row.id, state: row.state, problems,
      statement: statementOf(accountId, row, sections, entries),
      entries: entries.map((entry) => entryRecord(entry, sections.find(({ id }) => id === entry.section)!, row.currency)),
      summary: {
        version_id: row.id, version: row.version, state: row.state, problems, statement_date: row.statement_date,
        bank_reference: row.bank_reference, period_from: row.period_from, period_to: row.period_to,
        cards: sections.flatMap(({ card }) => (card === null ? [] : [this.named(owner, 'card', card)])),
        entries: entries.length,
      },
    };
  }

  /**
   * That the staged version of a statement can be put in force, as far as the statement says; throws `not_found`,
   * `conflict` for another revision, `nothing_staged`, a `blocked` draft and `statement_exists`.
   */
  requireActivatable(owner: string, statementId: string, expectedRevision: number): void {
    this.host.settings(owner);
    const row = this.require(this.rows(owner), statementId);
    if (expectedRevision !== row.revision) throw stale(row.revision);
    const staged = this.stagedRow(owner, row);
    if (!staged) throw nothingStaged();
    if (staged.state === 'draft') {
      throw new LedgerError('conflict', 'The staged version is a draft.', {
        action: 'Stage the statement again with all its pages.',
        details: { reason: 'blocked', blocked_by: ['draft'] },
      });
    }
    const version = this.versionRow(owner, staged.version_id);
    const cards = this.sections(owner, staged.version_id).map(({ card }) => card ?? '').sort();
    const other = this.host.prepared(`
      SELECT id FROM ledger_statements
      WHERE owner = ? AND account = ? AND statement_date = ? AND cards = ? AND COALESCE(bank_reference, '') = ? AND id <> ?
    `).pluck().get(owner, row.account, version.statement_date, JSON.stringify(cards), version.bank_reference ?? '', row.id);
    if (other !== undefined) throw statementExists({ statement_id: other });
  }

  /** The statement takes all that the staged version says of it; inside a write. The new revision. */
  putInForce(owner: string, statementId: string): number {
    const row = this.require(this.rows(owner), statementId);
    const staged = this.stagedRow(owner, row)!;
    const version = this.versionRow(owner, staged.version_id);
    const cards = this.sections(owner, staged.version_id).map(({ card }) => card ?? '').sort();
    return this.host.prepared(`
      UPDATE ledger_statements SET statement_date = ?, cards = ?, bank_reference = ?, current_version = ?, staged_version = NULL,
        state = 'open', revision = revision + 1, updated_at = ?
      WHERE owner = ? AND id = ? RETURNING revision
    `).pluck().get(version.statement_date, JSON.stringify(cards), version.bank_reference, version.version, this.host.now(), owner, statementId) as number;
  }

  /** Both versions of a statement; throws `setup_required`, `not_found` and `nothing_staged`. */
  staged(owner: string, statementId: string): StagedContent {
    this.host.settings(owner);
    const all = this.rows(owner);
    const row = this.require(all, statementId);
    const staged = this.stagedRow(owner, row);
    if (!staged) throw nothingStaged();
    const next = this.content(owner, row.account, staged.version_id);
    const { statement } = next;
    const coverage = {
      account: row.account, cards: cardsOf(statement), statement_date: statement.statement_date,
      period_from: statement.period_from, period_to: statement.period_to,
    };
    const found = overlapping(all, coverage, row.id);
    const reviewed = this.reviewedOf(owner, { id: row.id, coverage }, found);
    return {
      record: this.record(owner, row, all),
      accountId: row.account,
      active: this.content(owner, row.account, row.version_id),
      next,
      coverage,
      replay: this.wasInForce(owner, row, statement),
      overlaps: found.map((other) => ({ shown: overlapOf(other, reviewed), revision: other.revision, coverage: coverageOf(other) })),
    };
  }

  /** `row.version` is the one in force. A version below it was in force, unless it was taken away first. */
  private wasInForce(owner: string, row: { id: string; account: string; version: number }, next: Statement): boolean {
    const former = this.host.prepared(`
      SELECT id FROM ledger_statement_versions
      WHERE owner = ? AND statement = ? AND version < ? AND discarded = 0
    `).pluck().all(owner, row.id, row.version) as string[];
    const said = saidBy(next);
    return former.some((versionId) => saidBy(this.content(owner, row.account, versionId).statement) === said);
  }

  preview(owner: string, statement: Statement, statementId?: string): StatementPreview {
    const plan = this.plan(owner, statement, statementId);
    const reviewed = plan.matched
      ? this.reviewedOf(owner, { id: plan.matched.id, coverage: plan.coverage }, plan.overlaps) : new Set<string>();
    return {
      save_as: plan.saveAs,
      statement_id: plan.matched?.id ?? null,
      current_revision: plan.matched?.revision ?? null,
      state: plan.state,
      ...plan.checked,
      overlaps: plan.overlaps.map((row) => overlapOf(row, reviewed)),
      automatic_actions: automatic(blockers(plan.state, unreviewed(plan.overlaps, reviewed))),
      entries: statement.sections.reduce((sum, section) => sum + section.entries.length, 0),
      validation_token: plan.token,
      replacement: this.replacementOf(owner, plan),
    };
  }

  /** What a stage would do with a changed submission of an open statement; `null` otherwise. */
  private replacementOf(owner: string, { matched, hash, overlaps: found }: Plan): Replacement | null {
    if (matched === undefined || matched.state === 'draft' || matched.content_hash === hash) return null;
    return {
      save_as: this.stagedRow(owner, matched)?.content_hash === hash ? 'unchanged' : 'staged',
      validation_token: tokenOf('replacement', owner, hash, matched, found),
    };
  }

  /** Keeps a changed submission of an open statement as its staged version; the one in force stays. */
  stage(owner: string, statement: Statement, target: StageTarget, keys: WriteKeys): StagedStatement {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(REPLACING);
      const plan = this.plan(owner, statement, target.statementId);
      const matched = plan.matched!;
      const ids = plan.overlaps.map(({ id }) => id);
      if (matched.state === 'draft') {
        throw new LedgerError('conflict', 'The saved statement is a draft.', {
          action: 'Correct it with save.',
          details: { reason: 'statement_draft' },
        });
      }
      const staged = this.stagedRow(owner, matched);
      if (staged?.content_hash === plan.hash) {
        return { statement_id: matched.id, revision: matched.revision, reused: true, staged: stagedOf(staged), overlaps: ids };
      }
      this.requireReplacement(owner, plan, target);
      const written = this.writeStaged(owner, statement, matched.id, plan);
      return { statement_id: matched.id, revision: matched.revision + 1, reused: false, staged: written, overlaps: ids };
    });
  }

  private requireReplacement(owner: string, plan: Plan, target: StageTarget): void {
    const matched = plan.matched!;
    if (matched.content_hash === plan.hash) {
      throw new LedgerError('conflict', 'The statement says the same as the one in force.', {
        action: 'Nothing is staged. Tell the owner that the saved statement says this already.',
        details: { reason: 'statement_unchanged' },
      });
    }
    if (target.expectedRevision !== matched.revision) throw stale(matched.revision);
    if (target.validationToken !== tokenOf('replacement', owner, plan.hash, matched, plan.overlaps)) {
      throw new LedgerError('conflict', 'The validation_token is not that of this statement as the ledger is now.', {
        action: 'Preview again and show the owner what differs.',
        details: { reason: 'stale_token' },
      });
    }
  }

  private writeStaged(owner: string, statement: Statement, statementId: string, plan: Plan): StagedVersion {
    const version = this.host.prepared('SELECT MAX(version) + 1 FROM ledger_statement_versions WHERE owner = ? AND statement = ?')
      .pluck().get(owner, statementId) as number;
    this.writeVersion(owner, statement, statementId, version, plan);
    this.setStaged(owner, statementId, version);
    return stagedOf(this.stagedRow(owner, { id: statementId, staged_version: version })!);
  }

  /** Takes the staged version away; it stays readable like every old version. */
  discard(
    owner: string, target: { statementId: string; versionId: string; expectedRevision: number }, keys: WriteKeys,
  ): { statement_id: string; discarded: string; revision: number } {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(REPLACING);
      this.host.settings(owner);
      const row = this.require(this.rows(owner), target.statementId);
      if (target.expectedRevision !== row.revision) throw stale(row.revision);
      if (this.stagedRow(owner, row)?.version_id !== target.versionId) {
        throw new LedgerError('conflict', 'This version is not staged.', {
          action: 'Read the statement with get and use what its staged field names.',
          details: { reason: 'nothing_staged' },
        });
      }
      this.setStaged(owner, row.id, null);
      return { statement_id: row.id, discarded: target.versionId, revision: row.revision + 1 };
    });
  }

  /** The staged version that another one, or nothing, takes the place of was never in force. */
  private setStaged(owner: string, statementId: string, version: number | null): void {
    this.host.prepared(`
      UPDATE ledger_statement_versions SET discarded = 1
      WHERE owner = ? AND statement = ?
        AND version = (SELECT staged_version FROM ledger_statements WHERE owner = ? AND id = ?)
    `).run(owner, statementId, owner, statementId);
    this.host.prepared(`
      UPDATE ledger_statements SET staged_version = ?, revision = revision + 1, updated_at = ?
      WHERE owner = ? AND id = ?
    `).run(version, this.host.now(), owner, statementId);
  }

  private stagedRow(owner: string, row: { id: string; staged_version: number | null }): StagedRow | undefined {
    if (row.staged_version === null) return undefined;
    const found = this.host.prepared(`
      SELECT id AS version_id, version, state, problems, created_at, content_hash FROM ledger_statement_versions
      WHERE owner = ? AND statement = ? AND version = ?
    `).get(owner, row.id, row.staged_version) as (Omit<StagedRow, 'problems'> & { problems: string }) | undefined;
    return found && { ...found, problems: problemCodes(JSON.parse(found.problems) as Problem[]) };
  }

  save(owner: string, statement: Statement, target: SaveTarget, keys: WriteKeys): SavedStatement {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(WRITES);
      const plan = this.plan(owner, statement, target.statementId);
      const ids = plan.overlaps.map(({ id }) => id);
      if (plan.saveAs === 'unchanged') return { ...this.saved(plan.matched!), reused: true, overlaps: ids };
      requireSavable(plan, target);
      return { ...this.store(owner, statement, plan), reused: false, overlaps: ids };
    });
  }

  page(owner: string, accountId: string | undefined, limit: number, after = 0): { statements: StatementRecord[]; last: number | null } {
    this.host.settings(owner);
    if (accountId !== undefined) this.host.account(owner, 'account', accountId, 'account_id');
    const all = this.rows(owner);
    const rows = all.filter((row) => row.seq > after && (accountId === undefined || row.account === accountId));
    const shown = rows.slice(0, limit);
    return {
      statements: shown.map((row) => this.record(owner, row, all)),
      last: rows.length > limit ? shown[shown.length - 1].seq : null,
    };
  }

  /** The id of the version that a read is for; `not_found` for an unknown statement or a version of another one. */
  versionId(owner: string, statementId: string, versionId?: string): string {
    this.host.settings(owner);
    const current = this.require(this.rows(owner), statementId);
    if (versionId === undefined) return current.version_id;
    const found = this.host.prepared('SELECT 1 FROM ledger_statement_versions WHERE owner = ? AND statement = ? AND id = ?')
      .get(owner, statementId, versionId);
    if (!found) throw new LedgerError('not_found', 'No such version of the statement.', { details: { field: 'version_id' } });
    return versionId;
  }

  version(
    owner: string, statementId: string, versionId: string, limit: number, after = 0,
  ): StatementVersionPage & { last: number | null } {
    const all = this.rows(owner);
    const current = this.require(all, statementId);
    const row = this.versionRow(owner, versionId);
    const sections = this.sections(owner, versionId);
    const entries = this.entryRows(owner, versionId);
    const rest = entries.filter((entry) => entry.seq > after);
    const shown = rest.slice(0, limit);
    return {
      statement: this.record(owner, current, all),
      version: this.describe(current.account, row, sections, entries),
      versions: this.host.prepared(`
        SELECT id AS version_id, version, state, created_at FROM ledger_statement_versions
        WHERE owner = ? AND statement = ? ORDER BY version
      `).all(owner, statementId) as StatementVersionPage['versions'],
      entries: shown.map((entry) => entryRecord(entry, sections.find(({ id }) => id === entry.section)!, row.currency)),
      last: rest.length > limit ? shown[shown.length - 1].seq : null,
    };
  }

  /** Why nothing may act on this statement by itself; empty when it may. */
  blockedBy(owner: string, statementId: string): BlockedBy {
    const all = this.rows(owner);
    const row = this.require(all, statementId);
    const found = overlapping(all, coverageOf(row), row.id);
    return blockers(row.state, unreviewed(found, this.reviewedOf(owner, coveredOf(row), found)));
  }

  /** What a deletion would remove, and the token that confirms it. It writes nothing. */
  planDeletion(owner: string, statementId: string): DeletionPlan {
    this.host.requireWrites(WRITES);
    this.host.settings(owner);
    const row = this.require(this.rows(owner), statementId);
    const links = this.links.active(owner, row.id);
    return {
      would_delete: { statement_id: row.id, statement_date: row.statement_date, ...this.sizeOf(owner, row.id), links: links.length },
      warnings: deletionWarnings(links),
      confirm_token: deletionToken(owner, row, links),
      current_revision: row.revision,
    };
  }

  /** Removes a statement with all its versions, sections and entries. */
  delete(owner: string, statementId: string, confirm: { token: string; expectedRevision: number }, keys: WriteKeys): DeletedStatement {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(WRITES);
      this.host.settings(owner);
      const row = this.require(this.rows(owner), statementId);
      if (confirm.expectedRevision !== row.revision) throw stale(row.revision);
      const links = this.links.active(owner, row.id);
      if (confirm.token !== deletionToken(owner, row, links)) {
        throw new LedgerError('conflict', 'The confirm_token is not that of this statement as it is now.', {
          action: 'Ask delete with the statement_id only and show the owner what would be deleted.',
          details: { reason: 'stale_token' },
        });
      }
      const size = this.sizeOf(owner, row.id);
      this.investigations.release(owner, row.id);
      this.links.release(owner, row.id);
      this.remove(owner, row.id);
      return { deleted: row.id, ...size, links: links.length, warnings: deletionWarnings(links) };
    });
  }

  private sizeOf(owner: string, statementId: string): { versions: number; entries: number } {
    return this.host.prepared(`
      SELECT COUNT(DISTINCT v.id) AS versions, COUNT(e.seq) AS entries
      FROM ledger_statement_versions v LEFT JOIN ledger_statement_entries e ON e.version = v.id
      WHERE v.owner = ? AND v.statement = ?
    `).get(owner, statementId) as { versions: number; entries: number };
  }

  /** The rows that point to others first. */
  private remove(owner: string, statementId: string): void {
    const ofVersions = 'owner = ? AND version IN (SELECT id FROM ledger_statement_versions WHERE statement = ?)';
    for (const sql of [
      `DELETE FROM ledger_statement_matches WHERE entry IN (SELECT id FROM ledger_statement_entries WHERE ${ofVersions})`,
      `DELETE FROM ledger_statement_entries WHERE ${ofVersions}`,
      `DELETE FROM ledger_statement_sections WHERE ${ofVersions}`,
      'DELETE FROM ledger_statement_versions WHERE owner = ? AND statement = ?',
      'DELETE FROM ledger_statements WHERE owner = ? AND id = ?',
    ]) {
      this.host.prepared(sql).run(owner, statementId);
    }
  }

  /** Every statement of an owner in the order of saving. */
  private rows(owner: string): StatementRow[] {
    return this.host.prepared(`${STATEMENT_ROWS} WHERE s.owner = ? ORDER BY s.seq`).all(owner) as StatementRow[];
  }

  private require(rows: readonly StatementRow[], statementId: string): StatementRow {
    const row = rows.find(({ id }) => id === statementId);
    if (!row) throw new LedgerError('not_found', 'No such statement.', { details: { field: 'statement_id' } });
    return row;
  }

  /** The account and cards of the statement, its days and its currency, checked against the ledger. */
  private requireOwn(owner: string, statement: Statement): AccountRow {
    const settings = this.host.settings(owner);
    const account = this.host.account(owner, 'account', statement.account_id, 'statement.account_id');
    statement.sections.forEach(({ card_id }, index) => this.requireCard(owner, account, card_id, index));
    requireDaysUpTo(statement, this.host.lastDay(account.source));
    if (statement.currency !== settings.base_currency) {
      throw new LedgerError('conflict', 'The statement is not in the base currency.', {
        action: 'Tell the owner that only statements in the base currency can be saved.',
        details: { reason: 'billing_currency', billing_currency: statement.currency, base_currency: settings.base_currency },
      });
    }
    return account;
  }

  private requireCard(owner: string, account: AccountRow, cardId: string | null, index: number): void {
    if (cardId === null) return;
    const field = `statement.sections[${index}].card_id`;
    if (this.host.account(owner, 'card', cardId, field).parent !== account.id) {
      throw invalidArgument(field, `${field} names a card of another account`);
    }
  }

  /** The saved statement a submission is about: the named one, else the one with its identity. */
  private match(rows: readonly StatementRow[], owner: string, statement: Statement, statementId?: string): StatementRow | undefined {
    const same = this.host.prepared(`
      SELECT id FROM ledger_statements
      WHERE owner = ? AND account = ? AND statement_date = ? AND cards = ? AND COALESCE(bank_reference, '') = ?
    `).pluck().get(
      owner, statement.account_id, statement.statement_date, JSON.stringify(cardsOf(statement)), statement.bank_reference ?? '',
    ) as string | undefined;
    if (statementId === undefined) return rows.find(({ id }) => id === same);
    const named = this.require(rows, statementId);
    if (named.account !== statement.account_id) {
      throw invalidArgument('statement.account_id', 'statement.account_id is not the account of the named statement');
    }
    if (same !== undefined && same !== named.id) throw statementExists({ statement_id: same });
    return named;
  }

  private plan(owner: string, statement: Statement, statementId?: string): Plan {
    const account = this.requireOwn(owner, statement);
    const rows = this.rows(owner);
    const matched = this.match(rows, owner, statement, statementId);
    const checked = checkStatement(statement);
    const hash = contentHash(statement);
    const state = stateOf(checked.problems);
    const coverage = {
      account: statement.account_id, cards: cardsOf(statement), statement_date: statement.statement_date,
      period_from: statement.period_from, period_to: statement.period_to,
    };
    const found = overlapping(rows, coverage, matched?.id);
    const saveAs = saveAsOf(matched, hash, state);
    return {
      account, matched, hash, checked, state, overlaps: found, saveAs, coverage,
      token: saveAs === null ? null : tokenOf('statement', owner, hash, matched, found),
    };
  }

  private saved(row: StatementRow): Omit<SavedStatement, 'reused' | 'overlaps'> {
    return {
      statement_id: row.id, version_id: row.version_id, version: row.version, revision: row.revision, state: row.state,
      problems: problemCodes(JSON.parse(row.problems) as Problem[]),
    };
  }

  /** Writes the next version of the matched draft, or a new statement. */
  private store(owner: string, statement: Statement, plan: Plan): Omit<SavedStatement, 'reused' | 'overlaps'> {
    const { matched, state } = plan;
    const statementId = matched?.id ?? randomUUID();
    const version = (matched?.version ?? 0) + 1;
    const revision = (matched?.revision ?? 0) + 1;
    this.writeStatement(owner, statement, { id: statementId, version, revision, state, exists: matched !== undefined });
    const versionId = this.writeVersion(owner, statement, statementId, version, plan);
    return {
      statement_id: statementId, version_id: versionId, version, revision, state,
      problems: problemCodes(plan.checked.problems),
    };
  }

  private writeStatement(
    owner: string, statement: Statement,
    next: { id: string; version: number; revision: number; state: string; exists: boolean },
  ): void {
    const { exists, ...values } = next;
    const row = {
      ...values, owner, account: statement.account_id, statement_date: statement.statement_date,
      cards: JSON.stringify(cardsOf(statement)), bank_reference: statement.bank_reference, now: this.host.now(),
    };
    this.host.prepared(exists ? `
      UPDATE ledger_statements SET statement_date = @statement_date, cards = @cards, bank_reference = @bank_reference,
        current_version = @version, state = @state, revision = @revision, updated_at = @now
      WHERE owner = @owner AND id = @id AND account = @account
    ` : `
      INSERT INTO ledger_statements
        (id, owner, account, statement_date, cards, bank_reference, current_version, state, revision, created_at, updated_at)
      VALUES (@id, @owner, @account, @statement_date, @cards, @bank_reference, @version, @state, @revision, @now, @now)
    `).run(row);
  }

  private writeVersion(
    owner: string, statement: Statement, statementId: string, version: number, plan: Pick<Plan, 'state' | 'checked' | 'hash'>,
  ): string {
    const id = randomUUID();
    const { sections, pages } = statement;
    this.host.prepared(`
      INSERT INTO ledger_statement_versions
        (id, owner, statement, version, statement_date, bank_reference, currency, period_from, period_to, period_basis,
         page_count, pages, opening_balance, closing_balance, state, problems, warnings, content_hash, created_at)
      VALUES (@id, @owner, @statementId, @version, @statement_date, @bank_reference, @currency, @period_from, @period_to,
         @period_basis, @page_count, @pages, @opening_balance, @closing_balance, @state, @problems, @warnings, @hash, @now)
    `).run({
      ...statement, id, owner, statementId, version, pages: JSON.stringify(pages), state: plan.state,
      problems: JSON.stringify(plan.checked.problems), warnings: JSON.stringify(plan.checked.warnings),
      hash: plan.hash, now: this.host.now(),
    });
    sections.forEach((section, position) => this.writeSection(owner, id, position, section));
    return id;
  }

  private writeSection(owner: string, version: string, position: number, section: StatementSection): void {
    const sectionId = this.host.prepared(`
      INSERT INTO ledger_statement_sections (owner, version, position, card, opening_balance, closing_balance)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(owner, version, position, section.card_id, section.opening_balance, section.closing_balance).lastInsertRowid;
    const insert = this.host.prepared(`
      INSERT INTO ledger_statement_entries
        (id, owner, version, section, position, page, transaction_date, transaction_time, posting_date, description,
         direction, billed_amount, original_amount, original_currency, informational)
      VALUES (@id, @owner, @version, @section, @position, @page, @transaction_date, @transaction_time, @posting_date,
         @description, @direction, @billed_amount, @original_amount, @original_currency, @informational)
    `);
    section.entries.forEach((entry, index) => {
      const informational = Number(entry.informational ?? false);
      insert.run({ ...entry, informational, id: randomUUID(), owner, version, section: sectionId, position: index });
    });
  }

  private versionRow(owner: string, versionId: string): VersionRow {
    return this.host.prepared('SELECT * FROM ledger_statement_versions WHERE owner = ? AND id = ?')
      .get(owner, versionId) as VersionRow;
  }

  private entryRows(owner: string, versionId: string): EntryRow[] {
    return this.host.prepared(`${ENTRY_ROWS} ORDER BY seq`).all(owner, versionId) as EntryRow[];
  }

  private sections(owner: string, version: string): SectionRow[] {
    return this.host.prepared(`
      SELECT id, position, card, opening_balance, closing_balance FROM ledger_statement_sections
      WHERE owner = ? AND version = ? ORDER BY position
    `).all(owner, version) as SectionRow[];
  }

  /** A version as it was sent, with what was found in it then and the arithmetic of its rows. */
  private describe(
    accountId: string, row: VersionRow, sections: readonly SectionRow[], entries: readonly EntryRow[],
  ): Record<string, unknown> {
    const statement = statementOf(accountId, row, sections, entries);
    const { pages } = statement;
    return {
      version_id: row.id, version: row.version, state: row.state, created_at: row.created_at,
      statement_date: row.statement_date, bank_reference: row.bank_reference, period_from: row.period_from,
      period_to: row.period_to, period_basis: row.period_basis, currency: row.currency, page_count: row.page_count, pages,
      problems: JSON.parse(row.problems) as Problem[], warnings: JSON.parse(row.warnings) as Warning[],
      checks: checkStatement(statement).checks,
    };
  }

  private named(owner: string, kind: AccountKind, id: string): Named {
    return { id, name: this.host.account(owner, kind, id, `${kind}_id`).name };
  }

  private record(owner: string, row: StatementRow, all: readonly StatementRow[]): StatementRecord {
    const version = this.host.prepared(`
      SELECT bank_reference, period_basis, currency FROM ledger_statement_versions WHERE owner = ? AND id = ?
    `).get(owner, row.version_id) as Pick<VersionRow, 'bank_reference' | 'period_basis' | 'currency'>;
    const cards = this.sections(owner, row.version_id).map(({ card }) => card);
    const found = overlapping(all, coverageOf(row), row.id);
    const reviewed = this.reviewedOf(owner, coveredOf(row), found);
    return {
      statement_id: row.id,
      account: this.named(owner, 'account', row.account),
      statement_date: row.statement_date,
      ...version,
      period_from: row.period_from,
      period_to: row.period_to,
      cards: cards.filter((card): card is string => card !== null).map((card) => this.named(owner, 'card', card)),
      covers_account: cards.includes(null),
      state: row.state,
      ...closureFields(row),
      revision: row.revision,
      version_id: row.version_id,
      version: row.version,
      entries: this.host.prepared('SELECT COUNT(*) FROM ledger_statement_entries WHERE owner = ? AND version = ?')
        .pluck().get(owner, row.version_id) as number,
      problems: problemCodes(JSON.parse(row.problems) as Problem[]),
      overlaps: found.map((other) => overlapOf(other, reviewed)),
      automatic_actions: automatic(blockers(row.state, unreviewed(found, reviewed))),
      created_at: row.created_at,
      updated_at: row.updated_at,
      ...this.stagedField(owner, row),
    };
  }

  private reviewedOf(owner: string, own: Covered, found: readonly StatementRow[]): Set<string> {
    return this.overlapReviews.reviewed(owner, own, found.map(coveredOf));
  }

  /** `staged` is there only while a version is staged. */
  private stagedField(owner: string, row: StatementRow): { staged?: StagedVersion } {
    const staged = this.stagedRow(owner, row);
    return staged ? { staged: stagedOf(staged) } : {};
  }
}
