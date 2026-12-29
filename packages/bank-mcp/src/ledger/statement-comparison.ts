/**
 * Compares a saved statement with the transactions and messages of its source. It reads only: the pairing, why
 * nothing may act on an entry by itself, the arithmetic of the linked transactions and a token of all of it.
 */
import { createHash } from 'crypto';
import { dayAt, dayMs, instantAt, startOfDay } from './dates';
import { LedgerError } from './errors';
import { ACCOUNT_JOIN, EVIDENCE_CHANGED, LATE_ALERTS, SHOWN_AT, SHOWN_BASE, SHOWN_DATE, shownAmount, shownCurrency } from './filter-sql';
import type { LedgerSource } from './ledger-store';
import { significantWords } from './merchant-words';
import { isHold, statesAmount } from './message-evidence';
import { formatAmount, minorDigits } from './money';
import { canonicalJson } from './request-hash';
import { adoptionFit, settlementFit, showsOriginal } from './settlement-fit';
import {
  addDays, type Days, type EntryFacts, type EntryResult, matchStatement, type MatchResult, nearEnd, referenceResults, rejectionKey, type RowFacts, searchDays,
  type StatementResult,
} from './statement-match';
import { basisOf, type ClosedAs, type ClosureCode, type ClosureFacts, judge, resolvedBy, type Standing } from './statement-closure';
import { coverageText } from './statement-overlaps';
import { deferredTo, type DeferredTo, ownDeferrals } from './statement-deferrals';
import { amountChanged, openInvestigations, type OpenInvestigations } from './open-investigations';
import type { CurrentStatement, StatementEntryRecord, StatementHost } from './statement-store';
import { checkStatement, isPosted, type Statement, type StatementEntry } from './statements';
import { isDay } from './validation';

/** In the order of the answer. */
const CODES = [
  'draft', 'overlap', 'refresh_failed', 'not_caught_up', 'unread_messages', 'failed_read', 'deferred_read', 'near_cutoff',
  'evidence_changed', 'unparsed_message', 'card_unidentified', 'outside_period', 'correction_pending', 'original_in_base',
  'original_missing', 'original_unconfirmed', 'settlement_reversed',
] as const;
export type BlockCode = typeof CODES[number];
type Action = 'link' | 'add' | 'settle' | 'investigate';
/** The codes about one pair and its settlement, which no gap lists. */
const OF_ONE_PAIR: readonly BlockCode[] = [
  'correction_pending', 'original_in_base', 'original_missing', 'original_unconfirmed', 'settlement_reversed',
];

export interface ComparisonRow {
  id: string; date: string; occurred_at: number | null; amount: string; currency: string; direction: 'in' | 'out';
  base_amount: string | null; merchant_code: string | null; account_id: string | null; card_id: string | null;
  origin: RowFacts['origin']; revision: number; hidden: boolean; duplicate_of: string | null; evidence_changed: boolean;
  /** The added rows or alerts that may be the same payment. */
  possible_duplicates: string[];
  /** The whole text of its message, `null` without one. */
  raw_text: string | null;
  /** Its pending correction, which only the token reads. */
  correction_id: string | null;
}

export interface ComparisonMessage { message_id: string; sent_at: number; read: 'failed' | 'deferred' | 'unparsed'; raw_text: string }

export interface ComparisonItem {
  result: StatementResult;
  reasons: string[];
  entry: StatementEntryRecord | null;
  transactions: ComparisonRow[];
  transactions_total: number;
  /** The active link of the entry. */
  link: { link_id: string; revision: number } | null;
  settlement: { billed_amount: string; base_amount: string | null; difference: string | null } | null;
  messages: ComparisonMessage[];
  messages_total: number;
  automatic_action: { action: Action | null; allowed: boolean; blocked_by: BlockCode[] } | null;
  /** Whether no condition of the closure is about it. */
  resolved: boolean;
}

export interface Comparison {
  /** The answer without token, items and cursor. */
  head: Record<string, unknown>;
  token: string;
  items: ComparisonItem[];
  standing: Standing;
}

interface DbRow extends Omit<RowFacts, 'hidden' | 'hold' | 'correction' | 'merchant' | 'evidence_changed' | 'late' | 'corrected_amount' | 'decided'> {
  late: string; hidden: number; evidence_changed: number; corrected_amount: number; raw_text: string | null; identifier: string | null;
  correction_id: string | null; next_date: string; next_amount: number; next_currency: string; next_direction: 'in' | 'out';
  next_merchant_code: string | null; next_identifier: string | null; decided_amount: number | null; decided_currency: string | null;
}

interface Message extends ComparisonMessage { transaction_id: string | null; date: string }

/** An entry with what was printed, in minor units. */
interface Entry { record: StatementEntryRecord; printed: StatementEntry; facts: EntryFacts }

/** Everything a comparison reads. */
interface Read {
  current: CurrentStatement;
  source: LedgerSource;
  base: string;
  period: Days | null;
  window: Days | null;
  unreadSince: number | null;
  entries: Entry[];
  rows: Map<string, RowFacts>;
  open: OpenInvestigations;
  /** The payments that are asked for whatever their day and card. */
  kept: ReadonlySet<string>;
  /** The payments that this statement deferred, and those that other ones deferred to it. */
  deferred: ReadonlyMap<string, DeferredTo>;
  incoming: ReadonlySet<string>;
  texts: Map<string, string | null>;
  corrections: Map<string, string | null>;
  messages: Message[];
  /** The active link or the reference of an entry, by its id. */
  links: Map<string, NonNullable<ComparisonItem['link']>>;
  /** The transaction an informational entry refers to, by the entry. */
  referred: Map<string, string>;
  /** The entries whose link had a settlement that the owner took back. */
  reversed: Set<string>;
  /** Each row as it is answered, made once: many entries can name it. */
  answered: Map<string, ComparisonRow>;
}

