/**
 * What lies over the facts of a transaction: a purchase date, an account of its own and the evidence that a
 * decision about it rests on. Only this module writes them.
 */
import type Database from 'better-sqlite3';
import { ACCOUNT_JOIN, EVIDENCE_CHANGED, NAMED_RECORD } from './filter-sql';
import { formatAmount, minorDigits, rateText } from './money';
import type { Days, EntryFacts } from './statement-match';

export type Prepared = (sql: string) => Database.Statement;

/** What the message of a transaction names: its account identifier, and the account or card of the source that has it. */
export interface Named {
  identifier: string | null;
  record: string | null;
}

export interface Evidence {
  /** The card, or the account itself, that the transaction had once the decision was made. */
  account: string;
  /** The own facts at a link and the days of a pair of the entry; `null` for a transaction only assigned. */
  amount: number | null;
  currency: string | null;
  direction: 'in' | 'out' | null;
  date: string | null;
  day_from: string | null;
  day_to: string | null;
  /** The message that the owner accepted beside this evidence, `null` without an acceptance. */
  accepted: Named | null;
}

/** The amount and currency in which a bill says a payment was made. */
export interface Original {
  amount: number;
  currency: string;
}

/** The billed amount of a statement entry that the transaction counts with, that entry, and its original once adopted. */
export interface Settlement {
  amount: number;
  entry: string;
  adopted: Original | null;
}

export const sameOriginal = (one: Original | null, other: Original | null): boolean =>
  one?.amount === other?.amount && one?.currency === other?.currency;

/** The base amount and rate that the message, the addition or a rate gives, under a settlement. */
export interface Valuation {
  base_amount: number | null;
  fx_rate: number | null;
}

/** What the owner says in place of the amount with its value day, and of the day, of a message or addition. */
export interface Correction {
  money: { amount: number; currency: string; value_date: string; base_amount: number | null; fx_rate: number | null } | null;
  day: { date: string; occurred_at: number | null } | null;
}

/** What lies over the facts of a transaction. */
export interface Override {
  purchase_date: string | null;
  purchase_at: number | null;
  direct_account: string | null;
  evidence: Evidence | null;
  settlement: Settlement | null;
}

export interface OwnFacts {
  amount: number;
  currency: string;
  direction: 'in' | 'out';
  date: string;
  occurred_at: number | null;
}

/** A transaction as links and adjustments see it. */
export interface DecidedRow {
  id: string;
  source: number;
  origin: 'line' | 'manual' | 'statement';
  revision: number;
  hidden: boolean;
  duplicate_of: string | null;
  /** It has a pending correction. */
  correction: boolean;
  /** Its message no longer says what a decision about it rests on. */
  evidence_changed: boolean;
  /** What its message says of an account now. */
  message: Named;
  own: OwnFacts;
  corrected: Correction | null;
  /** The adopted, else corrected, else own amount and currency; the purchase, else corrected, else own day. */
  shown: { date: string; occurred_at: number | null; amount: number; currency: string };
  account: string | null;
  card: string | null;
  override: Override;
  /** The value that shows without a settlement: of the corrected amount, else the own one. */
  value: Valuation;
  /** The value of the message or addition. */
  own_value: Valuation;
  /** The active link; `settlement_reversed` when the owner took a settlement of it back. */
  link: { link_id: string; revision: number; entry_id: string; statement_id: string; settlement_reversed: boolean } | null;
}

interface Row extends OwnFacts {
  id: string; source: number; origin: DecidedRow['origin']; revision: number; hidden: number; duplicate_of: string | null;
  correction: number; evidence_changed: number; identifier: string | null; named: string | null; purchase_date: string | null; purchase_at: number | null; direct_account: string | null;
  account: string | null; card: string | null;
  e_account: string | null; e_amount: number | null; e_currency: string | null; e_direction: 'in' | 'out' | null;
  e_date: string | null; e_day_from: string | null; e_day_to: string | null;
  e_accepted: number; e_accepted_identifier: string | null; e_accepted_record: string | null;
  link_id: string | null; link_revision: number; entry_id: string; statement_id: string; settlement_reversed: number;
  settled_amount: number | null; settled_entry: string | null; adopted_amount: number | null; adopted_currency: string | null;
  base_amount: number | null; fx_rate: number | null;
  corrected_amount: number | null; corrected_currency: string | null; corrected_value_date: string | null;
  corrected_base: number | null; corrected_rate: number | null; corrected_date: string | null; corrected_at: number | null;
}

