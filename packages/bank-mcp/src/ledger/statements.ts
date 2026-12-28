/**
 * A structured bank statement as the owner's agent reads it from a bill: its
 * form, its arithmetic and the identity of its content. Pure; nothing here
 * reads or writes the ledger. Refusals name a path and never repeat a value
 * that was sent.
 */
import { createHash } from 'crypto';
import { invalidArgument } from './errors';
import { exactMinor, formatAmount, minorDigits } from './money';
import { canonicalJson } from './request-hash';
import { requirePrivateText } from './standalone';
import { isDay, normalizeCurrency, optionalBoolean, parseDay, requireString } from './validation';

export interface StatementEntry {
  page: number;
  transaction_date: string | null;
  transaction_time: string | null;
  posting_date: string | null;
  description: string;
  direction: 'debit' | 'credit';
  billed_amount: number;
  original_amount: number | null;
  original_currency: string | null;
  /** A line that the bill prints and does not post: in no sum. Only ever true, so that other bills stay as they are. */
  informational?: true;
}

export interface StatementSection {
  card_id: string | null;
  opening_balance: number | null;
  closing_balance: number | null;
  entries: StatementEntry[];
}

export interface Statement {
  account_id: string;
  statement_date: string;
  currency: string;
  bank_reference: string | null;
  period_from: string | null;
  period_to: string | null;
  period_basis: 'statement' | 'adjacent_statement' | 'owner' | null;
  page_count: number;
  /** Ascending. */
  pages: number[];
  opening_balance: number | null;
  closing_balance: number | null;
  sections: StatementSection[];
}

export interface Problem {
  code: 'missing_pages' | 'period_unknown' | 'incomplete_date' | 'balance_missing' | 'arithmetic' | 'sections_total';
  place?: string;
  pages?: number[];
  balance?: 'opening' | 'closing';
  expected?: string;
  stated?: string;
  difference?: string;
}

export interface Warning {
  code: 'posting_outside_period';
  place: string;
  posting_date: string;
  fits: string | null;
}

/** The arithmetic of one section or of the whole; amounts are texts in the currency of the statement. */
export interface Check {
  place: string;
  card_id: string | null;
  opening_balance: string | null;
  debits: string;
  credits: string;
  expected_closing_balance: string | null;
  closing_balance: string | null;
  difference: string | null;
}

/** What a statement covers, as far as overlap needs it. */
export interface Coverage {
  account: string;
  /** Card ids, `''` for the account itself. */
  cards: readonly string[];
  statement_date: string;
  period_from: string | null;
  period_to: string | null;
}

export const FIRST_STATEMENT_DAY = '2000-01-01';

const SECTIONS_MAX = 20;
const ENTRIES_MAX = 500;
const PAGES_MAX = 200;
const DESCRIPTION_MAX = 200;
const REFERENCE_MAX = 100;
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const BASES = ['statement', 'adjacent_statement', 'owner'] as const;
const DIRECTIONS = ['debit', 'credit'] as const;

const str = (description: string): object => ({ type: 'string', description });
const int = (description: string): object => ({ type: 'integer', description });
const balances = {
  opening_balance: str('Balance before the entries, a decimal text of any sign; leave it out when the bill has none.'),
  closing_balance: str('Balance after the entries, as opening_balance.'),
};

const ENTRY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['page', 'description', 'direction', 'billed_amount'],
  properties: {
    page: int('Page of the bill the entry is on.'),
    transaction_date: str('YYYY-MM-DD, or MM-DD while the year of the day is not settled.'),
    transaction_time: str('HH:MM or HH:MM:SS; only with transaction_date.'),
    posting_date: str('YYYY-MM-DD, or MM-DD while the year of the day is not settled.'),
    description: str('As printed, 1 to 200 characters. Never a full card number or a credential.'),
    direction: { type: 'string', enum: [...DIRECTIONS], description: '"debit" raises the balance owed, "credit" lowers it.' },
    billed_amount: str('A decimal above zero as a text, in the billing currency.'),
    original_amount: str('The amount in the currency of the purchase; only with original_currency.'),
    original_currency: str('ISO 4217 code of original_amount.'),
    informational: {
      type: 'boolean',
      description: 'true for a line that the bill prints and does not post, such as a purchase of an earlier bill shown again. It is in no sum and is never added.',
    },
  },
};