const digitsOf = (currency: string): number => minorDigits(currency);
const money = (amount: number | null, currency: string): string | null =>
  (amount === null ? null : formatAmount(amount, digitsOf(currency)));
const completeDay = (day: string | null): string | null => (day !== null && isDay(day) ? day : null);

/** The billed amounts are in the currency of the statement, the original ones in their own. */
function factsOf(record: StatementEntryRecord, printed: StatementEntry, read: ReadContext): EntryFacts {
  const transaction_date = completeDay(printed.transaction_date);
  const abroad = printed.original_amount !== null && printed.original_currency !== null;
  return {
    entry_id: record.entry_id, section: record.section, card_id: record.card_id,
    transaction_date, transaction_time: printed.transaction_time, posting_date: completeDay(printed.posting_date),
    occurred_at: transaction_date !== null && printed.transaction_time !== null
      ? instantAt(read.timezone, transaction_date, printed.transaction_time) : null,
    description: printed.description, direction: printed.direction === 'debit' ? 'out' : 'in', billed: printed.billed_amount,
    amount: abroad ? printed.original_amount! : printed.billed_amount,
    currency: abroad ? printed.original_currency! : read.currency,
    original_printed: abroad,
    merchant: read.merchantOf(printed.description),
    informational: !isPosted(printed),
  };
}

/** What holds for a settlement of linked entries, whatever their transactions show. */
export interface SettlingBlocks {
  /** `refresh_failed`, `not_caught_up`. */
  source: BlockCode[];
  /** For each linked entry that was asked for: its codes, and whether a settlement fits. */
  entries: Map<string, { codes: BlockCode[]; fits: boolean }>;
}

export interface ReadContext { timezone: string; currency: string; merchantOf: (text: string | null) => number | null }

/** The entries with what was sent of them: both lists are in the order of saving. */
function entriesOf(current: Pick<CurrentStatement, 'statement' | 'entries'>, context: ReadContext): Entry[] {
  const taken = current.statement.sections.map(() => 0);
  return current.entries.map((record) => {
    const printed = current.statement.sections[record.section].entries[taken[record.section]++];
    return { record, printed, facts: factsOf(record, printed, context) };
  });
}

/** The entries of the current version of a statement as they are compared. */
export function entryFactsOf(current: Pick<CurrentStatement, 'statement' | 'entries'>, context: ReadContext): EntryFacts[] {
  return entriesOf(current, context).map(({ facts }) => facts);
}

function periodOf({ period_from, period_to }: Statement): Days | null {
  return period_from === null || period_to === null ? null : { from: period_from, to: period_to };
}

/** The days that are searched: those of every entry and the period. */
function windowOf(entries: readonly Entry[], period: Days | null): Days | null {
  const spans = [...entries.map(({ facts }) => searchDays(facts)), period].filter((days) => days !== null);
  if (spans.length === 0) return null;
  return {
    from: spans.map(({ from }) => from).sort()[0],
    to: spans.map(({ to }) => to).sort().at(-1)!,
  };
}

const ROWS = `
  SELECT t.id, t.seq, ${SHOWN_DATE} AS date, COALESCE(t.corrected_date, t.date) AS own_date, ${SHOWN_AT} AS occurred_at, ${shownAmount('t')} AS amount, ${shownCurrency('t')} AS currency,
    t.amount AS own_amount, t.currency AS own_currency, t.direction, ${SHOWN_BASE} AS base_amount, t.merchant_code, t.origin,
    t.revision, t.hidden, t.duplicate_of, t.account_identifier AS identifier, m.text AS raw_text,
    CASE WHEN a.id IS NULL THEN NULL ELSE COALESCE(a.parent, a.id) END AS account,
    CASE WHEN a.parent IS NULL THEN NULL ELSE a.id END AS card,
    (SELECT x.entry FROM ledger_statement_matches x WHERE x.transaction_id = t.id AND x.state = 'active') AS linked_entry,
    c.id AS correction_id, COALESCE(t.purchase_date, t.corrected_date, c.date) AS next_date,
    COALESCE(t.adopted_amount, t.corrected_amount, c.amount) AS next_amount,
    COALESCE(t.adopted_currency, t.corrected_currency, c.currency) AS next_currency, t.corrected_amount IS NOT NULL AS corrected_amount,
    c.direction AS next_direction, c.merchant_code AS next_merchant_code, c.account_identifier AS next_identifier,
    ${EVIDENCE_CHANGED} AS evidence_changed, ${LATE_ALERTS} AS late, d.amount AS decided_amount, d.currency AS decided_currency
  FROM ledger_transactions t
  LEFT JOIN ledger_decided_evidence d ON d.transaction_id = t.id
  LEFT JOIN ledger_messages m ON m.transaction_id = t.id
  LEFT JOIN ledger_corrections c ON c.transaction_id = t.id AND c.decision = 'pending'
  ${ACCOUNT_JOIN}
  WHERE t.owner = @owner AND t.source = @source AND (
    ${SHOWN_DATE} BETWEEN @from AND @to OR COALESCE(t.purchase_date, t.corrected_date, c.date) BETWEEN @from AND @to
    OR t.id IN (SELECT transaction_id FROM ledger_statement_matches WHERE owner = @owner AND entry IN (SELECT value FROM json_each(@entries)))
    OR t.id IN (SELECT value FROM json_each(@kept))
  )
  ORDER BY t.seq`;

function correctionOf(row: DbRow, merchantOf: ReadContext['merchantOf']): RowFacts['correction'] {
  if (row.correction_id === null) return null;
  return {
    id: row.correction_id, date: row.next_date, amount: row.next_amount, currency: row.next_currency,
    direction: row.next_direction, merchant_code: row.next_merchant_code, merchant: merchantOf(row.next_merchant_code),
    same_account: row.next_identifier === row.identifier,
  };
}