const DECIDED = `
  SELECT t.id, t.source, t.origin, t.revision, t.hidden, t.duplicate_of,
    EXISTS (SELECT 1 FROM ledger_corrections k WHERE k.transaction_id = t.id AND k.decision = 'pending') AS correction,
    ${EVIDENCE_CHANGED} AS evidence_changed, t.account_identifier AS identifier, ${NAMED_RECORD} AS named,
    t.amount, t.currency, t.direction, t.date, t.occurred_at, t.purchase_date, t.purchase_at, t.direct_account,
    CASE WHEN a.id IS NULL THEN NULL ELSE COALESCE(a.parent, a.id) END AS account,
    CASE WHEN a.parent IS NULL THEN NULL ELSE a.id END AS card,
    e.account AS e_account, e.amount AS e_amount, e.currency AS e_currency, e.direction AS e_direction,
    e.date AS e_date, e.day_from AS e_day_from, e.day_to AS e_day_to,
    e.accepted AS e_accepted, e.accepted_identifier AS e_accepted_identifier, e.accepted_record AS e_accepted_record,
    t.settled_amount, t.settled_entry, t.adopted_amount, t.adopted_currency, t.base_amount, t.fx_rate,
    t.corrected_amount, t.corrected_currency, t.corrected_value_date, t.corrected_base, t.corrected_rate,
    t.corrected_date, t.corrected_at,
    m.link_id, m.revision AS link_revision, m.entry AS entry_id, m.settlement_reversed, v.statement AS statement_id
  FROM ledger_transactions t
  ${ACCOUNT_JOIN}
  LEFT JOIN ledger_decided_evidence e ON e.transaction_id = t.id
  LEFT JOIN ledger_statement_matches m ON m.transaction_id = t.id AND m.state = 'active' AND m.link_id IS NOT NULL
  LEFT JOIN ledger_statement_entries n ON n.id = m.entry
  LEFT JOIN ledger_statement_versions v ON v.id = n.version
  WHERE t.owner = ? AND t.id = ?`;

const acceptedFrom = (row: Row): Named | null =>
  (row.e_accepted === 1 ? { identifier: row.e_accepted_identifier, record: row.e_accepted_record } : null);

function evidenceFrom(row: Row): Evidence | null {
  if (row.e_account === null) return null;
  return {
    account: row.e_account, amount: row.e_amount, currency: row.e_currency, direction: row.e_direction,
    date: row.e_date, day_from: row.e_day_from, day_to: row.e_day_to, accepted: acceptedFrom(row),
  };
}

const moneyFrom = (row: Row): Correction['money'] => (row.corrected_amount === null ? null : {
  amount: row.corrected_amount, currency: row.corrected_currency!, value_date: row.corrected_value_date!,
  base_amount: row.corrected_base, fx_rate: row.corrected_rate,
});

const dayFrom = (row: Row): Correction['day'] =>
  (row.corrected_date === null ? null : { date: row.corrected_date, occurred_at: row.corrected_at });

function correctionFrom(row: Row): Correction | null {
  const money = moneyFrom(row);
  const day = dayFrom(row);
  return money === null && day === null ? null : { money, day };
}

const shownDay = (row: Row): { date: string; occurred_at: number | null } => {
  if (row.purchase_date !== null) return { date: row.purchase_date, occurred_at: row.purchase_at };
  return dayFrom(row) ?? { date: row.date, occurred_at: row.occurred_at };
};

const ownMoney = ({ amount, currency }: Row): Original => ({ amount, currency });

const correctedMoney = (row: Row): Original | null => {
  const money = moneyFrom(row);
  return money && { amount: money.amount, currency: money.currency };
};

const valueFrom = (row: Row): Valuation => {
  const money = moneyFrom(row);
  return money ? { base_amount: money.base_amount, fx_rate: money.fx_rate } : { base_amount: row.base_amount, fx_rate: row.fx_rate };
};

const originalFrom = ({ adopted_amount: amount, adopted_currency: currency }: Row): Original | null =>
  (amount === null ? null : { amount, currency: currency! });