export const STATEMENT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['account_id', 'statement_date', 'currency', 'page_count', 'pages', 'sections'],
  properties: {
    account_id: str('Account id of manage_accounts list_accounts.'),
    statement_date: str('The date of the statement, YYYY-MM-DD.'),
    currency: str('The billing currency, ISO 4217.'),
    bank_reference: str('The bank\'s reference of the statement, 1 to 100 characters, when printed.'),
    period_from: str('First day of the period, YYYY-MM-DD.'),
    period_to: str('Last day of the period, YYYY-MM-DD.'),
    period_basis: { type: 'string', enum: [...BASES], description: 'Where the period comes from; only with a period date.' },
    page_count: int('Pages of the bill, 1 to 200.'),
    pages: { type: 'array', items: { type: 'integer' }, description: 'The pages that were read, each once.' },
    ...balances,
    sections: {
      type: 'array',
      minItems: 1,
      maxItems: SECTIONS_MAX,
      description: 'One section for each card; 500 entries in all sections together.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['entries'],
        properties: {
          card_id: str('Id of a card of the account; leave it out for the account itself.'),
          ...balances,
          entries: { type: 'array', items: ENTRY_SCHEMA },
        },
      },
    },
  },
};

type Fields = Record<string, unknown>;

/** The object at `path`, holding only the known fields and all required ones. */
function objectAt(value: unknown, path: string, schema: unknown): Fields {
  const { properties, required } = schema as { properties: Fields; required: string[] };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidArgument(path, `${path} must be an object`);
  }
  const fields = value as Fields;
  for (const [name, held] of Object.entries(fields)) {
    const field = `${path}.${name}`;
    if (!Object.hasOwn(properties, name)) throw invalidArgument(field, `${field} is not a field of a statement`);
    if (held === null) throw invalidArgument(field, `${field} must be left out instead of null`);
  }
  const missing = required.find((name) => fields[name] === undefined);
  if (missing !== undefined) throw invalidArgument(`${path}.${missing}`, `${path}.${missing} is required`);
  return fields;
}

function optional<T>(value: unknown, field: string, parse: (value: unknown, field: string) => T): T | null {
  return value === undefined ? null : parse(value, field);
}

function listAt(value: unknown, field: string, min: number, max: number): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    throw invalidArgument(field, `${field} must be a list of ${min} to ${max} items`);
  }
  return value;
}

function choiceAt<T extends string>(value: unknown, field: string, choices: readonly T[]): T {
  if (!(choices as readonly unknown[]).includes(value)) {
    throw invalidArgument(field, `${field} must be one of ${choices.join(', ')}`);
  }
  return value as T;
}

function integerAt(value: unknown, field: string, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw invalidArgument(field, `${field} must be an integer from 1 to ${max}`);
  }
  return value;
}

/** A shared check whose own message would repeat the value. */
function unrepeated<T>(field: string, expected: string, check: () => T): T {
  try {
    return check();
  } catch {
    throw invalidArgument(field, `${field} must be ${expected}`);
  }
}

const dayAt = (value: unknown, field: string): string =>
  unrepeated(field, 'a real calendar date written YYYY-MM-DD', () => parseDay(value, field));

const currencyAt = (value: unknown, field: string): string =>
  unrepeated(field, 'an ISO 4217 currency code', () => normalizeCurrency(value, field));

/** A complete day, or `MM-DD` of a leap year. */
function entryDayAt(value: unknown, field: string): string {
  const text = requireString(value, field);
  if (!isDay(/^\d{2}-\d{2}$/.test(text) ? `2000-${text}` : text)) {
    throw invalidArgument(field, `${field} must be a real calendar date written YYYY-MM-DD or MM-DD`);
  }
  return text;
}

function timeAt(value: unknown, field: string): string {
  const text = requireString(value, field);
  if (!TIME.test(text)) throw invalidArgument(field, `${field} must be a time written HH:MM or HH:MM:SS`);
  return text;
}

