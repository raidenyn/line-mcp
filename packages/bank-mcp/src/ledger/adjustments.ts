import type { Outcome } from './open-investigations';
import { parseAmount, parseTime } from './additions';
import { invalidArgument } from './errors';
import type { DeferredTo } from './statement-deferrals';
import { exactMinor } from './money';
import type { MoneyValues, SettledValues, ShownCorrection } from './overrides';
import { holdsCardNumber } from './standalone';
import { LIST_MAX, normalizeCurrency, optionalChoice, parseDay, requireString } from './validation';

const OPERATIONS = ['hide', 'restore', 'assign', 'revert', 'pair_refund', 'unpair_refund', 'set_settlement', 'unset_settlement', 'accept_evidence', 'correct'] as const;
const TARGETS = ['account_id', 'card_id'] as const;
const REFUND = ['refund_id', 'refund_revision'] as const;
const SETTLING = ['link_id', 'owner_confirmed', 'adopt_original'] as const;
const TEXT_MAX = 500;
const CORRECTION_FIELDS = ['amount', 'currency', 'date', 'time'] as const;
/** Without a named currency the amount is checked against the shown one later, which has at most this many digits. */
const DIGITS_MAX = 4;

/** The checked texts of a `correction`; an absent field is `null`. */
export interface CorrectionInput {
  amount: string | null;
  currency: string | null;
  date: string | null;
  time: string | null;
}

/** One adjustment of a transaction, checked. */
export interface Adjustment {
  transaction_id: string;
  /** The revision the owner saw. */
  expected_revision: number;
  operation: (typeof OPERATIONS)[number];
  /** Where `assign` puts the transaction, `null` for every other operation. */
  target: { kind: 'account' | 'card'; id: string } | null;
  /** The refund of the purchase that `pair_refund` names, `null` for every other operation. */
  refund: { id: string; expected_revision: number } | null;
  /** The link whose billed amount `set_settlement` takes, `null` for every other operation. */
  link_id: string | null;
  /** The owner said yes to this settlement; `false` for every other operation. */
  owner_confirmed: boolean;
  /** `set_settlement` also lays the original of the entry over the amount and currency; `false` for every other operation. */
  adopt_original: boolean;
  /** What `correct` lays over the payment, `null` for every other operation. */
  correction: CorrectionInput | null;
  reason: string;
  evidence: string;
}

export interface AdjustResult {
  adjusted: Array<{
    transaction_id: string; revision: number; hidden: boolean;
    /** What `assign` and `revert` show now. */
    date?: string; occurred_at?: number | null; account_id?: string | null; card_id?: string | null;
    /** `false` after `accept_evidence`. */
    evidence_changed?: boolean;
    /** What the message or addition says under a correction, `null` after a revert. */
    corrected?: ShownCorrection | null;
    /** The other side of a pair that was made or undone. */
    refund?: { transaction_id: string; revision: number };
    /** The investigation that a restore, correction or revert opened again. */
    investigation?: { investigation_id: string; revision: number };
  } & Partial<SettledValues>>;
}

const text = (description: string): object => ({ type: 'string', description });