const settlementFrom = (row: Row): Settlement | null =>
  (row.settled_amount === null ? null : { amount: row.settled_amount, entry: row.settled_entry!, adopted: originalFrom(row) });

const shownFacts = (row: Row): DecidedRow['shown'] =>
  ({ ...shownDay(row), ...(originalFrom(row) ?? correctedMoney(row) ?? ownMoney(row)) });

const linkFrom = (row: Row): DecidedRow['link'] => (row.link_id === null ? null : {
  link_id: row.link_id, revision: row.link_revision, entry_id: row.entry_id, statement_id: row.statement_id,
  settlement_reversed: row.settlement_reversed === 1,
});

export function readDecided(prepared: Prepared, owner: string, id: string): DecidedRow | undefined {
  const row = prepared(DECIDED).get(owner, id) as Row | undefined;
  if (!row) return undefined;
  const { amount, currency, direction, date, occurred_at, purchase_date, purchase_at, direct_account } = row;
  return {
    id: row.id,
    source: row.source,
    origin: row.origin,
    revision: row.revision,
    hidden: row.hidden === 1,
    duplicate_of: row.duplicate_of,
    correction: row.correction === 1,
    evidence_changed: row.evidence_changed === 1,
    message: { identifier: row.identifier, record: row.named },
    own: { amount, currency, direction, date, occurred_at },
    corrected: correctionFrom(row),
    shown: shownFacts(row),
    account: row.account,
    card: row.card,
    override: { purchase_date, purchase_at, direct_account, evidence: evidenceFrom(row), settlement: settlementFrom(row) },
    value: valueFrom(row),
    own_value: { base_amount: row.base_amount, fx_rate: row.fx_rate },
    link: linkFrom(row),
  };
}

const settlementColumns = (settlement: Settlement | null) => ({
  settled_amount: settlement?.amount ?? null,
  settled_entry: settlement?.entry ?? null,
  adopted_amount: settlement?.adopted?.amount ?? null,
  adopted_currency: settlement?.adopted?.currency ?? null,
});

/** Sets all of what lies over a transaction; its revision is left to the caller. */
export function writeOverride(prepared: Prepared, owner: string, id: string, { evidence, settlement, ...columns }: Override): void {
  prepared(`
    UPDATE ledger_transactions SET purchase_date = @purchase_date, purchase_at = @purchase_at, direct_account = @direct_account,
      settled_amount = @settled_amount, settled_entry = @settled_entry,
      adopted_amount = @adopted_amount, adopted_currency = @adopted_currency
    WHERE owner = @owner AND id = @id
  `).run({ ...columns, ...settlementColumns(settlement), owner, id });
  prepared('DELETE FROM ledger_decided_evidence WHERE owner = ? AND transaction_id = ?').run(owner, id);
  if (evidence === null) return;
  writeEvidence(prepared, owner, id, evidence);
}

function writeEvidence(prepared: Prepared, owner: string, id: string, { accepted, ...evidence }: Evidence): void {
  prepared(`
    INSERT INTO ledger_decided_evidence
      (transaction_id, owner, account, amount, currency, direction, date, day_from, day_to,
       accepted, accepted_identifier, accepted_record)
    VALUES (@id, @owner, @account, @amount, @currency, @direction, @date, @day_from, @day_to,
      @accepted, @accepted_identifier, @accepted_record)
  `).run({
    ...evidence, accepted: accepted ? 1 : 0, accepted_identifier: accepted?.identifier ?? null,
    accepted_record: accepted?.record ?? null, owner, id,
  });
}

const correctionColumns = ({ money, day }: Correction) => ({
  corrected_amount: money?.amount ?? null,
  corrected_currency: money?.currency ?? null,
  corrected_value_date: money?.value_date ?? null,
  corrected_base: money?.base_amount ?? null,
  corrected_rate: money?.fx_rate ?? null,
  corrected_date: day?.date ?? null,
  corrected_at: day?.occurred_at ?? null,
});

/**
 * Sets the corrected values of a transaction, or takes them away, and keeps or forgets what the message of an alert
 * says; the revision is left to the caller.
 */