function textAt(value: unknown, field: string, max: number): string {
  const text = requireString(value, field).trim().replace(/\s+/g, ' ');
  if (text === '' || text.length > max) throw invalidArgument(field, `${field} must have 1 to ${max} characters`);
  requirePrivateText(text, field);
  return text;
}

function idAt(value: unknown, field: string): string {
  const text = requireString(value, field);
  if (text === '') throw invalidArgument(field, `${field} must not be empty`);
  return text;
}

const MAX_MINOR = BigInt(Number.MAX_SAFE_INTEGER);

function balanceAt(value: unknown, field: string, digits: number): number {
  const text = typeof value === 'string' ? value : '';
  const minor = exactMinor(text.replace(/^-/, ''), digits);
  if (minor === null || minor > MAX_MINOR) {
    throw invalidArgument(field, `${field} must be a decimal sent as a text, with at most ${digits} digits after the point and not too large to be stored exactly`);
  }
  return Number(text.startsWith('-') ? -minor : minor);
}

function amountAt(value: unknown, field: string, digits: number): number {
  const minor = typeof value === 'string' ? exactMinor(value, digits) : null;
  if (minor === null || minor <= 0n || minor > MAX_MINOR) {
    throw invalidArgument(field, `${field} must be a decimal above zero sent as a text, with at most ${digits} digits after the point and not too large to be stored exactly`);
  }
  return Number(minor);
}

function originalOf(fields: Fields, path: string): Pick<StatementEntry, 'original_amount' | 'original_currency'> {
  if (fields.original_amount === undefined && fields.original_currency === undefined) {
    return { original_amount: null, original_currency: null };
  }
  const missing = ['original_amount', 'original_currency'].find((name) => fields[name] === undefined);
  if (missing !== undefined) throw invalidArgument(`${path}.${missing}`, `${path}.${missing} is required with the other one`);
  const currency = currencyAt(fields.original_currency, `${path}.original_currency`);
  return {
    original_amount: amountAt(fields.original_amount, `${path}.original_amount`, minorDigits(currency)),
    original_currency: currency,
  };
}

interface Reading {
  digits: number;
  pages: ReadonlySet<number>;
}

function entryAt(value: unknown, path: string, reading: Reading): StatementEntry {
  const fields = objectAt(value, path, ENTRY_SCHEMA);
  const page = integerAt(fields.page, `${path}.page`, PAGES_MAX);
  if (!reading.pages.has(page)) throw invalidArgument(`${path}.page`, `${path}.page is not one of the pages read`);
  if (fields.transaction_time !== undefined && fields.transaction_date === undefined) {
    throw invalidArgument(`${path}.transaction_time`, `${path}.transaction_time needs a transaction_date`);
  }
  return {
    page,
    transaction_date: optional(fields.transaction_date, `${path}.transaction_date`, entryDayAt),
    transaction_time: optional(fields.transaction_time, `${path}.transaction_time`, timeAt),
    posting_date: optional(fields.posting_date, `${path}.posting_date`, entryDayAt),
    description: textAt(fields.description, `${path}.description`, DESCRIPTION_MAX),
    direction: choiceAt(fields.direction, `${path}.direction`, DIRECTIONS),
    billed_amount: amountAt(fields.billed_amount, `${path}.billed_amount`, reading.digits),
    ...originalOf(fields, path),
    ...(optionalBoolean(fields.informational, `${path}.informational`) === true ? { informational: true as const } : {}),
  };
}

function balancesOf(fields: Fields, path: string, digits: number): Pick<StatementSection, 'opening_balance' | 'closing_balance'> {
  const read = (value: unknown, field: string): number => balanceAt(value, field, digits);
  return {
    opening_balance: optional(fields.opening_balance, `${path}.opening_balance`, read),
    closing_balance: optional(fields.closing_balance, `${path}.closing_balance`, read),
  };
}