const rowFacts = (row: DbRow, merchantOf: ReadContext['merchantOf']): RowFacts => ({
  id: row.id, seq: row.seq, date: row.date, own_date: row.own_date, occurred_at: row.occurred_at, amount: row.amount, currency: row.currency,
  own_amount: row.own_amount, own_currency: row.own_currency, direction: row.direction, base_amount: row.base_amount, merchant_code: row.merchant_code, merchant: merchantOf(row.merchant_code),
  account: row.account, card: row.card, origin: row.origin, revision: row.revision, hidden: row.hidden === 1,
  duplicate_of: row.duplicate_of, hold: row.raw_text !== null && isHold(row.raw_text), corrected_amount: row.corrected_amount === 1, correction: correctionOf(row, merchantOf),
  linked_entry: row.linked_entry, evidence_changed: row.evidence_changed === 1, late: JSON.parse(row.late) as string[],
  decided: row.decided_amount === null ? null : { amount: row.decided_amount, currency: row.decided_currency! },
});

const MESSAGE = `
  SELECT message_id, transaction_id, created_at_ms AS sent_at, text AS raw_text,
    CASE WHEN read_failed_at IS NOT NULL OR reread_failed_at IS NOT NULL THEN 'failed'
         WHEN reread_due = 1 THEN 'deferred' ELSE 'unparsed' END AS read
  FROM ledger_messages WHERE source = @source`;
const NOT_READ = '(read_failed_at IS NOT NULL OR reread_failed_at IS NOT NULL OR reread_due = 1';
/** Sent in the searched days and failed, due or of no transaction. */
const SENT_IN = `${MESSAGE} AND created_at_ms >= @from AND created_at_ms < @until AND ${NOT_READ} OR transaction_id IS NULL)`;
/** The failed and due messages of the read transactions, whenever they were sent. */
const OF_ROWS = `${MESSAGE} AND transaction_id IN (SELECT value FROM json_each(@rows)) AND ${NOT_READ})`;

const startOf = (timezone: string, day: string): number => startOfDay(timezone, dayMs(day));
const endOf = (timezone: string, day: string): number => startOf(timezone, addDays(day, 1));

/** Where an action would be taken, and why it may not be. */
interface Blocked { codes: BlockCode[]; messages: Message[] }

const ACTIONS: Partial<Record<StatementResult, Action>> = {
  matched: 'link', settlement_difference: 'link', statement_only: 'add',
};
const PAIRED = new Set<StatementResult>(['matched', 'settlement_difference', 'description_difference']);

const inDays = (day: string, days: Days | null): boolean => days !== null && day >= days.from && day <= days.to;

/** The row of a single pair, when the entry has one. */
function pairRow(read: Read, outcome: EntryResult): RowFacts | null {
  return PAIRED.has(outcome.result) ? read.rows.get(outcome.rows[0])! : null;
}

/** Whether a message no template reads could be the alert of the entry. */
function plausible(read: Read, { facts, printed }: Entry, text: string): boolean {
  const amounts: Array<[number, string]> = [[printed.billed_amount, read.current.statement.currency]];
  if (printed.original_amount !== null) amounts.push([printed.original_amount, printed.original_currency!]);
  if (amounts.some(([minor, currency]) => statesAmount(text, minor, digitsOf(currency)))) return true;
  const plain = text.normalize('NFKC').toLowerCase();
  return significantWords(facts.description).some((word) => plain.includes(word));
}

/** The messages that stand in the way of an entry, by how they were read. */
function messagesOf(read: Read, entry: Entry, row: RowFacts | null) {
  const days = searchDays(entry.facts);
  const sent = read.messages.filter(({ date }) => inDays(date, days));
  const own = row === null ? [] : read.messages.filter(({ transaction_id }) => transaction_id === row.id);
  const notRead = (how: Message['read']) => [...new Set([...sent, ...own])].filter((message) => message.read === how);
  return {
    failed_read: notRead('failed'),
    deferred_read: notRead('deferred'),
    unparsed_message: sent.filter((message) => message.read === 'unparsed' && plausible(read, entry, message.raw_text)),
  };
}

/** Whether the alert of a pair, of this day, could be that of a posting on the next or the last bill. */
function nearCutoff(read: Read, { facts }: Entry, day: string | null): boolean {
  if (day === null || day === facts.transaction_date) return false;
  return read.period === null || !inDays(day, read.period) || nearEnd(day, read.period);
}

/** What can be done with an entry, and the transaction of its pair or link that this is judged by. */
interface Offer {
  action: Action | null;
  row: RowFacts | null;
  /** The codes of a settlement that the pair does not have by its messages. */
  asks: Partial<Record<BlockCode, boolean>>;
  /** The day that `near_cutoff` judges: for a link that day of the message, which it may have been laid over. */
  day: string | null;
}

/** A settlement of the linked entry, which its own codes and those of every settlement block. */
function settleOffer(read: Read, { facts }: Entry, row: RowFacts, own: BlockCode | null): Offer {
  const asks = {
    correction_pending: row.correction !== null,
    settlement_reversed: read.reversed.has(facts.entry_id),
    ...(own === null ? {} : { [own]: true }),
  };
  return { action: 'settle', row, asks, day: row.own_date };
}

/** The original of the entry, which only the owner can say is that of the payment. */
function adoptionOffer(read: Read, entry: Entry, row: RowFacts): Offer | null {
  if (!adoptionFit(entry.facts, row, read.base).fits || showsOriginal(entry.facts, row)) return null;
  return settleOffer(read, entry, row, 'original_unconfirmed');
}

/**
 * The settlement of the linked entry: the adoption of its original, or else the billed amount when its transaction
 * does not show it and one fits.
 */