export function writeCorrection(prepared: Prepared, owner: string, id: string, corrected: Correction | null): void {
  prepared(`
    UPDATE ledger_transactions SET corrected_amount = @corrected_amount, corrected_currency = @corrected_currency,
      corrected_value_date = @corrected_value_date, corrected_base = @corrected_base, corrected_rate = @corrected_rate,
      corrected_date = @corrected_date, corrected_at = @corrected_at
    WHERE owner = @owner AND id = @id
  `).run({ ...correctionColumns(corrected ?? { money: null, day: null }), owner, id });
  if (corrected === null) forgetMessage(prepared, owner, id, 'corrected');
  else rememberMessage(prepared, owner, id, 'corrected');
}

/** The decisions about an alert that keep what its message said. */
export type MessageDecision = 'hidden' | 'duplicate' | 'corrected';

/** Keeps what the message of an alert says now, for one decision; nothing for a row that is of no message. */
export function rememberMessage(prepared: Prepared, owner: string, id: string, decision: MessageDecision): void {
  prepared(`
    INSERT OR REPLACE INTO ledger_message_evidence
      (transaction_id, decision, owner, amount, currency, direction, date, identifier, record)
    SELECT t.id, ?, t.owner, t.amount, t.currency, t.direction, t.date, t.account_identifier, ${NAMED_RECORD}
    FROM ledger_transactions t WHERE t.owner = ? AND t.id = ? AND t.origin = 'line'
  `).run(decision, owner, id);
}

/** The decisions that keep a message, in the order of their names. */
export const MESSAGE_DECISIONS: readonly MessageDecision[] = ['corrected', 'duplicate', 'hidden'];

/** Takes what the message says now for each decision that keeps one of it. */
export function renewMessages(prepared: Prepared, owner: string, id: string): void {
  const found = prepared('SELECT decision FROM ledger_message_evidence WHERE owner = ? AND transaction_id = ?')
    .pluck().all(owner, id) as MessageDecision[];
  for (const decision of MESSAGE_DECISIONS) {
    if (found.includes(decision)) rememberMessage(prepared, owner, id, decision);
  }
}

/** Takes the present message for a correction, when the row has one. */
export function renewCorrection(prepared: Prepared, owner: string, row: Pick<DecidedRow, 'id' | 'corrected'>): void {
  if (row.corrected) rememberMessage(prepared, owner, row.id, 'corrected');
}

export function forgetMessage(prepared: Prepared, owner: string, id: string, decision: MessageDecision): void {
  prepared('DELETE FROM ledger_message_evidence WHERE owner = ? AND transaction_id = ? AND decision = ?').run(owner, id, decision);
}

/** A settlement as stored before adoptions, and one without, has no `adopted`. */
const readSettlement = (stored: Settlement): Settlement => ({ ...stored, adopted: stored.adopted ?? null });

/** Evidence as stored before acceptances, and one without, has no `accepted`. */
const readEvidence = (stored: Evidence): Evidence => ({ ...stored, accepted: stored.accepted ?? null });

/** The JSON of what a link replaced; one stored before settlements has none. */
export function parseOverride(stored: string): Override {
  const found = JSON.parse(stored) as Override;
  // Added at the end, so that the stored JSON of an override stays as it was.
  return {
    ...found, evidence: found.evidence ? readEvidence(found.evidence) : null,
    settlement: found.settlement ? readSettlement(found.settlement) : null,
  };
}

/** Over an added transaction only a date or a settlement can lie, beside a correction: its account is the one it was added with. */
const liesOver = (origin: DecidedRow['origin'], override: Override): boolean =>
  override.purchase_date !== null || override.settlement !== null || (origin === 'line' && override.direct_account !== null);

/** Without anything over a transaction, the evidence of a decision has nothing to be kept for. */
export function withoutTrace(origin: DecidedRow['origin'], override: Override): Override {
  return liesOver(origin, override) ? override : { ...override, evidence: null };
}

const storedSettlement = ({ adopted, ...settlement }: Settlement): object => (adopted === null ? settlement : { ...settlement, adopted });

const storedEvidence = ({ accepted, ...evidence }: Evidence): object => (accepted ? { ...evidence, accepted } : evidence);

/** The JSON to keep of an override: without a settlement, an adoption or an acceptance, it reads as one stored before them. */
export function storedOverride({ settlement, ...override }: Override): string {
  const kept = { ...override, evidence: override.evidence && storedEvidence(override.evidence) };
  return JSON.stringify(settlement === null ? kept : { ...kept, settlement: storedSettlement(settlement) });
}