function sectionsAt(value: unknown, reading: Reading): StatementSection[] {
  const schema = (STATEMENT_SCHEMA.properties as { sections: { items: unknown } }).sections.items;
  const cards = new Set<string | null>();
  let entries = 0;
  return listAt(value, 'statement.sections', 1, SECTIONS_MAX).map((section, index) => {
    const path = `statement.sections[${index}]`;
    const fields = objectAt(section, path, schema);
    const card = optional(fields.card_id, `${path}.card_id`, idAt);
    if (cards.has(card)) throw invalidArgument(`${path}.card_id`, `${path}.card_id has a section already`);
    cards.add(card);
    const sent = listAt(fields.entries, `${path}.entries`, 0, Number.MAX_SAFE_INTEGER);
    entries += sent.length;
    if (entries > ENTRIES_MAX) {
      throw invalidArgument('statement.sections', `statement.sections must hold at most ${ENTRIES_MAX} entries together`);
    }
    return {
      card_id: card,
      ...balancesOf(fields, path, reading.digits),
      entries: sent.map((entry, at) => entryAt(entry, `${path}.entries[${at}]`, reading)),
    };
  });
}

function pagesAt(value: unknown, count: number): number[] {
  const pages = listAt(value, 'statement.pages', 1, count).map((page) => integerAt(page, 'statement.pages', count));
  if (new Set(pages).size !== pages.length) throw invalidArgument('statement.pages', 'statement.pages must name each page once');
  return pages.sort((a, b) => a - b);
}

function periodOf(fields: Fields): Pick<Statement, 'period_from' | 'period_to' | 'period_basis'> {
  const period_from = optional(fields.period_from, 'statement.period_from', dayAt);
  const period_to = optional(fields.period_to, 'statement.period_to', dayAt);
  const period_basis = optional(fields.period_basis, 'statement.period_basis', (value, field) => choiceAt(value, field, BASES));
  const dated = period_from !== null || period_to !== null;
  if (dated !== (period_basis !== null)) {
    const missing = dated ? 'statement.period_basis' : 'statement.period_from';
    throw invalidArgument(missing, `${missing} is required: a period and its period_basis come together`);
  }
  if (period_from !== null && period_to !== null && period_from > period_to) {
    throw invalidArgument('statement.period_to', 'statement.period_to must not be before period_from');
  }
  return { period_from, period_to, period_basis };
}

export function parseStatement(value: unknown): Statement {
  const fields = objectAt(value, 'statement', STATEMENT_SCHEMA);
  const account_id = idAt(fields.account_id, 'statement.account_id');
  const statement_date = dayAt(fields.statement_date, 'statement.statement_date');
  const currency = currencyAt(fields.currency, 'statement.currency');
  const bank_reference = optional(fields.bank_reference, 'statement.bank_reference', (v, f) => textAt(v, f, REFERENCE_MAX));
  const period = periodOf(fields);
  const page_count = integerAt(fields.page_count, 'statement.page_count', PAGES_MAX);
  const pages = pagesAt(fields.pages, page_count);
  const digits = minorDigits(currency);
  return {
    account_id, statement_date, currency, bank_reference, ...period, page_count, pages,
    ...balancesOf(fields, 'statement', digits),
    sections: sectionsAt(fields.sections, { digits, pages: new Set(pages) }),
  };
}

interface Placed {
  entry: StatementEntry;
  place: string;
}

function placedEntries(statement: Statement): Placed[] {
  return statement.sections.flatMap((section, index) =>
    section.entries.map((entry, at) => ({ entry, place: `sections[${index}].entries[${at}]` })));
}

function datedFields(statement: Statement): Array<[string, string | null]> {
  return [
    ['statement.statement_date', statement.statement_date],
    ['statement.period_from', statement.period_from],
    ['statement.period_to', statement.period_to],
    ...placedEntries(statement).flatMap(({ entry, place }): Array<[string, string | null]> => [
      [`statement.${place}.transaction_date`, entry.transaction_date],
      [`statement.${place}.posting_date`, entry.posting_date],
    ]),
  ];
}

/** Refuses a complete date before `FIRST_STATEMENT_DAY` or after `last`. */
export function requireDaysUpTo(statement: Statement, last: string): void {
  for (const [field, day] of datedFields(statement)) {
    if (isDay(day) && (day < FIRST_STATEMENT_DAY || day > last)) {
      throw invalidArgument(field, `${field} must be from ${FIRST_STATEMENT_DAY} to ${last}`);
    }
  }
}