function settlementOffer(read: Read, entry: Entry, outcome: EntryResult): Offer | null {
  const { facts, printed } = entry;
  if (facts.informational || !outcome.reasons.includes('linked')) return null;
  const row = read.rows.get(outcome.rows[0])!;
  if (row.hidden || row.duplicate_of !== null) return null;
  const adoption = adoptionOffer(read, entry, row);
  if (adoption) return adoption;
  if (row.base_amount === printed.billed_amount) return null;
  const fit = settlementFit(facts, row, read.base);
  return fit.fits ? settleOffer(read, entry, row, fit.asks) : null;
}

/** Nothing to do, since the entry or a transaction that it names is under investigation. */
const NO_OFFER: Offer = { action: null, row: null, asks: {}, day: null };

/** The linked row whose message now says another amount, neither hidden nor marked. */
function changedOffer(read: Read, { facts }: Entry, outcome: EntryResult): Offer | null {
  if (facts.informational || !outcome.reasons.includes('linked')) return null;
  const row = read.rows.get(outcome.rows[0])!;
  if (row.hidden || row.duplicate_of !== null) return null;
  const own = { amount: row.own_amount, currency: row.own_currency };
  return amountChanged(facts, own, row.decided) ? { action: 'investigate', row, asks: {}, day: row.own_date } : null;
}

/** A settlement difference of amounts, else the link or the addition of the result. */
function resultOffer(read: Read, outcome: EntryResult): Offer {
  if (outcome.result === 'amount_difference') {
    const row = read.rows.get(outcome.rows[0])!;
    return { action: 'investigate', row, asks: {}, day: row.date };
  }
  const row = pairRow(read, outcome);
  return { action: ACTIONS[outcome.result] ?? null, row, asks: {}, day: row?.date ?? null };
}

function offerOf(read: Read, entry: Entry, outcome: EntryResult): Offer {
  if (outcome.reasons.includes('under_investigation')) return NO_OFFER;
  return changedOffer(read, entry, outcome) ?? settlementOffer(read, entry, outcome) ?? resultOffer(read, outcome);
}

function unreadMessages(read: Read, { facts }: Entry): boolean {
  const days = searchDays(facts);
  return days !== null && read.unreadSince !== null && read.unreadSince < endOf(read.source.timezone, days.to);
}

function outsidePeriod(read: Read, { facts }: Entry): boolean {
  const day = facts.posting_date ?? facts.transaction_date;
  return day === null || !inDays(day, read.period);
}

interface Records { identified(cardId: string | null): boolean }

/** What holds for one entry, whatever its action. */
function blockersOf(read: Read, records: Records, entry: Entry, { action, row, asks, day }: Offer) {
  const messages = messagesOf(read, entry, row);
  const holds: Partial<Record<BlockCode, boolean>> = {
    ...asks,
    unread_messages: unreadMessages(read, entry),
    failed_read: messages.failed_read.length > 0,
    deferred_read: messages.deferred_read.length > 0,
    near_cutoff: nearCutoff(read, entry, day),
    evidence_changed: row !== null && row.evidence_changed,
    unparsed_message: messages.unparsed_message.length > 0,
    card_unidentified: read.source.provider === 'line' && !records.identified(entry.record.card_id),
    outside_period: outsidePeriod(read, entry),
  };
  return { action, holds: CODES.filter((code) => holds[code]), messages };
}

type EntryBlockers = ReturnType<typeof blockersOf>;

/** An informational entry has no action, so nothing stands in its way and it names no gap. */
const UNBLOCKED: EntryBlockers = { action: null, holds: [], messages: { failed_read: [], deferred_read: [], unparsed_message: [] } };

const APPLIES: Record<Action, readonly BlockCode[]> = {
  link: ['unread_messages', 'failed_read', 'deferred_read', 'near_cutoff', 'evidence_changed'],
  add: ['unread_messages', 'failed_read', 'deferred_read', 'unparsed_message', 'card_unidentified', 'outside_period'],
  investigate: ['unread_messages', 'failed_read', 'deferred_read', 'near_cutoff'],
  settle: ['unread_messages', 'failed_read', 'deferred_read', 'near_cutoff', 'evidence_changed', ...OF_ONE_PAIR],
};

/** What stands in the way of the action of an entry, with the messages that are the evidence. */
function blockedFor(action: Action, all: readonly BlockCode[], own: EntryBlockers): Blocked {
  const codes = own.holds.filter((code) => APPLIES[action].includes(code));
  const evidence = (['failed_read', 'deferred_read', 'unparsed_message'] as const)
    .filter((code) => APPLIES[action].includes(code)).flatMap((code) => own.messages[code]);
  return { codes: [...all, ...codes], messages: [...new Set(evidence)].sort((a, b) => a.sent_at - b.sent_at) };
}

function notCaughtUp(read: Read, now: number): boolean {
  const { provider, last_caught_up_at: at, timezone } = read.source;
  if (provider !== 'line') return false;
  if (at === null) return true;
  const day = dayAt(timezone, at);
  return day < dayAt(timezone, now) && (read.window === null || day < read.window.to);
}

/** What the source of the statement has not delivered. */
function sourceBlockers(read: Read, now: number): BlockCode[] {
  const holds: Partial<Record<BlockCode, boolean>> = {
    refresh_failed: read.source.last_error !== null,
    not_caught_up: notCaughtUp(read, now),
  };
  return CODES.filter((code) => holds[code]);
}

/** What blocks every action on the statement. */
const statementBlockers = (read: Read, now: number): BlockCode[] => [...read.current.blocked, ...sourceBlockers(read, now)];

/** The codes of a settlement of one linked entry, and whether the transaction can take its billed amount. */
function settlingOf(read: Read, records: Records, entry: Entry, row: RowFacts): { codes: BlockCode[]; fits: boolean } {
  const found = blockersOf(read, records, entry, settleOffer(read, entry, row, null));
  return {
    codes: found.holds.filter((code) => APPLIES.settle.includes(code)),
    fits: settlementFit(entry.facts, row, read.base).fits,
  };
}

