import { invalidArgument } from './errors';
import { currencyCode } from './facts';
import { PERIOD_PRESETS, type PeriodPreset } from './period';
import {
  LABEL_MAX, labelKey, optionalBoolean, optionalChoice, optionalString, optionalTexts, parseDay, parseLineSourceId,
} from './validation';

/** The category value for transactions without a category. */
export const UNCATEGORISED = 'uncategorised';

const STATES = ['open', 'auto', 'suggested', 'unidentified', 'checked'] as const;
const DIRECTIONS = ['in', 'out'] as const;

/**
 * The filter set shared by lists, tagging by filter and figures. Every given
 * field must match; within one list any entry matches. Names and values are
 * added over time, never renamed.
 */
export interface TransactionFilter {
  period?: PeriodPreset;
  date_from?: string;
  date_to?: string;
  sources?: string[];
  accounts?: string[];
  cards?: string[];
  categories?: string[];
  state?: (typeof STATES)[number];
  needs_review?: boolean;
  /** A day in the owner's timezone: rows with a change-log entry on or after it. */
  changed_since?: string;
  merchants?: string[];
  tags?: string[];
  currency?: string;
  direction?: (typeof DIRECTIONS)[number];
  /** Plain decimals in the major unit of each transaction's own currency. */
  amount_min?: string;
  amount_max?: string;
  counts_in_totals?: boolean;
  /** Without it marked duplicates are left out, see `visibilityConditions`. */
  marked_duplicate?: boolean;
  /** Added rows that the owner hid. Without it they are left out, as marked duplicates are. */
  hidden?: boolean;
  /** `false`: without an account, a card, a merchant, a tag or a comment; a card transaction has an account too. */
  has_account?: boolean;
  has_card?: boolean;
  has_merchant?: boolean;
  has_tag?: boolean;
  has_comment?: boolean;
  has_statement_link?: boolean;
  statements?: string[];
  evidence_changed?: boolean;
  has_override?: boolean;
  under_investigation?: boolean;
  /** The days by which refund pairs are judged in place of the period. It selects nothing. */
  report_period?: { from: string | null; to: string | null };
}

const texts = (description: string): object => ({ type: 'array', items: { type: 'string' }, description });
const decimal = (description: string): object => ({ type: ['string', 'number'], description });

