import { atField, invalidArgument } from './errors';
import { FILTER_SCHEMA, parseFilter, type TransactionFilter } from './filter';
import { labelKey, parseText } from './validation';

/** Most tags that one transaction can carry. */
export const TAGS_MAX = 20;

/** A tag as the tools show it. It is named by its name, never by an id. */
export interface LedgerTag {
  name: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

export interface TagRow extends LedgerTag {
  /** What `tag_id` of a tagged transaction holds, and the order in which the owner added them. */
  id: number;
}

export const TAG_ROWS = `
  SELECT id, name, revision, created_at, updated_at
  FROM ledger_tags`;

export function toTag({ id: _id, ...tag }: TagRow): LedgerTag {
  return tag;
}

/** Tags to put on and to take off the named transactions, or those that a filter matches. */
export type TagEntry = { add: string[]; remove: string[] } & ({ transaction_ids: string[] } | { filter: TransactionFilter });

/** What one entry did. */
export interface TagResult {
  /** The transactions it named or its filter matched. */
  matched: number;
  /** Those of them that have other tags because of it. */
  changed: number;
}

const names = (description: string): object => ({ type: 'array', items: { type: 'string' }, description });

/** The JSON Schema of the `tags` argument, for `tools/list`. The checks are in `parseTagEntries`. */
export const TAGS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      add: names('Names of tags of manage_categories to put on, in any case.'),
      remove: names('Names of tags to take off.'),
      transaction_ids: names('The ids of rows of list_transactions, each once. Not together with filter.'),
      filter: { ...FILTER_SCHEMA, description: 'Every stored transaction that list_transactions returns for this filter, on all its pages.' },
    },
  },
};

/** Checks the `tags` argument. A refusal names the place, such as `tags[1].filter.period`. */
export function parseTagEntries(value: unknown): TagEntry[] {
  if (!Array.isArray(value) || value.length === 0) throw invalidArgument('tags', 'tags must be a list of at least one entry');
  return value.map((entry: unknown, index) => {
    const field = `tags[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw invalidArgument(field, `${field} must be an object`);
    const input = entry as Record<string, unknown>;
    for (const name of Object.keys(input)) {
      if (!Object.hasOwn(TAGS_SCHEMA.items.properties, name)) {
        throw invalidArgument(`${field}.${name}`, `an entry of tags has no field ${JSON.stringify(name)}`);
      }
    }
    const add = parseNames(input.add, `${field}.add`);
    const remove = parseNames(input.remove, `${field}.remove`);
    if (add.length + remove.length === 0) throw invalidArgument(field, `${field} needs tags to add or to remove`);
    const added = new Set(add.map(labelKey));
    if (remove.some((name) => added.has(labelKey(name)))) {
      throw invalidArgument(`${field}.remove`, `${field} adds and removes the same tag`);
    }
    if ((input.transaction_ids === undefined) === (input.filter === undefined)) {
      throw invalidArgument(field, `${field} needs either transaction_ids or a filter`);
    }
    if (input.filter !== undefined) return { add, remove, filter: atField(field, () => parseFilter(input.filter)) };
    const ids = parseTexts(input.transaction_ids, `${field}.transaction_ids`);
    if (new Set(ids).size < ids.length) {
      throw invalidArgument(`${field}.transaction_ids`, `${field}.transaction_ids names a transaction twice`);
    }
    return { add, remove, transaction_ids: ids };
  });
}

function parseTexts(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length === 0) throw invalidArgument(field, `${field} must be a list of at least one text`);
  return value.map((entry) => parseText(entry, field));
}

/** Tag names, a repeated one once; none when the list is not given. */
function parseNames(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  return [...new Map(parseTexts(value, field).map((name) => [labelKey(name), name])).values()];
}