/** Every condition that holds for any entry, but those of the statement as it was saved. */
function gapsOf(read: Read, all: readonly BlockCode[], blockers: ReadonlyArray<{ entry: Entry; own: EntryBlockers }>) {
  const held = new Set([...all, ...blockers.flatMap(({ own }) => own.holds)]);
  const counted = (code: 'failed_read' | 'deferred_read' | 'unparsed_message') =>
    ({ code, messages: new Set(blockers.flatMap(({ own }) => own.messages[code])).size });
  const cards = () => [...new Set(blockers.filter(({ own }) => own.holds.includes('card_unidentified'))
    .map(({ entry }) => entry.record.card_id))].map((card_id) => ({ code: 'card_unidentified', card_id }));
  return CODES.filter((code) => held.has(code) && code !== 'draft' && code !== 'overlap' && !OF_ONE_PAIR.includes(code)).flatMap((code): object[] => {
    if (code === 'failed_read' || code === 'deferred_read' || code === 'unparsed_message') return [counted(code)];
    if (code === 'card_unidentified') return cards();
    return [code === 'unread_messages' ? { code, since: read.unreadSince } : { code }];
  });
}

function rowOf(read: Read, id: string): ComparisonRow {
  let answered = read.answered.get(id);
  if (!answered) read.answered.set(id, answered = answerRow(read, id));
  return answered;
}

function answerRow(read: Read, id: string): ComparisonRow {
  const row = read.rows.get(id)!;
  return {
    id: row.id, date: row.date, occurred_at: row.occurred_at, amount: money(row.amount, row.currency)!, currency: row.currency,
    direction: row.direction, base_amount: money(row.base_amount, read.base), merchant_code: row.merchant_code,
    account_id: row.account, card_id: row.card, origin: row.origin, revision: row.revision, hidden: row.hidden,
    duplicate_of: row.duplicate_of, evidence_changed: row.evidence_changed, possible_duplicates: row.late, raw_text: read.texts.get(id)!, correction_id: read.corrections.get(id)!,
  };
}

/** For the one transaction an entry is paired or linked with. */
function settlementOf(read: Read, { printed }: Entry, outcome: EntryResult): ComparisonItem['settlement'] {
  if (!PAIRED.has(outcome.result) && !outcome.reasons.includes('linked')) return null;
  const { base_amount } = read.rows.get(outcome.rows[0])!;
  return {
    billed_amount: money(printed.billed_amount, read.base)!,
    base_amount: money(base_amount, read.base),
    difference: base_amount === null ? null : money(base_amount - printed.billed_amount, read.base),
  };
}

function entryItem(
  read: Read, all: readonly BlockCode[], entry: Entry, outcome: EntryResult, own: EntryBlockers, resolved: boolean,
): ComparisonItem {
  const { action } = own;
  const blocked = action === null ? { codes: [], messages: [] } : blockedFor(action, all, own);
  return {
    result: outcome.result, reasons: outcome.reasons, entry: entry.record,
    transactions: outcome.rows.map((id) => rowOf(read, id)), transactions_total: outcome.rows.length,
    link: read.links.get(entry.record.entry_id) ?? null,
    settlement: settlementOf(read, entry, outcome),
    messages: blocked.messages.map(({ message_id, sent_at, read: how, raw_text }) => ({ message_id, sent_at, read: how, raw_text })),
    messages_total: blocked.messages.length,
    automatic_action: { action, allowed: action !== null && blocked.codes.length === 0, blocked_by: blocked.codes },
    resolved,
  };
}

const RESULTS: readonly StatementResult[] = [
  'matched', 'settlement_difference', 'description_difference', 'amount_difference', 'ambiguous', 'statement_only', 'ledger_only',
  'prior_decision',
];

const countsOf = (items: readonly ComparisonItem[]): Record<string, number> =>
  Object.fromEntries(RESULTS.map((result) => [result, items.filter((item) => item.result === result).length]));

/** A linked transaction as an entry, for the arithmetic of a section. */
function linkedEntry(printed: StatementEntry, row: RowFacts): StatementEntry {
  return { ...printed, billed_amount: row.base_amount!, direction: row.direction === 'out' ? 'debit' : 'credit' };
}

/** `unread_messages`, `failed_read` and `deferred_read` of the closure, by the searched days and the bill's transactions. */
function readingCodes(read: Read, rows: ReadonlySet<string>): ClosureCode[] {
  const unread = read.unreadSince !== null && (read.window === null || read.unreadSince < endOf(read.source.timezone, read.window.to));
  const asked = read.messages.filter(({ date, transaction_id }) =>
    inDays(date, read.window) || (transaction_id !== null && rows.has(transaction_id)));
  const holds: Partial<Record<ClosureCode, boolean>> = {
    unread_messages: unread,
    failed_read: asked.some((message) => message.read === 'failed'),
    deferred_read: asked.some((message) => message.read === 'deferred'),
  };
  return (['unread_messages', 'failed_read', 'deferred_read'] as const).filter((code) => holds[code]);
}

function closedAs(read: Read): ClosedAs {
  // Of the entries of this version only: the rows that were read hold those linked to other statements too.
  const rows = linkedRows(read);
  const linked = read.entries.flatMap(({ facts: { entry_id } }) => {
    const row = rows.get(entry_id);
    return row
      ? [[entry_id, row.id, row.amount, row.currency, row.direction, row.date, row.occurred_at, row.base_amount, row.account, row.card]]
      : [];
  });
  return basisOf({ version: read.current.versionId, coverage: coverageText(read.current.coverage), linked, deferred: read.deferred.keys() });
}

/** What holds for the statement and its source, whatever its entries. */
function heldCodes(read: Read, now: number, rows: ReadonlySet<string>): Set<ClosureCode> {
  const staged: ClosureCode[] = read.current.record.staged === undefined ? [] : ['staged_version'];
  return new Set([...read.current.blocked, ...staged, ...sourceBlockers(read, now) as ClosureCode[], ...readingCodes(read, rows)]);
}

