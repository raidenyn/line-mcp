import { invalidArgument } from './errors';
import { parseText } from './validation';

/** The owner's word that a transaction is the same payment as another one, or (`null`) that it is none. */
export interface DuplicateMark {
  transaction_id: string;
  duplicate_of: string | null;
}

/** How many transactions a call marked, pointed elsewhere included, and unmarked. */
export interface MarkResult {
  marked: number;
  unmarked: number;
}

/** The result of entries that change a mark. */
export function markResult(changed: readonly DuplicateMark[]): MarkResult {
  const unmarked = changed.filter(({ duplicate_of: of }) => of === null).length;
  return { marked: changed.length - unmarked, unmarked };
}

/** The JSON Schema of the `duplicates` argument, for `tools/list`. The checks are in `parseMarks`. */
export const DUPLICATES_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['transaction_id', 'duplicate_of'],
    properties: {
      transaction_id: { type: 'string', description: 'The id of the row that is hidden and no longer counts.' },
      duplicate_of: { type: ['string', 'null'], description: 'The id of the row that stays. null takes the mark off again.' },
    },
  },
};

/** Checks the `duplicates` argument: at least one entry, no transaction twice, and none a duplicate of itself. */
export function parseMarks(value: unknown): DuplicateMark[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw invalidArgument('duplicates', 'duplicates must be a list of at least one entry');
  }
  const seen = new Set<string>();
  return value.map((entry: unknown, index) => {
    const field = `duplicates[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw invalidArgument(field, `${field} must be an object`);
    const input = entry as Record<string, unknown>;
    for (const name of Object.keys(input)) {
      if (!Object.hasOwn(DUPLICATES_SCHEMA.items.properties, name)) {
        throw invalidArgument(`${field}.${name}`, `an entry of duplicates has no field ${JSON.stringify(name)}`);
      }
    }
    const id = parseText(input.transaction_id, `${field}.transaction_id`);
    if (seen.has(id)) throw invalidArgument(`${field}.transaction_id`, `${field} names a transaction that an entry before it names`);
    seen.add(id);
    const of = input.duplicate_of === null ? null : parseText(input.duplicate_of, `${field}.duplicate_of`);
    if (of === id) throw invalidArgument(`${field}.duplicate_of`, `${field} makes a transaction a duplicate of itself`);
    return { transaction_id: id, duplicate_of: of };
  });
}