function missingPages({ page_count, pages }: Statement): Problem[] {
  const read = new Set(pages);
  const missing = Array.from({ length: page_count }, (_, index) => index + 1).filter((page) => !read.has(page));
  return missing.length === 0 ? [] : [{ code: 'missing_pages', pages: missing }];
}

function periodUnknown({ period_from, period_to }: Statement): Problem[] {
  return period_from === null || period_to === null ? [{ code: 'period_unknown' }] : [];
}

/** Whether the bill posts the line: only such a one is counted. */
export const isPosted = ({ informational }: Pick<StatementEntry, 'informational'>): boolean => informational !== true;

function isIncomplete({ transaction_date, posting_date }: StatementEntry): boolean {
  const dates = [transaction_date, posting_date].filter((date) => date !== null);
  return dates.length === 0 || !dates.every(isDay);
}

function incompleteDates(statement: Statement): Problem[] {
  return placedEntries(statement)
    .filter(({ entry }) => isPosted(entry) && isIncomplete(entry))
    .map(({ place }) => ({ code: 'incomplete_date', place }));
}

/** One section or the whole, with exact sums of its entries. */
interface Part {
  place: string;
  card_id: string | null;
  opening: bigint | null;
  closing: bigint | null;
  debits: bigint;
  credits: bigint;
}

const exact = (balance: number | null): bigint | null => (balance === null ? null : BigInt(balance));

function partOf(place: string, card_id: string | null, balanced: Omit<StatementSection, 'card_id'>): Part {
  const sum = (direction: StatementEntry['direction']): bigint => balanced.entries
    .filter((entry) => isPosted(entry) && entry.direction === direction)
    .reduce((total, entry) => total + BigInt(entry.billed_amount), 0n);
  return {
    place, card_id, opening: exact(balanced.opening_balance), closing: exact(balanced.closing_balance),
    debits: sum('debit'), credits: sum('credit'),
  };
}

const worked = ({ opening, debits, credits }: Part): bigint | null => (opening === null ? null : opening + debits - credits);

function compared(expected: bigint, stated: bigint, digits: number): Required<Pick<Problem, 'expected' | 'stated' | 'difference'>> {
  return {
    expected: formatAmount(expected, digits),
    stated: formatAmount(stated, digits),
    difference: formatAmount(stated - expected, digits),
  };
}

function balanceMissing(parts: readonly Part[]): Problem[] {
  return parts
    .filter(({ opening, closing }) => opening === null || closing === null)
    .map(({ place }) => ({ code: 'balance_missing', place }));
}

function arithmetic(parts: readonly Part[], digits: number): Problem[] {
  return parts.flatMap((part): Problem[] => {
    const expected = worked(part);
    if (expected === null || part.closing === null || expected === part.closing) return [];
    return [{ code: 'arithmetic', place: part.place, ...compared(expected, part.closing, digits) }];
  });
}

function sectionsTotal(sections: readonly Part[], whole: Part, digits: number): Problem[] {
  return (['opening', 'closing'] as const).flatMap((balance): Problem[] => {
    const stated = whole[balance];
    const values = sections.map((section) => section[balance]);
    if (stated === null || values.includes(null)) return [];
    const expected = (values as bigint[]).reduce((total, value) => total + value, 0n);
    return expected === stated ? [] : [{ code: 'sections_total', balance, ...compared(expected, stated, digits) }];
  });
}

function checkOf(part: Part, digits: number): Check {
  const text = (amount: bigint | null): string | null => (amount === null ? null : formatAmount(amount, digits));
  const expected = worked(part);
  return {
    place: part.place,
    card_id: part.card_id,
    opening_balance: text(part.opening),
    debits: formatAmount(part.debits, digits),
    credits: formatAmount(part.credits, digits),
    expected_closing_balance: text(expected),
    closing_balance: text(part.closing),
    difference: expected === null || part.closing === null ? null : text(part.closing - expected),
  };
}