/** The transaction of the active link of each entry. */
const linkedRows = (read: Read): Map<string, RowFacts> =>
  new Map([...read.rows.values()].filter((row) => row.linked_entry !== null).map((row) => [row.linked_entry!, row]));

/** The result of every entry, in the order of saving: the posted ones by matching, the others by their amounts. */
function resultsOf(read: Read, rejected: ReadonlySet<string>): { entries: EntryResult[]; left: MatchResult['left'] } {
  const account = read.current.account.id;
  const rows = [...read.rows.values()];
  const facts = read.entries.map((entry) => entry.facts);
  const found = matchStatement({
    account,
    sections: read.current.statement.sections.map(({ card_id }) => ({ card_id })),
    period: read.period,
    entries: facts.filter((entry) => !entry.informational),
    rows,
    rejected,
    window: read.window,
    kept: read.kept,
  });
  const restated = referenceResults(account, facts.filter((entry) => entry.informational), rows, read.referred);
  const byEntry = new Map([...found.entries, ...restated].map((result) => [result.entry_id, result]));
  return { entries: facts.map(({ entry_id }) => byEntry.get(entry_id)!), left: found.left };
}

const under = <T extends { reasons: string[] }>(result: T, held: boolean): T =>
  (held ? { ...result, reasons: [...result.reasons, 'under_investigation'] } : result);

/** The reasons of a deferral: `deferred_here` for what another bill left to this one, `deferred` for what this one left. */
function markDeferred(read: Read, found: ReturnType<typeof resultsOf>): ReturnType<typeof resultsOf> {
  const { deferred, incoming } = read;
  const more = <T extends { reasons: string[] }>(result: T, added: string[]): T =>
    (added.length === 0 ? result : { ...result, reasons: [...result.reasons, ...added] });
  return {
    entries: found.entries.map((result) => more(result,
      !read.links.has(result.entry_id) && result.rows.some((id) => incoming.has(id)) ? ['deferred_here'] : [])),
    left: found.left.map((result) => more(result, [
      ...(incoming.has(result.row) ? ['deferred_here'] : []), ...(deferred.has(result.row) ? ['deferred'] : []),
    ])),
  };
}

/** The reason `under_investigation`, last, for each entry and each transaction left that is or names something under investigation. */
function markInvestigated(read: Read, found: ReturnType<typeof resultsOf>): ReturnType<typeof resultsOf> {
  const { rows, entries } = read.open;
  return {
    entries: found.entries.map((result) => under(result, entries.has(result.entry_id) || result.rows.some((id) => rows.has(id)))),
    left: found.left.map((result) => under(result, rows.has(result.row))),
  };
}

/** The same balances with the linked transactions in place of the entries. */
function arithmeticOf(read: Read) {
  const byEntry = linkedRows(read);
  const linked = read.entries.flatMap((entry) => {
    const row = byEntry.get(entry.record.entry_id);
    return row ? [{ entry, row }] : [];
  });
  const statement: Statement = {
    ...read.current.statement,
    sections: read.current.statement.sections.map((section, index) => ({
      ...section,
      entries: linked.filter(({ entry, row }) => entry.record.section === index && row.base_amount !== null)
        .map(({ entry, row }) => linkedEntry(entry.printed, row)),
    })),
  };
  return {
    extracted: checkStatement(read.current.statement).checks,
    linked: checkStatement(statement).checks,
    entries: read.entries.filter(({ facts }) => !facts.informational).length,
    linked_entries: linked.length,
    unvalued: linked.filter(({ row }) => row.base_amount === null).length,
  };
}

function scopeOf({ current, window }: Read) {
  const cards = current.statement.sections.map(({ card_id }) => card_id);
  return {
    account_id: current.account.id,
    cards: cards.filter((card) => card !== null),
    covers_account: cards.includes(null),
    from: window?.from ?? null,
    to: window?.to ?? null,
  };
}

function statementHead({ record }: CurrentStatement) {
  const { statement_id, version_id, version, revision, state, closed_at, reopened, period_from, period_to } = record;
  return { statement_id, version_id, version, revision, state, closed_at, reopened, period_from, period_to };
}

const sha256 = (value: unknown): string => createHash('sha256').update(canonicalJson(value)).digest('hex');

/** The items with a digest in place of each row, which is worked out once however many items name the row. */
function digested(items: readonly ComparisonItem[]): object[] {
  const known = new Map<ComparisonRow, string>();
  const digest = (row: ComparisonRow): string => {
    let found = known.get(row);
    if (!found) known.set(row, found = sha256(row));
    return found;
  };
  return items.map((item) => ({ ...item, transactions: item.transactions.map(digest) }));
}

