import { dayMs, startOfDay } from './dates';
import type { Breakdown, TimeBucket } from './figures';
import type { TransactionFilter } from './filter';
import { amountBound } from './money';
import type { Period } from './period';

const DAY_MS = 86_400_000;

/** Appendix A of the RFC, over a transaction `t` and its source `s`. */
export const OPEN = `t.state <> 'checked'`;
/** The owner marked it as a duplicate of another transaction. */
const MARKED_DUPLICATE = 't.duplicate_of IS NOT NULL';
/** The owner hid the transaction: it is as if it did not exist, unless a query asks for it. */
export const HIDDEN = 't.hidden = 1';
/** What counts as open for the owner: a list of open transactions shows no marked duplicate and no hidden row. */
export const OPEN_SHOWN = `(${OPEN} AND NOT ${MARKED_DUPLICATE} AND NOT ${HIDDEN})`;
/** The transaction was made from a message that a re-request of a time range found. */
const FOUND = `EXISTS (
  SELECT 1 FROM ledger_messages m
  JOIN ledger_found_messages f ON f.source = m.source AND f.message_id = m.message_id
  WHERE m.transaction_id = t.id AND t.seq > f.after_seq)`;
/** A read of the message of a checked transaction gave other facts, and the owner has not decided yet. */
export const HAS_CORRECTION = `EXISTS (
  SELECT 1 FROM ledger_corrections k WHERE k.transaction_id = t.id AND k.decision = 'pending')`;
/** The day and instant that lie over a transaction `t`, or else those of its message or addition. */
export const shownDate = (alias: string): string => `COALESCE(${alias}.purchase_date, ${alias}.corrected_date, ${alias}.date)`;
export const shownAt = (alias: string): string => `CASE WHEN ${alias}.purchase_date IS NOT NULL THEN ${alias}.purchase_at
  WHEN ${alias}.corrected_date IS NOT NULL THEN ${alias}.corrected_at ELSE ${alias}.occurred_at END`;
export const SHOWN_DATE = shownDate('t');
export const SHOWN_AT = shownAt('t');
/**
 * The base amount of a transaction: the billed one of a settlement, else that of a corrected amount (also when it has
 * none), else its own. A rate goes with the value of the corrected or own amount only.
 */
export const shownBase = (alias: string): string => `(CASE WHEN ${alias}.settled_amount IS NOT NULL THEN ${alias}.settled_amount
  WHEN ${alias}.corrected_amount IS NOT NULL THEN ${alias}.corrected_base ELSE ${alias}.base_amount END)`;
export const SHOWN_BASE = shownBase('t');
/** The amount and currency of a transaction: the adopted original, else the corrected ones, else its own. */
export const shownAmount = (alias: string): string => `COALESCE(${alias}.adopted_amount, ${alias}.corrected_amount, ${alias}.amount)`;
export const shownCurrency = (alias: string): string =>
  `COALESCE(${alias}.adopted_currency, ${alias}.corrected_currency, ${alias}.currency)`;
export const SHOWN_RATE = `CASE WHEN t.settled_amount IS NULL THEN
  CASE WHEN t.corrected_amount IS NOT NULL THEN t.corrected_rate ELSE t.fx_rate END END`;

/** The record of the source of a transaction `t` that holds its account identifier, compared exactly. */
export const NAMED_RECORD = '(SELECT i.id FROM ledger_accounts i WHERE i.source = t.source AND i.identifier = t.account_identifier)';

/**
 * The record that the message of `t` names against the one of a link or assignment `e`; once the owner accepted a
 * message, that message is as good as the record.
 */
const ACCOUNT_CHANGED = `CASE WHEN e.accepted = 1
  THEN ${NAMED_RECORD} IS NOT e.account
    AND (${NAMED_RECORD} IS NOT e.accepted_record OR (${NAMED_RECORD} IS NULL AND t.account_identifier IS NOT e.accepted_identifier))
  ELSE COALESCE(${NAMED_RECORD} <> e.account, 0)
    OR (e.amount IS NOT NULL AND COALESCE(t.direct_account, ${NAMED_RECORD}) IS NOT e.account) END`;