export const ADJUSTMENTS_SCHEMA = {
  type: 'array',
  minItems: 1,
  maxItems: LIST_MAX,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['transaction_id', 'expected_revision', 'operation', 'reason', 'evidence'],
    properties: {
      transaction_id: text('The id of a row of list_transactions. "hide" and "restore" take any row, "assign" one with origin "line".'),
      expected_revision: { type: 'integer', minimum: 1, description: 'The revision of the row that the owner saw.' },
      operation: { type: 'string', enum: [...OPERATIONS], description: '"hide" takes a payment, or a bank alert that is no payment, out of lists, review and totals, only when the owner says so; a changed message brings a hidden alert back into the review, never into totals. "restore" brings it back. "assign" puts a row of a bank message that has no account under one. "revert" takes away the purchase date, the correction, the settlement and the assigned account that lie over a row. "correct" lays what the owner says is right, the correction, over the amount, currency, day or time of a payment; what its message says is kept. "pair_refund" ties a purchase to its full refund, the refund_id, so that the two cancel in a period that holds both; "unpair_refund" takes the tie back, by either side. "set_settlement" counts a linked purchase at the amount the bank billed, which the server takes from the entry of link_id; "unset_settlement" takes that back. With adopt_original, "set_settlement" also counts the purchase in the original amount and currency that the bill prints, and "unset_settlement" takes all three back. "accept_evidence" keeps what was decided about a row whose message changed (evidence_changed: true): a link, an assignment, a correction, a hiding or a duplicate mark; send it only after the owner saw what the message says now and said that the decision still holds. It changes no amount, day, account or total.' },
      account_id: text('For "assign" without a card: an account id of manage_accounts.'),
      card_id: text('For "assign" of a card: a card id of manage_accounts. "assign" needs account_id or card_id, one of the two.'),
      refund_id: text('For "pair_refund": the id of the credit that refunds the purchase named by transaction_id in full.'),
      refund_revision: { type: 'integer', minimum: 1, description: 'For "pair_refund": the revision of the credit that the owner saw.' },
      link_id: text('For "set_settlement": the link_id of the statement_links of the row, the link whose billed amount it takes.'),
      owner_confirmed: { type: 'boolean', description: 'For "set_settlement": true only when the owner said yes to this settlement, after you showed them why the comparison does not allow it by itself. adopt_original needs it.' },
      adopt_original: { type: 'boolean', description: 'For "set_settlement": true when the payment has only the base currency, the bill prints another original, and the owner said yes to counting it with that original. The server takes the amount, the currency and the billed amount from the entry. Needs owner_confirmed: true.' },
      correction: {
        type: 'object',
        additionalProperties: false,
        description: 'For "correct": at least one of the fields, only with what the owner said is right.',
        properties: {
          amount: text('The right amount, above zero, as a decimal text such as "125.00"; in currency, or else in the currency the row shows.'),
          currency: text('ISO 4217 code of the amount; only with amount.'),
          date: text('The right day, YYYY-MM-DD, in the timezone of the source.'),
          time: text('The right time, HH:MM or HH:MM:SS, in the timezone of the source; only with date. Without it the row has no time.'),
        },
      },
      reason: text('Why, 1 to 500 characters.'),
      evidence: text('What it rests on, such as what the owner said, 1 to 500 characters.'),
    },
  },
};

export function parseProof(value: unknown, field: string): string {
  const proof = requireString(value, field).trim();
  if (proof === '' || proof.length > TEXT_MAX) throw invalidArgument(field, `${field} must have 1 to ${TEXT_MAX} characters`);
  if (holdsCardNumber(proof)) throw invalidArgument(field, `${field} must not hold a full card number; its last digits are enough`);
  return proof;
}

function parseRevision(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) throw invalidArgument(field, `${field} must be an integer of at least 1`);
  return value as number;
}

function parseOperation(value: unknown, field: string): Adjustment['operation'] {
  const operation = optionalChoice(value, field, OPERATIONS);
  if (operation === undefined) throw invalidArgument(field, `${field} is required`);
  return operation;
}

/** `assign` names exactly one record to put the transaction under; no other operation names one. */
function parseTarget(input: Record<string, unknown>, operation: Adjustment['operation'], place: string): Adjustment['target'] {
  const given = TARGETS.filter((name) => input[name] !== undefined);
  if (operation !== 'assign') {
    if (given.length === 0) return null;
    const field = `${place}.${given[0]}`;
    throw invalidArgument(field, `${field} is only for the operation assign`);
  }
  if (given.length !== 1) {
    const field = `${place}.${given.length === 0 ? 'account_id' : 'card_id'}`;
    throw invalidArgument(field, `assign needs account_id or card_id, one of the two`);
  }
  return { kind: given[0] === 'card_id' ? 'card' : 'account', id: requireString(input[given[0]], `${place}.${given[0]}`) };
}

