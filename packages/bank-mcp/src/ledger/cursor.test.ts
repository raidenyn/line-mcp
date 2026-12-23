import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, isPosition, queryHash } from './cursor';

describe('cursor', () => {
  const query = queryHash({ order: 'ingest', filter: { currency: 'THB' } });
  const read = (value: unknown, hash = query): unknown => decodeCursor<[number]>(value, 'rows', hash, [isPosition]);

  it('gives back the position it was made with', () => {
    expect(read(encodeCursor('rows', query, [25]))).toEqual([25]);
    expect(read(undefined)).toBeUndefined();
  });

  it('does not depend on the order of the query fields', () => {
    expect(queryHash({ filter: { currency: 'THB' }, order: 'ingest' })).toBe(query);
    expect(queryHash({ filter: { currency: 'USD' }, order: 'ingest' })).not.toBe(query);
  });

  it('names other arguments also when the other query had a position of another shape', () => {
    const value = encodeCursor('rows', queryHash({ order: 'date' }), ['2026-01-01', 0, 25]);
    expect(() => read(value)).toThrowError('other arguments');
  });

  it.each([
    ['another query', encodeCursor('rows', queryHash({}), [25])],
    ['another list', encodeCursor('sources', query, [25])],
    ['a missing position', encodeCursor('rows', query, [])],
    ['a longer position', encodeCursor('rows', query, [25, 26])],
    ['a wrong type', encodeCursor('rows', query, ['25'])],
    ['a negative position', encodeCursor('rows', query, [-1])],
    ['JSON that is no list', Buffer.from('{}').toString('base64url')],
    ['no JSON', 'nonsense'],
    ['an empty text', ''],
    ['a number', 5],
    ['null', null],
  ])('refuses %s', (_name, value) => {
    expect(() => read(value)).toThrowError(expect.objectContaining({ code: 'invalid_argument', details: { field: 'cursor' } }));
  });
});
