import { describe, expect, it } from 'vitest';
import { shareTenths, summarise, withPrevious, type FigureRow, type Level } from './figures';

const row = (names: string[], outcome: bigint, ids = names): FigureRow => (
  { values: names.map((name, index) => ({ id: ids[index], name })), left_out: null, income: 0n, outcome, count: 1 }
);
const labels = (rows: FigureRow[], limit = 20): unknown[] => summarise(rows, limit).groups.map(({ value }) => value && value.name);

describe('summarise', () => {
  it('orders groups of the same size and count by name, however they were read', () => {
    for (const read of [[[], ['C'], ['B'], ['A']], [['A'], [], ['B'], ['C']]]) {
      expect(labels(read.map((names) => row(names, 5n)))).toEqual(['A', 'B', 'C', null]);
    }
  });

  it('keeps two values of one name apart, ordered by id', () => {
    for (const ids of [['1', '2'], ['2', '1']]) {
      const { groups } = summarise(ids.map((id) => row(['Visa'], 5n, [id])), 20);
      expect(groups.map(({ value }) => value!.id)).toEqual(['1', '2']);
    }
  });

  it('counts a transaction with several values in each group, and once in other and in total', () => {
    const { total, groups, other } = summarise([row(['A', 'B', 'C'], 4n), row(['A'], 3n), row(['C'], 1n), row([], 9n)], 1);
    expect(groups).toEqual([
      { value: { id: 'A', name: 'A' }, income: 0n, outcome: 7n, count: 2 }, { value: null, income: 0n, outcome: 9n, count: 1 },
    ]);
    expect(other).toEqual({ groups: 2, income: 0n, outcome: 5n, count: 2 });
    expect(total).toEqual({ income: 0n, outcome: 17n, count: 4 });
  });
});

describe('withPrevious', () => {
  const NOW = [row(['A'], 5n), row(['B'], 5n), row(['C'], 5n), { ...row([], 9n), left_out: 'refunded' as const }];
  const BEFORE = [row(['B'], 1n), row(['C'], 2n), row(['D'], 99n), row(['D', 'E'], 1n), { ...row([], 7n), left_out: 'refunded' as const }];

  it('orders by the period, then by the previous one, then by name, and keeps the figures apart', () => {
    const { total, groups, other, left_out: leftOut } = summarise(withPrevious(NOW, BEFORE), 3);
    expect(groups.map(({ value, outcome, previous }) => [value!.name, outcome, previous?.outcome])).toEqual([['C', 5n, 2n], ['B', 5n, 1n], ['A', 5n, undefined]]);
    // The transaction with both D and E is in it once.
    expect(other).toEqual({ groups: 2, income: 0n, outcome: 0n, count: 0, previous: { income: 0n, outcome: 100n, count: 2 } });
    expect(total).toEqual({ income: 0n, outcome: 15n, count: 3, previous: { income: 0n, outcome: 103n, count: 4 } });
    expect(leftOut).toEqual([{ reason: 'refunded', income: 0n, outcome: 9n, count: 1 }]);
  });
});

describe('summarise by two breakdowns', () => {
  const both = (values: string[], within: string[], outcome: bigint): FigureRow => (
    { ...row(values, outcome), within: within.map((name) => ({ id: name, name })) }
  );
  const ROWS = [
    both(['A'], ['x'], 5n), both(['A'], ['y'], 3n), both(['A'], [], 1n),
    both(['B'], ['y'], 4n), both(['B'], ['z'], 2n),
  ];
  const fixed = (...names: string[]): Level => names.map((name) => ({ id: name, name }));
  /** Per outer group its name, its inner groups, and the number and the outcome of its `other`. */
  const nested = (levels: Level[], limit: number): unknown[] => summarise(ROWS, limit, levels).groups.map(({ value, inner }) => [
    value && value.name,
    inner!.groups.map((group) => [group.value && group.value.name, group.outcome]),
    inner!.other && [inner!.other.groups, inner!.other.outcome],
  ]);

  it('lets each outer group name its own largest inner groups', () => {
    expect(nested([null, null], 1)).toEqual([['A', [['x', 5n], [null, 1n]], [1, 3n]]]);
    expect(summarise(ROWS, 1, [null, null]).other).toEqual({ groups: 1, income: 0n, outcome: 6n, count: 2 });
    expect(nested([null, null], 2)).toEqual([['A', [['x', 5n], ['y', 3n], [null, 1n]], null], ['B', [['y', 4n], ['z', 2n]], null]]);
  });

  it('names the same inner groups in every fixed outer one, by their size over all, also where they have nothing', () => {
    // y has 7 over all, although x is the largest of A.
    expect(nested([fixed('B', 'C', 'A'), null], 1)).toEqual([
      ['B', [['y', 4n], [null, 0n]], [2, 2n]], ['C', [['y', 0n], [null, 0n]], [2, 0n]], ['A', [['y', 3n], [null, 1n]], [2, 5n]],
    ]);
  });

  it('gives fixed inner groups in their order, whatever the limit', () => {
    const { groups, other } = summarise(ROWS.filter(({ within }) => within!.length > 0), 1, [null, fixed('z', 'y', 'x')]);
    expect(groups.map(({ inner }) => inner!.groups.map(({ outcome }) => outcome))).toEqual([[0n, 3n, 5n]]);
    expect([groups[0].inner!.other, other!.groups]).toEqual([null, 1]);
  });
});

describe('shareTenths', () => {
  it.each([
    [1n, 3n, 333n], [2n, 3n, 667n], [1n, 2000n, 1n], [1n, 2001n, 0n], [0n, 5n, 0n], [5n, 5n, 1000n], [0n, 0n, null],
  ])('%i of %i is %s tenths of a percent', (part, total, tenths) => {
    expect(shareTenths(part, total)).toBe(tenths);
  });
});

describe('the reasons of rows left out', () => {
  it('names a cancelled pair between a refunded row and an internal transfer', () => {
    const rows = (['internal_transfer', 'refund_pair', 'refunded'] as const).map((left) => ({ ...row([], 1n), left_out: left }));
    expect(summarise(rows, 3).left_out.map(({ reason }) => reason)).toEqual(['refunded', 'refund_pair', 'internal_transfer']);
  });
});