/** After a link, also another amount, currency or direction, or another day outside the days of a pair of the entry. */
const DECIDED_CHANGED = `EXISTS (SELECT 1 FROM ledger_decided_evidence e WHERE e.transaction_id = t.id AND (${ACCOUNT_CHANGED}
  OR (e.amount IS NOT NULL AND (t.amount <> e.amount OR t.currency <> e.currency OR t.direction <> e.direction
    OR (t.date <> e.date AND NOT COALESCE(t.date BETWEEN e.day_from AND e.day_to, 0))))))`;

/** The message of a hidden, marked or corrected alert, while it is one. */
const MESSAGE_CHANGED = `EXISTS (SELECT 1 FROM ledger_message_evidence f WHERE f.transaction_id = t.id
  AND ((f.decision = 'hidden' AND t.hidden = 1) OR (f.decision = 'duplicate' AND t.duplicate_of IS NOT NULL)
    OR (f.decision = 'corrected' AND (t.corrected_amount IS NOT NULL OR t.corrected_date IS NOT NULL)))
  AND (t.amount <> f.amount OR t.currency <> f.currency OR t.direction <> f.direction OR t.date <> f.date
    OR (t.account_identifier IS NOT f.identifier AND (${NAMED_RECORD} IS NULL OR ${NAMED_RECORD} IS NOT f.record))))`;

/**
 * What a transaction `t` says now no longer fits what was said when the owner decided about it: at a link, an
 * assignment, a hiding or a duplicate mark, or at the last acceptance of a changed message.
 */
export const EVIDENCE_CHANGED = `(${DECIDED_CHANGED} OR ${MESSAGE_CHANGED})`;
/** An investigation of the row is open: it has no outcome yet. */
export const UNDER_INVESTIGATION = 'EXISTS (SELECT 1 FROM ledger_investigations n WHERE n.transaction_id = t.id AND n.outcome IS NULL)';

/** An active link of a transaction `t`, over `ledger_statement_matches x`. */
const LINKED = `x.transaction_id = t.id AND x.state = 'active' AND x.link_id IS NOT NULL`;

/** The record of a transaction: the one it is tied to, or else the one of its identifier. */
const recordOf = (x: string): string => `COALESCE(${x}.direct_account,
  (SELECT i.id FROM ledger_accounts i WHERE i.source = ${x}.source AND i.identifier = ${x}.account_identifier))`;
const parentOf = (record: string): string => `(SELECT r.parent FROM ledger_accounts r WHERE r.id = ${record})`;
/** The record of the alert `l` is unknown, is that of `a`, is its account, or is a card of it. */
const sameRecord = (a: string, l: string): string => `(${recordOf(l)} IS NULL OR ${recordOf(l)} = ${a}.direct_account
  OR ${recordOf(l)} = ${parentOf(`${a}.direct_account`)} OR ${parentOf(recordOf(l))} = ${a}.direct_account)`;

const linkedNow = (row: string): string => `EXISTS (
  SELECT 1 FROM ledger_statement_matches x WHERE x.transaction_id = ${row}.id AND x.state = 'active' AND x.link_id IS NOT NULL)`;
const lastOfLinking = (row: string): string => `(SELECT j.operation FROM ledger_adjustments j
  WHERE j.transaction_id = ${row}.id AND j.operation IN ('link', 'unlink', 'statement_deleted') ORDER BY j.id DESC LIMIT 1)`;
const lastDeletion = (row: string, column: 'id' | 'at'): string => `(SELECT j.${column} FROM ledger_adjustments j
  WHERE j.transaction_id = ${row}.id AND j.operation = 'statement_deleted' ORDER BY j.id DESC LIMIT 1)`;
const linkedSince = (row: string, other: string): string => `EXISTS (SELECT 1 FROM ledger_adjustments k
  WHERE k.transaction_id = ${row}.id AND k.operation = 'link' AND k.id > ${lastDeletion(other, 'id')})`;

