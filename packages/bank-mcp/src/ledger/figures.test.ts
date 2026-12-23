import { describe, expect, it } from 'vitest';
import { summarise, type FigureGroup } from './figures';

describe('summarise', () => {
  it('orders categories of the same size and count by name, however they were read', () => {
    const group = (category: string | null): FigureGroup => ({ category, left_out: null, income: 0n, outcome: 5n, count: 1 });
    for (const read of [[null, 'C', 'B', 'A'], ['A', null, 'B', 'C']]) {
      expect(summarise(read.map(group)).groups.map(({ category }) => category)).toEqual(['A', 'B', 'C', null]);
    }
  });
});
