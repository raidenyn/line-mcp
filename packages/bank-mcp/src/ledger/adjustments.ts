import { invalidArgument } from './errors';
import { holdsCardNumber } from './standalone';
import { LIST_MAX, optionalChoice, requireString } from './validation';

const OPERATIONS = ['hide', 'restore', 'assign', 'revert'] as const;
const TARGETS = ['account_id', 'card_id'] as const;
const TEXT_MAX = 500;

/** One adjustment of a transaction, checked. */
export interface Adjustment {
  transaction_id: string;
  /** The revision the owner saw. */
  expected_revision: number;
  operation: (typeof OPERATIONS)[number];
  /** Where `assign` puts the transaction, `null` for every other operation. */
  target: { kind: 'account' | 'card'; id: string } | null;
  reason: string;
  evidence: string;
}

export interface AdjustResult {
  adjusted: Array<{
    transaction_id: string; revision: number; hidden: boolean;
    /** What `assign` and `revert` show now. */
    date?: string; occurred_at?: number | null; account_id?: string | null; card_id?: string | null;
  }>;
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
      transaction_id: text('The id of a row of list_transactions. "hide" and "restore" take one with origin "manual" or "statement", "assign" one with origin "line".'),
      expected_revision: { type: 'integer', minimum: 1, description: 'The revision of the row that the owner saw.' },
      operation: { type: 'string', enum: [...OPERATIONS], description: '"hide" takes an added payment out of lists and totals, "restore" brings it back. "assign" puts a row of a bank message that has no account under one. "revert" takes away the purchase date and the assigned account that lie over a row.' },
      account_id: text('For "assign" without a card: an account id of manage_accounts.'),
      card_id: text('For "assign" of a card: a card id of manage_accounts. "assign" needs account_id or card_id, one of the two.'),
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
  return value.map((entry, index) => {
    const adjustment = parseEntry(entry, `adjustments[${index}]`);
    if (seen.has(adjustment.transaction_id)) {
      const field = `adjustments[${index}].transaction_id`;
      throw invalidArgument(field, `${field} names a transaction that another entry names`);
    }
    seen.add(adjustment.transaction_id);
    return adjustment;
  });
}

/** What an adjustment changed: `hidden` alone for `hide` and `restore`, else what the transaction showed. */
export interface AdjustmentValues {
  hidden?: boolean;
  linked?: boolean;
  date?: string;
  occurred_at?: number | null;
  account_id?: string | null;
  card_id?: string | null;
}

/** One stored adjustment of a transaction, as `list_transactions` shows it. */
export interface AdjustmentRecord {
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
