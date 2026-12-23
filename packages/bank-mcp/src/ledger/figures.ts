/** Why a transaction is in no figure, in the order in which a reason wins when several hold. */
export const LEFT_OUT_REASONS = ['duplicate', 'reversal', 'refunded', 'internal_transfer'] as const;
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number];

/** The most categories an answer names; `other` sums the rest. */
export const CATEGORY_GROUPS_MAX = 20;

/** Sums in minor units of the base currency. An unvalued transaction adds to the count only. */
export interface Figures {
  income: bigint;
  outcome: bigint;
  count: number;
}

/** The transactions of one category (`null` without one) that count, or those left out for one reason. */
export interface FigureGroup extends Figures {
  category: string | null;
  left_out: LeftOutReason | null;
}

export interface CategorySummary {
  total: Figures;
  /** The categories by size, largest first; `null`, the transactions without one, comes last. */
  groups: Array<Figures & { category: string | null }>;
  /** The categories beyond the limit, `null` when all are named. */
  other: (Figures & { categories: number }) | null;
  left_out: Array<Figures & { reason: LeftOutReason }>;
}

function sum(figures: readonly Figures[]): Figures {
  const total: Figures = { income: 0n, outcome: 0n, count: 0 };
  for (const { income, outcome, count } of figures) {
    total.income += income;
    total.outcome += outcome;
    total.count += count;
  }
  return total;
}

/** By the money moved in and out, then by the count; the name makes the order repeatable. */
function largestFirst(a: FigureGroup, b: FigureGroup): number {
  const [sizeA, sizeB] = [a.income + a.outcome, b.income + b.outcome];
  if (sizeA !== sizeB) return sizeA > sizeB ? -1 : 1;
  return b.count - a.count || (a.category! < b.category! ? -1 : 1);
}

/** Orders and caps the groups that `LedgerStore.figures` read. */
export function summarise(found: readonly FigureGroup[]): CategorySummary {
  const counted = found.filter((group) => group.left_out === null);
  const named = counted.filter((group) => group.category !== null).sort(largestFirst);
  const rest = named.slice(CATEGORY_GROUPS_MAX);
  return {
    total: sum(counted),
    groups: [...named.slice(0, CATEGORY_GROUPS_MAX), ...counted.filter((group) => group.category === null)],
    other: rest.length > 0 ? { categories: rest.length, ...sum(rest) } : null,
    left_out: LEFT_OUT_REASONS.flatMap((reason) => (
      found.filter((group) => group.left_out === reason).map((group) => ({ reason, ...sum([group]) }))
    )),
  };
}