/**
 * Entries of their own prove that `a` and `l` are two payments: both are linked, or the statement was deleted from
 * two links that were there at one time. The first link of an added row writes no history, so its row is stored
 * before the alert lost its link.
 */
const provenTwo = (a: string, l: string): string => `COALESCE((${linkedNow(a)} AND ${linkedNow(l)})
  OR (${lastOfLinking(a)} IS 'statement_deleted' AND ${lastOfLinking(l)} IS 'statement_deleted'
    AND NOT ${linkedSince(a, l)} AND NOT ${linkedSince(l, a)} AND ${a}.first_seen_at <= ${lastDeletion(l, 'at')}), 0)`;

/** An alert `l` with these facts has the money of the added row `a`, or nearly its value at the same merchant. */
const agrees = (a: string, l: string, currency: string, amount: string, value: string): string => `(
  ${currency} = ${shownCurrency(a)} AND ${amount} = ${shownAmount(a)}
  OR (${l}.merchant_id IS NULL OR ${a}.merchant_id IS NULL OR ${l}.merchant_id = ${a}.merchant_id)
    AND (${value} IS NULL OR ABS(${value} - ${shownBase(a)}) * 10 <= ${shownBase(a)}))`;

/**
 * An alert `l` that could be the message of the row `a`, which was added from a statement; but for the day.
 * An added row never has an adoption; an adopted alert agrees by what it shows or by what its message says.
 */
const isLateAlert = (a: string, l: string): string => `(
  ${a}.origin = 'statement' AND ${l}.origin = 'line' AND ${l}.direction = ${a}.direction
  AND ${a}.hidden = 0 AND ${l}.hidden = 0 AND ${a}.duplicate_of IS NULL AND ${l}.duplicate_of IS NULL
  AND ${sameRecord(a, l)}
  AND (${agrees(a, l, shownCurrency(l), shownAmount(l), shownBase(l))}
    OR ${l}.adopted_amount IS NOT NULL AND ${agrees(a, l, `${l}.currency`, `${l}.amount`, `${l}.base_amount`)})
  AND NOT ${provenTwo(a, l)}
  AND NOT EXISTS (SELECT 1 FROM ledger_distinct_payments z WHERE z.added = ${a}.id AND z.other = ${l}.id))`;

/**
 * A message of a purchase is at most one day from its day. For an added row that is the day it shows, which a link
 * can move; the alert keeps the day of its message. `day` is that of the row that is looked for, `from` the one of `t`.
 */
const around = (day: string, from: string): string =>
  `o.owner = t.owner AND o.source = t.source AND ${day} BETWEEN date(${from}, '-1 day') AND date(${from}, '+1 day')`;

/**
 * The alerts around an added row `t`, by their corrected or else own day. They are two searches, so that each reads an
 * index: the one of the own day, and the one of the corrected day.
 */
const ALERTS_AROUND = [`o.corrected_date IS NULL AND ${around('o.date', SHOWN_DATE)}`, around('o.corrected_date', SHOWN_DATE)];

/**
 * The added rows around an alert `t`. `o.origin` is written out, so that the index of the added rows by their shown
 * day serves the search, which in a ledger without any reads nothing.
 */
const ADDED_AROUND =
  `t.origin = 'line' AND o.origin = 'statement' AND ${around(shownDate('o'), 'COALESCE(t.corrected_date, t.date)')}`;

/** The other sides of the late alerts of a transaction `t`, as a JSON list of ids. */
export const LATE_ALERTS = `(
  SELECT json_group_array(id ORDER BY seq) FROM (
    ${ALERTS_AROUND.map((days) => `SELECT o.id, o.seq FROM ledger_transactions o
      WHERE t.origin = 'statement' AND ${days} AND ${isLateAlert('t', 'o')}`).join(' UNION ALL ')}
    UNION ALL
    SELECT o.id, o.seq FROM ledger_transactions o WHERE ${ADDED_AROUND} AND ${isLateAlert('o', 't')}))`;

