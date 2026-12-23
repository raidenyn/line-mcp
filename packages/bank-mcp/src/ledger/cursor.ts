import { createHash } from 'crypto';
import { invalidArgument } from './errors';
import { canonicalJson } from './request-hash';

type CursorValue = string | number | null;

/** A short fingerprint of what a list was asked for, so a cursor continues only that list. */
export function queryHash(query: unknown): string {
  return createHash('sha256').update(canonicalJson(query)).digest('hex').slice(0, 16);
}

/**
 * An opaque cursor: the list, the fingerprint of its query and the position
 * after the last row returned. Nothing about it is stored on the server.
 */
export function encodeCursor(list: string, query: string, position: readonly CursorValue[]): string {
  return Buffer.from(JSON.stringify([list, query, ...position])).toString('base64url');
}

/** The position of a cursor, `undefined` without one. `checks` tests each value of the position. */
export function decodeCursor<T extends CursorValue[]>(
  value: unknown,
  list: string,
  query: string,
  checks: { [K in keyof T]: (entry: unknown) => entry is T[K] },
): T | undefined {
  if (value === undefined) return undefined;
  let decoded: unknown;
  try {
    decoded = typeof value === 'string' ? JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) : undefined;
  } catch {
    decoded = undefined;
  }
  if (Array.isArray(decoded)) {
    const [cursorList, cursorQuery, ...position] = decoded as unknown[];
    if (cursorList === list) {
      // The query is compared first: another order also has a position of another shape.
      if (typeof cursorQuery === 'string' && cursorQuery !== query) {
        throw invalidArgument('cursor', 'cursor belongs to a list with other arguments; repeat them or start without a cursor');
      }
      if (cursorQuery === query && position.length === checks.length && checks.every((check, index) => check(position[index]))) {
        return position as T;
      }
    }
  }
  throw invalidArgument('cursor', 'cursor must be the next_cursor of an earlier page of this list');
}

export const isPosition = (entry: unknown): entry is number => Number.isSafeInteger(entry) && (entry as number) >= 0;
