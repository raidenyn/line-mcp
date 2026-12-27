import { z } from 'zod';
import { decodeCursor, encodeCursor, isPosition, queryHash } from '../ledger/cursor';
import type { LedgerSettings, LedgerSource, LedgerStore } from '../ledger/ledger-store';
import { PAGE_DEFAULT, PAGE_MAX, parseLimit } from '../ledger/validation';

/** The two paging arguments of every list, as `tools/list` shows them. */
export const PAGING_FIELDS = {
  limit: z.unknown().optional().meta({
    type: 'integer', description: `Rows per page, 1 to ${PAGE_MAX}. Default ${PAGE_DEFAULT}.`,
  }),
  cursor: z.unknown().optional().meta({
    type: 'string', description: 'The next_cursor of the page before, with the other arguments unchanged.',
  }),
};

export interface SourcePage extends Record<string, unknown> {
  settings: LedgerSettings;
  sources: LedgerSource[];
  next_cursor: string | null;
}

/** Checks the paging arguments, then returns the read of one page of the owner's sources. */
export function planSourcePage(input: Record<string, unknown>): (store: LedgerStore, owner: string) => SourcePage {
  const limit = parseLimit(input.limit);
  const after = decodeCursor<[number]>(input.cursor, 'sources', '', [isPosition]);
  return (store, owner) => {
    const { settings, sources, last } = store.sourcePage(owner, limit, after?.[0]);
    return { settings, sources, next_cursor: last === null ? null : encodeCursor('sources', '', [last]) };
  };
}

/**
 * Checks the paging arguments of the list `list`, narrowed to `within`, then
 * returns the read of one page of it.
 */
export function planListPage<T extends object>(
  input: Record<string, unknown>,
  list: 'accounts' | 'cards' | 'categories' | 'merchants' | 'tags' | 'statements' | 'statement_entries',
  within: string | undefined,
  read: (limit: number, after: number | undefined) => T & { last: number | null },
): () => Record<string, unknown> {
  const limit = parseLimit(input.limit);
  const query = queryHash({ within });
  const after = decodeCursor<[number]>(input.cursor, list, query, [isPosition]);
  return () => {
    const { last, ...page } = read(limit, after?.[0]);
    return { ...page, next_cursor: last === null ? null : encodeCursor(list, query, [last]) };
  };
}
