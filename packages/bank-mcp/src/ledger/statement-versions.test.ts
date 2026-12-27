import { describe, expect, it } from 'vitest';

import type { StatementEntryRecord } from './statement-store';
import { correspond, entryKey, type VersionEntry } from './statement-versions';

const record = (entry_id: string, more: Partial<StatementEntryRecord> = {}): StatementEntryRecord => ({
  entry_id, section: 0, card_id: 'card-a', page: 1, transaction_date: '2026-12-10', transaction_time: null,
  posting_date: '2026-12-11', description: 'Coffee', direction: 'debit', billed_amount: '120.00', original_amount: null,
  original_currency: null, ...more,
});

const version = (entries: StatementEntryRecord[]): VersionEntry[] =>
  entries.map((entry) => ({ entry_id: entry.entry_id, key: entryKey(entry) }));

const run = (old: StatementEntryRecord[], next: StatementEntryRecord[]) => {
  const found = correspond(version(old), version(next));
  return { partners: found.partner.size, alike: [...found.alike], removed: found.removed, added: found.added };
};

const coffees = (prefix: string, count: number, more: Partial<StatementEntryRecord> = {}): StatementEntryRecord[] =>
  Array.from({ length: count }, (_, i) => record(`${prefix}${i + 1}`, more));

describe('entryKey', () => {
  it('ignores the page and the place', () => {
    expect(entryKey(record('a', { page: 3, section: 2 }))).toBe(entryKey(record('b')));
  });

  it.each<[string, Partial<StatementEntryRecord>]>([
    ['card', { card_id: 'card-b' }], ['no card', { card_id: null }], ['day', { transaction_date: '2026-12-09' }],
    ['time', { transaction_time: '10:00' }], ['posting day', { posting_date: '2026-12-12' }], ['description', { description: 'Tea' }],
    ['direction', { direction: 'credit' }], ['billed amount', { billed_amount: '121.00' }],
    ['original amount', { original_amount: '3.00' }], ['original currency', { original_currency: 'USD' }],
    ['kind', { informational: true }],
  ])('differs by the %s', (_name, change) => {
    expect(run([record('a')], [record('b', change)])).toEqual({ partners: 0, alike: [], removed: ['a'], added: ['b'] });
  });
});

describe('correspond', () => {
  it('pairs the same entries whatever their order and page', () => {
    const old = [record('a'), record('b', { description: 'Tea' })];
    const next = [record('y', { description: 'Tea', page: 2 }), record('x', { page: 2 }), record('z', { description: 'New' })];
    const found = correspond(version(old), version(next));
    expect([...found.partner]).toEqual(expect.arrayContaining([['a', 'x'], ['b', 'y']]));
    expect(found.added).toEqual(['z']);
    expect(found.removed).toEqual([]);
  });

  it('takes none of equal entries as unchanged when their number differs', () => {
    expect(run(coffees('o', 3), coffees('n', 2)))
      .toEqual({ partners: 0, alike: ['o1', 'o2', 'o3'], removed: ['o1', 'o2', 'o3'], added: ['n1', 'n2'] });
    expect(run(coffees('o', 2), coffees('n', 3))).toMatchObject({ partners: 0, alike: ['o1', 'o2'] });
  });

  it('counts equal entries of each card by themselves', () => {
    const old = [record('a'), record('b', { card_id: 'card-b' })];
    expect(run(old, [record('n', { card_id: 'card-b' })]))
      .toEqual({ partners: 1, alike: [], removed: ['a'], added: [] });
  });

  it('gives nothing for two empty versions', () => {
    expect(run([], [])).toEqual({ partners: 0, alike: [], removed: [], added: [] });
  });

  it('gives the same pairs of keys whatever the order', () => {
    const old = [...coffees('o', 3), record('a', { description: 'Tea' }), record('b', { description: 'Cake' })];
    const next = [...coffees('n', 3), record('c', { description: 'Tea' }), record('d', { description: 'Pie' })];
    const keysOf = (o: StatementEntryRecord[], n: StatementEntryRecord[]) => {
      const found = correspond(version(o), version(n));
      const key = new Map([...o, ...n].map((entry) => [entry.entry_id, entryKey(entry)]));
      return [...found.partner].map(([one, two]) => [key.get(one), key.get(two)]).sort();
    };
    expect(keysOf([...old].reverse(), [next[3], ...next.slice(0, 3), next[4]])).toEqual(keysOf(old, next));
  });
});
