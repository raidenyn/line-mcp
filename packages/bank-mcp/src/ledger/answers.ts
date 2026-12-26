import type { Acknowledged } from './acknowledge';
import type { CommentEntry, CommentResult } from './comments';
import type { CorrectionDecision, DecisionResult } from './corrections';
import type { DuplicateMark, MarkResult } from './duplicates';
import { invalidArgument } from './errors';
import { UNCATEGORISED } from './filter';
import type { TagEntry, TagResult } from './tags';
import { labelKey, optionalBoolean, parseText } from './validation';

/** The owner's answer for one transaction; what is not given stays as it is. A reversal may be named by its id alone. */
export interface Answer {
  transaction_id: string;
  /** The name of one of the owner's categories. */
  category?: string;
  refunded?: boolean;
}

/** One call of `classify_transactions`, stored whole or not at all. */
export interface ClassifyRequest {
  answers?: readonly Answer[];
  tags?: readonly TagEntry[];
  /** Pages the owner was shown, whose automatic categories they accept. */
  acknowledge?: readonly Acknowledged[];
  /** Decisions on proposed corrections. */
  corrections?: readonly CorrectionDecision[];
  /** Transactions to mark as duplicates, or to unmark. */
  duplicates?: readonly DuplicateMark[];
  /** Comments to set or to remove. */
  comments?: readonly CommentEntry[];
}

export interface ClassifyResult {
  /** Transactions that were open and are checked now. */
  checked: number;
  /** Checked transactions whose answer is another one now: 0 or 1. */
  changed: number;
  /** The owner's transactions that are still open, over all sources, without marked duplicates. */
  open: number;
  /** Those of them on the acknowledged pages, only when the call has `acknowledge`. */
  open_on_pages?: number;
  /** One result per entry of `tags`, only when the call has them. */
  tags?: TagResult[];
  /** Only when the call has `corrections`. */
  corrections?: DecisionResult;
  /** Only when the call has `duplicates`. */
  duplicates?: MarkResult;
  /** Only when the call has `comments`. */
  comments?: CommentResult;
  classification_revision: number;
}

/** The JSON Schema of the `answers` argument, for `tools/list`. The checks are in `parseAnswers`. */
export const ANSWERS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['transaction_id'],
    properties: {
      transaction_id: { type: 'string', description: 'The id of a row of list_transactions.' },
      category: { type: 'string', description: 'The name of a category of manage_categories, in any case.' },
      refunded: { type: 'boolean', description: 'true: refunded in full. false takes the mark off again.' },
    },
  },
};

/** Checks the `answers` argument: at least one entry, and no transaction twice. */
export function parseAnswers(value: unknown): Answer[] {
  if (!Array.isArray(value) || value.length === 0) throw invalidArgument('answers', 'answers must be a list of at least one answer');
  const seen = new Set<string>();
  return value.map((entry: unknown, index) => {
    const field = `answers[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw invalidArgument(field, `${field} must be an object`);
    const input = entry as Record<string, unknown>;
    for (const name of Object.keys(input)) {
      if (!Object.hasOwn(ANSWERS_SCHEMA.items.properties, name)) {
        throw invalidArgument(`${field}.${name}`, `an answer has no field ${JSON.stringify(name)}`);
      }
    }
    const id = parseText(input.transaction_id, `${field}.transaction_id`);
    if (seen.has(id)) throw invalidArgument(`${field}.transaction_id`, `${field} names a transaction that an entry before it names`);
    seen.add(id);
    const category = input.category === undefined ? undefined : parseText(input.category, `${field}.category`);
    if (category !== undefined && labelKey(category) === UNCATEGORISED) {
      throw invalidArgument(`${field}.category`, `"${UNCATEGORISED}" is no category: an answer names one of the owner's categories`);
    }
    const refunded = optionalBoolean(input.refunded, `${field}.refunded`);
    return { transaction_id: id, category, refunded };
  });
}
