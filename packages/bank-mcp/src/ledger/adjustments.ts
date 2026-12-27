import { invalidArgument } from './errors';
import { holdsCardNumber } from './standalone';
import { LIST_MAX, optionalChoice, requireString } from './validation';

const OPERATIONS = ['hide', 'restore'] as const;
const TEXT_MAX = 500;

/** One adjustment of a transaction, checked. */
export interface Adjustment {
  transaction_id: string;
  /** The revision the owner saw. */
  expected_revision: number;
  operation: (typeof OPERATIONS)[number];
  reason: string;
  evidence: string;
}

export interface AdjustResult {
  adjusted: Array<{ transaction_id: string; revision: number; hidden: boolean }>;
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
      transaction_id: text('The id of an added payment, a row of list_transactions with origin "manual".'),
      expected_revision: { type: 'integer', minimum: 1, description: 'The revision of the row that the owner saw.' },
      operation: { type: 'string', enum: [...OPERATIONS], description: '"hide" takes the payment out of lists and totals, "restore" brings it back.' },
      reason: text('Why, 1 to 500 characters.'),
      evidence: text('What it rests on, such as what the owner said, 1 to 500 characters.'),
    },
  },
};

function parseProof(value: unknown, field: string): string {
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
  return {
    transaction_id: requireString(input.transaction_id, at('transaction_id')),
    expected_revision: parseRevision(input.expected_revision, at('expected_revision')),
    operation: parseOperation(input.operation, at('operation')),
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

/** One stored adjustment of a transaction, as `list_transactions` shows it. */
export interface AdjustmentRecord {
  operation: string;
  actor: string;
  reason: string;
  evidence: string;
  at: number;
  /** The revision of the transaction after it. */
  revision: number;
  old_values: { hidden: boolean };
  new_values: { hidden: boolean };
}