/** For the history and the answers. */
export function shownValues(row: DecidedRow): { date: string; occurred_at: number | null; account_id: string | null; card_id: string | null } {
  const { date, occurred_at } = row.shown;
  return { date, occurred_at, account_id: row.account, card_id: row.card };
}

/** The value that a row shows and the entry of its settlement, as a history entry keeps them. */
export interface MoneyValues {
  amount?: string;
  currency?: string;
  base_amount: string | null;
  rate: string | null;
  settled_entry: string | null;
}

/** A settlement as the row of a list shows it, with what lies under it. */
export interface ShownSettlement {
  billed_amount: string;
  valuation: { base_amount: string | null; rate: string | null };
  /** The own amount and currency under an adopted original, `null` without one. */
  original: { amount: string; currency: string } | null;
}

/** The four fields of an answer, as the row has them. */
export interface SettledValues {
  /** The amount and currency that the row shows, named when an adoption lies on one side of the change. */
  amount?: string;
  currency?: string;
  base_amount: string | null;
  rate: string | null;
  converted: boolean;
  settlement: ShownSettlement | null;
}

const baseText = (amount: number | null, base: string): string | null => amount === null ? null : formatAmount(amount, minorDigits(base));
const rateOf = (rate: number | null): string | null => rate === null ? null : rateText(rate);

export function shownSettlement(
  billed: number | null, { base_amount: under, fx_rate: rate }: Valuation, base: string, own: Original | null,
): ShownSettlement | null {
  return billed === null ? null : {
    billed_amount: formatAmount(billed, minorDigits(base)),
    valuation: { base_amount: baseText(under, base), rate: rateOf(rate) },
    original: own && { amount: formatAmount(own.amount, minorDigits(own.currency)), currency: own.currency },
  };
}

/** What the message or addition of a corrected row says, in minor units. */
export type OwnValues = Original & { date: string; occurred_at: number | null } & Valuation;

export interface ShownCorrection {
  original: { amount: string; currency: string; date: string; occurred_at: number | null; base_amount: string | null; rate: string | null };
}

/** `corrected` of a row and of an answer. */
export function shownCorrection(own: OwnValues | null, base: string): ShownCorrection | null {
  if (own === null) return null;
  const { amount, currency, date, occurred_at, base_amount: value, fx_rate: rate } = own;
  return {
    original: {
      amount: formatAmount(amount, minorDigits(currency)), currency, date, occurred_at,
      base_amount: baseText(value, base), rate: rateOf(rate),
    },
  };
}

type Valued = Pick<DecidedRow, 'value' | 'override' | 'own' | 'shown'>;

/** Whether an adoption lies on one side of a change: only then do its history entry and its answer name amount and currency. */
export function eitherAdopted(before: Pick<DecidedRow, 'override'>, after: Pick<DecidedRow, 'override'>): boolean {
  return Boolean(before.override.settlement?.adopted ?? after.override.settlement?.adopted);
}

const shownMoney = ({ shown: { amount, currency } }: Valued): { amount: string; currency: string } =>
  ({ amount: formatAmount(amount, minorDigits(currency)), currency });

/** `adopted`: an adoption lies on one side of the change, so amount and currency are named. */
export function settledValues(row: Valued, base: string, adopted: boolean): SettledValues {
  const { own, value, override } = row;
  const billed = override.settlement?.amount ?? null;
  const rate = billed === null ? rateOf(value.fx_rate) : null;
  return {
    ...(adopted ? shownMoney(row) : {}),
    base_amount: baseText(billed ?? value.base_amount, base), rate, converted: rate !== null,
    settlement: shownSettlement(billed, value, base, override.settlement?.adopted ? { amount: own.amount, currency: own.currency } : null),
  };
}

/** Whether a change concerns a settlement: only then do its history entry and its answer carry money values. */
export function eitherSettled(before: Pick<DecidedRow, 'override'>, after: Pick<DecidedRow, 'override'>): boolean {
  return before.override.settlement !== null || after.override.settlement !== null;
}

export function moneyOf(row: Valued, base: string, adopted: boolean): MoneyValues {
  const { base_amount, rate } = settledValues(row, base, false);
  return { ...(adopted ? shownMoney(row) : {}), base_amount, rate, settled_entry: row.override.settlement?.entry ?? null };
}