/** An alert that nobody answered and that names a purchase added from a statement. */
const UNANSWERED_LATE_ALERT = `(t.origin = 'line' AND t.state <> 'checked' AND EXISTS (
  SELECT 1 FROM ledger_transactions o WHERE ${ADDED_AROUND} AND ${isLateAlert('o', 't')}))`;

/**
 * A proposed correction, changed evidence and an open investigation need review whatever the date, also on a marked duplicate and a hidden
 * row; a hidden row has no other reason, since the two other parts leave it out themselves.
 */
export const NEEDS_REVIEW = `((${OPEN_SHOWN} AND (${SHOWN_DATE} >= s.review_from OR ${FOUND})) OR ${HAS_CORRECTION}
  OR ${EVIDENCE_CHANGED} OR ${UNDER_INVESTIGATION} OR ${UNANSWERED_LATE_ALERT})`;
/** Whether `o`, the other side of a pair of `t`, still is its full refund or its purchase. */
const STILL_FITS = `(${shownCurrency('o')} = ${shownCurrency('t')} AND ${shownAmount('o')} = ${shownAmount('t')}
  AND o.direction <> t.direction)`;
/** A shown day, or instant, inside the days `@<prefix>_from` to `@<prefix>_to`; a `NULL` end is open. */
const inDays = (alias: string, prefix: string): string => `(
  (@${prefix}_from IS NULL OR CASE WHEN (${shownAt(alias)}) IS NULL
    THEN ${shownDate(alias)} >= @${prefix}_from ELSE (${shownAt(alias)}) >= @${prefix}_from_ms END)
  AND (@${prefix}_to IS NULL OR CASE WHEN (${shownAt(alias)}) IS NULL
    THEN ${shownDate(alias)} <= @${prefix}_to ELSE (${shownAt(alias)}) < @${prefix}_until_ms END))`;
/** `t` and the other side of its pair are both in the requested period and still a full refund. */
const CANCELLED = `EXISTS (
  SELECT 1 FROM ledger_refund_pairs y
  JOIN ledger_transactions o ON o.id = CASE WHEN y.purchase = t.id THEN y.credit ELSE y.purchase END
  WHERE (y.purchase = t.id OR y.credit = t.id) AND ${STILL_FITS} AND o.hidden = 0 AND o.duplicate_of IS NULL
    AND ${inDays('t', 'window')} AND ${inDays('o', 'window')})`;
/** False for a hidden row, for each mark and for the built-in category, internal transfer, whatever the state. */
export const COUNTS_IN_TOTALS = `(NOT ${HIDDEN} AND t.reversal = 0 AND t.refunded = 0 AND NOT ${MARKED_DUPLICATE} AND NOT EXISTS (
  SELECT 1 FROM ledger_categories b WHERE b.id = t.category_id AND b.owner = t.owner AND b.built_in = 1) AND NOT ${CANCELLED})`;
/** Why a transaction is in no total, as one of `LEFT_OUT_REASONS`; null exactly when it counts. */
export const LEFT_OUT_REASON = `CASE
  WHEN ${COUNTS_IN_TOTALS} THEN NULL
  WHEN ${HIDDEN} THEN 'hidden'
  WHEN ${MARKED_DUPLICATE} THEN 'duplicate'
  WHEN t.reversal = 1 THEN 'reversal'
  WHEN t.refunded = 1 THEN 'refunded'
  WHEN ${CANCELLED} THEN 'refund_pair'
  ELSE 'internal_transfer' END`;

/** A correction, a purchase date or a settlement lies over a transaction `t`, or an account over one of a bank message. */
export const HAS_OVERRIDE = `(t.corrected_amount IS NOT NULL OR t.corrected_date IS NOT NULL OR t.purchase_date IS NOT NULL
  OR t.settled_amount IS NOT NULL OR (t.origin = 'line' AND t.direct_account IS NOT NULL))`;

/**
 * Ties a transaction `t` to its record `a`: the one an added row names itself,
 * or else the record of its source that holds its account identifier, compared
 * exactly. `a` is an account or a card; `p` is the account of a card. A
 * transaction without a match has neither.
 */
