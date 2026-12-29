import { parseProof } from './adjustments';
import { invalidArgument } from './errors';
import { holdsCardNumber } from './standalone';
import { LIST_MAX, normalizeCurrency, optionalBoolean, optionalChoice, parseDay, requireString } from './validation';
import { exactMinor, minorDigits } from './money';
import type { AddedEntry } from './statement-additions';
import type { Target } from './statement-links';

/** A payment the owner reports that no bank message does, checked and in stored form. */
export interface AddedTransaction {
  account_id: string;
  card_id: string | null;
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM` or `HH:MM:SS`, `null` when only the day is known. */
  time: string | null;
  description: string;
  direction: 'in' | 'out';
  /** Minor units, above zero. */
  amount: number;
  currency: string;
}

/** The tools that add and adjust rows, for the answer of a server that has turned them off. */
export const ADDING = 'Adding and adjusting transactions';
/** No payment is added for an earlier day. */
export const FIRST_ADDED_DAY = '2000-01-01';

const DIRECTIONS = ['in', 'out'] as const;
const DESCRIPTION_MAX = 200;
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const text = (description: string): object => ({ type: 'string', description });

export const ADDITIONS_SCHEMA = {
  type: 'array',
  minItems: 1,
  maxItems: LIST_MAX,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['account_id', 'date', 'description', 'direction', 'amount', 'currency'],
    properties: {
      account_id: text('Account id of manage_accounts list_accounts, with or without LINE.'),
      card_id: text('Id of a card of that account, when it paid.'),
      date: text('The day of the payment, YYYY-MM-DD, from 2000-01-01 to tomorrow.'),
      time: text('HH:MM or HH:MM:SS in the timezone of the account. Leave it out when unknown.'),
      description: text('What was paid, 1 to 200 characters. Merchants of manage_merchants match it.'),
      direction: { type: 'string', enum: [...DIRECTIONS], description: '"out" for money paid, "in" for money received.' },
      amount: text('A decimal above zero as a text, such as "350.00", with at most the digits of the currency.'),
      currency: text('ISO 4217 code, such as THB.'),
    },
  },
};

export const ENTRIES_SCHEMA = {
  type: 'array',
  minItems: 1,
  maxItems: LIST_MAX,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['entry_id'],
    properties: {
      entry_id: text('An entry_id of the current version of the statement, as compare shows it.'),
      date: text('The purchase day the owner gives, YYYY-MM-DD, only for an entry that prints none.'),
      owner_confirmed: { type: 'boolean', description: 'true: the owner says that no payment in the ledger is this posting, after they saw the candidates and the counts of gaps.' },
      reason: { type: 'string', description: 'With owner_confirmed only: why, in their words. 1 to 500 characters and no full card number.' },
    },
  },
};

/** The two forms of an addition: payments the owner reports, or entries of a saved statement. */
export type Addition = { transactions: AddedTransaction[] } | { target: Target; entries: AddedEntry[] };

/** Minor units of an exact decimal above zero, `null` for anything else. It never rounds. */
export function exactAmount(value: string, digits: number): number | null {
  const minor = exactMinor(value, digits);
  return minor !== null && minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

export function parseAmount(value: unknown, field: string, currency: string): number {
  if (typeof value !== 'string') throw invalidArgument(field, `${field} must be a decimal sent as a text, such as "350.00"`);
  const digits = minorDigits(currency);
  const amount = exactAmount(value, digits);
  if (amount === null) {
    throw invalidArgument(field, `${field} must be a decimal above zero with at most ${digits} digits after the point for ${currency}`);
  }
  return amount;
}

function parseDescription(value: unknown, field: string): string {
  const description = requireString(value, field).trim().replace(/\s+/g, ' ');
  if (description === '' || description.length > DESCRIPTION_MAX) {
    throw invalidArgument(field, `${field} must have 1 to ${DESCRIPTION_MAX} characters`);
  }
  if (holdsCardNumber(description)) {
    throw invalidArgument(field, `${field} must not hold a full card number; its last digits are enough`);
  }
  return description;
}

export function parseTime(value: unknown, field: string): string | null {
  if (value === undefined) return null;
  const time = requireString(value, field);
  if (!TIME.test(time)) throw invalidArgument(field, `${field} must be written HH:MM or HH:MM:SS`);
  return time;
}

function parseDirection(value: unknown, field: string): 'in' | 'out' {
  const direction = optionalChoice(value, field, DIRECTIONS);
  if (direction === undefined) throw invalidArgument(field, `${field} is required`);
  return direction;
}

function parseEntry(value: unknown, place: string): AddedTransaction {
  const input = fieldsOf(value, place, ADDITIONS_SCHEMA.items.properties);
  const at = (name: string): string => `${place}.${name}`;
  const account = requireString(input.account_id, at('account_id'));
  const card = input.card_id === undefined ? null : requireString(input.card_id, at('card_id'));
  const date = parseDay(input.date, at('date'));
  const time = parseTime(input.time, at('time'));
  const description = parseDescription(input.description, at('description'));
  const direction = parseDirection(input.direction, at('direction'));
  const currency = normalizeCurrency(input.currency, at('currency'));
  const amount = parseAmount(input.amount, at('amount'), currency);
  return { account_id: account, card_id: card, date, time, description, direction, amount, currency };
}

/** An object with no field that its schema does not have. */
function fieldsOf(value: unknown, place: string, properties: object): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidArgument(place, `${place} must be an object`);
  }
  const input = value as Record<string, unknown>;
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(properties, name)) {
      throw invalidArgument(`${place}.${name}`, `an entry has no field ${JSON.stringify(name)}`);
    }
  }
  return input;
}

function parseAddedEntry(value: unknown, place: string): AddedEntry {
  const input = fieldsOf(value, place, ENTRIES_SCHEMA.items.properties);
  const confirmed = optionalBoolean(input.owner_confirmed, `${place}.owner_confirmed`) ?? false;
  if (!confirmed && input.reason !== undefined) throw invalidArgument(`${place}.reason`, 'a reason needs owner_confirmed: true');
  return {
    owner_confirmed: confirmed,
    reason: confirmed ? parseProof(input.reason, `${place}.reason`) : null,
    entry_id: requireString(input.entry_id, `${place}.entry_id`),
    date: input.date === undefined ? null : parseDay(input.date, `${place}.date`),
  };
}

/** The `entries` of `add_transactions`, none named twice; needs no store. */
export function parseEntries(value: unknown): AddedEntry[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > LIST_MAX) {
    throw invalidArgument('entries', `entries must be a list of 1 to ${LIST_MAX} entries`);
  }
  const entries = value.map((entry, index) => parseAddedEntry(entry, `entries[${index}]`));
  const seen = new Set<string>();
  entries.forEach(({ entry_id }, index) => {
    if (seen.has(entry_id)) throw invalidArgument(`entries[${index}].entry_id`, 'two entries name one entry_id');
    seen.add(entry_id);
  });
  return entries;
}

const ENTRY_ARGUMENTS = ['statement_id', 'comparison_token', 'entries'] as const;

/** Either `transactions`, or all of the three arguments of entries. */
export function parseAddition(input: Record<string, unknown>): Addition {
  const missing = ENTRY_ARGUMENTS.filter((name) => input[name] === undefined);
  if (missing.length === ENTRY_ARGUMENTS.length) return { transactions: parseAdditions(input.transactions) };
  if (input.transactions !== undefined) {
    throw invalidArgument('transactions', `send transactions, or ${ENTRY_ARGUMENTS.join(', ')}, not both`);
  }
  if (missing.length > 0) throw invalidArgument(missing[0], `${missing[0]} is required with the entries of a statement`);
  return {
    target: {
      statementId: requireString(input.statement_id, 'statement_id'),
      token: requireString(input.comparison_token, 'comparison_token'),
    },
    entries: parseEntries(input.entries),
  };
}

/** The `transactions` of `add_transactions`; needs no store. */
export function parseAdditions(value: unknown): AddedTransaction[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > LIST_MAX) {
    throw invalidArgument('transactions', `transactions must be a list of 1 to ${LIST_MAX} entries`);
  }
  return value.map((entry, index) => parseEntry(entry, `transactions[${index}]`));
}