export type Printed = Pick<EntryFacts, 'transaction_date' | 'transaction_time' | 'occurred_at'>;

const minute = (instant: number): number => Math.floor(instant / 60_000);

/** The instant of a printed time; the shown one, more exact, when only the minute is printed and it lies in it. */
function printedAt({ transaction_time: time, occurred_at: printed }: Printed, shown: number | null): number | null {
  const exact = time!.length > 'HH:MM'.length;
  if (!exact && shown !== null && printed !== null && minute(shown) === minute(printed)) return shown;
  return printed;
}

/** The instant that is known for a printed day without a time, and none for a day that nothing else names. */
function knownAt(day: string, { own, shown }: Pick<DecidedRow, 'own' | 'shown'>): number | null {
  if (day === shown.date) return shown.occurred_at;
  return day === own.date ? own.occurred_at : null;
}

/** What a link lays over the date; `null` without a complete purchase day. A time is never made up. */
export function purchaseOf(printed: Printed, row: Pick<DecidedRow, 'own' | 'shown'>): Pick<Override, 'purchase_date' | 'purchase_at'> | null {
  const day = printed.transaction_date;
  if (day === null) return null;
  const instant = printed.transaction_time === null ? knownAt(day, row) : printedAt(printed, row.shown.occurred_at);
  return { purchase_date: day, purchase_at: instant };
}

/** What a decision rests on: the own facts and the days of a pair, when there is one. */
export function evidenceOf(account: string, own: OwnFacts, days: Days | null, accepted: Named | null = null): Evidence {
  const { amount, currency, direction, date } = own;
  return { account, amount, currency, direction, date, day_from: days?.from ?? null, day_to: days?.to ?? null, accepted };
}

/** What was accepted about the account of a row, while its message still names it; else null. */
export function stillAccepted({ message, override }: Pick<DecidedRow, 'message' | 'override'>): Named | null {
  const accepted = override.evidence?.accepted ?? null;
  if (accepted === null) return null;
  if (message.record !== null) return accepted.record === message.record ? accepted : null;
  return accepted.record === null && accepted.identifier === message.identifier ? accepted : null;
}

/** Why an assignment or a revert does not fit, with what `details` says beside the entry. */
export type Refusal = [list: 'not_line' | 'stale' | 'linked' | 'has_account' | 'wrong_source' | 'no_change', more: Record<string, unknown>];

const linkedRefusal = ({ link }: DecidedRow): Refusal | undefined =>
  (link === null ? undefined : ['linked', { link_id: link.link_id, statement_id: link.statement_id }]);

const staleRefusal = ({ revision }: DecidedRow, expected: number): Refusal | undefined =>
  (revision === expected ? undefined : ['stale', { current_revision: revision }]);

/** An assignment is for a transaction of a message that no account holds, within its own source. */
export function refuseAssign(row: DecidedRow, expected: number, target: { source: number }): Refusal | undefined {
  if (row.origin !== 'line') return ['not_line', {}];
  const found = staleRefusal(row, expected) ?? linkedRefusal(row);
  if (found) return found;
  if (row.account !== null) return ['has_account', { account_id: row.account, card_id: row.card }];
  return target.source === row.source ? undefined : ['wrong_source', {}];
}

const hasOverride = ({ origin, override, corrected }: DecidedRow): boolean => corrected !== null || liesOver(origin, override);

export function refuseRevert(row: DecidedRow, expected: number): Refusal | undefined {
  return staleRefusal(row, expected) ?? linkedRefusal(row) ?? (hasOverride(row) ? undefined : ['no_change', {}]);
}

const ASSIGNED_ONLY = {
  amount: null, currency: null, direction: null, date: null, day_from: null, day_to: null, accepted: null,
};

/** The account and the evidence of an assignment; evidence of an earlier link keeps its other columns. */
export function assigned(row: DecidedRow, account: string): Override {
  const { override } = row;
  return {
    ...override, direct_account: account,
    evidence: { ...(override.evidence ?? ASSIGNED_ONLY), account, accepted: stillAccepted(row) },
  };
}

/** What a transaction has once nothing lies over it any more. */
export function reverted({ origin, override }: DecidedRow): Override {
  return {
    purchase_date: null, purchase_at: null, direct_account: origin === 'line' ? null : override.direct_account, evidence: null,
    settlement: null,
  };
}