export const ACCOUNT_JOIN = `
  LEFT JOIN ledger_accounts a ON a.id = COALESCE(t.direct_account, ${NAMED_RECORD})
  LEFT JOIN ledger_accounts p ON p.id = a.parent`;

/** Ties a transaction `t` to its category `g`; one without a category has none. */
export const CATEGORY_JOIN = 'LEFT JOIN ledger_categories g ON g.id = t.category_id AND g.owner = t.owner';

/** Ties a transaction `t` to its merchant `h`; one without a merchant has none. */
export const MERCHANT_JOIN = 'LEFT JOIN ledger_merchants h ON h.id = t.merchant_id AND h.owner = t.owner';

/** The other transactions of a transaction's possible-duplicate group, as a JSON list of ids. */
const MESSAGE_COPIES = `(
  SELECT json_group_array(other.transaction_id ORDER BY other.id)
  FROM ledger_messages own
  JOIN ledger_messages other ON other.duplicate_group = own.duplicate_group AND other.id <> own.id
  JOIN ledger_transactions c ON c.id = other.transaction_id AND c.hidden = 0
  WHERE own.transaction_id = t.id)`;

/** The transactions that may be the same payment: the copies of the message, then the late alerts. */
export const POSSIBLE_DUPLICATES = `(
  SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(${MESSAGE_COPIES}) UNION ALL SELECT value FROM json_each(${LATE_ALERTS})))`;

const OTHER_SIDE = `ledger_refund_pairs y
  JOIN ledger_transactions o ON o.id = CASE WHEN y.purchase = t.id THEN y.credit ELSE y.purchase END
  WHERE (y.purchase = t.id OR y.credit = t.id)`;

/** The other side of the refund pair of a transaction `t` as JSON, or NULL without one. */
export const REFUND_PAIR = `(
  SELECT json_object('transaction_id', o.id, 'date', ${shownDate('o')}, 'fits', ${STILL_FITS}) FROM ${OTHER_SIDE})`;

/** The names of a transaction's tags, as a JSON list in the order in which the owner added the tags. */
export const TAG_NAMES = `(
  SELECT json_group_array(l.name ORDER BY l.id)
  FROM ledger_transaction_tags x
  JOIN ledger_tags l ON l.id = x.tag_id
  WHERE x.transaction_id = t.id)`;

/** What the yes-or-no fields of a filter about one thing of a transaction ask for, over `t` and `ACCOUNT_JOIN`. */
const HAS = {
  has_account: 'a.id IS NOT NULL',
  has_card: 'a.parent IS NOT NULL',
  has_merchant: 't.merchant_id IS NOT NULL',
  has_tag: 'EXISTS (SELECT 1 FROM ledger_transaction_tags x WHERE x.transaction_id = t.id)',
  has_comment: 't.comment IS NOT NULL',
  has_statement_link: `EXISTS (SELECT 1 FROM ledger_statement_matches x WHERE ${LINKED})`,
  evidence_changed: EVIDENCE_CHANGED,
  has_override: HAS_OVERRIDE,
  under_investigation: UNDER_INVESTIGATION,
} as const;

function presenceConditions(filter: TransactionFilter): string[] {
  return (Object.keys(HAS) as Array<keyof typeof HAS>).flatMap((field) => {
    if (filter[field] === undefined) return [];
    return [filter[field] ? HAS[field] : `NOT (${HAS[field]})`];
  });
}

/** One value of a transaction as a JSON list of `[id, name]`, empty when `id` is null. */
const oneValue = (id: string, name: string): string => `CASE WHEN ${id} IS NULL THEN '[]' ELSE json_array(json_array(${id}, ${name})) END`;

/**
 * The values of a transaction `t` in a breakdown, as a JSON list of `[id, name]`, over its source `s`,
 * `ACCOUNT_JOIN`, `CATEGORY_JOIN` and `MERCHANT_JOIN`. An expression gives the same text for the same values.
 */
