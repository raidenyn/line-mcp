import { randomUUID } from 'crypto';
import Database from 'better-sqlite3';
import { mkdirSync, rmSync } from 'fs';
import { dirname } from 'path';
import {
  ACCOUNT_ROWS, kindOf, toAccount, type AccountKind, type AccountRow, type LedgerAccount, type LedgerCard,
} from './accounts';
import { ADDING, FIRST_ADDED_DAY, type AddedTransaction } from './additions';
import type { Adjustment, AdjustmentRecord, AdjustmentValues, AdjustResult } from './adjustments';
import { RefundPairs, type PairRefusal } from './refund-pairs';
import { copyBeforeSteps } from './backup';
import { fingerprint, type Acknowledged } from './acknowledge';
import type { Answer, ClassifyRequest, ClassifyResult } from './answers';
import { commentResult, type CommentEntry } from './comments';
import { CATEGORY_ROWS, INTERNAL_TRANSFER, toCategory, type CategoryRow, type LedgerCategory } from './categories';
import {
  MERCHANT_ROWS, MerchantRules, type Classification, type LabelRef, type LedgerMerchant, type MerchantInput, type MerchantRow,
  type Reclassified,
} from './merchants';
import {
  NO_CORRECTIONS, correctionStep, decisionResult, readFactsOf, storedFacts, type CorrectionDecision,
  type CorrectionHistory, type StatedFacts,
} from './corrections';
import { investigationsOf, type InvestigationRecord } from './open-investigations';
import { deferralsOf, type DeferralRecord } from './statement-deferrals';
import { LEDGER_SCHEMA_STEPS, applySchemaSteps, type SchemaStep } from './schema';
import type { PlannedRead, RecordedMessage } from './compare';
import { markResult, type DuplicateMark } from './duplicates';
import { LedgerError, atField, fetchError, invalidArgument } from './errors';
import type { MessageRead, TransactionFacts } from './facts';
import { dayAt, dayFinder, dayMs, dayText, instantAt } from './dates';
import { isTimeBucket, type Breakdown, type FigureRow, type GroupValue } from './figures';
import { UNCATEGORISED, type TransactionFilter } from './filter';
import {
  ACCOUNT_JOIN, BREAKDOWN_VALUES, CATEGORY_JOIN, COUNTS_IN_TOTALS, DAY_FUNCTION, DAY_VALUE, HAS_CORRECTION, LEFT_OUT_REASON, MERCHANT_JOIN, MINOR_DIGITS_FUNCTION, NEEDS_REVIEW, OPEN,
  OPEN_SHOWN, POSSIBLE_DUPLICATES, REFUND_PAIR, TAG_NAMES, EVIDENCE_CHANGED, SHOWN_AT, SHOWN_BASE, SHOWN_DATE, shownAmount, shownCurrency,
  SHOWN_RATE,
  filterConditions, tagValues, type CategoryChoice,
} from './filter-sql';
import type { AcceptanceRefusal, LinkedEntries } from './evidence-acceptance';
import type { Offers, SettlementRefusal } from './statement-settlements';
import { minorDigits } from './money';
import {
  assigned, eitherAdopted, eitherSettled, moneyOf, readDecided, refuseAssign, refuseRevert, reverted, settledValues, shownValues, writeOverride, writeCorrection, withoutTrace, shownCorrection, type Correction, type DecidedRow, type Override,
  type Original, type Refusal, forgetMessage, rememberMessage, type OwnValues } from './overrides';
import { type CorrectionRefusal, type PlannedCorrection, plannedCorrection, refuseCorrection } from './payment-correction';
import type { SourceMessage } from './source-port';
import { presetPeriod, type Period } from './period';
import type { RateAnswer, RateKey } from './rates';
import type { SourceError, SourceProvider, SourceRef } from './source-port';
import { holdsCardNumber } from './standalone';
import { StatementStore, type StatementHost, type NewStatementRow } from './statement-store';
import { TAGS_MAX, TAG_ROWS, toTag, type LedgerTag, type TagEntry, type TagResult, type TagRow } from './tags';
import { defaultReviewFrom, labelKey, normalizeTimezone } from './validation';
import { balanceDisagrees, valueOf, type AccountEntry, type Valuation } from './valuation';

/** The setup hint shared by `ledger_status` and every non-adding action. */
export const SETUP_ACTION =
  'Call manage_accounts with action add_source, a base_currency and an owner_timezone. ' +
  'Without a LINE chat, use action add_account with provider "standalone", a name and the same two fields.';

/** How long an idempotency record is remembered. */
export const IDEMPOTENCY_TTL_MS = 86_400_000;

/** The tool of an idempotency key that names none. */
export const MANAGE_ACCOUNTS_TOOL = 'manage_accounts';

/** How long a pair that had no rate waits before it is asked for again. */
export const RATE_RETRY_MS = 1_800_000;

/** How many earlier transactions of an account the balance cross-check reads. */
const BALANCE_HISTORY = 50;

export interface LedgerSettings {
  base_currency: string;
  timezone: string;
  revision: number;
}

export interface LedgerSource {
  provider: SourceProvider;
  source_id: string;
  native_id: string;
  label: string | null;
  /** Effective timezone: the source's own, or the owner's when it inherits. */
  timezone: string;
  /** The source's own timezone, `null` when it follows the owner's. */
  own_timezone: string | null;
  review_from: string;
  last_caught_up_at: number | null;
  last_error: { code: string; message: string; at: number } | null;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface WriteKeys {
  idempotencyKey?: string;
  requestHash?: string;
  expectedRevision?: number;
  /** The tool the key belongs to; `manage_accounts` when omitted. */
  tool?: string;
}

export interface AddSourceInput {
  provider: 'line';
  source_id: string;
  label?: string;
  timezone?: string;
  review_from?: string;
  base_currency?: string;
  owner_timezone?: string;
}

export interface UpdateSourcePatch {
  label?: string | null;
  timezone?: string | null;
  review_from?: string;
}

export interface UpdateSettingsPatch {
  timezone?: string;
  base_currency?: string;
}

export interface AddAccountInput {
  source_id: string;
  name: string;
  identifier: string | null;
}

export interface AddStandaloneAccountInput {
  name: string;
  identifier: string | null;
  timezone?: string;
  review_from?: string;
  base_currency?: string;
  owner_timezone?: string;
}

export interface AddCardInput {
  account_id: string;
  name: string;
  /** `null` only for a card of a standalone account. */
  identifier: string | null;
  provider?: SourceProvider;
}

/** What `insertSource` stores of a new source. */
interface NewSource {
  provider: SourceProvider;
  source_id: string;
  label?: string;
  timezone?: string;
  review_from?: string;
}

/** What an update changes; `undefined` leaves a value as it is. */
export interface AccountPatch {
  name?: string;
  /** `null` takes the identifier away, so another record can have it. */
  identifier?: string | null;
  /** Only for a card: the account it moves to. */
  account_id?: string;
}

/** What a refresh learned about one message, before it is written. */
export interface IngestOutcome extends PlannedRead {
  source: LedgerSource;
  /** What was read, `null` when no template reads the message, `failed` when one failed to run. */
  result: MessageRead | null | 'failed';
}

/** The messages a re-request of a time range returned. */
export interface FoundMessages {
  source: SourceRef;
  ids: readonly string[];
  /** The owner's last transaction when the re-request started; later ones count as added by it. */
  afterSeq: number;
}

export interface TransactionCounts {
  /** Every transaction that is not checked, without marked duplicates. */
  open: number;
  /** Open, dated on or after the source's review start or found by a re-request, not a marked duplicate; or with a proposed correction. */
  needs_review: number;
  /** Checked, with a proposed correction that waits for the owner. */
  proposed_corrections: number;
}

/** A filter checked against the owner's ledger. */
export interface ResolvedFilter {
  filter: TransactionFilter;
  /** The sources the filter covers: the named ones, else all of the owner. */
  sources: LedgerSource[];
  /** The categories the filter names, `null` when it names none. */
  categories: CategoryChoice | null;
  /** The ids of the merchants the filter names, `null` when it names none. */
  merchants: number[] | null;
  /** The ids of the tags the filter names, `null` when it names none. */
  tags: number[] | null;
  period: Period;
  /** The days by which refund pairs are judged: `report_period`, else the period. */
  window: Period;
  timezone: string;
  /** The day in that timezone on which the filter was resolved. */
  today: string;
}

export type ListOrder = 'ingest' | 'date';

/** The place of a row in its list: `[seq]`, or `[date, instant or 0, seq]` in date order. */
export type ListPosition = [number] | [string, number, number];

export interface TransactionQuery {
  resolved: ResolvedFilter;
  ids?: readonly string[];
  order: ListOrder;
  limit: number;
  after?: ListPosition;
  /** The number (`seq`) of the last row to return, in ingest order. */
  until?: number;
  /** Read the message text too. */
  text: boolean;
  /** Read the change log too. */
  changes: boolean;
  /** Read the adjustments too. */
  adjustments?: boolean;
}

/** What an addition will store: the facts, the number of its source and the account or card it names. */
export interface PlannedAddition {
  source: number;
  account: string;
  facts: TransactionFacts;
}

/** The rows an addition stored, as a list shows them. */
export interface AddedTransactions {
  base_currency: string;
  rows: LedgerTransaction[];
}

/** What a new row has beside what was read: where it comes from and how it is tied to its account. */
interface RowExtra {
  origin: LedgerTransaction['origin'];
  directAccount: string | null;
  balanceMismatch: boolean;
  /** The value of a row that does not take it from a rate. */
  value?: Valuation;
}

function refundPairOf(json: string | null): LedgerTransaction['refund_pair'] {
  if (json === null) return null;
  const { transaction_id, date, fits } = JSON.parse(json) as { transaction_id: string; date: string; fits: number };
  return { transaction_id, date, fits: fits === 1 };
}

const isPairing = ({ operation }: Adjustment): boolean => operation === 'pair_refund' || operation === 'unpair_refund';
const isSettling = ({ operation }: Adjustment): boolean => operation === 'set_settlement' || operation === 'unset_settlement';

function refusedAdjustment(refused: AdjustmentRefusals): LedgerError | undefined {
  const details = Object.fromEntries(Object.entries(refused).filter(([, entries]) => entries.length > 0));
  if (Object.keys(details).length === 0) return undefined;
  const ask = refused.needs_owner.length > 0
    ? ' Ask the owner about each entry of needs_owner, and send it again with owner_confirmed only after their yes.'
    : '';
  return new LedgerError('conflict', 'An adjustment does not fit the ledger, so nothing was changed.', {
    action: 'Read the transactions again with list_transactions and transaction_ids, show the owner what differs, '
      + `and send the call again with a new key only when it still holds.${ask}`,
    details,
  });
}

/** The entries an adjustment call is refused for, each in the first list that fits it. */
type AdjustmentRefusals = Record<
  'pointed_to' | Refusal[0] | PairRefusal[0] | SettlementRefusal[0] | AcceptanceRefusal[0] | CorrectionRefusal[0], Array<Record<string, unknown>>
>;
type AdjustmentRefusal = [keyof AdjustmentRefusals, Record<string, unknown>];
/** What a call reads of the statements before it judges and writes its adjustments. */
interface Judged {
  offers: Offers;
  entries: LinkedEntries;
  /** What each `correct` of the call lays over its row, and the values of those that do not fit the ledger. */
  plans: Map<string, PlannedCorrection>;
  faults: LedgerError[];
}

/** The prepared statements a store keeps. */
const STATEMENTS_MAX = 500;

/** What the message or addition of a row says, only while a correction lies over it. */
function ownValuesOf({ corrected, own, own_value: value }: DecidedRow): OwnValues | null {
  if (corrected === null) return null;
  const { amount, currency, date, occurred_at } = own;
  return { amount, currency, date, occurred_at, ...value };
}

/** A payment may be reported for today and, across timezones, for tomorrow. */
const DAY_AHEAD_MS = 86_400_000;

/** What a log entry holds of a transaction; entries written before base amounts or reversals existed lack those names. */
export type LoggedValues = TransactionFacts & { state: LedgerTransaction['state']; reversal?: boolean } & Partial<Valuation>;

/** Logged values as SQLite returns them. */
type ValuesRow = Omit<LoggedValues, 'reversal'> & { reversal: number };
const fromValuesRow = <T extends ValuesRow>(row: T): Omit<T, 'reversal'> & { reversal: boolean } => (
  { ...row, reversal: row.reversal === 1 }
);

/** One entry of a transaction's change log. */
export interface TransactionChange {
  /** `new`, `revised`, `valued`, `unreadable`, `correction_proposed`, `correction_accepted` or `correction_rejected`. */
  kind: string;
  at: number;
  old_values: LoggedValues | null;
  new_values: LoggedValues | null;
}

/** One recorded message with what was read from it, for the check of a template write. */
export interface CheckedRecord extends SourceMessage {
  transaction: { id: string; seq: number; values: LoggedValues; corrections: CorrectionHistory } | null;
  /** The last read found no facts and was logged. */
  unreadable: boolean;
}

/** Facts the latest read of a checked transaction gave instead of the stored ones; the owner decides. */
export interface ProposedCorrection {
  id: string;
  /** When it was proposed, epoch milliseconds. */
  at: number;
  old_values: TransactionFacts & Valuation;
  /** With the base amount that these facts have by now. */
  new_values: TransactionFacts & Valuation;
}

export interface StatementLinkRecord {
  link_id: string;
  revision: number;
  statement_id: string;
  statement_date: string;
  entry_id: string;
  linked_at: number;
}

/** The columns of a listed row that say what lies over its value. */
interface SettledColumns {
  settled_amount: number | null;
  /** The value without a settlement: of a corrected amount, else the own one. */
  under_base: number | null;
  under_rate: number | null;
  own_amount: number;
  own_currency: string;
  adopted_amount: number | null;
}

/** The settlement that lies over a row, with the value and, under an adoption, the money that its message or addition gives. */
function settlementOf(row: SettledColumns): LedgerTransaction['settlement'] {
  if (row.settled_amount === null) return null;
  return {
    billed_amount: row.settled_amount, valuation: { base_amount: row.under_base, fx_rate: row.under_rate },
    original: row.adopted_amount === null ? null : { amount: row.own_amount, currency: row.own_currency },
  };
}

/** The columns of a listed row that keep what its message or addition says. */
interface OwnColumns {
  is_corrected: number;
  own_amount: number;
  own_currency: string;
  own_date: string;
  own_at: number | null;
  own_base: number | null;
  own_rate: number | null;
}

const correctedOf = (row: OwnColumns): LedgerTransaction['corrected'] => (row.is_corrected === 0 ? null : {
  original: {
    amount: row.own_amount, currency: row.own_currency, date: row.own_date, occurred_at: row.own_at,
    base_amount: row.own_base, fx_rate: row.own_rate,
  },
});

/** `date` and `occurred_at` are the shown ones; `overrides.purchase` keeps those of the message or addition. */
export interface LedgerTransaction extends TransactionFacts {
  /**
   * The billed amount that lies over the value, which is then `base_amount`; `null` without one. `original` holds
   * the own amount and currency while `amount` and `currency` are the adopted ones.
   */
  settlement: { billed_amount: number; valuation: Valuation; original: Original | null } | null;
  /** What the message or addition says, on a row whose amount or day the owner corrected. */
  corrected: { original: OwnValues } | null;
  statement_links: StatementLinkRecord[];
  /** The open investigation of the row, `null` without one. */
  investigation: InvestigationRecord | null;
  /** The bills that the owner left this payment out of, in the order of deferring. */
  deferrals: DeferralRecord[];
  /** Its message no longer says what it said at a link, an assignment, a hiding or a duplicate mark. */
  evidence_changed: boolean;
  /** The other side of the pair of a purchase and its full refund, `null` without one. */
  refund_pair: { transaction_id: string; date: string; fits: boolean } | null;
  overrides: { purchase: { date: string; occurred_at: number | null } | null; assigned: boolean };
  id: string;
  provider: SourceProvider;
  source_id: string;
  first_seen_at: number;
  state: 'auto' | 'suggested' | 'unidentified' | 'checked';
  needs_review: boolean;
  counts_in_totals: boolean;
  /** The account of the transaction, also when it was made with a card of it. */
  account: { id: string; name: string } | null;
  card: { id: string; name: string } | null;
  /** The name of the merchant its code gave it, `null` without one. */
  merchant: string | null;
  /** The name of its category, `null` without one. */
  category: string | null;
  /** The names of the merchant's categories to choose from, only in the state `suggested`. */
  suggested_categories: string[];
  /** The names of its tags, in the order in which the owner added the tags. */
  tags: string[];
  /** What the owner said about it, `null` without a comment. */
  comment: string | null;
  /** The bank reported a charge as cancelled: its template has the reversal hint. */
  reversal: boolean;
  /** The owner marked it as refunded in full. */
  refunded: boolean;
  /** The id of the transaction that the owner says this one is a duplicate of, `null` without the mark. */
  duplicate_of: string | null;
  /** Ids of the transactions that may be the same payment; nothing is decided about them. */
  possible_duplicates: string[];
  /** Minor units of the base currency, without a sign; `null` while unvalued. */
  base_amount: number | null;
  /** The rate applied to the amount, `null` when none was. */
  fx_rate: number | null;
  /** The converted amount disagrees widely with the step of the account's balance. */
  balance_mismatch: boolean;
  /** The proposed correction that waits for the owner, only on a checked one. */
  correction: ProposedCorrection | null;
  /** Where the row comes from: a bank message, or a payment the owner added. */
  origin: 'line' | 'manual' | 'statement';
  /** Raised by each change of the facts and by each adjustment. */
  revision: number;
  /** Hidden rows are left out of lists, review and figures. */
  hidden: boolean;
  /** Oldest first, when asked for. */
  adjustments: AdjustmentRecord[];
  /** The bank message, when asked for. */
  text: string | null;
  /** The change log, oldest entry first, when asked for. */
  changes: TransactionChange[];
}

/** The transactions without a base amount of one currency, in its minor unit. */
export interface UnvaluedTotal {
  currency: string;
  count: number;
  in: bigint;
  out: bigint;
}

interface SourceRow {
  provider: SourceProvider;
  source_id: string;
  native_id: string;
  label: string | null;
  timezone: string;
  own_timezone: string | null;
  review_from: string;
  last_caught_up_at: number | null;
  last_error: string | null;
  revision: number;
  created_at: number;
  updated_at: number;
}

/** The columns of a proposal `k` that hold its facts. */
const STATED_FACTS = `k.amount, k.currency, k.direction, k.date, k.occurred_at, k.account_identifier, k.merchant_code, k.stated_base_amount`;

/** The proposals `k` that still matter to a read: the pending one, and those rejected since the last one accepted. */
const IN_FORCE = `k.decision IN ('pending', 'rejected') AND k.seq > COALESCE((
  SELECT MAX(o.seq) FROM ledger_corrections o WHERE o.transaction_id = k.transaction_id AND o.decision = 'accepted'), 0)`;

type CorrectionRow = StatedFacts & { transaction_id: string; id: string; decision: 'pending' | 'rejected' };

/** The histories of the transactions that rows in force name. */
function toHistories(rows: readonly CorrectionRow[]): Map<string, CorrectionHistory> {
  const histories = new Map<string, CorrectionHistory>();
  for (const { transaction_id: transaction, id, decision, ...facts } of rows) {
    const { pending, rejected } = histories.get(transaction) ?? NO_CORRECTIONS;
    histories.set(transaction, decision === 'pending' ? { pending: { ...facts, id }, rejected } : { pending, rejected: [...rejected, facts] });
  }
  return histories;
}

/** A decision of the owner on a pending proposal, before it is written. */
interface PlannedDecision {
  id: string;
  accept: boolean;
  transaction: string;
  before: LoggedValues;
  proposed: LoggedValues;
}

/** An answer that changes a transaction. */
interface PlannedAnswer {
  id: string;
  categoryId: number | null;
  refunded: 0 | 1;
  wasChecked: boolean;
}

/** An entry of `tags` with the ids of its transactions and tags. */
interface PlannedTags {
  ids: string[];
  add: number[];
  remove: number[];
}

/** What a call of `classify` changes; a list that the call does not have is `undefined`. */
interface PlannedClassify {
  changes: PlannedAnswer[];
  /** How many of the changes are of a transaction that was checked: 0 or 1. */
  again: number;
  tags?: PlannedTags[];
  /** The transactions on the acknowledged pages, and the `auto` ones of them. */
  pages?: { shown: string[]; auto: string[] };
  decisions?: PlannedDecision[];
  marks?: DuplicateMark[];
  /** The transactions that the call marks as duplicates, also when the mark is stored already. */
  settled: ReadonlySet<string>;
  comments?: CommentEntry[];
}

/** The SQL of a transaction's values in a breakdown, `undefined` being none. */
function breakdownValues(breakdown: Breakdown | undefined, { tags }: ResolvedFilter): string {
  if (breakdown === undefined) return `'[]'`;
  if (isTimeBucket(breakdown)) return DAY_VALUE;
  return breakdown === 'tag' ? tagValues(tags !== null) : BREAKDOWN_VALUES[breakdown];
}

const SETTINGS_COLUMNS = 'base_currency, timezone, revision';

const SOURCE_COLUMNS = `
  s.provider AS provider,
  s.source_id AS source_id,
  s.native_id AS native_id,
  s.label AS label,
  COALESCE(s.timezone, o.timezone) AS timezone,
  s.timezone AS own_timezone,
  s.review_from AS review_from,
  s.last_caught_up_at AS last_caught_up_at,
  s.last_error AS last_error,
  s.revision AS revision,
  s.created_at AS created_at,
  s.updated_at AS updated_at`;

function toSource(row: SourceRow): LedgerSource {
  return {
    provider: row.provider,
    source_id: row.source_id,
    native_id: row.native_id,
    label: row.label,
    timezone: row.timezone,
    own_timezone: row.own_timezone,
    review_from: row.review_from,
    last_caught_up_at: row.last_caught_up_at,
    last_error: row.last_error === null
      ? null
      : (JSON.parse(row.last_error) as { code: string; message: string; at: number }),
    revision: row.revision,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function unknownTransaction(id: string): LedgerError {
  return new LedgerError('not_found', 'No such transaction.', { details: { transaction_id: id } });
}

function sameTimezone(a: string, b: string): boolean {
  return normalizeTimezone(a, 'timezone') === normalizeTimezone(b, 'timezone');
}

export interface LedgerStoreOptions {
  /** Injected clock (epoch milliseconds); tests advance it for the idempotency window. */
  now?: () => number;
  /** Overrides the shipped step list (tests use a failing step). */
  steps?: readonly SchemaStep[];
  /** `false` refuses every new write for accounts without LINE (the rollback guard). */
  reconciliationWrites?: boolean;
}

/** Runs the pending schema steps behind a copy of the ledger; a failed start leaves no copy of its own. */
function upgrade(db: Database.Database, dbPath: string, steps: readonly SchemaStep[], now: number): void {
  const copy = copyBeforeSteps(db, dbPath, steps);
  try {
    applySchemaSteps(db, steps, now);
  } catch (error) {
    if (copy !== null) rmSync(copy, { force: true });
    throw error;
  }
}

/** A refusal of `check` with the field only: its details may repeat what was sent. */
function withoutValue<T>(field: string, check: () => T): T {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof LedgerError) || error.code !== 'not_found') throw error;
    throw new LedgerError(error.code, error.message, { details: { field } });
  }
}