/** `pair_refund` names the credit and its revision; no other operation names one. */
function parseRefund(input: Record<string, unknown>, operation: Adjustment['operation'], place: string): Adjustment['refund'] {
  if (operation !== 'pair_refund') {
    const given = REFUND.find((name) => input[name] !== undefined);
    if (given === undefined) return null;
    const field = `${place}.${given}`;
    throw invalidArgument(field, `${field} is only for the operation pair_refund`);
  }
  return {
    id: requireString(input.refund_id, `${place}.refund_id`),
    expected_revision: parseRevision(input.refund_revision, `${place}.refund_revision`),
  };
}

/** A field that is true or false, absent as `false`. */
function parseFlag(input: Record<string, unknown>, name: string, place: string): boolean {
  const value = input[name];
  if (value !== undefined && typeof value !== 'boolean') {
    const field = `${place}.${name}`;
    throw invalidArgument(field, `${field} must be true or false`);
  }
  return value === true;
}

/** `set_settlement` names its link and may carry the owner's yes and the adoption; no other operation has any. */
function parseSettling(
  input: Record<string, unknown>, operation: Adjustment['operation'], place: string,
): Pick<Adjustment, 'link_id' | 'owner_confirmed' | 'adopt_original'> {
  if (operation !== 'set_settlement') {
    const given = SETTLING.find((name) => input[name] !== undefined);
    if (given === undefined) return { link_id: null, owner_confirmed: false, adopt_original: false };
    const field = `${place}.${given}`;
    throw invalidArgument(field, `${field} is only for the operation set_settlement`);
  }
  const confirmed = parseFlag(input, 'owner_confirmed', place);
  const adopts = parseFlag(input, 'adopt_original', place);
  if (adopts && !confirmed) {
    const field = `${place}.owner_confirmed`;
    throw invalidArgument(field, `${field} must be true with adopt_original: only the owner says which original the payment has`);
  }
  return { link_id: requireString(input.link_id, `${place}.link_id`), owner_confirmed: confirmed, adopt_original: adopts };
}

/** A named field of a correction, checked by `read`; `null` when it is absent. */
const optionally = <T>(value: unknown, field: string, read: (value: unknown, field: string) => T): T | null =>
  (value === undefined ? null : read(value, field));

/**
 * A decimal text above zero; with a named currency, with at most its digits and no larger than a row holds. Without one, the currency
 * that the row shows decides both later.
 */
function checkedAmount(value: unknown, field: string, currency: string | null): string {
  if (currency !== null) parseAmount(value, field, currency);
  else if (typeof value !== 'string' || (exactMinor(value, DIGITS_MAX) ?? 0n) === 0n) {
    throw invalidArgument(field, `${field} must be a decimal above zero sent as a text, such as "125.00"`);
  }
  return value as string;
}

function correctionObject(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) {
    throw invalidArgument(field, `${field} must be an object with at least one of ${CORRECTION_FIELDS.join(', ')}`);
  }
  const unknown = Object.keys(value).find((name) => !(CORRECTION_FIELDS as readonly string[]).includes(name));
  if (unknown !== undefined) throw invalidArgument(`${field}.${unknown}`, `correction has no field ${JSON.stringify(unknown)}`);
  return value as Record<string, unknown>;
}