export const BREAKDOWN_VALUES: Record<Exclude<Breakdown, 'tag' | TimeBucket>, string> = {
  category: oneValue('g.name', 'g.name'),
  source: oneValue('s.source_id', 's.label'),
  account: oneValue('COALESCE(p.id, a.id)', 'COALESCE(p.name, a.name)'),
  card: oneValue('CASE WHEN a.parent IS NOT NULL THEN a.id END', 'a.name'),
  merchant: oneValue('h.name', 'h.name'),
  currency: oneValue(shownCurrency('t'), shownCurrency('t')),
};

/** The name under which the store registers `dayFinder` of `dates.ts` for SQL. */
export const DAY_FUNCTION = 'ledger_day';

/** The same for a time bucket: the day of a transaction in the timezone `@timezone`, as `filterConditions` places it. */
export const DAY_VALUE = `json_array(json_array(
  CASE WHEN (${SHOWN_AT}) IS NULL THEN ${SHOWN_DATE} ELSE ${DAY_FUNCTION}(@timezone, ${SHOWN_AT}) END, NULL))`;

/** The same for the tags; `only` keeps those that the parameter `@tag_ids` names. */
export const tagValues = (only: boolean): string => `(
  SELECT json_group_array(json_array(l.name, l.name) ORDER BY l.id)
  FROM ledger_transaction_tags x
  JOIN ledger_tags l ON l.id = x.tag_id
  WHERE x.transaction_id = t.id${only ? ' AND l.id IN (SELECT value FROM json_each(@tag_ids))' : ''})`;

/** The name under which the store registers `minorDigits` of `money.ts` for SQL. */
export const MINOR_DIGITS_FUNCTION = 'ledger_minor_digits';

/** The categories a filter names, by their ids. */
export interface CategoryChoice {
  ids: readonly number[];
  /** Also the transactions without a category. */
  uncategorised: boolean;
}

export interface SqlConditions {
  /** Joined with AND; `true` when the filter is empty. */
  where: string;
  params: Record<string, string | number | bigint | null>;
}

/**
 * Which hidden rows and marked duplicates a query leaves out. A query that names
 * its transactions by id (`named`) finds both. A hidden row is otherwise found
 * with `hidden: true`, which finds marked ones too, and on the review list. A
 * marked duplicate with a proposed correction or changed evidence is on that list.
 */
export function visibilityConditions(filter: TransactionFilter, named: boolean): string[] {
  const where: string[] = [];
  const { hidden, marked_duplicate: marked } = filter;
  if (hidden !== undefined) where.push(hidden ? HIDDEN : `NOT (${HIDDEN})`);
  else if (!named && filter.needs_review !== true) where.push(`NOT (${HIDDEN})`);
  if (marked !== undefined) where.push(marked ? MARKED_DUPLICATE : `NOT ${MARKED_DUPLICATE}`);
  else if (!named && filter.needs_review !== true && hidden !== true) where.push(`NOT ${MARKED_DUPLICATE}`);
  return where;
}

/** A transaction `t` that is linked to an entry of one of the statements. */
function statementConditions(statements: readonly string[] | undefined, where: string[], params: SqlConditions['params']): void {
  if (!statements) return;
  where.push(`EXISTS (
    SELECT 1 FROM ledger_statement_matches x
    JOIN ledger_statement_entries n ON n.id = x.entry
    JOIN ledger_statement_versions v ON v.id = n.version
    WHERE ${LINKED} AND v.statement IN (SELECT value FROM json_each(@statements)))`);
  params.statements = JSON.stringify(statements);
}

/** The parameters of `inDays` for a period; an open end is `NULL`. */
function daysParams(prefix: string, { from, to }: Period, timezone: string): SqlConditions['params'] {
  return {
    [`${prefix}_from`]: from, [`${prefix}_from_ms`]: from === null ? null : startOfDay(timezone, dayMs(from)),
    [`${prefix}_to`]: to, [`${prefix}_until_ms`]: to === null ? null : startOfDay(timezone, dayMs(to) + DAY_MS),
  };
}