export class StatementComparison {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { current(owner: string, statementId: string): CurrentStatement },
  ) {}

  /** The source to fetch before a comparison; throws `setup_required` and `not_found`. */
  source(owner: string, statementId: string): LedgerSource {
    return this.host.source(this.statements.current(owner, statementId).account.source);
  }

  compare(owner: string, statementId: string): Comparison {
    return this.host.read(() => this.work(owner, statementId));
  }

  /** Throws `conflict` when `token` is not that of the comparison of the ledger as it is now. */
  requireCurrent(owner: string, statementId: string, token: string): Comparison {
    const comparison = this.compare(owner, statementId);
    if (comparison.token !== token) {
      throw new LedgerError('conflict', 'The comparison has changed since it was read.', {
        action: 'Compare again and show the owner what differs.',
        details: { reason: 'stale_comparison' },
      });
    }
    return comparison;
  }

  /** The codes of `settle` for linked entries, also for those whose transaction shows the billed amount. */
  settlingBlocks(owner: string, statementId: string, entryIds: ReadonlySet<string>): SettlingBlocks {
    return this.host.read(() => {
      const read = this.gather(owner, statementId);
      const records = this.records(owner, read.current);
      const linked = new Map([...read.rows.values()].map((row) => [row.linked_entry, row]));
      const asked = read.entries.flatMap((entry) => {
        const { entry_id } = entry.record;
        const row = linked.get(entry_id);
        return row && entryIds.has(entry_id) ? [[entry_id, settlingOf(read, records, entry, row)] as const] : [];
      });
      return { source: sourceBlockers(read, this.host.now()), entries: new Map(asked) };
    });
  }

  /** The codes of `add` for entries of any result, those of the statement and the source first. */
  addingBlocks(owner: string, statementId: string, entryIds: ReadonlySet<string>): Map<string, BlockCode[]> {
    return this.host.read(() => {
      const read = this.gather(owner, statementId);
      const records = this.records(owner, read.current);
      const all = statementBlockers(read, this.host.now());
      const offer: Offer = { action: 'add', row: null, asks: {}, day: null };
      return new Map(read.entries.filter((entry) => entryIds.has(entry.record.entry_id)).map((entry) =>
        [entry.record.entry_id, blockedFor('add', all, blockersOf(read, records, entry, offer)).codes]));
    });
  }

  /** For each linked entry that a settlement is open for: all that blocks it, also when the item offers something else. */
  settleCodes(owner: string, statementId: string): Map<string, BlockCode[]> {
    return this.host.read(() => {
      const read = this.gather(owner, statementId);
      const found = resultsOf(read, this.rejected(owner, read.entries));
      const records = this.records(owner, read.current);
      const all = statementBlockers(read, this.host.now());
      return new Map(read.entries.flatMap((entry, index): Array<[string, BlockCode[]]> => {
        const offer = settlementOffer(read, entry, found.entries[index]);
        if (!offer) return [];
        return [[entry.record.entry_id, blockedFor('settle', all, blockersOf(read, records, entry, offer)).codes]];
      }));
    });
  }

  /** What keeps a statement from being closed now, without the items and the token of a comparison. */
  standing(owner: string, statementId: string): Standing {
    return this.host.read(() => this.judged(owner, this.gather(owner, statementId)).standing);
  }

  /** Matches, marks and judges what was read. */
  private judged(owner: string, read: Read) {
    const found = markInvestigated(read, markDeferred(read, resultsOf(read, this.rejected(owner, read.entries))));
    const arithmetic = arithmeticOf(read);
    const findings = judge(this.closureFacts(owner, read, found.left, arithmetic));
    const standing: Standing = { findings, basis: closedAs(read) };
    return { found, arithmetic, standing };
  }

  private work(owner: string, statementId: string): Comparison {
    const read = this.gather(owner, statementId);
    const { found, arithmetic, standing } = this.judged(owner, read);
    const { findings } = standing;
    const records = this.records(owner, read.current);
    const all = statementBlockers(read, this.host.now());
    const entries = read.entries.map((entry, index) => {
      const outcome = found.entries[index];
      return { entry, outcome, own: entry.facts.informational ? UNBLOCKED : blockersOf(read, records, entry, offerOf(read, entry, outcome)) };
    });
    const resolved = resolvedBy(findings);
    const items = [
      ...entries.map(({ entry, outcome, own }) =>
        entryItem(read, all, entry, outcome, own, resolved({ entry_id: entry.record.entry_id, transaction_id: null }))),
      ...found.left.map(({ row, result, reasons }): ComparisonItem => ({
        result, reasons, entry: null, transactions: [rowOf(read, row)], transactions_total: 1, link: null, settlement: null, messages: [],
        messages_total: 0, automatic_action: null, resolved: resolved({ entry_id: null, transaction_id: row }),
      })),
    ];
    const head = {
      statement: statementHead(read.current),
      base_currency: read.base,
      automatic_actions: { allowed: all.length === 0, blocked_by: all },
      scope: scopeOf(read),
      counts: countsOf(items),
      gaps: gapsOf(read, all, entries),
      arithmetic,
      closure: {
        closable: findings.length === 0,
        unresolved: findings.map(({ code, items: found }) => ({ code, count: found?.length ?? null })),
      },
    };
    return { head, items, standing, token: this.tokenOf(owner, read.current, head, items) };
  }

  /** What `judge` needs, from what was read and the items of the comparison. */
  private closureFacts(
    owner: string, read: Read, left: MatchResult['left'], arithmetic: ReturnType<typeof arithmeticOf>,
  ): ClosureFacts {
    const byEntry = linkedRows(read);
    const posted = read.entries.filter(({ facts }) => !facts.informational).map(({ record, printed }) =>
      ({ entry_id: record.entry_id, billed: printed.billed_amount, row: byEntry.get(record.entry_id) ?? null }));
    const rows = left.map(({ row }) => ({ row: read.rows.get(row)!, deferred: read.deferred.has(row) }));
    const linked = posted.flatMap(({ row }) => (row ? [row] : []));
    const alerts = this.alerts(owner, [...linked.flatMap(({ id, late }) => [id, ...late])]);
    const asked = new Set([...linked, ...rows.map(({ row }) => row)].map(({ id }) => id));
    return {
      held: heldCodes(read, this.host.now(), asked), posted, left: rows, ...alerts, open: read.open,
      entries: new Set(read.entries.map(({ record }) => record.entry_id)), checks: arithmetic,
    };
  }

  /** The origin of each of these transactions, and which of them the owner has checked. */
  private alerts(owner: string, ids: readonly string[]): Pick<ClosureFacts, 'origins' | 'checked'> {
    const found = this.host.prepared(`
      SELECT id, origin, state = 'checked' AS checked FROM ledger_transactions WHERE owner = ? AND id IN (SELECT value FROM json_each(?))
    `).all(owner, JSON.stringify(ids)) as Array<{ id: string; origin: RowFacts['origin']; checked: number }>;
    return {
      origins: new Map(found.map(({ id, origin }) => [id, origin])),
      checked: new Set(found.filter(({ checked }) => checked === 1).map(({ id }) => id)),
    };
  }

  private tokenOf(owner: string, current: CurrentStatement, head: object, items: readonly ComparisonItem[]): string {
    const { statement_id, revision } = current.record;
    const overlaps = current.overlaps.map(({ id, revision: at, reviewed }) => [id, at, reviewed]).sort();
    const about = ['comparison', owner, statement_id, revision, current.versionId, overlaps, head, digested(items)];
    return sha256(about);
  }

  private gather(owner: string, statementId: string): Read {
    const current = this.statements.current(owner, statementId);
    const source = this.host.source(current.account.source);
    const merchantOf = this.host.merchantOf(owner);
    const entries = entriesOf(current, { timezone: source.timezone, currency: current.statement.currency, merchantOf });
    const period = periodOf(current.statement);
    const window = windowOf(entries, period);
    const sql = (text: string) => this.host.prepared(text);
    const incoming = deferredTo(sql, owner, statementId);
    const kept = new Set([...this.lostPayments(owner, statementId), ...incoming]);
    const rows = this.host.prepared(ROWS).all({
      kept: JSON.stringify([...kept]),
      // A day more on each side, so that the alert of a row on the first or last searched day is there.
      owner, source: current.account.source,
      from: window && addDays(window.from, -1), to: window && addDays(window.to, 1),
      entries: JSON.stringify(entries.map(({ record }) => record.entry_id)),
    }) as DbRow[];
    return {
      current, source, period, window, entries, kept, incoming,
      deferred: ownDeferrals(sql, statementId),
      base: this.host.settings(owner).base_currency,
      unreadSince: this.host.prepared('SELECT unread_since FROM ledger_sources WHERE id = ?')
        .pluck().get(current.account.source) as number | null,
      rows: new Map(rows.map((row) => [row.id, rowFacts(row, merchantOf)])),
      open: openInvestigations((sql) => this.host.prepared(sql), owner),
      texts: new Map(rows.map((row) => [row.id, row.raw_text])),
      corrections: new Map(rows.map((row) => [row.id, row.correction_id])),
      messages: this.messages(current.account.source, source.timezone, window, rows),
      ...this.decided(owner, entries),
      answered: new Map(),
    };
  }

  /**
   * The payments that were added from an entry of any version of the statement and that have no link now, but count: the
   * bill has to ask for them whatever their day.
   */
  private lostPayments(owner: string, statementId: string): Set<string> {
    return new Set(this.host.prepared(`
      SELECT m.transaction_id FROM ledger_statement_matches m
      JOIN ledger_statement_entries n ON n.id = m.entry AND n.owner = m.owner
      JOIN ledger_statement_versions v ON v.id = n.version AND v.statement = ?
      JOIN ledger_transactions t ON t.id = m.transaction_id AND t.hidden = 0 AND t.duplicate_of IS NULL
      WHERE m.owner = ? AND m.added = 1
        AND NOT EXISTS (SELECT 1 FROM ledger_statement_matches a WHERE a.transaction_id = m.transaction_id AND a.state = 'active')
    `).pluck().all(statementId, owner) as string[]);
  }

  /** The links and references of the entries. */
  private decided(owner: string, entries: readonly Entry[]): Pick<Read, 'links' | 'referred' | 'reversed'> {
    const found = this.host.prepared(`
      SELECT entry, link_id, revision, state, transaction_id, settlement_reversed FROM ledger_statement_matches
      WHERE owner = ? AND state IN ('active', 'reference') AND link_id IS NOT NULL AND entry IN (SELECT value FROM json_each(?))
    `).all(owner, JSON.stringify(entries.map(({ record }) => record.entry_id))) as Array<{
      entry: string; link_id: string; revision: number; state: string; transaction_id: string; settlement_reversed: number;
    }>;
    return {
      links: new Map(found.map(({ entry, link_id, revision }) => [entry, { link_id, revision }])),
      referred: new Map(found.filter(({ state }) => state === 'reference').map((one) => [one.entry, one.transaction_id])),
      reversed: new Set(found.filter((one) => one.settlement_reversed === 1).map(({ entry }) => entry)),
    };
  }

  /** Each message once, with its day in the timezone of the source. */
  private messages(source: number, timezone: string, window: Days | null, rows: readonly DbRow[]): Message[] {
    type Found = Omit<Message, 'date'>;
    const sent = window === null ? [] : this.host.prepared(SENT_IN)
      .all({ source, from: startOf(timezone, window.from), until: endOf(timezone, window.to) }) as Found[];
    const own = this.host.prepared(OF_ROWS).all({ source, rows: JSON.stringify(rows.map(({ id }) => id)) }) as Found[];
    const once = new Map([...sent, ...own].map((message) => [message.message_id, message]));
    return [...once.values()].map((message) => ({ ...message, date: dayAt(timezone, message.sent_at) }));
  }

  private rejected(owner: string, entries: readonly Entry[]): Set<string> {
    const found = this.host.prepared(`
      SELECT entry, transaction_id FROM ledger_statement_matches
      WHERE owner = ? AND state = 'rejected' AND entry IN (SELECT value FROM json_each(?))
    `).all(owner, JSON.stringify(entries.map(({ record }) => record.entry_id))) as Array<{ entry: string; transaction_id: string }>;
    return new Set(found.map(({ entry, transaction_id }) => rejectionKey(entry, transaction_id)));
  }

  /** Whether the card of a section, or the account of a section without one, has an identifier. */
  private records(owner: string, { account }: CurrentStatement): Records {
    return {
      identified: (cardId) => (cardId === null ? account : this.host.account(owner, 'card', cardId, 'card_id')).identifier !== null,
    };
  }
}