/** What the query of a list reads about the shown values beside the fields of a row. */
interface LaidOver {
  own_date: string;
  own_at: number | null;
  has_purchase: number;
  assigned: number;
  evidence_changed: number;
}

function overridesOf({ own_date: date, own_at: at, has_purchase: moved, assigned }: Omit<LaidOver, 'evidence_changed'>): LedgerTransaction['overrides'] {
  return { purchase: moved === 1 ? { date, occurred_at: at } : null, assigned: assigned === 1 };
}

/** The schema step that added the closings. */
const CLOSURE_STEP = 26;

/**
 * The owner-scoped ledger on `bank/bank.db`. It owns its own better-sqlite3
 * connection, applies the ordered schema
 * steps when it opens, and scopes every row and lookup by the owner (the
 * principal's subject).
 *
 * Inputs arrive already validated and normalised by the tool layer; the store
 * enforces the state rules (setup, revisions, conflicts) inside one SQLite
 * transaction per write.
 */
export class LedgerStore {
  private db: Database.Database | undefined;
  private readonly closures: boolean = false;
  private readonly now: () => number;
  private readonly reconciliationWrites: boolean;
  private readonly running = new Map<string, Promise<unknown>>();
  private readonly statements = new Map<string, Database.Statement>();
  /** Saved bank statements, on the same connection. */
  readonly bankStatements = new StatementStore(this.statementHost());
  private readonly refundPairs = new RefundPairs(
    (sql) => this.prepared(sql), () => this.now(), (owner, id, record) => this.adjusted(owner, id, record),
  );