/**
 * The conditions of a filter whose names were already resolved, over a
 * transaction `t`, its source `s` and `ACCOUNT_JOIN`. A transaction
 * belongs to the day of its instant in the owner's timezone; one that states
 * only a day belongs to that day. `visibilityConditions` leaves marked
 * duplicates and hidden rows out.
 */
export function filterConditions(
  filter: TransactionFilter, categories: CategoryChoice | null, merchants: readonly number[] | null, tags: readonly number[] | null,
  period: Period, window: Period, timezone: string, named: boolean,
): SqlConditions {
  const where: string[] = [];
  const params: SqlConditions['params'] = {
    ...daysParams('period', period, timezone), ...daysParams('window', window, timezone),
  };

  if ((period.from ?? period.to) !== null) where.push(inDays('t', 'period'));
  if (filter.sources) {
    where.push('s.source_id IN (SELECT value FROM json_each(@sources))');
    params.sources = JSON.stringify(filter.sources);
  }
  // The transactions of an account include those of its cards.
  if (filter.accounts) {
    where.push('COALESCE(a.parent, a.id) IN (SELECT value FROM json_each(@accounts))');
    params.accounts = JSON.stringify(filter.accounts);
  }
  if (filter.cards) {
    where.push('a.parent IS NOT NULL AND a.id IN (SELECT value FROM json_each(@cards))');
    params.cards = JSON.stringify(filter.cards);
  }
  statementConditions(filter.statements, where, params);
  if (categories) {
    where.push(`(t.category_id IN (SELECT value FROM json_each(@category_ids))${categories.uncategorised ? ' OR t.category_id IS NULL' : ''})`);
    params.category_ids = JSON.stringify(categories.ids);
  }
  if (merchants) {
    where.push('t.merchant_id IN (SELECT value FROM json_each(@merchant_ids))');
    params.merchant_ids = JSON.stringify(merchants);
  }
  if (tags) {
    where.push(`EXISTS (
      SELECT 1 FROM ledger_transaction_tags x
      WHERE x.transaction_id = t.id AND x.tag_id IN (SELECT value FROM json_each(@tag_ids)))`);
    params.tag_ids = JSON.stringify(tags);
  }
  if (filter.state === 'open') {
    where.push(OPEN);
  } else if (filter.state !== undefined) {
    where.push('t.state = @state');
    params.state = filter.state;
  }
  if (filter.needs_review !== undefined) where.push(filter.needs_review ? NEEDS_REVIEW : `NOT ${NEEDS_REVIEW}`);
  if (filter.counts_in_totals !== undefined) where.push(filter.counts_in_totals ? COUNTS_IN_TOTALS : `NOT ${COUNTS_IN_TOTALS}`);
  where.push(...visibilityConditions(filter, named));
  where.push(...presenceConditions(filter));
  if (filter.changed_since !== undefined) {
    where.push(`(EXISTS (SELECT 1 FROM ledger_changes c WHERE c.transaction_id = t.id AND c.at >= @changed_since_ms)
      OR EXISTS (SELECT 1 FROM ledger_adjustments j WHERE j.transaction_id = t.id AND j.at >= @changed_since_ms))`);
    params.changed_since_ms = startOfDay(timezone, dayMs(filter.changed_since));
  }
  if (filter.currency !== undefined) {
    where.push(`${shownCurrency('t')} = @currency`);
    params.currency = filter.currency;
  }
  if (filter.direction !== undefined) {
    where.push('t.direction = @direction');
    params.direction = filter.direction;
  }
  for (const [bound, operator, decimal] of [['min', '>=', filter.amount_min], ['max', '<=', filter.amount_max]] as const) {
    if (decimal === undefined) continue;
    const cases = [0, 1, 2, 3, 4].map((digits) => {
      params[`${bound}${digits}`] = amountBound(decimal, digits, bound);
      return `WHEN ${digits} THEN @${bound}${digits}`;
    });
    where.push(`${shownAmount('t')} ${operator} CASE ${MINOR_DIGITS_FUNCTION}(${shownCurrency('t')}) ${cases.join(' ')} END`);
  }
  return { where: where.length > 0 ? where.join(' AND ') : 'true', params };
}