/** The JSON Schema of the filter argument, for `tools/list`. The checks are in `parseFilter`. */
export const FILTER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    period: { type: 'string', enum: [...PERIOD_PRESETS], description: 'A named period in the owner timezone. A week runs Saturday to Friday. Not together with date_from or date_to.' },
    date_from: { type: 'string', description: 'First day, YYYY-MM-DD, in the owner timezone.' },
    date_to: { type: 'string', description: 'Last day, included, YYYY-MM-DD, in the owner timezone.' },
    sources: texts('source_id values of the owner.'),
    accounts: texts('Account ids of manage_accounts list_accounts. The transactions of an account include those of its cards.'),
    cards: texts('Card ids of manage_accounts list_cards.'),
    categories: texts(`Category names of manage_categories, in any case. "${UNCATEGORISED}" selects transactions without a category.`),
    state: { type: 'string', enum: [...STATES], description: '"open" is every state but "checked".' },
    needs_review: { type: 'boolean', description: 'true: open, dated on or after the review_from of its source or found by request_range, and not a marked duplicate; or checked with a proposed correction, or with evidence_changed: true or an open investigation, whatever its date; or an unanswered alert that may be the message of a purchase added from a statement. A hidden one only with a proposed correction, evidence_changed: true or an open investigation. false: the others.' },
    changed_since: { type: 'string', description: 'YYYY-MM-DD in the owner timezone: rows stored or changed on or after this day, whatever their transaction date.' },
    merchants: texts('Merchant names of manage_merchants, in any case. Checked transactions are included.'),
    tags: texts('Tag names of manage_categories, in any case. A transaction with any of them matches.'),
    currency: { type: 'string', description: 'Currency of the transaction, such as THB.' },
    direction: { type: 'string', enum: [...DIRECTIONS] },
    amount_min: decimal('Smallest amount, included, in the currency of each transaction, such as "99.50".'),
    amount_max: decimal('Largest amount, included, in the currency of each transaction.'),
    counts_in_totals: { type: 'boolean', description: 'false selects transactions left out of income and spending, such as internal transfers, reversals, refunded ones and refund pairs inside the period; add marked_duplicate: true for marked duplicates, or hidden: true for hidden ones.' },
    marked_duplicate: { type: 'boolean', description: 'true: only transactions that the owner marked as a duplicate. false: only the others. Without it marked duplicates are left out, except with hidden: true, with needs_review: true when one has a proposed correction, evidence_changed: true or an open investigation, and those named in transaction_ids.' },
    hidden: { type: 'boolean', description: 'true: only transactions that are hidden, marked duplicates included. false: only those that are shown, also among transaction_ids. Without it hidden ones are left out, except those named in transaction_ids and, with needs_review: true, those with a proposed correction, evidence_changed: true or an open investigation.' },
    has_account: { type: 'boolean', description: 'false: only transactions that no account or card of manage_accounts holds. true: only the others.' },
    has_card: { type: 'boolean', description: 'false: only transactions made with no card of manage_accounts, those of an account itself included. true: only the others.' },
    has_merchant: { type: 'boolean', description: 'false: only transactions without a merchant. true: only the others.' },
    has_tag: { type: 'boolean', description: 'false: only transactions without a tag. true: only the others.' },
    has_comment: { type: 'boolean', description: 'true: only transactions with a comment of the owner. false: only the others.' },
    has_statement_link: { type: 'boolean', description: 'true: only transactions linked to a statement entry. false: only the others.' },
    statements: texts('statement_id values of reconcile_transactions: transactions linked to an entry of any of them.'),
    evidence_changed: { type: 'boolean', description: 'true: only transactions whose message no longer says what it said at a link, an assignment, a hiding, a duplicate mark or a correction. false: only the others.' },
    has_override: { type: 'boolean', description: 'true: only transactions with a purchase date over the date of their message, with an assigned account or card, with a corrected amount or day, or with a settlement. false: only the others.' },
    under_investigation: { type: 'boolean', description: 'true: only transactions with an open investigation of a differing amount. false: only the others.' },
    report_period: {
      type: 'object', additionalProperties: false, required: ['from', 'to'],
      properties: { from: { type: ['string', 'null'] }, to: { type: ['string', 'null'] } },
      description: 'The days, YYYY-MM-DD or null for an open end, by which refund pairs are judged instead of the period of the filter: a pair counts neither side when both days lie in them. It selects no transaction.',
    },
  },
};