/** The day of the same month and day that lies in the period, if a year of it has one. */
function fitting(day: string, from: string, to: string): string | null {
  const years = Array.from({ length: Number(to.slice(0, 4)) - Number(from.slice(0, 4)) + 1 }, (_, index) => Number(from.slice(0, 4)) + index);
  return years.map((year) => `${year}${day.slice(4)}`).find((date) => isDay(date) && date >= from && date <= to) ?? null;
}

function postingWarnings(statement: Statement): Warning[] {
  const { period_from: from, period_to: to } = statement;
  if (from === null || to === null) return [];
  const posted = placedEntries(statement).filter(({ entry }) => isPosted(entry));
  return posted.flatMap(({ entry: { posting_date: day }, place }): Warning[] => {
    if (day === null || !isDay(day) || (day >= from && day <= to)) return [];
    return [{ code: 'posting_outside_period', place, posting_date: day, fits: fitting(day, from, to) }];
  });
}

export function checkStatement(statement: Statement): { problems: Problem[]; warnings: Warning[]; checks: Check[] } {
  const digits = minorDigits(statement.currency);
  const sections = statement.sections.map((section, index) => partOf(`sections[${index}]`, section.card_id, section));
  const whole = partOf('statement', null, { ...statement, entries: statement.sections.flatMap((section) => section.entries) });
  const parts = [...sections, whole];
  return {
    problems: [
      ...missingPages(statement),
      ...periodUnknown(statement),
      ...incompleteDates(statement),
      ...balanceMissing(parts),
      ...arithmetic(parts, digits),
      ...sectionsTotal(sections, whole, digits),
    ],
    warnings: postingWarnings(statement),
    checks: parts.map((part) => checkOf(part, digits)),
  };
}

export function stateOf(problems: readonly Problem[]): 'open' | 'draft' {
  return problems.length === 0 ? 'open' : 'draft';
}

/** The cards of a statement, sorted, `''` for the account itself. */
export function cardsOf(statement: Statement): string[] {
  return statement.sections.map((section) => section.card_id ?? '').sort();
}

const inOrder = (values: readonly unknown[]): string[] => values.map(canonicalJson).sort();

/** The identity of what a statement says, whatever the order of its sections and entries. */
export function contentHash(statement: Statement): string {
  const sections = statement.sections.map((section) => ({ ...section, entries: inOrder(section.entries) }));
  return createHash('sha256').update(canonicalJson({ ...statement, sections: inOrder(sections) })).digest('hex');
}

function saidByEntry(entry: StatementEntry): string {
  return canonicalJson({
    transaction_date: entry.transaction_date, transaction_time: entry.transaction_time, posting_date: entry.posting_date,
    description: entry.description, direction: entry.direction, billed_amount: entry.billed_amount,
    original_amount: entry.original_amount, original_currency: entry.original_currency,
    informational: entry.informational === true,
  });
}

/**
 * What a bill says, whatever the order of its sections and entries. Page numbers and the basis of the period are
 * how it was read, not what it says. It names each field, since a statement that is read back carries more.
 */
export function saidBy(statement: Statement): string {
  const sections = statement.sections.map((section) => canonicalJson({
    card_id: section.card_id, opening_balance: section.opening_balance, closing_balance: section.closing_balance,
    entries: section.entries.map(saidByEntry).sort(),
  }));
  return canonicalJson({
    statement_date: statement.statement_date, bank_reference: statement.bank_reference, currency: statement.currency,
    period_from: statement.period_from, period_to: statement.period_to,
    opening_balance: statement.opening_balance, closing_balance: statement.closing_balance, sections: sections.sort(),
  });
}

function sharesCoverage(a: Coverage, b: Coverage): boolean {
  if (a.cards.some((card) => card !== '' && b.cards.includes(card))) return true;
  return a.account === b.account && (a.cards.includes('') || b.cards.includes(''));
}

function sharesDays(a: Coverage, b: Coverage): boolean {
  if (a.statement_date === b.statement_date) return true;
  if (a.period_from === null || a.period_to === null || b.period_from === null || b.period_to === null) return false;
  return a.period_from <= b.period_to && b.period_from <= a.period_to;
}

export function overlaps(a: Coverage, b: Coverage): boolean {
  return sharesCoverage(a, b) && sharesDays(a, b);
}
