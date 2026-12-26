import { invalidArgument } from './errors';
import { parseText, requireString } from './validation';

/** Most characters in a comment, without outer white space. */
export const COMMENT_MAX = 500;

/** The owner's own words about a transaction, or (`null`) that it has none any more. */
export interface CommentEntry {
  transaction_id: string;
  text: string | null;
}

/** How many transactions got a new or another comment, and how many lost theirs. */
export interface CommentResult {
  set: number;
  removed: number;
}

/** The result of entries that change a comment. */
export function commentResult(changed: readonly CommentEntry[]): CommentResult {
  const removed = changed.filter(({ text }) => text === null).length;
  return { set: changed.length - removed, removed };
}

/** The JSON Schema of the `comments` argument, for `tools/list`. The checks are in `parseComments`. */
export const COMMENTS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['transaction_id', 'text'],
    properties: {
      transaction_id: { type: 'string', description: 'The id of a row of list_transactions, in any state.' },
      text: { type: 'string', description: `The whole comment, at most ${COMMENT_MAX} characters. It replaces the one that is there; an empty text removes it.` },
    },
  },
};

/** Checks the `comments` argument: at least one entry, and no transaction twice. No refusal repeats a comment. */
export function parseComments(value: unknown): CommentEntry[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw invalidArgument('comments', 'comments must be a list of at least one entry');
  }
  const seen = new Set<string>();
  return value.map((entry: unknown, index) => {
    const field = `comments[${index}]`;
    const parsed = parseEntry(entry, field);
    if (seen.has(parsed.transaction_id)) {
      throw invalidArgument(`${field}.transaction_id`, `${field} names a transaction that an entry before it names`);
    }
    seen.add(parsed.transaction_id);
    return parsed;
  });
}

function parseEntry(entry: unknown, field: string): CommentEntry {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw invalidArgument(field, `${field} must be an object`);
  const input = entry as Record<string, unknown>;
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(COMMENTS_SCHEMA.items.properties, name)) {
      throw invalidArgument(`${field}.${name}`, `an entry of comments has no field ${JSON.stringify(name)}`);
    }
  }
  return { transaction_id: parseText(input.transaction_id, `${field}.transaction_id`), text: parseComment(input.text, `${field}.text`) };
}

/** The text without outer white space and otherwise as written, `null` when nothing is left. */
function parseComment(value: unknown, field: string): string | null {
  const text = requireString(value, field).trim();
  if (text.length > COMMENT_MAX) throw invalidArgument(field, `${field} must be at most ${COMMENT_MAX} characters, and has ${text.length}`);
  return text === '' ? null : text;
}