/** Checks a filter argument and brings it into one form. */
export function parseFilter(value: unknown): TransactionFilter {
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidArgument('filter', 'filter must be an object');
  }
  const input = value as Record<string, unknown>;
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(FILTER_SCHEMA.properties, name)) {
      throw invalidArgument(`filter.${name}`, `filter has no field ${JSON.stringify(name)}`);
    }
  }

  const day = (name: string): string | undefined =>
    input[name] === undefined ? undefined : parseDay(input[name], `filter.${name}`);
  const names = (name: string): string[] | undefined => optionalTexts(input[name], `filter.${name}`);
  const currency = optionalString(input.currency, 'filter.currency', LABEL_MAX)?.trim();
  if (currency === '') throw invalidArgument('filter.currency', 'filter.currency must not be empty');

  const filter: TransactionFilter = {
    period: optionalChoice(input.period, 'filter.period', PERIOD_PRESETS),
    date_from: day('date_from'),
    date_to: day('date_to'),
    sources: optionalTexts(input.sources, 'filter.sources', parseLineSourceId),
    accounts: names('accounts'),
    cards: names('cards'),
    categories: names('categories'),
    state: optionalChoice(input.state, 'filter.state', STATES),
    needs_review: optionalBoolean(input.needs_review, 'filter.needs_review'),
    changed_since: day('changed_since'),
    merchants: names('merchants'),
    tags: names('tags'),
    currency: currency === undefined ? undefined : currencyCode(currency),
    direction: optionalChoice(input.direction, 'filter.direction', DIRECTIONS),
    amount_min: parseDecimal(input.amount_min, 'filter.amount_min'),
    amount_max: parseDecimal(input.amount_max, 'filter.amount_max'),
    counts_in_totals: optionalBoolean(input.counts_in_totals, 'filter.counts_in_totals'),
    marked_duplicate: optionalBoolean(input.marked_duplicate, 'filter.marked_duplicate'),
    hidden: optionalBoolean(input.hidden, 'filter.hidden'),
    has_account: optionalBoolean(input.has_account, 'filter.has_account'),
    has_card: optionalBoolean(input.has_card, 'filter.has_card'),
    has_merchant: optionalBoolean(input.has_merchant, 'filter.has_merchant'),
    has_tag: optionalBoolean(input.has_tag, 'filter.has_tag'),
    has_comment: optionalBoolean(input.has_comment, 'filter.has_comment'),
    has_statement_link: optionalBoolean(input.has_statement_link, 'filter.has_statement_link'),
    statements: names('statements'),
    evidence_changed: optionalBoolean(input.evidence_changed, 'filter.evidence_changed'),
    has_override: optionalBoolean(input.has_override, 'filter.has_override'),
    under_investigation: optionalBoolean(input.under_investigation, 'filter.under_investigation'),
    report_period: parseReportPeriod(input.report_period),
  };
  if (filter.period !== undefined && (filter.date_from ?? filter.date_to) !== undefined) {
    throw invalidArgument('filter.period', 'filter takes a period or dates, not both');
  }
  if (filter.date_from !== undefined && filter.date_to !== undefined && filter.date_from > filter.date_to) {
    throw invalidArgument('filter.date_from', 'filter.date_from must not be after filter.date_to');
  }
  if (filter.amount_min !== undefined && filter.amount_max !== undefined
    && Number(filter.amount_min) > Number(filter.amount_max)) {
    throw invalidArgument('filter.amount_min', 'filter.amount_min must not be above filter.amount_max');
  }
  return filter;
}

function parseReportPeriod(value: unknown): TransactionFilter['report_period'] {
  if (value === undefined) return undefined;
  const field = 'filter.report_period';
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidArgument(field, `${field} must be an object`);
  const input = value as Record<string, unknown>;
  const unknown = Object.keys(input).find((name) => name !== 'from' && name !== 'to');
  if (unknown !== undefined) throw invalidArgument(`${field}.${unknown}`, `${field} has no field ${JSON.stringify(unknown)}`);
  const day = (name: 'from' | 'to'): string | null =>
    input[name] === null ? null : parseDay(input[name], `${field}.${name}`);
  const [from, to] = [day('from'), day('to')];
  if (from !== null && to !== null && from > to) throw invalidArgument(`${field}.from`, `${field}.from must not be after ${field}.to`);
  return { from, to };
}

/** The filter as two are compared: names that count as the same are the same. */
export function comparedFilter(filter: TransactionFilter): TransactionFilter {
  const keys = (names: string[] | undefined): string[] | undefined => names && [...new Set(names.map(labelKey))].sort();
  return { ...filter, categories: keys(filter.categories), merchants: keys(filter.merchants), tags: keys(filter.tags) };
}

/** At most 14 whole digits, so a bound in minor units always fits SQLite's integers. */
function parseDecimal(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !/^\d{1,14}(\.\d{1,4})?$/.test(text)) {
    throw invalidArgument(field, `${field} must be a non-negative decimal with at most four digits after the point`);
  }
  // One form per value, so an equal filter keeps its cursor.
  const [whole, fraction = ''] = text.split('.');
  const digits = fraction.replace(/0+$/, '');
  return `${BigInt(whole)}${digits && `.${digits}`}`;
}