/** `correct` names what is right; no other operation names anything. */
function parseCorrection(input: Record<string, unknown>, operation: Adjustment['operation'], place: string): Adjustment['correction'] {
  const field = `${place}.correction`;
  if (operation !== 'correct') {
    if (input.correction === undefined) return null;
    throw invalidArgument(field, `${field} is only for the operation correct`);
  }
  const given = correctionObject(input.correction, field);
  const at = (name: string): string => `${field}.${name}`;
  for (const [name, needs] of [['currency', 'amount'], ['time', 'date']] as const) {
    if (given[name] !== undefined && given[needs] === undefined) throw invalidArgument(at(name), `${at(name)} is only with ${needs}`);
  }
  const currency = optionally(given.currency, at('currency'), normalizeCurrency);
  return {
    amount: optionally(given.amount, at('amount'), (value, path) => checkedAmount(value, path, currency)),
    currency,
    date: optionally(given.date, at('date'), parseDay),
    time: optionally(given.time, at('time'), parseTime),
  };
}

function parseEntry(value: unknown, place: string): Adjustment {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidArgument(place, `${place} must be an object`);
  }
  const input = value as Record<string, unknown>;
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(ADJUSTMENTS_SCHEMA.items.properties, name)) {
      throw invalidArgument(`${place}.${name}`, `an entry has no field ${JSON.stringify(name)}`);
    }
  }
  const at = (name: string): string => `${place}.${name}`;
  const transaction = requireString(input.transaction_id, at('transaction_id'));
  const expected = parseRevision(input.expected_revision, at('expected_revision'));
  const operation = parseOperation(input.operation, at('operation'));
  return {
    transaction_id: transaction,
    expected_revision: expected,
    operation,
    target: parseTarget(input, operation, place),
    refund: parseRefund(input, operation, place),
    ...parseSettling(input, operation, place),
    correction: parseCorrection(input, operation, place),
    reason: parseProof(input.reason, at('reason')),
    evidence: parseProof(input.evidence, at('evidence')),
  };
}

/** The `adjustments` of `adjust_transactions`, each transaction at most once; needs no store. */
export function parseAdjustments(value: unknown): Adjustment[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > LIST_MAX) {
    throw invalidArgument('adjustments', `adjustments must be a list of 1 to ${LIST_MAX} entries`);
  }
  const seen = new Set<string>();
  const once = (id: string, field: string): void => {
    if (seen.has(id)) throw invalidArgument(field, `${field} names a transaction that the call names already`);
    seen.add(id);
  };
  return value.map((entry, index) => {
    const adjustment = parseEntry(entry, `adjustments[${index}]`);
    once(adjustment.transaction_id, `adjustments[${index}].transaction_id`);
    if (adjustment.refund) once(adjustment.refund.id, `adjustments[${index}].refund_id`);
    return adjustment;
  });
}

/** What an adjustment changed: `hidden` alone for `hide` and `restore`, else what the transaction showed. */
export interface AdjustmentValues {
  hidden?: boolean;
  evidence_changed?: boolean;
  linked?: boolean;
  /** The id of the other side of a refund pair. */
  refund_pair?: string | null;
  date?: string;
  occurred_at?: number | null;
  account_id?: string | null;
  card_id?: string | null;
  /** The amount and currency that the row shows, when an adoption is involved. */
  amount?: MoneyValues['amount'];
  currency?: MoneyValues['currency'];
  /** The value that the row shows, and the entry of its settlement, when a settlement is involved. */
  base_amount?: MoneyValues['base_amount'];
  rate?: MoneyValues['rate'];
  settled_entry?: MoneyValues['settled_entry'];
  under_investigation?: boolean;
  investigation_id?: string;
  entry_id?: string | null;
  outcome?: Outcome;
  /** Of `defer` and `undefer`: whether the statement holds the payment deferred, and to where. */
  deferred?: boolean;
  statement_id?: string;
  to?: DeferredTo;
}

/** One stored adjustment of a transaction, as `list_transactions` shows it. */
export interface AdjustmentRecord {
  /** Of a settlement that a newer bill made: who says that it is the newer one. */
  order_basis?: string;
  operation: string;
  actor: string;
  reason: string;
  evidence: string;
  at: number;
  /** The revision of the transaction after it. */
  revision: number;
  old_values: AdjustmentValues;
  new_values: AdjustmentValues;
}