  constructor(dbPath: string, options: LedgerStoreOptions = {}) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.now = options.now ?? Date.now;
    this.reconciliationWrites = options.reconciliationWrites ?? true;
    const db = new Database(dbPath);
    try {
      db.pragma('busy_timeout = 5000');
      // A deleted statement leaves no text behind in the free pages of the file.
      db.pragma('secure_delete = ON');
      db.function(MINOR_DIGITS_FUNCTION, { deterministic: true }, (currency) => minorDigits(String(currency)));
      const dayOf = dayFinder();
      db.function(DAY_FUNCTION, { deterministic: true }, (timezone, instant) => dayOf(String(timezone), Number(instant)));
      upgrade(db, dbPath, options.steps ?? LEDGER_SCHEMA_STEPS, this.now());
      this.db = db;
      // A ledger short of the step of the closings is opened only by tests.
      this.closures = db.prepare('SELECT MAX(step) FROM ledger_schema_steps').pluck().get() as number >= CLOSURE_STEP;
      this.reviewAtOpening();
    } catch (error) {
      db.close();
      throw error;
    }
  }

  /** For what an older build changed beside the closed statements and the deferrals. */
  private reviewAtOpening(): void {
    if (!this.closures) return;
    const owners = this.prepared(`
      SELECT owner FROM ledger_statements WHERE closed_at IS NOT NULL UNION SELECT owner FROM ledger_statement_deferrals
    `).pluck().all() as string[];
    for (const owner of owners) this.database.transaction(() => this.bankStatements.closing.reviewClosed(owner)).immediate();
  }

  /** The rows that this connection has changed since it was opened. */
  private changes(): number {
    return this.prepared('SELECT total_changes()').pluck().get() as number;
  }

  /** Whether `work` changed a row. */
  private changed(work: () => void): boolean {
    const before = this.changes();
    work();
    return this.changes() > before;
  }

  /** Inside the transaction of the change. */
  private reviewClosed(owner: string, changed: boolean): void {
    if (changed && this.closures) this.bankStatements.closing.reviewClosed(owner);
  }

  /** What the statement store may use of the ledger. */
  private statementHost(): StatementHost {
    return {
      otherSideOf: (id) => this.refundPairs.otherSide(id),
      prepared: (sql) => this.prepared(sql),
      now: () => this.now(),
      write: (owner, keys, work) => this.write(owner, keys, work),
      settings: (owner) => this.requireSettings(owner),
      requireWrites: (what) => this.requireReconciliationWrites(what),
      adjusted: (owner, id, record) => this.adjusted(owner, id, record),
      // A sent id may be a printed card number, so a refusal does not repeat it.
      account: (owner, kind, id, field) => withoutValue(field, () => this.requireAccount(owner, kind, id, field)),
      lastDay: (source) => this.lastDay(source),
      source: (number) => this.sourceByNumber(number),
      merchantOf: (owner) => {
        const rules = this.merchantRules(owner);
        return (text) => rules.classify(text).merchant?.id ?? null;
      },
      read: (work) => this.database.transaction(work)(),
      store: (owner, rows) => this.storeStatementRows(owner, rows),
      answer: (owner, ids) => this.answerRows(owner, ids),
    };
  }

  private sourceByNumber(number: number): LedgerSource {
    return toSource(this.prepared(`
      SELECT ${SOURCE_COLUMNS} FROM ledger_sources s JOIN ledger_owners o ON o.owner = s.owner WHERE s.id = ?
    `).get(number) as SourceRow);
  }

  /** The open connection. Throws if the store has been closed. */
  private get database(): Database.Database {
    if (!this.db) throw new Error('LedgerStore is closed');
    return this.db;
  }

  /**
   * The statement of a text, prepared once. `pluck()` stays on a statement, so one text is read in one way only.
   * A filter makes a text of its own, so the oldest statement goes when there are too many.
   */
  private prepared(sql: string): Database.Statement {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.database.prepare(sql);
      if (this.statements.size >= STATEMENTS_MAX) this.statements.delete(this.statements.keys().next().value!);
      this.statements.set(sql, statement);
    }
    return statement;
  }

  /** Idempotent: stopping a composed server twice must not fail. */
  close(): void {
    const db = this.db;
    if (!db) return;
    this.db = undefined;
    this.statements.clear();
    db.close();
  }

  /** Runs `work` once every earlier work of this owner has ended, whatever its result. */
  async oneAtATime<T>(owner: string, work: () => Promise<T>): Promise<T> {
    const previous = this.running.get(owner) ?? Promise.resolve();
    const current = previous.then(work, work);
    this.running.set(owner, current);
    try {
      return await current;
    } finally {
      if (this.running.get(owner) === current) this.running.delete(owner);
    }
  }

  getSettings(owner: string): LedgerSettings {
    return this.requireSettings(owner);
  }

  /** Every owner with a source, sorted. */
  owners(): string[] {
    return this.prepared('SELECT DISTINCT owner FROM ledger_sources ORDER BY owner').pluck().all() as string[];
  }

  listSources(owner: string): { settings: LedgerSettings; sources: LedgerSource[] } {
    const settings = this.requireSettings(owner);
    const rows = this.prepared(`
      SELECT ${SOURCE_COLUMNS}
      FROM ledger_sources s
      JOIN ledger_owners o ON o.owner = s.owner
      WHERE s.owner = ?
      ORDER BY s.id ASC
    `).all(owner) as SourceRow[];
    return { settings, sources: rows.map(toSource) };
  }

  /** One page of the owner's sources, in the order they were added; `after` is the `last` of the page before. */
  sourcePage(owner: string, limit: number, after = 0): {
    settings: LedgerSettings;
    sources: LedgerSource[];
    /** Where the next page starts, `null` on the last one. */
    last: number | null;
  } {
    const settings = this.requireSettings(owner);
    const rows = this.prepared(`
      SELECT s.id AS position, ${SOURCE_COLUMNS}
      FROM ledger_sources s
      JOIN ledger_owners o ON o.owner = s.owner
      WHERE s.owner = ? AND s.id > ?
      ORDER BY s.id ASC
      LIMIT ?
    `).all(owner, after, limit + 1) as Array<SourceRow & { position: number }>;
    const page = rows.slice(0, limit);
    return { settings, sources: page.map(toSource), last: rows.length > limit ? page[page.length - 1].position : null };
  }

  getSource<P extends SourceProvider>(owner: string, provider: P, sourceId: string): { source: LedgerSource & { provider: P } } {
    this.requireSettings(owner);
    return { source: this.requireSource(owner, provider, sourceId) };
  }

  addSource(owner: string, input: AddSourceInput, keys: WriteKeys): {
    settings: LedgerSettings;
    source: LedgerSource;
  } {
    const add = this.database.transaction((): { settings: LedgerSettings; source: LedgerSource } => {
      const now = this.now();
      const replayed = this.replay<{ settings: LedgerSettings; source: LedgerSource }>(owner, keys, now);
      if (replayed !== undefined) return replayed;
      const settings = this.settingsForAdd(owner, input, keys, now);

      const existing = this.findSource(owner, input.provider, input.source_id)
        ?? this.findSource(owner, 'standalone', input.source_id);
      if (existing) {
        throw new LedgerError('conflict', 'This source is already registered.', {
          details: { source: existing },
        });
      }

      const result = { settings, source: this.insertSource(owner, input, settings, now) };
      this.record(owner, keys, now, result);
      return result;
    });
    return add();
  }

  /** The settings that a new source joins; the first source of an owner creates them. */
  private settingsForAdd(
    owner: string, input: Pick<AddSourceInput, 'base_currency' | 'owner_timezone'>, keys: WriteKeys, now: number,
  ): LedgerSettings {
    const settings = this.findSettings(owner);
    if (!settings) return this.createSettings(owner, input, keys, now);
    // A stale expected_revision is the first conflict, so every stale
    // write carries details.current_revision even when the same request
    // also proposes a different base currency or owner timezone.
    this.checkExpectedRevision(keys.expectedRevision, settings.revision);
    if (input.base_currency !== undefined && input.base_currency !== settings.base_currency) {
      throw new LedgerError('conflict', 'The base currency cannot change once it is set.', {
        details: { current: settings.base_currency },
      });
    }
    if (input.owner_timezone !== undefined && !sameTimezone(input.owner_timezone, settings.timezone)) {
      throw new LedgerError('conflict', 'The owner timezone can only change with update_settings.', {
        action: 'Call manage_accounts with action update_settings and a timezone.',
        details: { current: settings.timezone },
      });
    }
    return settings;
  }

  private createSettings(
    owner: string, input: Pick<AddSourceInput, 'base_currency' | 'owner_timezone'>, keys: WriteKeys, now: number,
  ): LedgerSettings {
    if (input.base_currency === undefined) {
      throw invalidArgument('base_currency', 'base_currency is required for the first source');
    }
    if (input.owner_timezone === undefined) {
      throw invalidArgument('owner_timezone', 'owner_timezone is required for the first source');
    }
    if (keys.expectedRevision !== undefined) {
      throw new LedgerError('conflict', 'No settings exist yet.', {
        details: { current_revision: null },
      });
    }
    this.prepared(
      `INSERT INTO ledger_owners (owner, base_currency, timezone, revision, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)`,
    ).run(owner, input.base_currency, input.owner_timezone, now, now);
    this.insertCategory(owner, INTERNAL_TRANSFER, true, now);
    return { base_currency: input.base_currency, timezone: input.owner_timezone, revision: 1 };
  }

  /** For both kinds of source the native id is the source id. */
  private insertSource(owner: string, input: NewSource, settings: LedgerSettings, now: number): LedgerSource {
    const reviewFrom = input.review_from ?? defaultReviewFrom(now, input.timezone ?? settings.timezone);
    this.prepared(
      `INSERT INTO ledger_sources
         (owner, provider, native_id, source_id, label, timezone, review_from, revision, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      owner,
      input.provider,
      input.source_id,
      input.source_id,
      input.label ?? null,
      input.timezone ?? null,
      reviewFrom,
      now,
      now,
    );
    return this.requireSource(owner, input.provider, input.source_id);
  }

  updateSettings(owner: string, patch: UpdateSettingsPatch, keys: WriteKeys): { settings: LedgerSettings } {
    const update = this.database.transaction((): { settings: LedgerSettings } => {
      const now = this.now();
      const replayed = this.replay<{ settings: LedgerSettings }>(owner, keys, now);
      if (replayed !== undefined) return replayed;
      const settings = this.requireSettings(owner);
      this.checkExpectedRevision(keys.expectedRevision, settings.revision);
      if (patch.timezone === undefined && patch.base_currency === undefined) {
        throw invalidArgument('action', 'update_settings needs a timezone or a base_currency');
      }
      if (patch.base_currency !== undefined && patch.base_currency !== settings.base_currency) {
        throw new LedgerError('conflict', 'The base currency cannot change once it is set.', {
          details: { current: settings.base_currency },
        });
      }
      const timezoneChanged = patch.timezone !== undefined && !sameTimezone(patch.timezone, settings.timezone);
      if (!timezoneChanged) {
        this.record(owner, keys, now, { settings });
        return { settings };
      }
      this.prepared(
        `UPDATE ledger_owners
            SET timezone = ?, revision = revision + 1, updated_at = ?
          WHERE owner = ?`,
      ).run(patch.timezone, now, owner);
      const result = { settings: this.requireSettings(owner) };
      this.record(owner, keys, now, result);
      return result;
    });
    return update();
  }

  updateSource(
    owner: string,
    provider: SourceProvider,
    sourceId: string,
    patch: UpdateSourcePatch,
    keys: WriteKeys,
  ): { source: LedgerSource } {
    const update = this.database.transaction((): { source: LedgerSource } => {
      const now = this.now();
      const replayed = this.replay<{ source: LedgerSource }>(owner, keys, now);
      if (replayed !== undefined) return replayed;
      this.requireSettings(owner);
      const source = this.requireSource(owner, provider, sourceId);
      this.requireWritable(provider, { label: patch.label });
      this.checkExpectedRevision(keys.expectedRevision, source.revision);

      if (patch.label === undefined && patch.timezone === undefined && patch.review_from === undefined) {
        throw invalidArgument('action', 'update_source needs a label, a timezone or a review_from');
      }

      const labelChanged = patch.label !== undefined && patch.label !== source.label;
      const timezoneChanged = patch.timezone !== undefined
        && (source.own_timezone === null
          ? patch.timezone !== null
          : patch.timezone === null || !sameTimezone(patch.timezone, source.own_timezone));
      const reviewFromChanged = patch.review_from !== undefined && patch.review_from !== source.review_from;

      if (!labelChanged && !timezoneChanged && !reviewFromChanged) {
        this.record(owner, keys, now, { source });
        return { source };
      }

      this.prepared(
        `UPDATE ledger_sources
            SET label = CASE WHEN ? THEN ? ELSE label END,
                timezone = CASE WHEN ? THEN ? ELSE timezone END,
                review_from = COALESCE(?, review_from),
                revision = revision + 1,
                updated_at = ?
          WHERE owner = ? AND provider = ? AND source_id = ?`,
      ).run(
        labelChanged ? 1 : 0,
        labelChanged ? patch.label : null,
        timezoneChanged ? 1 : 0,
        patch.timezone ?? null,
        reviewFromChanged ? patch.review_from : null,
        now,
        owner,
        provider,
        sourceId,
      );
      const result = { source: this.requireSource(owner, provider, sourceId) };
      this.record(owner, keys, now, result);
      return result;
    });
    return update();
  }

  addAccount(owner: string, input: AddAccountInput, keys: WriteKeys): { account: LedgerAccount } {
    return this.write(owner, keys, () => {
      this.checkExpectedRevision(keys.expectedRevision, this.requireSettings(owner).revision);
      const source = this.sourceNumber(owner, this.requireSource(owner, 'line', input.source_id));
      return { account: this.insertAccount(owner, source, null, input.name, input.identifier) };
    });
  }

  addCard(owner: string, input: AddCardInput, keys: WriteKeys): { card: LedgerCard } {
    return this.write(owner, keys, () => {
      this.checkExpectedRevision(keys.expectedRevision, this.requireSettings(owner).revision);
      const account = this.requireAccount(owner, 'account', input.account_id, 'account_id');
      this.requireCardOf(owner, account, input);
      return { card: this.insertAccount(owner, account.source, account.id, input.name, input.identifier) as LedgerCard };
    });
  }

  /** What a new card has to fit: the provider the caller named, and for a standalone account its rules. */
  private requireCardOf(owner: string, account: AccountRow, { provider, name, identifier }: AddCardInput): void {
    if (provider !== undefined && provider !== account.provider) {
      throw invalidArgument('provider', `provider must be that of the account, "${account.provider}"`);
    }
    this.requireWritable(account.provider, { name, identifier });
    if (account.provider === 'standalone') this.requireFreeName(owner, account.id, name);
  }

  /** Adds an account without a chat together with a source of its own; the first one creates the settings. */
  addStandaloneAccount(owner: string, input: AddStandaloneAccountInput, keys: WriteKeys): {
    settings: LedgerSettings;
    source: LedgerSource;
    account: LedgerAccount;
  } {
    return this.write(owner, keys, () => {
      this.requireWritable('standalone', { name: input.name, identifier: input.identifier });
      const now = this.now();
      const settings = this.settingsForAdd(owner, input, keys, now);
      this.requireFreeName(owner, null, input.name);
      const source = this.insertSource(owner, {
        provider: 'standalone', source_id: randomUUID(), timezone: input.timezone, review_from: input.review_from,
      }, settings, now);
      const account = this.insertAccount(owner, this.sourceNumber(owner, source), null, input.name, input.identifier);
      return { settings, source, account };
    });
  }

  /** Throws when the operator has turned the new writes off; every such write calls this first. */
  requireReconciliationWrites(what = 'New writes for accounts without LINE'): void {
    if (this.reconciliationWrites) return;
    throw new LedgerError('conflict', `${what} are turned off on this server; everything can still be read.`, {
      action: 'Tell the owner that the operator of the server has turned them off. Do not retry.',
      details: { reason: 'writes_disabled' },
    });
  }

  /** The checks of a write to a standalone record; the records of LINE sources have none. */
  private requireWritable(provider: SourceProvider, texts: Record<string, string | null | undefined>): void {
    if (provider !== 'standalone') return;
    this.requireReconciliationWrites();
    for (const [field, text] of Object.entries(texts)) {
      if (text && holdsCardNumber(text)) {
        throw invalidArgument(field, `${field} must not hold a full card number; its last digits are enough`);
      }
    }
  }

  /** Standalone accounts of an owner, and cards of one of them, differ in name, so that a retry makes no second one. */
  private requireFreeName(owner: string, parent: string | null, name: string, except?: string): void {
    const siblings = this
      .prepared(`${ACCOUNT_ROWS} WHERE a.owner = ? AND s.provider = 'standalone' AND a.parent IS ?`)
      .all(owner, parent) as AccountRow[];
    const key = labelKey(name);
    const taken = siblings.find((row) => row.id !== except && labelKey(row.name) === key);
    if (!taken) return;
    throw new LedgerError('conflict', parent === null
      ? 'A standalone account with this name already exists.'
      : 'This account already has a card with this name.', {
      details: { [kindOf(taken)]: toAccount(taken) },
    });
  }

  updateAccount(
    owner: string, id: string, patch: Omit<AccountPatch, 'account_id'>, keys: WriteKeys,
  ): { account: LedgerAccount } {
    return this.write(owner, keys, () => ({ account: this.changeAccount(owner, 'account', id, patch, keys) }));
  }

  updateCard(owner: string, id: string, patch: AccountPatch, keys: WriteKeys): { card: LedgerCard } {
    return this.write(owner, keys, () => ({ card: this.changeAccount(owner, 'card', id, patch, keys) as LedgerCard }));
  }

  /** One page of the owner's accounts, of one source when it is named, in the order they were added. */
  accountPage(owner: string, within: { provider: SourceProvider; source_id: string } | undefined, limit: number, after = 0): {
    accounts: LedgerAccount[];
    last: number | null;
  } {
    this.requireSettings(owner);
    if (within) this.requireSource(owner, within.provider, within.source_id);
    const { rows, last } = this.accountRows('a.parent IS NULL AND (@within IS NULL OR s.source_id = @within)', {
      owner, within: within?.source_id ?? null, limit, after,
    });
    return { accounts: rows.map(toAccount), last };
  }

  /** One page of the owner's cards, of one account when it is named, in the order they were added. */
  cardPage(owner: string, accountId: string | undefined, limit: number, after = 0): {
    cards: LedgerCard[];
    last: number | null;
  } {
    this.requireSettings(owner);
    if (accountId !== undefined) this.requireAccount(owner, 'account', accountId, 'account_id');
    const { rows, last } = this.accountRows('a.parent IS NOT NULL AND (@within IS NULL OR a.parent = @within)', {
      owner, within: accountId ?? null, limit, after,
    });
    return { cards: rows.map((row) => toAccount(row) as LedgerCard), last };
  }

  private accountRows(
    condition: string, params: { owner: string; within: string | null; limit: number; after: number },
  ): { rows: AccountRow[]; last: number | null } {
    const found = this.prepared(`
      ${ACCOUNT_ROWS}
      WHERE a.owner = @owner AND a.seq > @after AND ${condition}
      ORDER BY a.seq
      LIMIT @limit
    `).all({ ...params, limit: params.limit + 1 }) as AccountRow[];
    const rows = found.slice(0, params.limit);
    return { rows, last: found.length > params.limit ? rows[rows.length - 1].seq : null };
  }

  private insertAccount(
    owner: string, source: number, parent: string | null, name: string, identifier: string | null,
  ): LedgerAccount | LedgerCard {
    this.requireFreeIdentifier(source, identifier);
    const id = randomUUID();
    const now = this.now();
    this.prepared(`
      INSERT INTO ledger_accounts (id, owner, source, parent, name, identifier, revision, created_at, updated_at)
      VALUES (@id, @owner, @source, @parent, @name, @identifier, 1, @now, @now)
    `).run({ id, owner, source, parent, name, identifier, now });
    return toAccount(this.findAccount(owner, id)!);
  }

  private changeAccount(
    owner: string, kind: AccountKind, id: string, patch: AccountPatch, keys: WriteKeys,
  ): LedgerAccount | LedgerCard {
    this.requireSettings(owner);
    const current = this.requireAccount(owner, kind, id, `${kind}_id`);
    this.requireWritable(current.provider, { name: patch.name, identifier: patch.identifier });
    this.checkExpectedRevision(keys.expectedRevision, current.revision);
    const next = {
      name: patch.name ?? current.name,
      identifier: patch.identifier === undefined ? current.identifier : patch.identifier,
      parent: current.parent,
    };
    if (patch.account_id !== undefined) {
      const account = this.requireAccount(owner, 'account', patch.account_id, 'account_id');
      if (account.source !== current.source) {
        throw invalidArgument('account_id', 'account_id must name an account of the same source as the card');
      }
      next.parent = account.id;
    }
    if (next.name === current.name && next.identifier === current.identifier && next.parent === current.parent) {
      return toAccount(current);
    }
    if (next.identifier !== current.identifier) this.requireFreeIdentifier(current.source, next.identifier);
    this.requireFreeRename(owner, current, next);
    this.prepared(`
      UPDATE ledger_accounts
         SET name = @name, identifier = @identifier, parent = @parent, revision = revision + 1, updated_at = @now
       WHERE id = @id
    `).run({ ...next, id: current.id, now: this.now() });
    return toAccount(this.findAccount(owner, current.id)!);
  }

  private requireFreeRename(owner: string, current: AccountRow, next: { name: string; parent: string | null }): void {
    if (current.provider !== 'standalone' || next.name === current.name) return;
    this.requireFreeName(owner, next.parent, next.name, current.id);
  }

  private findAccount(owner: string, id: string): AccountRow | undefined {
    return this.prepared(`${ACCOUNT_ROWS} WHERE a.owner = ? AND a.id = ?`).get(owner, id) as AccountRow | undefined;
  }

  /** The record `field` names: `not_found` when the owner has none, `invalid_argument` when it is of the other kind. */
  private requireAccount(owner: string, kind: AccountKind, id: string, field: string): AccountRow {
    const row = this.findAccount(owner, id);
    if (!row) throw new LedgerError('not_found', `No such ${kind}.`, { details: { field, value: id } });
    if (kindOf(row) !== kind) {
      throw invalidArgument(field, kind === 'account'
        ? `${field} names a card; a card has no cards of its own, so an account is needed`
        : `${field} names an account, not a card`);
    }
    return row;
  }

  /** Two records of one source never hold the same identifier. */
  private requireFreeIdentifier(source: number, identifier: string | null): void {
    const taken = this.prepared(`${ACCOUNT_ROWS} WHERE a.source = ? AND a.identifier = ?`)
      .get(source, identifier) as AccountRow | undefined;
    if (taken) {
      throw new LedgerError('conflict', `This identifier already belongs to ${kindOf(taken) === 'card' ? 'a card' : 'an account'} of the source.`, {
        details: { [kindOf(taken)]: toAccount(taken) },
      });
    }
  }

  addCategory(owner: string, name: string, keys: WriteKeys): { category: LedgerCategory } {
    return this.write(owner, keys, () => {
      this.checkExpectedRevision(keys.expectedRevision, this.requireSettings(owner).revision);
      this.requireFreeCategoryName(owner, name);
      this.insertCategory(owner, name, false, this.now());
      return { category: toCategory(this.findCategory(owner, name)!) };
    });
  }

  renameCategory(owner: string, name: string, newName: string, keys: WriteKeys): { category: LedgerCategory } {
    return this.write(owner, keys, () => {
      const current = this.requireOwnCategory(owner, name, keys);
      if (newName === current.name) return { category: toCategory(current) };
      this.requireFreeCategoryName(owner, newName, current.id);
      this.prepared(`
        UPDATE ledger_categories SET name = ?, name_key = ?, revision = revision + 1, updated_at = ? WHERE id = ?
      `).run(newName, labelKey(newName), this.now(), current.id);
      return { category: toCategory(this.findCategory(owner, newName)!) };
    });
  }

  /** Deletes a category that no transaction and no merchant uses. Returns its name as the owner wrote it. */
  deleteCategory(owner: string, name: string, keys: WriteKeys): { deleted: string } {
    return this.write(owner, keys, () => {
      const current = this.requireOwnCategory(owner, name, keys);
      const uses = Object.fromEntries(
        [['transactions', 'ledger_transactions'], ['merchants', 'ledger_merchant_categories']]
          .map(([kind, table]) => [kind, this
            .prepared(`SELECT COUNT(*) FROM ${table} WHERE owner = ? AND category_id = ?`)
            .pluck().get(owner, current.id) as number] as const)
          .filter(([, count]) => count > 0),
      );
      if (Object.keys(uses).length > 0) {
        throw new LedgerError('conflict', 'This category is in use and cannot be deleted. It can be renamed.', { details: { uses } });
      }
      this.prepared('DELETE FROM ledger_categories WHERE id = ?').run(current.id);
      return { deleted: current.name };
    });
  }

  /** One page of the owner's categories, the built-in one first, then in the order they were added. */
  categoryPage(owner: string, limit: number, after = 0): { categories: LedgerCategory[]; last: number | null } {
    this.requireSettings(owner);
    const found = this.prepared(`${CATEGORY_ROWS} WHERE owner = ? AND id > ? ORDER BY id LIMIT ?`)
      .all(owner, after, limit + 1) as CategoryRow[];
    const rows = found.slice(0, limit);
    return { categories: rows.map(toCategory), last: found.length > limit ? rows[rows.length - 1].id : null };
  }

  private insertCategory(owner: string, name: string, builtIn: boolean, now: number): void {
    this.prepared(`
      INSERT INTO ledger_categories (owner, name, name_key, built_in, revision, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(owner, name, labelKey(name), builtIn ? 1 : 0, now, now);
  }

  private findCategory(owner: string, name: string): CategoryRow | undefined {
    return this.prepared(`${CATEGORY_ROWS} WHERE owner = ? AND name_key = ?`)
      .get(owner, labelKey(name)) as CategoryRow | undefined;
  }

  /** The category a rename or deletion is for; the built-in one is refused. */
  private requireOwnCategory(owner: string, name: string, keys: WriteKeys): CategoryRow {
    this.requireSettings(owner);
    const row = this.findCategory(owner, name);
    if (!row) throw new LedgerError('not_found', 'No such category.', { details: { field: 'name', value: name } });
    this.checkExpectedRevision(keys.expectedRevision, row.revision);
    if (row.built_in === 1) {
      throw new LedgerError('conflict', 'A built-in category cannot be renamed or deleted.', {
        details: { category: toCategory(row) },
      });
    }
    return row;
  }

  /** `except` is the category being renamed, which may change the case of its own name. */
  private requireFreeCategoryName(owner: string, name: string, except?: number): void {
    const taken = this.findCategory(owner, name);
    if (taken && taken.id !== except) {
      throw new LedgerError('conflict', 'A category with this name already exists.', {
        details: { category: toCategory(taken) },
      });
    }
  }

  addTag(owner: string, name: string, keys: WriteKeys): { tag: LedgerTag } {
    return this.write(owner, keys, () => {
      this.checkExpectedRevision(keys.expectedRevision, this.requireSettings(owner).revision);
      this.requireFreeTagName(owner, name);
      const now = this.now();
      this.prepared(`
        INSERT INTO ledger_tags (owner, name, name_key, revision, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)
      `).run(owner, name, labelKey(name), now, now);
      return { tag: toTag(this.findTag(owner, name)!) };
    });
  }

  renameTag(owner: string, name: string, newName: string, keys: WriteKeys): { tag: LedgerTag } {
    return this.write(owner, keys, () => {
      const current = this.requireTag(owner, name, keys);
      if (newName === current.name) return { tag: toTag(current) };
      this.requireFreeTagName(owner, newName, current.id);
      this.prepared(`
        UPDATE ledger_tags SET name = ?, name_key = ?, revision = revision + 1, updated_at = ? WHERE id = ?
      `).run(newName, labelKey(newName), this.now(), current.id);
      return { tag: toTag(this.findTag(owner, newName)!) };
    });
  }

  /** Deletes a tag that no transaction carries. Returns its name as the owner wrote it. */
  deleteTag(owner: string, name: string, keys: WriteKeys): { deleted: string } {
    return this.write(owner, keys, () => {
      const current = this.requireTag(owner, name, keys);
      const transactions = this.prepared('SELECT COUNT(*) FROM ledger_transaction_tags WHERE tag_id = ?')
        .pluck().get(current.id) as number;
      if (transactions > 0) {
        throw new LedgerError('conflict', 'This tag is in use and cannot be deleted. It can be renamed, or taken off its transactions first.', {
          action: 'Take it off with classify_transactions: a tags entry with filter { "tags": [name] }, and a second '
            + 'one with filter { "tags": [name], "marked_duplicate": true } for marked duplicates, and a third with '
            + 'filter { "tags": [name], "hidden": true } for hidden payments.',
          details: { uses: { transactions } },
        });
      }
      this.prepared('DELETE FROM ledger_tags WHERE id = ?').run(current.id);
      return { deleted: current.name };
    });
  }

  /** One page of the owner's tags, in the order they were added. */
  tagPage(owner: string, limit: number, after = 0): { tags: LedgerTag[]; last: number | null } {
    this.requireSettings(owner);
    const found = this.prepared(`${TAG_ROWS} WHERE owner = ? AND id > ? ORDER BY id LIMIT ?`)
      .all(owner, after, limit + 1) as TagRow[];
    const rows = found.slice(0, limit);
    return { tags: rows.map(toTag), last: found.length > limit ? rows[rows.length - 1].id : null };
  }

  private findTag(owner: string, name: string): TagRow | undefined {
    return this.prepared(`${TAG_ROWS} WHERE owner = ? AND name_key = ?`).get(owner, labelKey(name)) as TagRow | undefined;
  }

  /** The tag a rename or deletion is for. */
  private requireTag(owner: string, name: string, keys: WriteKeys): TagRow {
    this.requireSettings(owner);
    const row = this.findTag(owner, name);
    if (!row) throw new LedgerError('not_found', 'No such tag.', { details: { field: 'name', value: name } });
    this.checkExpectedRevision(keys.expectedRevision, row.revision);
    return row;
  }

  /** `except` is the tag being renamed, which may change the case of its own name. */
  private requireFreeTagName(owner: string, name: string, except?: number): void {
    const taken = this.findTag(owner, name);
    if (taken && taken.id !== except) {
      throw new LedgerError('conflict', 'A tag with this name already exists.', { details: { tag: toTag(taken) } });
    }
  }

  /** Adds a merchant and applies it to every open transaction of the owner. */
  addMerchant(owner: string, input: MerchantInput, keys: WriteKeys): { merchant: LedgerMerchant; transactions: Reclassified } {
    return this.write(owner, keys, () => {
      this.checkExpectedRevision(keys.expectedRevision, this.requireSettings(owner).revision);
      this.requireFreeMerchantName(owner, input.name);
      const categories = this.merchantCategories(owner, input.categories);
      const now = this.now();
      const id = Number(this.prepared(`
        INSERT INTO ledger_merchants (owner, name, name_key, revision, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)
      `).run(owner, input.name, labelKey(input.name), now, now).lastInsertRowid);
      this.setPatterns(owner, id, input.patterns);
      this.setMerchantCategories(owner, id, categories);
      return { merchant: this.merchantNamed(owner, input.name), transactions: this.reclassify(owner, now) };
    });
  }

  /** Changes what `patch` gives and applies the result to every open transaction of the owner. */
  updateMerchant(
    owner: string, name: string, patch: Partial<MerchantInput>, keys: WriteKeys,
  ): { merchant: LedgerMerchant; transactions: Reclassified } {
    return this.write(owner, keys, () => {
      const row = this.requireMerchant(owner, name, keys);
      const current = this.toMerchants([row])[0];
      const next = { name: patch.name ?? row.name, patterns: patch.patterns ?? current.patterns };
      if (next.name !== row.name) this.requireFreeMerchantName(owner, next.name, row.id);
      const categories = this.merchantCategories(owner, patch.categories ?? current.categories);
      const same = (a: readonly string[], b: readonly string[]): boolean => JSON.stringify(a) === JSON.stringify(b);
      if (next.name === row.name && same(next.patterns, current.patterns)
        && same(categories.map((category) => category.name), current.categories)) {
        return { merchant: current, transactions: { changed: 0, auto: 0, suggested: 0, unidentified: 0 } };
      }
      const now = this.now();
      this.prepared(`
        UPDATE ledger_merchants SET name = ?, name_key = ?, revision = revision + 1, updated_at = ? WHERE id = ?
      `).run(next.name, labelKey(next.name), now, row.id);
      this.setPatterns(owner, row.id, next.patterns);
      this.setMerchantCategories(owner, row.id, categories);
      return { merchant: this.merchantNamed(owner, next.name), transactions: this.reclassify(owner, now) };
    });
  }

  /** Deletes a merchant that no checked transaction has; the open ones are classified again without it. */
  deleteMerchant(owner: string, name: string, keys: WriteKeys): { deleted: string; transactions: Reclassified } {
    return this.write(owner, keys, () => {
      const row = this.requireMerchant(owner, name, keys);
      const checked = this
        .prepared(`SELECT COUNT(*) FROM ledger_transactions t WHERE t.merchant_id = ? AND NOT ${OPEN}`)
        .pluck().get(row.id) as number;
      if (checked > 0) {
        throw new LedgerError('conflict', 'A checked transaction has this merchant, so it cannot be deleted. It can be renamed.', {
          details: { uses: { transactions: checked } },
        });
      }
      // Without a pattern it matches nothing, so no transaction refers to it when its row goes.
      this.setPatterns(owner, row.id, []);
      this.setMerchantCategories(owner, row.id, []);
      const transactions = this.reclassify(owner, this.now());
      this.prepared('DELETE FROM ledger_merchants WHERE id = ?').run(row.id);
      return { deleted: row.name, transactions };
    });
  }

  /** One page of the owner's merchants, in the order they were added. */
  merchantPage(owner: string, limit: number, after = 0): { merchants: LedgerMerchant[]; last: number | null } {
    this.requireSettings(owner);
    const found = this.prepared(`${MERCHANT_ROWS} WHERE owner = ? AND id > ? ORDER BY id LIMIT ?`)
      .all(owner, after, limit + 1) as MerchantRow[];
    const rows = found.slice(0, limit);
    return { merchants: this.toMerchants(rows), last: found.length > limit ? rows[rows.length - 1].id : null };
  }

  /** The owner's merchants as they are now, as the rule for open transactions. */
  merchantRules(owner: string): MerchantRules {
    const rows = this.prepared(`${MERCHANT_ROWS} WHERE owner = ? ORDER BY id`).all(owner) as MerchantRow[];
    const { patterns, categories } = this.merchantParts(rows);
    return new MerchantRules(rows.map(({ id, name }) => (
      { id, name, patterns: patterns.get(id) ?? [], categories: categories.get(id) ?? [] }
    )));
  }

  private toMerchants(rows: readonly MerchantRow[]): LedgerMerchant[] {
    const { patterns, categories } = this.merchantParts(rows);
    return rows.map(({ id, name, ...times }) => (
      { name, patterns: patterns.get(id) ?? [], categories: (categories.get(id) ?? []).map((category) => category.name), ...times }
    ));
  }

  /** The patterns and categories of merchants, each in the order of the owner. */
  private merchantParts(rows: readonly MerchantRow[]): { patterns: Map<number, string[]>; categories: Map<number, LabelRef[]> } {
    const ids = JSON.stringify(rows.map(({ id }) => id));
    const patterns = new Map<number, string[]>();
    const categories = new Map<number, LabelRef[]>();
    const add = <T>(map: Map<number, T[]>, id: number, value: T): void => { map.set(id, [...map.get(id) ?? [], value]); };
    for (const { merchant_id: id, pattern } of this.prepared(`
      SELECT merchant_id, pattern FROM ledger_merchant_patterns
      WHERE merchant_id IN (SELECT value FROM json_each(?)) ORDER BY id
    `).all(ids) as Array<{ merchant_id: number; pattern: string }>) add(patterns, id, pattern);
    for (const { merchant_id: id, ...category } of this.prepared(`
      SELECT mc.merchant_id, g.id, g.name FROM ledger_merchant_categories mc
      JOIN ledger_categories g ON g.id = mc.category_id
      WHERE mc.merchant_id IN (SELECT value FROM json_each(?)) ORDER BY mc.id
    `).all(ids) as Array<LabelRef & { merchant_id: number }>) add(categories, id, category);
    return { patterns, categories };
  }

  private setPatterns(owner: string, merchant: number, patterns: readonly string[]): void {
    this.prepared('DELETE FROM ledger_merchant_patterns WHERE merchant_id = ?').run(merchant);
    const insert = this.prepared('INSERT INTO ledger_merchant_patterns (owner, merchant_id, pattern) VALUES (?, ?, ?)');
    for (const pattern of patterns) insert.run(owner, merchant, pattern);
  }

  private setMerchantCategories(owner: string, merchant: number, categories: readonly LabelRef[]): void {
    this.prepared('DELETE FROM ledger_merchant_categories WHERE merchant_id = ?').run(merchant);
    const insert = this.prepared('INSERT INTO ledger_merchant_categories (owner, merchant_id, category_id) VALUES (?, ?, ?)');
    for (const { id } of categories) insert.run(owner, merchant, id);
  }

  private merchantCategories(owner: string, names: readonly string[]): LabelRef[] {
    return names.map((name) => {
      const category = this.findCategory(owner, name);
      if (!category) throw new LedgerError('not_found', 'No such category.', { details: { field: 'categories', value: name } });
      return { id: category.id, name: category.name };
    });
  }

  private findMerchant(owner: string, name: string): MerchantRow | undefined {
    return this.prepared(`${MERCHANT_ROWS} WHERE owner = ? AND name_key = ?`)
      .get(owner, labelKey(name)) as MerchantRow | undefined;
  }

  private merchantNamed(owner: string, name: string): LedgerMerchant {
    return this.toMerchants([this.findMerchant(owner, name)!])[0];
  }

  /** The merchant an update or deletion is for. */
  private requireMerchant(owner: string, name: string, keys: WriteKeys): MerchantRow {
    this.requireSettings(owner);
    const row = this.findMerchant(owner, name);
    if (!row) throw new LedgerError('not_found', 'No such merchant.', { details: { field: 'name', value: name } });
    this.checkExpectedRevision(keys.expectedRevision, row.revision);
    return row;
  }

  /** `except` is the merchant being renamed, which may change the case of its own name. */
  private requireFreeMerchantName(owner: string, name: string, except?: number): void {
    const taken = this.findMerchant(owner, name);
    if (taken && taken.id !== except) {
      throw new LedgerError('conflict', 'A merchant with this name already exists.', {
        details: { merchant: this.toMerchants([taken])[0] },
      });
    }
  }

  /** Applies the owner's merchants to every open transaction. Call it in the transaction that changed one. */
  private reclassify(owner: string, now: number): Reclassified {
    const rules = this.merchantRules(owner);
    const open = this
      .prepared(`SELECT t.id, t.merchant_code FROM ledger_transactions t WHERE t.owner = ? AND ${OPEN} ORDER BY t.seq`)
      .all(owner) as Array<{ id: string; merchant_code: string | null }>;
    const counts: Reclassified = { changed: 0, auto: 0, suggested: 0, unidentified: 0 };
    for (const { id, merchant_code: code } of open) {
      const classification = rules.classify(code);
      if (!this.applyClassification(id, classification, now)) continue;
      counts.changed += 1;
      counts[classification.state] += 1;
    }
    return counts;
  }

  /**
   * Gives an open transaction its classification, with a trace entry when it is another one. A checked one is left alone.
   * Only a read of its message knows the reversal mark; without it the mark stays.
   */
  private applyClassification(id: string, { state, merchant, category }: Classification, now: number, reversal?: boolean): boolean {
    const { changes } = this.prepared(`
      UPDATE ledger_transactions AS t
         SET state = @state, merchant_id = @merchant, category_id = @category, reversal = COALESCE(@reversal, t.reversal)
      WHERE t.id = @id AND ${OPEN}
        AND (t.state <> @state OR t.merchant_id IS NOT @merchant OR t.category_id IS NOT @category
             OR t.reversal <> COALESCE(@reversal, t.reversal))
    `).run({
      id, state, merchant: merchant?.id ?? null, category: category?.id ?? null,
      reversal: reversal === undefined ? null : Number(reversal),
    });
    if (changes > 0) this.traceClassification(id, 'auto', now);
    return changes > 0;
  }

  /** Rises with each `classify` that changed something. */
  classificationRevision(owner: string): number {
    this.requireSettings(owner);
    return this.prepared('SELECT classification_revision FROM ledger_owners WHERE owner = ?').pluck().get(owner) as number;
  }

  /**
   * Stores the owner's answers, tags, acknowledgements, decisions on
   * corrections, duplicate marks and comments, all or none. Each answered transaction and each `auto` one of
   * an acknowledged page becomes `checked`: this is the only way into that
   * state, and nothing leads out of it. Tags, corrections and comments change no
   * classification, and a duplicate mark changes neither state nor category.
   */
  classify(owner: string, request: ClassifyRequest, keys: WriteKeys): ClassifyResult {
    return this.write(owner, keys, () => {
      this.checkExpectedRevision(keys.expectedRevision, this.classificationRevision(owner));
      // Every entry is checked on the state before the call, and only then is one written.
      const plan = this.planClassify(owner, request);
      const now = this.now();
      const accepted = this.applyClassified(plan, now);
      const tagged = plan.tags && this.applyTags(owner, plan.tags);
      for (const decision of plan.decisions ?? []) this.applyDecision(owner, decision, now);
      // After the decisions, so that a mark rests on what the message says once they are applied.
      this.rememberMarks(owner, plan.marks ?? []);
      this.applyComments(plan.comments ?? []);
      const written = [plan.changes, accepted, plan.marks, plan.decisions, plan.comments].some((entries) => entries && entries.length > 0);
      if (written || tagged?.some(({ changed }) => changed > 0)) {
        this.prepared('UPDATE ledger_owners SET classification_revision = classification_revision + 1 WHERE owner = ?').run(owner);
      }
      return this.classifyResult(owner, plan, accepted, tagged);
    });
  }

  /** What a call changes, as it is before the call. Throws for the first entry that cannot be stored. */
  private planClassify(owner: string, { answers = [], tags, acknowledge, corrections, duplicates, comments }: ClassifyRequest): PlannedClassify {
    const changes = answers.flatMap((answer, index) => this.planAnswer(owner, answer, `answers[${index}]`) ?? []);
    const again = changes.filter(({ wasChecked }) => wasChecked);
    if (again.length > 1) {
      throw new LedgerError('invalid_argument', 'One call can change the answer of one checked transaction; send the others in calls of their own.', {
        details: { field: 'answers', transaction_ids: again.map(({ id }) => id) },
      });
    }
    return {
      changes,
      again: again.length,
      tags: tags?.map((entry, index) => this.planTags(owner, entry, `tags[${index}]`)),
      pages: acknowledge && this.planAcknowledge(owner, acknowledge),
      decisions: corrections && this.planDecisions(owner, corrections),
      marks: duplicates && this.planMarks(owner, duplicates),
      // The owner said what a transaction marked by this call is, so no token of the call checks it.
      settled: new Set(duplicates?.flatMap(({ transaction_id: id, duplicate_of: of }) => of === null ? [] : [id])),
      comments: comments && this.planComments(owner, comments),
    };
  }

  /** Writes the answers, the acknowledged pages and the marks, with their trace. Returns the transactions that the pages checked. */
  private applyClassified({ changes, pages, marks = [], settled }: PlannedClassify, now: number): string[] {
    const answer = this.prepared(`
      UPDATE ledger_transactions SET state = 'checked', category_id = ?, refunded = ? WHERE id = ?
    `);
    for (const { id, categoryId, refunded } of changes) answer.run(categoryId, refunded, id);
    // An answer wins over the acknowledgement of its page: its transaction is checked by now.
    const accept = this.prepared(`UPDATE ledger_transactions AS t SET state = 'checked' WHERE t.id = ? AND ${OPEN}`);
    const accepted = (pages?.auto ?? []).filter((id) => !settled.has(id) && accept.run(id).changes > 0);
    const mark = this.prepared('UPDATE ledger_transactions SET duplicate_of = ? WHERE id = ?');
    for (const { transaction_id: id, duplicate_of: of } of marks) mark.run(of, id);
    // One entry per transaction, also when it was answered and marked.
    const classified = new Set([...changes.map(({ id }) => id), ...accepted, ...marks.map(({ transaction_id: id }) => id)]);
    for (const id of classified) this.traceClassification(id, 'owner', now);
    return accepted;
  }

  /** Keeps what the message of each newly marked row says, and forgets it once the mark is taken off. */
  private rememberMarks(owner: string, marks: readonly DuplicateMark[]): void {
    for (const { transaction_id: id, duplicate_of: of } of marks) {
      const message = of === null ? forgetMessage : rememberMessage;
      message((sql) => this.prepared(sql), owner, id, 'duplicate');
      if (of !== null) continue;
      const row = this.decidedRow(owner, id);
      this.bankStatements.investigations.reopen(owner, row, row, 'unmark');
    }
  }

  private classifyResult(
    owner: string, { changes, again, pages, decisions, marks, comments }: PlannedClassify, accepted: readonly string[], tagged: TagResult[] | undefined,
  ): ClassifyResult {
    const open = `SELECT COUNT(*) FROM ledger_transactions t WHERE t.owner = ? AND ${OPEN_SHOWN}`;
    return {
      checked: changes.length - again + accepted.length,
      changed: again,
      open: this.prepared(open).pluck().get(owner) as number,
      ...(pages ? {
        open_on_pages: this.prepared(`${open} AND t.id IN (SELECT value FROM json_each(?))`)
          .pluck().get(owner, JSON.stringify(pages.shown)) as number,
      } : {}),
      ...(tagged ? { tags: tagged } : {}),
      ...(decisions ? { corrections: decisionResult(decisions) } : {}),
      ...(marks ? { duplicates: markResult(marks) } : {}),
      ...(comments ? { comments: commentResult(comments) } : {}),
      classification_revision: this.classificationRevision(owner),
    };
  }

  /**
   * The entries that change a mark. They are judged by their joint result, so
   * one call can point the duplicates of a transaction elsewhere and mark it.
   * Throws when a marked transaction would be the duplicate of a marked one.
   */
  private planMarks(owner: string, entries: readonly DuplicateMark[]): DuplicateMark[] {
    const find = this.prepared('SELECT duplicate_of, hidden FROM ledger_transactions WHERE owner = ? AND id = ?');
    const stored = (id: string): { duplicate_of: string | null; hidden: number } => {
      const row = find.get(owner, id) as { duplicate_of: string | null; hidden: number } | undefined;
      if (!row) throw unknownTransaction(id);
      return row;
    };
    const wanted = new Map(entries.map(({ transaction_id: id, duplicate_of: of }) => [id, of]));
    const changed = entries.filter(({ transaction_id: id, duplicate_of: of }) => stored(id).duplicate_of !== of);
    const marked = entries.flatMap(({ duplicate_of: of }, index) => {
      if (of === null) return [];
      const next = wanted.has(of) ? wanted.get(of)! : stored(of).duplicate_of;
      return next === null ? [] : [{ field: `duplicates[${index}].duplicate_of`, transaction_id: of, duplicate_of: next }];
    });
    const hidden = entries.flatMap(({ duplicate_of: of }, index) => (
      of !== null && stored(of).hidden === 1 ? [{ field: `duplicates[${index}].duplicate_of`, transaction_id: of }] : []
    ));
    this.requireUnmarked(marked, this.pointedTo(owner, entries, wanted), hidden);
    return changed;
  }

  /** The transactions a call would mark that others, without an entry of their own, are duplicates of. */
  private pointedTo(
    owner: string, entries: readonly DuplicateMark[], wanted: ReadonlyMap<string, string | null>,
  ): Array<Record<string, unknown>> {
    // A transaction that has an entry itself is in `marked` when it would still point to a marked one.
    const pointing = (this.prepared(`
      SELECT id, duplicate_of FROM ledger_transactions
      WHERE owner = ? AND duplicate_of IN (SELECT value FROM json_each(?)) ORDER BY seq
    `).all(owner, JSON.stringify([...wanted.keys()])) as Array<{ id: string; duplicate_of: string }>).filter(({ id }) => !wanted.has(id));
    const pointers = new Map<string, string[]>();
    for (const { id, duplicate_of: of } of pointing) pointers.set(of, [...(pointers.get(of) ?? []), id]);
    return entries.flatMap(({ transaction_id: id, duplicate_of: of }, index) => (
      of !== null && pointers.has(id)
        ? [{ field: `duplicates[${index}].transaction_id`, transaction_id: id, duplicates: pointers.get(id) }]
        : []
    ));
  }

  private requireUnmarked(marked: unknown[], pointedTo: unknown[], hidden: unknown[]): void {
    if (marked.length + pointedTo.length + hidden.length === 0) return;
    throw new LedgerError('conflict', 'A duplicate must name a transaction that is shown and not marked as a duplicate itself, so nothing was stored.', {
      action: 'Name the transaction that stays: for details.marked the duplicate_of given there, and for details.pointed_to '
        + 'also point the listed duplicates to it, or unmark them, in the same call. For details.hidden restore that payment '
        + 'first, or name the transaction that stays.',
      details: { field: 'duplicates', marked, pointed_to: pointedTo, ...(hidden.length > 0 ? { hidden } : {}) },
    });
  }

  /**
   * What each decision is about, as it is before the call: the values the
   * transaction has, and those that its proposal has at the rates stored now.
   * Throws when a proposal does not wait for the owner any more.
   */
  private planDecisions(owner: string, decisions: readonly CorrectionDecision[]): PlannedDecision[] {
    const base = this.requireSettings(owner).base_currency;
    const find = this.prepared(`
      SELECT k.decision, k.transaction_id, ${STATED_FACTS} FROM ledger_corrections k WHERE k.owner = ? AND k.id = ?
    `);
    const found = decisions.map(({ correction_id: id, decision: wanted }) => {
      const row = find.get(owner, id) as StatedFacts & { decision: string; transaction_id: string } | undefined;
      if (!row) throw new LedgerError('not_found', 'No such correction.', { details: { correction_id: id } });
      const { decision, transaction_id: transaction, ...facts } = row;
      return { id, accept: wanted === 'accept', decision, transaction, facts };
    });
    const decided = found.flatMap(({ id, decision }, index) => (
      decision === 'pending' ? [] : [{ field: `corrections[${index}]`, correction_id: id, decision }]
    ));
    if (decided.length > 0) {
      throw new LedgerError('conflict', 'A correction does not wait for a decision any more, so nothing was stored.', {
        action: 'Read the list with needs_review again, show the owner the corrections it has now, and repeat the call with their ids.',
        details: { field: 'corrections', not_pending: decided },
      });
    }
    return found.map(({ id, accept, transaction, facts }) => {
      const before = this.loggedValues(transaction);
      return { id, accept, transaction, before, proposed: { ...before, ...this.valuedFacts(owner, facts, base) } };
    });
  }

  /** Ends a proposal as the owner decided; an accepted one replaces the facts and nothing else. */
  private applyDecision(owner: string, { id, accept, transaction, before, proposed }: PlannedDecision, now: number): void {
    const decision = accept ? 'accepted' : 'rejected';
    this.prepared('UPDATE ledger_corrections SET decision = ?, decided_at = ? WHERE id = ?').run(decision, now, id);
    if (accept) this.replaceFacts(transaction, proposed);
    this.logChange(owner, transaction, `correction_${decision}`, now, before, proposed);
  }

  /**
   * The transactions of acknowledged pages, as they are before the call: all of
   * them, and the `auto` ones. Throws when a page would show other `auto` rows now.
   */
  private planAcknowledge(owner: string, pages: readonly Acknowledged[]): { shown: string[]; auto: string[] } {
    const found = pages.map((page) => this.shownAgain(owner, page));
    const stale = pages.flatMap(({ token }, index) => found[index] ? [] : [{ field: `acknowledge[${index}]`, ack_token: token }]);
    if (stale.length > 0) {
      throw new LedgerError('conflict', 'Transactions of an acknowledged page changed after it was read, so nothing was stored.', {
        action: 'Read the pages of details.stale_tokens again, show the owner what changed, and repeat the call with their new tokens.',
        details: { field: 'acknowledge', stale_tokens: stale },
      });
    }
    const rows = found.flatMap((page) => page ?? []);
    const ids = (of: readonly LedgerTransaction[]): string[] => [...new Set(of.map(({ id }) => id))];
    return { shown: ids(rows), auto: ids(rows.filter(({ state }) => state === 'auto')) };
  }

  /** The rows of a page selected again, `null` when its `auto` rows are not the ones that were shown. */
  private shownAgain(owner: string, { filter, period, first, last, fingerprint: shown }: Acknowledged): LedgerTransaction[] | null {
    let resolved: ResolvedFilter;
    try {
      resolved = this.resolveFilter(owner, filter, period);
    } catch (error) {
      // A name in the filter was changed or deleted after the page was read.
      if (error instanceof LedgerError && error.code === 'not_found') return null;
      throw error;
    }
    const { rows } = this.listTransactions(owner, {
      resolved, order: 'ingest', after: [first - 1], until: last, limit: last - first + 1, text: false, changes: false,
    });
    return fingerprint(rows) === shown ? rows : null;
  }

  /** The entries that change a comment. Throws for a transaction that the owner does not have. */
  private planComments(owner: string, entries: readonly CommentEntry[]): CommentEntry[] {
    this.requireTransactions(owner, entries.map(({ transaction_id: id }) => id));
    const stored = this.prepared('SELECT comment FROM ledger_transactions WHERE owner = ? AND id = ?').pluck();
    return entries.filter(({ transaction_id: id, text }) => stored.get(owner, id) !== text);
  }

  private applyComments(entries: readonly CommentEntry[]): void {
    const write = this.prepared('UPDATE ledger_transactions SET comment = ? WHERE id = ?');
    for (const { transaction_id: id, text } of entries) write.run(text, id);
  }

  /** The transactions and tags an entry is about, as they are before the call. `field` names the entry in a refusal. */
  private planTags(owner: string, entry: TagEntry, field: string): PlannedTags {
    const tagIds = (names: readonly string[], list: 'add' | 'remove'): number[] => names.map((name) => {
      const tag = this.findTag(owner, name);
      if (!tag) throw new LedgerError('not_found', 'No such tag.', { details: { field: `${field}.${list}`, value: name } });
      return tag.id;
    });
    const add = tagIds(entry.add, 'add');
    const remove = tagIds(entry.remove, 'remove');
    if ('filter' in entry) {
      return { ids: this.matchingIds(owner, atField(field, () => this.resolveFilter(owner, entry.filter))), add, remove };
    }
    this.requireTransactions(owner, entry.transaction_ids);
    return { ids: entry.transaction_ids, add, remove };
  }

  /** Applies planned entries in their order. Throws when a transaction would carry too many tags. */
  private applyTags(owner: string, planned: readonly PlannedTags[]): TagResult[] {
    const removing = this.prepared(`
      DELETE FROM ledger_transaction_tags
      WHERE transaction_id IN (SELECT value FROM json_each(@ids)) AND tag_id IN (SELECT value FROM json_each(@tags))
      RETURNING transaction_id
    `).pluck();
    const adding = this.prepared(`
      INSERT OR IGNORE INTO ledger_transaction_tags (owner, transaction_id, tag_id)
      SELECT @owner, i.value, g.value FROM json_each(@ids) i CROSS JOIN json_each(@tags) g
      RETURNING transaction_id
    `).pluck();
    const results = planned.map(({ ids: list, add, remove }) => {
      const ids = JSON.stringify(list);
      const changed = new Set([
        ...removing.all({ ids, tags: JSON.stringify(remove) }), ...adding.all({ owner, ids, tags: JSON.stringify(add) }),
      ]);
      return { matched: list.length, changed: changed.size };
    });
    const over = this.prepared(`
      SELECT COUNT(*) FROM (
        SELECT 1 FROM ledger_transaction_tags WHERE owner = ? GROUP BY transaction_id HAVING COUNT(*) > ?)
    `).pluck().get(owner, TAGS_MAX) as number;
    if (over > 0) {
      throw new LedgerError('conflict', `A transaction can carry at most ${TAGS_MAX} tags.`, {
        details: { field: 'tags', limit: TAGS_MAX, transactions: over },
      });
    }
    return results;
  }

  /** What an answer changes, `null` when it repeats the stored one. `field` names its entry in a refusal. */
  private planAnswer(owner: string, answer: Answer, field: string): PlannedAnswer | null {
    const id = answer.transaction_id;
    const before = this.prepared('SELECT state, category_id, refunded, reversal FROM ledger_transactions WHERE owner = ? AND id = ?')
      .get(owner, id) as { state: LedgerTransaction['state']; category_id: number | null; refunded: 0 | 1; reversal: 0 | 1 } | undefined;
    if (!before) throw unknownTransaction(id);
    // The mark of the bank is an answer by itself, so the owner only has to name the transaction.
    const reversal = before.reversal === 1;
    if (!reversal && answer.category === undefined && answer.refunded === undefined) {
      throw invalidArgument(field, `${field} needs a category or refunded: only a reversal is answered by its id alone`);
    }
    let categoryId = before.category_id;
    if (answer.category !== undefined) {
      const category = this.findCategory(owner, answer.category);
      if (!category) {
        throw new LedgerError('not_found', 'No such category.', { details: { field: `${field}.category`, value: answer.category } });
      }
      categoryId = category.id;
    }
    const refunded = answer.refunded === undefined ? before.refunded : answer.refunded ? 1 : 0;
    const wasChecked = before.state === 'checked';
    if (!wasChecked && !reversal && answer.category === undefined && answer.refunded !== true) {
      throw invalidArgument(`${field}.category`, `${field} needs a category or refunded: true, because the transaction is still open`);
    }
    if (categoryId === null && refunded === 0 && !reversal) {
      throw invalidArgument(`${field}.category`, `${field} needs a category: without the refunded mark the transaction would have no answer`);
    }
    if (wasChecked && categoryId === before.category_id && refunded === before.refunded) return null;
    return { id, wasChecked, categoryId, refunded };
  }

  /** What each entry of an addition would store, checked against the ledger; it writes nothing. */
  planAdditions(owner: string, rows: readonly AddedTransaction[]): PlannedAddition[] {
    this.requireReconciliationWrites(ADDING);
    this.requireSettings(owner);
    return rows.map((row, index) => this.planAddition(owner, row, `transactions[${index}]`));
  }

  private planAddition(owner: string, row: AddedTransaction, place: string): PlannedAddition {
    const account = this.requireAddedAccount(owner, row.account_id, `${place}.account_id`);
    const card = this.requireAddedCard(owner, account, row.card_id, `${place}.card_id`);
    const timezone = this.timezoneOf(account.source);
    const last = this.lastDay(account.source);
    if (row.date < FIRST_ADDED_DAY || row.date > last) {
      throw invalidArgument(`${place}.date`, `${place}.date must be from ${FIRST_ADDED_DAY} to ${last}`);
    }
    return {
      source: account.source,
      account: card ?? account.id,
      facts: {
        amount: row.amount, currency: row.currency, direction: row.direction, date: row.date,
        occurred_at: row.time === null ? null : instantAt(timezone, row.date, row.time),
        account_identifier: null, merchant_code: row.description,
      },
    };
  }

  private timezoneOf(source: number): string {
    return this.prepared(`
      SELECT COALESCE(s.timezone, o.timezone) FROM ledger_sources s JOIN ledger_owners o ON o.owner = s.owner WHERE s.id = ?
    `).pluck().get(source) as string;
  }

  /** Tomorrow in the timezone of a source: the last day a payment of it can have. */
  private lastDay(source: number): string {
    return dayText(dayMs(dayAt(this.timezoneOf(source), this.now())) + DAY_AHEAD_MS);
  }

  private requireAddedAccount(owner: string, id: string, field: string): AccountRow {
    const row = this.findAccount(owner, id);
    if (row && kindOf(row) === 'card') {
      throw invalidArgument(field, `${field} names a card; send it as card_id, with the account of the card as account_id`);
    }
    return this.requireAccount(owner, 'account', id, field);
  }

  private requireAddedCard(owner: string, account: AccountRow, id: string | null, field: string): string | null {
    if (id === null) return null;
    if (this.requireAccount(owner, 'card', id, field).parent !== account.id) {
      throw invalidArgument(field, `${field} names a card of another account`);
    }
    return id;
  }

  /** Stores the payments of one call, all or none, in the order of the call. */
  addTransactions(
    owner: string, rows: readonly AddedTransaction[], rates: readonly RateAnswer[], keys: WriteKeys,
  ): AddedTransactions {
    return this.write(owner, keys, () => {
      // Planned again: the ledger may have changed while the rates were asked for.
      const planned = this.planAdditions(owner, rows);
      const base = this.requireSettings(owner).base_currency;
      const now = this.now();
      this.storeRates(owner, base, rates, now);
      const rules = this.merchantRules(owner);
      const ids = planned.map(({ source, account, facts }) => this.storeTransaction(
        owner, source, { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
        { origin: 'manual', directAccount: account, balanceMismatch: false }, base, rules, now,
      ));
      return this.answerRows(owner, ids);
    });
  }

  /** The rows of some transactions as a list shows them, in the order of `ids`. */
  private answerRows(owner: string, ids: readonly string[]): AddedTransactions {
    const listed = this.listTransactions(owner, {
      resolved: this.resolveFilter(owner, {}), ids: [...ids], order: 'ingest', limit: ids.length, text: false, changes: false,
    });
    const byId = new Map(listed.rows.map((row) => [row.id, row]));
    return { base_currency: this.requireSettings(owner).base_currency, rows: ids.map((id) => byId.get(id)!) };
  }

  /** The rows of the entries of a statement that are added, with the merchants as they are now. */
  private storeStatementRows(owner: string, rows: readonly NewStatementRow[]): string[] {
    const base = this.requireSettings(owner).base_currency;
    const now = this.now();
    const rules = this.merchantRules(owner);
    return rows.map(({ source, account, facts, value }) => this.storeTransaction(
      owner, source, { facts, account: { amount: null, currency: null, balance: null }, reversal: false },
      { origin: 'statement', directAccount: account, balanceMismatch: false, value }, base, rules, now,
    ));
  }

  /** Hides, restores, assigns and reverts, all entries or none, and keeps who, why and when. */
  adjustTransactions(owner: string, adjustments: readonly Adjustment[], keys: WriteKeys): AdjustResult {
    return this.write(owner, keys, () => {
      this.requireReconciliationWrites(ADDING);
      this.requireSettings(owner);
      const targets = adjustments.map((adjustment, index) => this.targetOf(owner, adjustment, `adjustments[${index}]`));
      const rows = adjustments.map((adjustment) => this.decidedRow(owner, adjustment.transaction_id));
      const refunds = adjustments.map((adjustment, index) => this.refundOf(owner, adjustment, `adjustments[${index}]`));
      const read = {
        offers: this.bankStatements.settlements.read(owner, adjustments, rows),
        entries: this.bankStatements.acceptances.read(owner, adjustments, rows),
        plans: new Map<string, PlannedCorrection>(),
        faults: [],
      };
      this.requireAdjustable(owner, adjustments, rows, targets, refunds, read);
      return { adjusted: adjustments.map((adjustment, index) => this.adjust(owner, adjustment, rows[index], targets[index], read)) };
    });
  }

  /** The sources of the rows that a call settles, to be fetched before it. */
  settlementSources(owner: string, adjustments: readonly Adjustment[]): LedgerSource[] {
    this.requireSettings(owner);
    // Every row of a settlement is looked up first, so that an unknown one is answered before any fetch.
    const numbers = new Set(adjustments.filter(({ operation }) => operation === 'set_settlement' || operation === 'unset_settlement')
      .map(({ operation, transaction_id: id }) => ({ operation, source: this.decidedRow(owner, id).source }))
      .filter(({ operation }) => operation === 'set_settlement').map(({ source }) => source));
    return [...numbers].map((number) => this.sourceByNumber(number));
  }

  private targetOf(owner: string, { target }: Adjustment, place: string): AccountRow | null {
    if (target === null) return null;
    const field = `${place}.${target.kind}_id`;
    return withoutValue(field, () => this.requireAccount(owner, target.kind, target.id, field));
  }

  hasRefundPairs(owner: string): boolean {
    return this.refundPairs.has(owner);
  }

  private refundOf(owner: string, { refund }: Adjustment, place: string): DecidedRow | null {
    if (!refund) return null;
    const row = readDecided((sql) => this.prepared(sql), owner, refund.id);
    if (!row) throw new LedgerError('not_found', 'No such transaction.', { details: { field: `${place}.refund_id` } });
    return row;
  }

  private decidedRow(owner: string, id: string): DecidedRow {
    const row = readDecided((sql) => this.prepared(sql), owner, id);
    if (!row) throw unknownTransaction(id);
    return row;
  }

  /** Every entry is checked on the state before the call, so the call is refused whole. */
  private requireAdjustable(
    owner: string, adjustments: readonly Adjustment[], rows: readonly DecidedRow[], targets: ReadonlyArray<AccountRow | null>,
    refunds: ReadonlyArray<DecidedRow | null>, read: Judged,
  ): void {
    const refused: AdjustmentRefusals = {
      not_line: [], stale: [], under_investigation: [], linked: [], has_account: [], wrong_source: [], no_change: [], pointed_to: [],
      paired: [], left_out: [], not_refund: [], not_paired: [], not_linked: [], hidden: [], marked_duplicate: [], not_settleable: [], not_adoptable: [],
      blocked: [], needs_owner: [], correction_pending: [], wrong_account: [], direction_differs: [], amount_differs: [],
      settled: [],
    };
    const undone = new Set<string>();
    adjustments.forEach((adjustment, index) => {
      let found: AdjustmentRefusal | undefined;
      if (isPairing(adjustment)) found = this.pairRefusal(owner, adjustment, rows[index], refunds[index], undone);
      else if (adjustment.operation !== 'correct') found = this.refusalOf(owner, adjustment, rows[index], targets[index], read);
      else found = this.correctionRefusal(owner, adjustment, rows[index], `adjustments[${index}].correction`, read);
      if (!found) return;
      const [list, more] = found;
      refused[list].push({ field: `adjustments[${index}]`, transaction_id: adjustment.transaction_id, ...more });
    });
    // A value that does not fit the ledger is answered only once every entry fits.
    const error = refusedAdjustment(refused) ?? read.faults[0];
    if (error) throw error;
  }

  private correctionRefusal(
    owner: string, adjustment: Adjustment, row: DecidedRow, field: string, { plans, faults }: Judged,
  ): AdjustmentRefusal | undefined {
    const refusal = refuseCorrection(row, adjustment.expected_revision, () => this.refundPairs.otherSide(row.id));
    if (refusal) return refusal;
    const base = this.requireSettings(owner).base_currency;
    const context = {
      timezone: this.timezoneOf(row.source), lastDay: this.lastDay(row.source), base,
      storedRate: (date: string, currency: string) => this.storedRate(owner, date, currency, base),
    };
    try {
      const plan = plannedCorrection(row, adjustment.correction!, context, field);
      if (plan === 'no_change') return ['no_change', {}];
      plans.set(row.id, plan);
    } catch (error) {
      if (!(error instanceof LedgerError && error.code === 'invalid_argument')) throw error;
      faults.push(error);
    }
    return undefined;
  }

  /** The refusal of a pair names the side it is about. */
  private pairRefusal(
    owner: string, adjustment: Adjustment, row: DecidedRow, refund: DecidedRow | null, undone: Set<string>,
  ): AdjustmentRefusal | undefined {
    const found = this.refundPairs.refusalOf(owner, adjustment, row, refund, undone);
    if (!found) return undefined;
    const [list, id, more] = found;
    return [list, { transaction_id: id, ...more }];
  }

  private refusalOf(
    owner: string, adjustment: Adjustment, row: DecidedRow, target: AccountRow | null, { offers, entries }: Judged,
  ): AdjustmentRefusal | undefined {
    const { expected_revision: expected, operation } = adjustment;
    if (isSettling(adjustment)) return this.bankStatements.settlements.refusalOf(offers, adjustment, row);
    if (operation === 'accept_evidence') return this.bankStatements.acceptances.refusalOf(entries, adjustment, row);
    if (operation === 'assign') return refuseAssign(row, expected, target!);
    if (operation === 'revert') return refuseRevert(row, expected);
    return this.hidingRefusal(owner, operation === 'hide', expected, row);
  }

  private hidingRefusal(owner: string, hide: boolean, expected: number, row: DecidedRow): AdjustmentRefusal | undefined {
    if (row.revision !== expected) return ['stale', { current_revision: row.revision }];
    if (row.hidden === hide) return ['no_change', { hidden: hide }];
    if (!hide) return undefined;
    const duplicates = this.prepared('SELECT id FROM ledger_transactions WHERE owner = ? AND duplicate_of = ? ORDER BY seq')
      .pluck().all(owner, row.id) as string[];
    return duplicates.length > 0 ? ['pointed_to', { duplicates }] : undefined;
  }

  /** A restore, correction or revert that takes back what an outcome rests on opens its investigation again. */
  private adjust(
    owner: string, adjustment: Adjustment, row: DecidedRow, target: AccountRow | null, judged: Judged,
  ): AdjustResult['adjusted'][number] {
    const answer = this.carryOut(owner, adjustment, row, target, judged);
    const { operation } = adjustment;
    if (operation !== 'restore' && operation !== 'correct' && operation !== 'revert') return answer;
    const found = this.bankStatements.investigations.reopen(owner, row, this.decidedRow(owner, row.id), operation);
    return found ? { ...answer, ...found } : answer;
  }

  private carryOut(
    owner: string, adjustment: Adjustment, row: DecidedRow, target: AccountRow | null, { offers, plans }: Judged,
  ): AdjustResult['adjusted'][number] {
    if (isSettling(adjustment)) return this.bankStatements.settlements.apply(owner, offers, adjustment, row);
    if (adjustment.operation === 'accept_evidence') return this.bankStatements.acceptances.apply(owner, adjustment, row);
    if (isPairing(adjustment)) return this.refundPairs.apply(owner, adjustment);
    if (adjustment.operation === 'assign') return this.layOver(owner, adjustment, row, assigned(row, target!.id));
    if (adjustment.operation === 'revert') return this.layOver(owner, adjustment, row, reverted(row), null);
    if (adjustment.operation === 'correct') {
      const { override, corrected } = plans.get(row.id)!;
      return this.layOver(owner, adjustment, row, withoutTrace(row.origin, override), corrected);
    }
    return this.setHidden(owner, adjustment, adjustment.operation === 'hide');
  }

  private setHidden(owner: string, adjustment: Adjustment, hidden: boolean): AdjustResult['adjusted'][number] {
    const { transaction_id: id, operation, reason, evidence } = adjustment;
    this.prepared('UPDATE ledger_transactions SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id);
    const message = hidden ? rememberMessage : forgetMessage;
    message((sql) => this.prepared(sql), owner, id, 'hidden');
    const revision = this.adjusted(owner, id, {
      operation, actor: 'owner', reason, evidence, old_values: { hidden: !hidden }, new_values: { hidden },
    });
    return { transaction_id: id, revision, hidden };
  }

  /** `corrected` as `undefined` leaves the correction of a row as it is. */
  private layOver(
    owner: string, adjustment: Adjustment, row: DecidedRow, override: Override, corrected?: Correction | null,
  ): AdjustResult['adjusted'][number] {
    const { transaction_id: id, operation, reason, evidence } = adjustment;
    writeOverride((sql) => this.prepared(sql), owner, id, override);
    if (corrected !== undefined) writeCorrection((sql) => this.prepared(sql), owner, id, corrected);
    const after = this.decidedRow(owner, id);
    const values = shownValues(after);
    const money = this.changedMoney(owner, operation, row, after);
    const revision = this.adjusted(owner, id, {
      operation, actor: 'owner', reason, evidence,
      old_values: { ...shownValues(row), ...money?.old },
      new_values: { ...values, ...money?.new },
    });
    return { transaction_id: id, revision, hidden: row.hidden, ...values, ...money?.answer };
  }

  /** The money values that the history and the answer of a change have; `undefined` when it has none. */
  private changedMoney(owner: string, operation: Adjustment['operation'], before: DecidedRow, after: DecidedRow): {
    old: AdjustmentValues; new: AdjustmentValues; answer: Partial<AdjustResult['adjusted'][number]>;
  } | undefined {
    const correction = operation === 'correct' || (operation === 'revert' && before.corrected !== null);
    if (!correction && !eitherSettled(before, after)) return undefined;
    const base = this.requireSettings(owner).base_currency;
    const named = correction || eitherAdopted(before, after);
    const kept = (row: DecidedRow): AdjustmentValues => {
      const { settled_entry, ...money } = moneyOf(row, base, named);
      return operation === 'correct' ? money : { ...money, settled_entry };
    };
    const answer = settledValues(after, base, named);
    return {
      old: kept(before), new: kept(after),
      answer: correction ? { ...answer, corrected: shownCorrection(ownValuesOf(after), base) } : answer,
    };
  }

  /** Raises the revision of a transaction and keeps the step in its history; returns the new revision. */
  private adjusted(owner: string, id: string, record: {
    operation: string; actor: 'owner' | 'agent'; reason: string; evidence: string;
    old_values: AdjustmentValues; new_values: AdjustmentValues; order_basis?: string;
  }): number {
    const revision = this.prepared('UPDATE ledger_transactions SET revision = revision + 1 WHERE owner = ? AND id = ? RETURNING revision')
      .pluck().get(owner, id) as number;
    this.prepared(`
      INSERT INTO ledger_adjustments (owner, transaction_id, operation, actor, reason, evidence, at, revision, old_values, new_values, order_basis)
      VALUES (@owner, @id, @operation, @actor, @reason, @evidence, @at, @revision, @old_values, @new_values, @order_basis)
    `).run({
      ...record, order_basis: record.order_basis ?? null, owner, id, revision, at: this.now(),
      old_values: JSON.stringify(record.old_values), new_values: JSON.stringify(record.new_values),
    });
    return revision;
  }

  /** Records the classification a transaction has now. Call it in the transaction that set or changed it. */
  private traceClassification(id: string, setBy: 'auto' | 'owner', now: number): void {
    this.prepared(`
      INSERT INTO ledger_classification_trace
        (owner, transaction_id, set_by, at, state, merchant, category, reversal, refunded, duplicate_of)
      SELECT t.owner, t.id, @setBy, @now, t.state, h.name, g.name, t.reversal, t.refunded, t.duplicate_of
      FROM ledger_transactions t ${CATEGORY_JOIN} ${MERCHANT_JOIN}
      WHERE t.id = @id
    `).run({ id, setBy, now });
  }

  /** The stored answer of an idempotency key, `undefined` when there is none. */
  replayed<T>(owner: string, keys: WriteKeys): T | undefined {
    return this.replay<T>(owner, keys, this.now());
  }

  /** Runs one write in a transaction, or returns the stored answer of its idempotency key. */
  write<T>(owner: string, keys: WriteKeys, work: () => T): T {
    return this.database.transaction((): T => {
      const now = this.now();
      const replayed = this.replay<T>(owner, keys, now);
      if (replayed !== undefined) return replayed;
      const before = this.changes();
      const result = work();
      this.reviewClosed(owner, this.changes() > before);
      this.record(owner, keys, now, result);
      return result;
    })();
  }

  /** The ledger's own number of a source: safe to log, unlike its chat id. */
  sourceNumber(owner: string, source: SourceRef): number {
    const row = this
      .prepared('SELECT id FROM ledger_sources WHERE owner = ? AND provider = ? AND source_id = ?')
      .get(owner, source.provider, source.source_id) as { id: number } | undefined;
    if (!row) throw new LedgerError('not_found', 'No such source.');
    return row.id;
  }

  /** The owner's source of a chat, `undefined` when the chat is none, without `setup_required`. */
  findOwnSource(owner: string, sourceId: string): LedgerSource | undefined {
    return this.findSource(owner, 'line', sourceId);
  }

  /** Every recorded message of a source with its transaction, oldest first. */
  checkedRecords(owner: string, source: SourceRef): CheckedRecord[] {
    const number = this.sourceNumber(owner, source);
    const corrections = toHistories(this.prepared(`
      SELECT k.transaction_id, k.id, k.decision, ${STATED_FACTS}
      FROM ledger_transactions t JOIN ledger_corrections k ON k.transaction_id = t.id
      WHERE t.owner = ? AND t.source = ? AND ${IN_FORCE} ORDER BY k.seq
    `).all(owner, number) as CorrectionRow[]);
    const rows = this.prepared(`
      SELECT m.message_id AS id, m.created_at_ms AS createdAtMs, m.text, m.imported, m.unreadable,
             t.id AS transaction_id, t.seq, t.amount, t.currency, t.direction, t.date, t.occurred_at,
             t.account_identifier, t.merchant_code, t.state, t.reversal, t.base_amount, t.fx_rate
      FROM ledger_messages m
      LEFT JOIN ledger_transactions t ON t.id = m.transaction_id
      WHERE m.source = ? ORDER BY m.created_at_ms, m.id
    `).all(number) as Array<ValuesRow & {
      id: string; createdAtMs: number; text: string; imported: number; unreadable: number;
      transaction_id: string | null; seq: number;
    }>;
    return rows.map(({ id, createdAtMs, text, imported, unreadable, transaction_id, seq, ...values }) => ({
      id, createdAtMs, text,
      imported: imported === 1,
      unreadable: unreadable === 1,
      transaction: transaction_id === null ? null : {
        id: transaction_id, seq, values: fromValuesRow(values), corrections: corrections.get(transaction_id) ?? NO_CORRECTIONS,
      },
    }));
  }

  /**
   * The values a successful re-read would store for a transaction, or `null`
   * when it would change nothing: a checked one is never changed.
   */
  rereadValues(
    owner: string, before: LoggedValues, read: MessageRead, base: string, rules = this.merchantRules(owner),
  ): LoggedValues | null {
    if (before.state === 'checked') return null;
    const after: LoggedValues = this.newValues(owner, read, base, rules);
    const changed = (Object.keys(before) as Array<keyof LoggedValues>).some((name) => before[name] !== after[name]);
    return changed ? after : null;
  }

  /**
   * What a read of a checked transaction does to its proposal, with the values
   * to show and log for a new one. `read` is `null` when no template reads the message.
   */
  correctionOf(
    owner: string, before: LoggedValues, read: MessageRead | null, base: string, corrections: CorrectionHistory,
  ): { ended: 'replaced' | 'withdrawn' | null; proposed: { facts: StatedFacts; values: LoggedValues } | null } {
    const { ended, proposed } = correctionStep(storedFacts(before, base), read && readFactsOf(read, base), corrections);
    return { ended, proposed: proposed && { facts: proposed, values: { ...before, ...this.valuedFacts(owner, proposed, base) } } };
  }

  /** What a new transaction of a read holds, with the state that the owner's merchants give it. */
  newValues(owner: string, read: MessageRead, base: string, rules = this.merchantRules(owner)): LoggedValues & Valuation {
    return {
      ...read.facts, state: rules.classify(read.facts.merchant_code).state, reversal: read.reversal, ...this.value(owner, read, base),
    };
  }

  /** The template revision last applied to a source, `null` before the first. */
  templateRevision(owner: string, source: SourceRef): string | null {
    return this.prepared('SELECT template_revision FROM ledger_sources WHERE id = ?')
      .pluck().get(this.sourceNumber(owner, source)) as string | null;
  }

  /** Every message the ledger recorded for a source, oldest first. */
  recordedMessages(owner: string, source: SourceRef): RecordedMessage[] {
    return this.readRecords('WHERE source = ? ORDER BY created_at_ms, id', this.sourceNumber(owner, source));
  }

  /** Messages whose template failed to run, the least recently tried first. */
  failedMessages(owner: string, source: SourceRef, limit: number): RecordedMessage[] {
    return this.readRecords(`
      WHERE source = ? AND (read_failed_at IS NOT NULL OR reread_failed_at IS NOT NULL)
      ORDER BY COALESCE(read_failed_at, reread_failed_at), created_at_ms, id
      LIMIT ?`, this.sourceNumber(owner, source), limit);
  }

  private readRecords(rest: string, ...params: number[]): RecordedMessage[] {
    const rows = this.prepared(`
      SELECT id AS record, message_id AS id, created_at_ms AS createdAtMs, text, imported, reread_due AS due
      FROM ledger_messages ${rest}
    `).all(...params) as Array<Omit<RecordedMessage, 'imported' | 'due'> & { imported: number; due: number }>;
    return rows.map((row) => ({ ...row, imported: row.imported === 1, due: row.due === 1 }));
  }

  transactionCounts(owner: string, source: SourceRef): TransactionCounts {
    return this.prepared(`
      SELECT COUNT(*) FILTER (WHERE ${OPEN_SHOWN}) AS open,
             COUNT(*) FILTER (WHERE ${NEEDS_REVIEW}) AS needs_review,
             COUNT(*) FILTER (WHERE ${HAS_CORRECTION}) AS proposed_corrections
      FROM ledger_transactions t
      JOIN ledger_sources s ON s.id = t.source
      WHERE t.owner = ? AND t.source = ?
    `).get(owner, this.sourceNumber(owner, source)) as TransactionCounts;
  }

  /**
   * Checks what a filter names against the owner's ledger: anything unknown,
   * another owner's included, is `not_found`. A preset becomes days, unless
   * `period` holds those of an earlier page.
   */
  resolveFilter(owner: string, filter: TransactionFilter, period?: Period): ResolvedFilter {
    const { settings, sources } = filter.sources
      ? {
          settings: this.requireSettings(owner),
          sources: filter.sources.map((sourceId) =>
            this.findSource(owner, 'standalone', sourceId) ?? this.requireSource(owner, 'line', sourceId)),
        }
      : this.listSources(owner);
    for (const id of filter.accounts ?? []) this.requireAccount(owner, 'account', id, 'filter.accounts');
    for (const id of filter.cards ?? []) this.requireAccount(owner, 'card', id, 'filter.cards');
    this.requireStatements(owner, filter.statements ?? []);
    const now = this.now();
    const days = period ?? (filter.period
      ? presetPeriod(filter.period, settings.timezone, now)
      : { from: filter.date_from ?? null, to: filter.date_to ?? null });
    return {
      filter,
      sources,
      categories: filter.categories ? this.resolveCategories(owner, filter.categories) : null,
      merchants: filter.merchants?.map((name) => {
        const row = this.findMerchant(owner, name);
        if (!row) throw this.unknownName('merchants', name);
        return row.id;
      }) ?? null,
      tags: filter.tags?.map((name) => {
        const row = this.findTag(owner, name);
        if (!row) throw this.unknownName('tags', name);
        return row.id;
      }) ?? null,
      period: days,
      window: filter.report_period ?? days,
      timezone: settings.timezone,
      today: dayAt(settings.timezone, now),
    };
  }

  private requireStatements(owner: string, ids: readonly string[]): void {
    const find = this.prepared('SELECT 1 FROM ledger_statements WHERE owner = ? AND id = ?');
    for (const id of ids) {
      if (!find.get(owner, id)) {
        throw new LedgerError('not_found', 'No such statement.', { details: { field: 'filter.statements', value: id } });
      }
    }
  }

  private resolveCategories(owner: string, names: readonly string[]): CategoryChoice {
    const named = names.filter((name) => labelKey(name) !== UNCATEGORISED);
    const ids = named.map((name) => {
      const row = this.findCategory(owner, name);
      if (!row) throw this.unknownName('categories', name);
      return row.id;
    });
    return { ids, uncategorised: named.length < names.length };
  }

  private unknownName(field: 'categories' | 'merchants' | 'tags', value: string): LedgerError {
    return new LedgerError('not_found', `No such entry in filter.${field}.`, { details: { field: `filter.${field}`, value } });
  }

  /** Throws `not_found` for the first id that is not a transaction of the owner. */
  requireTransactions(owner: string, ids: readonly string[]): void {
    const find = this.prepared('SELECT 1 FROM ledger_transactions WHERE owner = ? AND id = ?');
    for (const id of ids) {
      if (!find.get(owner, id)) throw unknownTransaction(id);
    }
  }

  /**
   * One page of the owner's transactions, where the next one starts (`null` on the last page), and the numbers
   * (`seq`) of its first and last row (`null` without one).
   */
  listTransactions(owner: string, query: TransactionQuery): {
    rows: LedgerTransaction[]; last: ListPosition | null; range: { first: number; last: number } | null;
  } {
    const { resolved, ids, order, limit, after, until, text, changes, adjustments } = query;
    const { conditions, params } = this.matching(owner, resolved, ids);
    const position = order === 'ingest' ? 't.seq' : `${SHOWN_DATE}, COALESCE(${SHOWN_AT}, 0), t.seq`;
    if (after) conditions.push(`(${position}) > (${after.map((_value, index) => `@after${index}`).join(', ')})`);
    if (until !== undefined) conditions.push('t.seq <= @until');
    const found = this.prepared(`
      SELECT t.id, s.provider, s.source_id, t.seq, t.first_seen_at, ${shownAmount('t')} AS amount, ${shownCurrency('t')} AS currency,
             t.amount AS own_amount, t.currency AS own_currency, t.adopted_amount, t.direction,
             ${SHOWN_DATE} AS date, ${SHOWN_AT} AS occurred_at, t.date AS own_date, t.occurred_at AS own_at,
             t.purchase_date IS NOT NULL AS has_purchase, t.origin = 'line' AND t.direct_account IS NOT NULL AS assigned,
             ${EVIDENCE_CHANGED} AS evidence_changed, t.account_identifier, t.merchant_code, t.state, t.reversal, t.refunded,
             ${SHOWN_BASE} AS base_amount, ${SHOWN_RATE} AS fx_rate, t.base_amount AS own_base, t.fx_rate AS own_rate, t.settled_amount,
             CASE WHEN t.corrected_amount IS NULL THEN t.base_amount ELSE t.corrected_base END AS under_base,
             CASE WHEN t.corrected_amount IS NULL THEN t.fx_rate ELSE t.corrected_rate END AS under_rate,
             t.corrected_amount IS NOT NULL OR t.corrected_date IS NOT NULL AS is_corrected,
             t.balance_mismatch, t.duplicate_of, t.comment, t.origin, t.revision, t.hidden,
             ${NEEDS_REVIEW} AS needs_review, ${COUNTS_IN_TOTALS} AS counts_in_totals, ${REFUND_PAIR} AS refund_pair,
             COALESCE(p.id, a.id) AS account_id, COALESCE(p.name, a.name) AS account_name,
             CASE WHEN p.id IS NOT NULL THEN a.id END AS card_id, a.name AS own_name, h.name AS merchant, g.name AS category,
             ${POSSIBLE_DUPLICATES} AS possible_duplicates, ${TAG_NAMES} AS tags,
             ${text ? '(SELECT m.text FROM ledger_messages m WHERE m.transaction_id = t.id)' : 'NULL'} AS text
      FROM ledger_transactions t
      JOIN ledger_sources s ON s.id = t.source
      ${ACCOUNT_JOIN}
      ${CATEGORY_JOIN}
      ${MERCHANT_JOIN}
      WHERE ${conditions.join(' AND ')}
      ORDER BY ${position}
      LIMIT @limit
    `).all({
      ...params,
      ...Object.fromEntries((after ?? []).map((value, index) => [`after${index}`, value])),
      ...(until === undefined ? {} : { until }),
      limit: limit + 1,
    }) as Array<Omit<
      LedgerTransaction,
      'needs_review' | 'counts_in_totals' | 'reversal' | 'refunded' | 'possible_duplicates' | 'balance_mismatch' | 'account' | 'card' | 'changes'
      | 'suggested_categories' | 'tags' | 'correction' | 'hidden' | 'adjustments' | 'statement_links' | 'evidence_changed' | 'overrides'
      | 'refund_pair' | 'settlement' | 'corrected' | 'investigation'
    > & LaidOver & SettledColumns & OwnColumns & { refund_pair: string | null;
      seq: number; needs_review: number; counts_in_totals: number; reversal: number; refunded: number; possible_duplicates: string; tags: string; balance_mismatch: number; hidden: number;
      account_id: string | null; account_name: string; card_id: string | null; own_name: string;
    }>;
    const page = found.slice(0, limit);
    const end = page[page.length - 1];
    let last: ListPosition | null = null;
    if (found.length > limit) last = order === 'ingest' ? [end.seq] : [end.date, end.occurred_at ?? 0, end.seq];
    const rules = page.some(({ state }) => state === 'suggested') ? this.merchantRules(owner) : undefined;
    const log = changes ? this.changesOf(page.map((row) => row.id)) : undefined;
    // A correction is between what the messages say, so the shown day does not take part.
    const corrections = this.pendingCorrections(owner, page.map((row) => ({
      ...row, amount: row.own_amount, currency: row.own_currency,
      date: row.own_date, occurred_at: row.own_at, base_amount: row.own_base, fx_rate: row.own_rate,
    })));
    const linked = this.statementLinksOf(page.map((row) => row.id));
    const investigated = investigationsOf((sql) => this.prepared(sql), owner, page.map((row) => row.id));
    const deferred = deferralsOf((sql) => this.prepared(sql), owner, page.map((row) => row.id));
    const adjusted = adjustments ? this.adjustmentsOf(page.map((row) => row.id)) : undefined;
    return {
      rows: page.map(({
        seq: _seq, account_id: accountId, account_name: accountName, card_id: cardId, own_name: ownName,
        own_date: ownDate, own_at: ownAt, has_purchase: hasPurchase, assigned,
        own_base: ownBase, own_rate: ownRate, settled_amount: settled,
        own_amount: ownAmount, own_currency: ownCurrency, adopted_amount: adopted,
        under_base: underBase, under_rate: underRate, is_corrected: isCorrected, ...row
      }) => ({
        ...row,
        settlement: settlementOf({
          settled_amount: settled, under_base: underBase, under_rate: underRate,
          own_amount: ownAmount, own_currency: ownCurrency, adopted_amount: adopted,
        }),
        corrected: correctedOf({
          is_corrected: isCorrected, own_amount: ownAmount, own_currency: ownCurrency, own_date: ownDate, own_at: ownAt,
          own_base: ownBase, own_rate: ownRate,
        }),
        statement_links: linked.get(row.id) ?? [],
        investigation: investigated.get(row.id) ?? null,
        deferrals: deferred.get(row.id) ?? [],
        evidence_changed: row.evidence_changed === 1,
        overrides: overridesOf({ own_date: ownDate, own_at: ownAt, has_purchase: hasPurchase, assigned }),
        account: accountId === null ? null : { id: accountId, name: accountName },
        card: cardId === null ? null : { id: cardId, name: ownName },
        suggested_categories: row.state === 'suggested' ? rules!.classify(row.merchant_code).suggested.map(({ name }) => name) : [],
        needs_review: row.needs_review === 1,
        counts_in_totals: row.counts_in_totals === 1,
        reversal: row.reversal === 1,
        refunded: row.refunded === 1,
        balance_mismatch: row.balance_mismatch === 1,
        possible_duplicates: JSON.parse(row.possible_duplicates) as string[],
        refund_pair: refundPairOf(row.refund_pair),
        tags: JSON.parse(row.tags) as string[],
        correction: corrections.get(row.id) ?? null,
        changes: log?.get(row.id) ?? [],
        hidden: row.hidden === 1,
        adjustments: adjusted?.get(row.id) ?? [],
      })),
      last,
      range: end ? { first: page[0].seq, last: end.seq } : null,
    };
  }

  /**
   * The unvalued transactions among all that a query matches, whatever its
   * page, by currency.
   */
  unvalued(owner: string, { resolved, ids }: Pick<TransactionQuery, 'resolved' | 'ids'>): UnvaluedTotal[] {
    const { conditions, params } = this.matching(owner, resolved, ids);
    const rows = this.prepared(`
      SELECT ${shownCurrency('t')} AS currency, COUNT(*) AS count,
             CAST(SUM(CASE t.direction WHEN 'in' THEN ${shownAmount('t')} ELSE 0 END) AS TEXT) AS incoming,
             CAST(SUM(CASE t.direction WHEN 'out' THEN ${shownAmount('t')} ELSE 0 END) AS TEXT) AS outgoing
      FROM ledger_transactions t
      JOIN ledger_sources s ON s.id = t.source
      ${ACCOUNT_JOIN}
      WHERE ${[...conditions, `${SHOWN_BASE} IS NULL`].join(' AND ')}
      GROUP BY ${shownCurrency('t')}
      ORDER BY ${shownCurrency('t')}
    `).all(params) as Array<{ currency: string; count: number; incoming: string; outgoing: string }>;
    return rows.map(({ currency, count, incoming, outgoing }) => (
      { currency, count, in: BigInt(incoming), out: BigInt(outgoing) }
    ));
  }

  /**
   * The one calculation of figures: income, outcome and count of all that a
   * query matches, whatever its page. Transactions that count in totals come per
   * set of values of each breakdown (one value, several tags, or none), so each is
   * in one row; the others come per reason. A breakdown by tag of a query that
   * names tags knows only these, and a time bucket comes as the days in it.
   */
  figures(
    owner: string, { resolved, ids }: Pick<TransactionQuery, 'resolved' | 'ids'>, [outer, inner]: readonly Breakdown[],
  ): FigureRow[] {
    const { conditions, params } = this.matching(owner, resolved, ids);
    const rows = this.prepared(`
      SELECT found.left_out,
             CASE WHEN found.left_out IS NULL THEN found.outer_values ELSE '[]' END AS outer_values,
             CASE WHEN found.left_out IS NULL THEN found.inner_values ELSE '[]' END AS inner_values,
             COUNT(*) AS count,
             CAST(SUM(CASE found.direction WHEN 'in' THEN found.base_amount ELSE 0 END) AS TEXT) AS income,
             CAST(SUM(CASE found.direction WHEN 'out' THEN found.base_amount ELSE 0 END) AS TEXT) AS outcome
      FROM (
        SELECT ${LEFT_OUT_REASON} AS left_out, ${breakdownValues(outer, resolved)} AS outer_values,
               ${breakdownValues(inner, resolved)} AS inner_values, t.direction, COALESCE(${SHOWN_BASE}, 0) AS base_amount
        FROM ledger_transactions t
        JOIN ledger_sources s ON s.id = t.source
        ${ACCOUNT_JOIN}
        ${CATEGORY_JOIN}
        ${MERCHANT_JOIN}
        WHERE ${conditions.join(' AND ')}
      ) found
      GROUP BY 1, 2, 3
    `).all({ ...params, timezone: resolved.timezone }) as Array<
      Pick<FigureRow, 'left_out' | 'count'> & { outer_values: string; inner_values: string; income: string; outcome: string }
    >;
    const values = (text: string): GroupValue[] => (JSON.parse(text) as Array<[string, string | null]>).map(([id, name]) => ({ id, name }));
    return rows.map(({ outer_values: outerValues, inner_values: innerValues, left_out, count, income, outcome }) => ({
      left_out,
      values: values(outerValues),
      within: values(innerValues),
      count,
      income: BigInt(income),
      outcome: BigInt(outcome),
    }));
  }

  /** The day of the first transaction that a query matches and that counts in totals, `null` without one. */
  firstDay(owner: string, { resolved, ids }: Pick<TransactionQuery, 'resolved' | 'ids'>): string | null {
    const { conditions, params } = this.matching(owner, resolved, ids);
    const { day, instant } = this.prepared(`
      SELECT MIN(CASE WHEN (${SHOWN_AT}) IS NULL THEN ${SHOWN_DATE} END) AS day, MIN(${SHOWN_AT}) AS instant
      FROM ledger_transactions t
      JOIN ledger_sources s ON s.id = t.source
      ${ACCOUNT_JOIN}
      WHERE ${[...conditions, COUNTS_IN_TOTALS].join(' AND ')}
    `).get(params) as { day: string | null; instant: number | null };
    if (instant === null) return day;
    const instantDay = dayFinder()(resolved.timezone, instant);
    return day !== null && day < instantDay ? day : instantDay;
  }

  /** The ids of every transaction that a filter matches, whatever the pages of its list. */
  private matchingIds(owner: string, resolved: ResolvedFilter): string[] {
    const { conditions, params } = this.matching(owner, resolved, undefined);
    return this.prepared(`
      SELECT t.id
      FROM ledger_transactions t
      JOIN ledger_sources s ON s.id = t.source
      ${ACCOUNT_JOIN}
      WHERE ${conditions.join(' AND ')}
    `).pluck().all(params) as string[];
  }

  /** The conditions and parameters of the owner's transactions that a filter and ids match. */
  private matching(owner: string, resolved: ResolvedFilter, ids: readonly string[] | undefined): {
    conditions: string[];
    params: Record<string, unknown>;
  } {
    const { where, params } = filterConditions(
      resolved.filter, resolved.categories, resolved.merchants, resolved.tags, resolved.period, resolved.window, resolved.timezone,
      ids !== undefined,
    );
    const conditions = ['t.owner = @owner', where];
    if (ids) conditions.push('t.id IN (SELECT value FROM json_each(@ids))');
    return { conditions, params: { ...params, ...(ids ? { ids: JSON.stringify(ids) } : {}), owner } };
  }

  /** The pending proposals of listed transactions, with both sets of facts. */
  private pendingCorrections(
    owner: string, rows: ReadonlyArray<TransactionFacts & Valuation & { id: string }>,
  ): Map<string, ProposedCorrection> {
    const found = this.prepared(`
      SELECT transaction_id, id, proposed_at, ${STATED_FACTS} FROM ledger_corrections k
      WHERE k.transaction_id IN (SELECT value FROM json_each(?)) AND k.decision = 'pending'
    `).all(JSON.stringify(rows.map(({ id }) => id))) as Array<StatedFacts & { transaction_id: string; id: string; proposed_at: number }>;
    if (found.length === 0) return new Map();
    const base = this.requireSettings(owner).base_currency;
    const byId = new Map(rows.map((row) => [row.id, row]));
    return new Map(found.map(({ transaction_id: transaction, id, proposed_at: at, ...facts }) => {
      const { amount, currency, direction, date, occurred_at, account_identifier, merchant_code, base_amount, fx_rate } = byId.get(transaction)!;
      return [transaction, {
        id, at,
        old_values: { amount, currency, direction, date, occurred_at, account_identifier, merchant_code, base_amount, fx_rate },
        new_values: this.valuedFacts(owner, facts, base),
      }];
    }));
  }

  /** Stated facts with the base amount they have at the rates stored now. */
  private valuedFacts(owner: string, { stated_base_amount: stated, ...facts }: StatedFacts, base: string): TransactionFacts & Valuation {
    return { ...facts, ...valueOf(facts, { amount: stated, currency: base, balance: null }, base, this.storedRate(owner, facts.date, facts.currency, base)) };
  }

  private changesOf(ids: readonly string[]): Map<string, TransactionChange[]> {
    const rows = this.prepared(`
      SELECT transaction_id, kind, at, old_values, new_values
      FROM ledger_changes
      WHERE transaction_id IN (SELECT value FROM json_each(?))
      ORDER BY id
    `).all(JSON.stringify(ids)) as Array<{
      transaction_id: string; kind: string; at: number; old_values: string | null; new_values: string | null;
    }>;
    const values = (text: string | null): LoggedValues | null => text === null ? null : JSON.parse(text) as LoggedValues;
    const log = new Map<string, TransactionChange[]>(ids.map((id) => [id, []]));
    for (const { transaction_id: id, kind, at, old_values: before, new_values: after } of rows) {
      log.get(id)!.push({ kind, at, old_values: values(before), new_values: values(after) });
    }
    return log;
  }

  /** The active links of listed transactions. */
  private statementLinksOf(ids: readonly string[]): Map<string, StatementLinkRecord[]> {
    const rows = this.prepared(`
      SELECT m.transaction_id, m.link_id, m.revision, v.statement AS statement_id, v.statement_date, m.entry AS entry_id,
             m.updated_at AS linked_at
      FROM ledger_statement_matches m
      JOIN ledger_statement_entries n ON n.id = m.entry
      JOIN ledger_statement_versions v ON v.id = n.version
      WHERE m.transaction_id IN (SELECT value FROM json_each(?)) AND m.state = 'active' AND m.link_id IS NOT NULL
    `).all(JSON.stringify(ids)) as Array<StatementLinkRecord & { transaction_id: string }>;
    return new Map(rows.map(({ transaction_id: id, ...link }) => [id, [link]]));
  }

  private adjustmentsOf(ids: readonly string[]): Map<string, AdjustmentRecord[]> {
    const rows = this.prepared(`
      SELECT transaction_id, operation, actor, reason, evidence, at, revision, old_values, new_values, order_basis
      FROM ledger_adjustments
      WHERE transaction_id IN (SELECT value FROM json_each(?))
      ORDER BY id
    `).all(JSON.stringify(ids)) as Array<
      Omit<AdjustmentRecord, 'old_values' | 'new_values' | 'order_basis'> &
      { transaction_id: string; old_values: string; new_values: string; order_basis: string | null }
    >;
    const history = new Map<string, AdjustmentRecord[]>(ids.map((id) => [id, []]));
    for (const { transaction_id: id, old_values: before, new_values: after, order_basis: basis, ...entry } of rows) {
      history.get(id)!.push({
        ...entry, ...(basis === null ? {} : { order_basis: basis }),
        old_values: JSON.parse(before) as AdjustmentRecord['old_values'], new_values: JSON.parse(after) as AdjustmentRecord['new_values'],
      });
    }
    return history;
  }

  /** The number of the owner's last stored transaction, 0 before the first. */
  lastSeq(owner: string): number {
    return this.prepared('SELECT COALESCE(MAX(seq), 0) FROM ledger_transactions WHERE owner = ?')
      .pluck().get(owner) as number;
  }

  /**
   * The pairs to ask a rate for: those just read and those of the unvalued
   * transactions of these sources, without the ones that have a rate or were
   * asked for lately. Never asked first, then asked longest ago, then newest day.
   */
  ratesToAsk(owner: string, sources: readonly SourceRef[], read: readonly RateKey[]): RateKey[] {
    const base = this.requireSettings(owner).base_currency;
    // Two searches, so that each reads its index: the messages without a value, and the corrected amounts without one.
    const unvalued = [
      this.prepared('SELECT date, currency FROM ledger_transactions WHERE owner = ? AND source = ? AND base_amount IS NULL'),
      this.prepared(`SELECT corrected_value_date AS date, corrected_currency AS currency FROM ledger_transactions
        WHERE owner = ? AND source = ? AND corrected_amount IS NOT NULL AND corrected_base IS NULL`),
    ];
    const keys = [
      ...read,
      ...sources.flatMap((source) => {
        const number = this.sourceNumber(owner, source);
        return unvalued.flatMap((search) => search.all(owner, number) as RateKey[]);
      }),
    ];
    const find = this.prepared(
      'SELECT rate, asked_at FROM ledger_fx_rates WHERE owner = ? AND date = ? AND from_currency = ? AND to_currency = ?',
    );
    const now = this.now();
    const due = new Map<string, RateKey & { asked: number }>();
    for (const { date, currency } of keys) {
      if (currency === base || !/^[A-Z]{3}$/.test(currency)) continue;
      const row = find.get(owner, date, currency, base) as { rate: number | null; asked_at: number } | undefined;
      // A time in the future is a clock that was set back, not a recent try.
      if (row && (row.rate !== null || (row.asked_at <= now && now - row.asked_at < RATE_RETRY_MS))) continue;
      due.set(`${date} ${currency}`, { date, currency, asked: row?.asked_at ?? -1 });
    }
    return [...due.values()]
      .sort((a, b) => a.asked - b.asked || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .map(({ date, currency }) => ({ date, currency }));
  }

  /**
   * Writes everything one refresh found, in one transaction: the catch-up
   * times, the template revisions the outcomes were read with, the rates asked
   * for, the late values of the refreshed sources and then the outcomes. An
   * outcome whose message is by now recorded elsewhere is dropped. Returns how
   * many transactions the messages in `found` have added.
   */
  publishRefresh(
    owner: string,
    caughtUp: ReadonlyArray<{ source: SourceRef; at: number }>,
    outcomes: readonly IngestOutcome[],
    errors: ReadonlyArray<{ source: SourceRef; error: SourceError | null }> = [],
    rates: readonly RateAnswer[] = [],
    sources: readonly SourceRef[] = [],
    found?: FoundMessages,
    revisions: ReadonlyArray<{ source: SourceRef; revision: string }> = [],
    unread: ReadonlyArray<{ source: SourceRef; since: number | null }> = [],
  ): number {
    const publish = this.database.transaction((): number => {
      const now = this.now();
      const setCaughtUp = this.prepared(`
        UPDATE ledger_sources SET last_caught_up_at = @at
        WHERE id = @id AND (last_caught_up_at IS NULL OR last_caught_up_at < @at OR last_caught_up_at > @now)
      `);
      for (const { source, at } of caughtUp) {
        setCaughtUp.run({ id: this.sourceNumber(owner, source), at, now });
      }
      const setError = this.prepared('UPDATE ledger_sources SET last_error = @error WHERE id = @id');
      for (const { source, error } of errors) {
        setError.run({
          id: this.sourceNumber(owner, source),
          error: error && JSON.stringify({ ...fetchError(error), at: now }),
        });
      }
      for (const { source, revision } of revisions) this.applyRevision(this.sourceNumber(owner, source), revision);
      this.setUnread(owner, unread);
      const base = this.requireSettings(owner).base_currency;
      this.storeRates(owner, base, rates, now);
      // The bookkeeping above and the rates are written by every refresh, so only what follows counts as a change.
      let changed = this.changed(() => this.valueAllLate(owner, sources, base, now));
      const rules = this.merchantRules(owner);
      for (const outcome of outcomes) {
        const wrote = this.changed(() => this.writeOutcome(owner, outcome, base, rules, now));
        // A message that fails to be read is tried and written again by every refresh.
        changed ||= wrote && outcome.result !== 'failed';
      }
      const added = found ? this.markFound(owner, found) : 0;
      this.reviewClosed(owner, changed);
      return added;
    });
    return publish.immediate();
  }

  private valueAllLate(owner: string, sources: readonly SourceRef[], base: string, now: number): void {
    for (const source of sources) {
      const number = this.sourceNumber(owner, source);
      this.valueLate(owner, number, base, now);
      this.valueCorrectedLate(owner, number, base, now);
    }
  }

  /** Keeps what a re-request found; an earlier find of a message stays. Returns the transactions added. */
  private markFound(owner: string, { source, ids, afterSeq }: FoundMessages): number {
    const params = { source: this.sourceNumber(owner, source), ids: JSON.stringify(ids), afterSeq };
    this.prepared(`
      INSERT OR IGNORE INTO ledger_found_messages (owner, source, message_id, after_seq)
      SELECT @owner, @source, value, @afterSeq FROM json_each(@ids)
    `).run({ ...params, owner });
    return this.prepared(`
      SELECT COUNT(*) FROM ledger_messages m
      JOIN ledger_transactions t ON t.id = m.transaction_id
      WHERE m.source = @source AND m.message_id IN (SELECT value FROM json_each(@ids)) AND t.seq > @afterSeq
    `).pluck().get(params) as number;
  }

  private setUnread(owner: string, unread: ReadonlyArray<{ source: SourceRef; since: number | null }>): void {
    const set = this.prepared('UPDATE ledger_sources SET unread_since = @since WHERE id = @id');
    for (const { source, since } of unread) set.run({ id: this.sourceNumber(owner, source), since });
  }

  /** With another revision every message is due; the outcomes written next take theirs off again. */
  private applyRevision(sourceNumber: number, revision: string): void {
    const { changes } = this
      .prepared('UPDATE ledger_sources SET template_revision = @revision WHERE id = @id AND template_revision IS NOT @revision')
      .run({ id: sourceNumber, revision });
    if (changes > 0) this.prepared('UPDATE ledger_messages SET reread_due = 1 WHERE source = ?').run(sourceNumber);
  }

  private storeRates(owner: string, base: string, rates: readonly RateAnswer[], now: number): void {
    const store = this.prepared(`
      INSERT INTO ledger_fx_rates (owner, date, from_currency, to_currency, rate, asked_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET rate = excluded.rate, asked_at = excluded.asked_at
      WHERE ledger_fx_rates.rate IS NULL
    `);
    for (const { date, currency, rate } of rates) store.run(owner, date, currency, base, rate, now);
  }

  private storedRate(owner: string, date: string, currency: string, base: string): number | null {
    return (this.prepared(
      'SELECT rate FROM ledger_fx_rates WHERE owner = ? AND date = ? AND from_currency = ? AND to_currency = ?',
    ).pluck().get(owner, date, currency, base) as number | null | undefined) ?? null;
  }

  /** Values the unvalued transactions of a source that have a rate by now, whatever their state. */
  private valueLate(owner: string, sourceNumber: number, base: string, now: number): void {
    const rows = this.prepared(`
      SELECT id, amount, currency, direction, date, occurred_at, account_identifier, merchant_code, state,
             reversal, base_amount, fx_rate
      FROM ledger_transactions WHERE owner = ? AND source = ? AND base_amount IS NULL ORDER BY seq
    `).all(owner, sourceNumber) as Array<ValuesRow & { id: string }>;
    for (const { id, ...before } of rows.map(fromValuesRow)) {
      const value = valueOf(before, null, base, this.storedRate(owner, before.date, before.currency, base));
      if (value.base_amount === null) continue;
      this
        .prepared('UPDATE ledger_transactions SET base_amount = @base_amount, fx_rate = @fx_rate, revision = revision + 1 WHERE id = @id')
        .run({ ...value, id });
      this.logChange(owner, id, 'valued', now, before, { ...before, ...value });
    }
  }

  /**
   * Values the corrected amounts of a source that have a rate by now. The log entry has the corrected amount and
   * currency and the shown day, so that it says which value arrived.
   */
  private valueCorrectedLate(owner: string, sourceNumber: number, base: string, now: number): void {
    const rows = this.prepared(`
      SELECT id, corrected_amount AS amount, corrected_currency AS currency, direction, ${SHOWN_DATE} AS date,
             ${SHOWN_AT} AS occurred_at, account_identifier, merchant_code, state, reversal, corrected_base AS base_amount,
             corrected_rate AS fx_rate, corrected_value_date AS value_date
      FROM ledger_transactions t
      WHERE owner = ? AND source = ? AND corrected_amount IS NOT NULL AND corrected_base IS NULL ORDER BY seq
    `).all(owner, sourceNumber) as Array<ValuesRow & { id: string; value_date: string }>;
    for (const row of rows) {
      const { id, value_date: day, ...before } = fromValuesRow(row);
      const value = valueOf(before, null, base, this.storedRate(owner, day, before.currency, base));
      if (value.base_amount === null) continue;
      this.prepared(`UPDATE ledger_transactions SET corrected_base = @base_amount, corrected_rate = @fx_rate,
        revision = revision + 1 WHERE id = @id`).run({ ...value, id });
      this.logChange(owner, id, 'valued', now, before, { ...before, ...value });
    }
  }

  private writeOutcome(owner: string, outcome: IngestOutcome, base: string, rules: MerchantRules, now: number): void {
    const { source, message, record, possibleDuplicates, result } = outcome;
    const sourceNumber = this.sourceNumber(owner, source);
    const taken = this
      .prepared('SELECT id FROM ledger_messages WHERE source = ? AND message_id = ?')
      .pluck()
      .get(sourceNumber, message.id) as number | undefined;
    if (taken !== undefined && taken !== record) return;

    const values = { id: message.id, createdAtMs: message.createdAtMs, text: message.text, imported: message.imported ? 1 : 0 };
    let recordId = record;
    if (recordId === null) {
      recordId = Number(this.prepared(`
        INSERT INTO ledger_messages (owner, source, message_id, created_at_ms, text, imported, first_seen_at)
        VALUES (@owner, @source, @id, @createdAtMs, @text, @imported, @now)
      `).run({ ...values, owner, source: sourceNumber, now }).lastInsertRowid);
    } else {
      this.prepared(`
        UPDATE ledger_messages
           SET message_id = @id, created_at_ms = @createdAtMs, text = @text, imported = @imported
         WHERE id = @recordId
      `).run({ ...values, recordId });
    }
    if (possibleDuplicates.length > 0) this.groupDuplicates([...possibleDuplicates, recordId]);

    const known = this
      .prepared('SELECT transaction_id, unreadable FROM ledger_messages WHERE id = ?')
      .get(recordId) as { transaction_id: string | null; unreadable: number };
    let transactionId = known.transaction_id;
    let unreadable = known.unreadable;
    const reread = transactionId !== null;
    if (result !== 'failed') {
      if (transactionId === null) {
        if (result !== null) transactionId = this.insertTransaction(owner, sourceNumber, result, recordId, base, rules, now);
      } else if (result !== null) {
        this.applyReread(owner, transactionId, result, base, rules, now);
        unreadable = 0;
      } else {
        this.applyReread(owner, transactionId, null, base, rules, now);
        if (unreadable === 0) this.logChange(owner, transactionId, 'unreadable', now, null, null);
        unreadable = 1;
      }
    }
    // The schema allows no read_failed_at on a message that has a transaction.
    const failedAt = result === 'failed' ? now : null;
    this.prepared(`
      UPDATE ledger_messages
         SET transaction_id = ?, read_failed_at = ?, reread_failed_at = ?, unreadable = ?, reread_due = 0
       WHERE id = ?
    `).run(transactionId, reread ? null : failedAt, reread ? failedAt : null, unreadable, recordId);
  }

  /** Puts records into one possible-duplicate group, together with every group they are in already. */
  private groupDuplicates(records: readonly number[]): void {
    const params = { records: JSON.stringify(records) };
    const group = this.prepared(`
      SELECT MIN(COALESCE(duplicate_group, id)) FROM ledger_messages
      WHERE id IN (SELECT value FROM json_each(@records))
    `).pluck().get(params) as number;
    this.prepared(`
      UPDATE ledger_messages SET duplicate_group = @group
      WHERE id IN (SELECT value FROM json_each(@records))
         OR duplicate_group IN (
           SELECT duplicate_group FROM ledger_messages WHERE id IN (SELECT value FROM json_each(@records)))
    `).run({ ...params, group });
  }

  /**
   * Applies a new read of a message to its transaction; `null` when no template
   * reads it. Facts and the base amount are replaced only by others; the
   * classification follows the merchant code and the hint of the template. On a
   * checked transaction nothing is replaced: other facts become a proposal.
   */
  private applyReread(owner: string, id: string, read: MessageRead | null, base: string, rules: MerchantRules, now: number): void {
    const before = this.loggedValues(id);
    if (before.state === 'checked') return this.applyCorrection(owner, id, before, read, base, now);
    if (read === null) return;
    // What the message says about the account is no fact of the transaction: it is kept without a log entry.
    this
      .prepared('UPDATE ledger_transactions SET balance = ?, balance_currency = ? WHERE id = ?')
      .run(read.account.balance, read.account.currency, id);
    const after = this.rereadValues(owner, before, read, base, rules);
    if (after === null) return;
    this.replaceFacts(id, after);
    this.applyClassification(id, rules.classify(after.merchant_code), now, read.reversal);
    this.logChange(owner, id, 'revised', now, before, after);
  }

  /** What the change log holds of a transaction as it is now. */
  private loggedValues(id: string): LoggedValues {
    return fromValuesRow(this.prepared(`
      SELECT amount, currency, direction, date, occurred_at, account_identifier, merchant_code, state,
             reversal, base_amount, fx_rate
      FROM ledger_transactions WHERE id = ?
    `).get(id) as ValuesRow);
  }

  /** Stores other facts with their base amount and rate; the classification stays. */
  private replaceFacts(id: string, after: LoggedValues): void {
    this.prepared(`
      UPDATE ledger_transactions
         SET amount = @amount, currency = @currency, direction = @direction, date = @date, occurred_at = @occurred_at,
             account_identifier = @account_identifier, merchant_code = @merchant_code,
             base_amount = @base_amount, fx_rate = @fx_rate, revision = revision + 1
       WHERE id = @id
    `).run({ ...after, id });
  }

  /** Ends the pending proposal of a checked transaction, or makes a new one, as its latest read says. */
  private applyCorrection(owner: string, id: string, before: LoggedValues, read: MessageRead | null, base: string, now: number): void {
    const history = toHistories(this.prepared(`
      SELECT k.transaction_id, k.id, k.decision, ${STATED_FACTS} FROM ledger_corrections k
      WHERE k.transaction_id = ? AND ${IN_FORCE} ORDER BY k.seq
    `).all(id) as CorrectionRow[]).get(id) ?? NO_CORRECTIONS;
    const { ended, proposed } = this.correctionOf(owner, before, read, base, history);
    if (ended) {
      this.prepared('UPDATE ledger_corrections SET decision = ?, decided_at = ? WHERE id = ?').run(ended, now, history.pending!.id);
    }
    if (!proposed) return;
    this.prepared(`
      INSERT INTO ledger_corrections
        (id, owner, transaction_id, proposed_at, amount, currency, direction, date, occurred_at, account_identifier, merchant_code,
         stated_base_amount)
      VALUES
        (@id, @owner, @transaction, @now, @amount, @currency, @direction, @date, @occurred_at, @account_identifier, @merchant_code,
         @stated_base_amount)
    `).run({ ...proposed.facts, id: randomUUID(), owner, transaction: id, now });
    this.logChange(owner, id, 'correction_proposed', now, before, proposed.values);
  }

  /** The base amount of what a message says, at the stored rate of its day. */
  private value(owner: string, { facts, account }: MessageRead, base: string): Valuation {
    return valueOf(facts, account, base, this.storedRate(owner, facts.date, facts.currency, base));
  }

  private logChange(
    owner: string, id: string, kind: string, now: number, before: LoggedValues | null, after: LoggedValues | null,
  ): void {
    const text = (values: LoggedValues | null): string | null => values && JSON.stringify(values);
    this.prepared(`
      INSERT INTO ledger_changes (owner, transaction_id, kind, at, old_values, new_values)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(owner, id, kind, now, text(before), text(after));
  }

  private insertTransaction(
    owner: string, sourceNumber: number, read: MessageRead, recordId: number, base: string, rules: MerchantRules, now: number,
  ): string {
    const balanceMismatch = this.crossCheck(sourceNumber, read, recordId, this.value(owner, read, base), base);
    return this.storeTransaction(
      owner, sourceNumber, read, { origin: 'line', directAccount: null, balanceMismatch }, base, rules, now,
    );
  }

  private storeTransaction(
    owner: string, sourceNumber: number, read: MessageRead, extra: RowExtra, base: string, rules: MerchantRules, now: number,
  ): string {
    const id = randomUUID();
    const values = { ...this.newValues(owner, read, base, rules), ...extra.value };
    const { merchant, category } = rules.classify(values.merchant_code);
    this.prepared(`
      INSERT INTO ledger_transactions
        (id, owner, source, seq, first_seen_at, amount, currency, direction, date, occurred_at,
         account_identifier, merchant_code, state, merchant_id, category_id, reversal, base_amount, fx_rate, balance, balance_currency,
         balance_mismatch, origin, direct_account)
      VALUES
        (@id, @owner, @source,
         (SELECT COALESCE(MAX(seq), 0) + 1 FROM ledger_transactions WHERE owner = @owner),
         @now, @amount, @currency, @direction, @date, @occurred_at, @account_identifier, @merchant_code, @state,
         @merchant_id, @category_id, @reversal, @base_amount, @fx_rate, @balance, @balance_currency, @balance_mismatch, @origin, @direct_account)
    `).run({
      ...values, id, owner, source: sourceNumber, now,
      merchant_id: merchant?.id ?? null,
      category_id: category?.id ?? null,
      reversal: read.reversal ? 1 : 0,
      balance: read.account.balance,
      balance_currency: read.account.currency,
      balance_mismatch: extra.balanceMismatch ? 1 : 0,
      origin: extra.origin,
      direct_account: extra.directAccount,
    });
    this.logChange(owner, id, 'new', now, null, values);
    this.traceClassification(id, 'auto', now);
    return id;
  }

  /**
   * Compares a converted amount with the step of the account's balance, before
   * the transaction is stored. A possible duplicate is not checked: its copy
   * states the same balance.
   */
  private crossCheck(
    sourceNumber: number, { facts, account }: MessageRead, recordId: number, value: Valuation, base: string,
  ): boolean {
    const identifier = facts.account_identifier;
    if (identifier === null || account.balance === null || value.fx_rate === null || !value.base_amount) return false;
    // Read from the record: the outcome of a retried read does not carry its duplicates.
    const record = this
      .prepared('SELECT created_at_ms AS at, duplicate_group FROM ledger_messages WHERE id = ?')
      .get(recordId) as { at: number; duplicate_group: number | null };
    if (record.duplicate_group !== null) return false;
    const earlier = this.prepared(`
      SELECT m.created_at_ms AS at, t.date, t.amount, t.currency, t.balance, t.balance_currency
      FROM ledger_transactions t
      JOIN ledger_messages m ON m.transaction_id = t.id
      WHERE t.source = ? AND t.account_identifier = ?
      ORDER BY m.created_at_ms DESC, t.seq DESC
      LIMIT ?
    `).all(sourceNumber, identifier, BALANCE_HISTORY) as AccountEntry[];
    const entry: AccountEntry = {
      at: record.at, date: facts.date, amount: facts.amount, currency: facts.currency,
      balance: account.balance, balance_currency: account.currency,
    };
    return balanceDisagrees(entry, value, earlier, base);
  }

  /**
   * Purges this owner's expired records, then replays a stored answer when the
   * key and request hash match. A key reused with other arguments is a
   * conflict; a key with no record proceeds to the write.
   */
  private replay<T>(owner: string, keys: WriteKeys, now: number): T | undefined {
    this
      .prepared('DELETE FROM ledger_idempotency WHERE owner = ? AND created_at < ?')
      .run(owner, now - IDEMPOTENCY_TTL_MS);
    if (keys.idempotencyKey === undefined) return undefined;
    if (keys.requestHash === undefined) {
      throw new Error('requestHash is required when an idempotency key is set');
    }
    const row = this.prepared(
      `SELECT request_hash, response FROM ledger_idempotency
        WHERE owner = ? AND tool = ? AND key = ?`,
    ).get(owner, keys.tool ?? MANAGE_ACCOUNTS_TOOL, keys.idempotencyKey) as
      | { request_hash: string; response: string }
      | undefined;
    if (!row) return undefined;
    if (row.request_hash !== keys.requestHash) {
      throw new LedgerError('conflict', 'This idempotency key was used with other arguments.', {
        details: { reason: 'idempotency_key_reused' },
      });
    }
    return JSON.parse(row.response) as T;
  }

  /** Records a successful write's answer. Refused writes are never recorded. */
  private record(owner: string, keys: WriteKeys, now: number, response: unknown): void {
    if (keys.idempotencyKey === undefined || keys.requestHash === undefined) return;
    this.prepared(
      `INSERT INTO ledger_idempotency (owner, tool, key, request_hash, response, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(owner, keys.tool ?? MANAGE_ACCOUNTS_TOOL, keys.idempotencyKey, keys.requestHash, JSON.stringify(response), now);
  }

  private findSettings(owner: string): LedgerSettings | undefined {
    return this
      .prepared(`SELECT ${SETTINGS_COLUMNS} FROM ledger_owners WHERE owner = ?`)
      .get(owner) as LedgerSettings | undefined;
  }

  private requireSettings(owner: string): LedgerSettings {
    const settings = this.findSettings(owner);
    if (!settings) {
      throw new LedgerError('setup_required', 'The ledger has no source yet.', { action: SETUP_ACTION });
    }
    return settings;
  }

  /** Refuses the owner's own standalone source where an argument has to name a LINE chat. */
  requireChat(owner: string, chatId: string, field: string): void {
    if (this.findSource(owner, 'standalone', chatId)) {
      throw invalidArgument(field, `${field} names an account without LINE, which has no messages`);
    }
  }

  private findSource<P extends SourceProvider>(
    owner: string, provider: P, sourceId: string,
  ): (LedgerSource & { provider: P }) | undefined {
    const row = this.prepared(`
      SELECT ${SOURCE_COLUMNS}
      FROM ledger_sources s
      JOIN ledger_owners o ON o.owner = s.owner
      WHERE s.owner = ? AND s.provider = ? AND s.source_id = ?
    `).get(owner, provider, sourceId) as SourceRow | undefined;
    return row ? toSource(row) as LedgerSource & { provider: P } : undefined;
  }

  private requireSource<P extends SourceProvider>(
    owner: string, provider: P, sourceId: string,
  ): LedgerSource & { provider: P } {
    const source = this.findSource(owner, provider, sourceId);
    if (!source) {
      throw new LedgerError('not_found', 'No such source.', {
        details: { provider, source_id: sourceId },
      });
    }
    return source;
  }

  private checkExpectedRevision(expected: number | undefined, current: number): void {
    if (expected !== undefined && expected !== current) {
      throw new LedgerError('conflict', 'expected_revision does not match the current revision.', {
        details: { current_revision: current },
      });
    }
  }
}
