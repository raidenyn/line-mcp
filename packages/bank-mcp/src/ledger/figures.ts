/** Why a transaction is in no figure, in the order in which a reason wins when several hold. */
export const LEFT_OUT_REASONS = ['duplicate', 'reversal', 'refunded', 'internal_transfer'] as const;
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number];

/** What figures can be broken down by. */
export const BREAKDOWNS = ['category', 'source', 'account', 'card', 'merchant', 'currency', 'tag'] as const;
export type Breakdown = (typeof BREAKDOWNS)[number];

/** How many groups an answer names unless it is asked for another number; `other` sums the rest. */
export const GROUPS_DEFAULT = 20;
export const GROUPS_MAX = 100;

/** Sums in minor units of the base currency. An unvalued transaction adds to the count only. */
export interface Figures {
  income: bigint;
  outcome: bigint;
  count: number;
}

/** One value of a breakdown. What has no id of its own is known by its name; `name` is `null` for a source without a label. */
export interface GroupValue {
  id: string;
  name: string | null;
}

/** Transactions that count and share the same values of a breakdown (several tags, or none), or those left out for one reason. */
export interface FigureRow extends Figures {
  values: readonly GroupValue[];
  left_out: LeftOutReason | null;
}

/** The transactions with one value, `null` for those without any. */
export interface FigureGroup extends Figures {
  value: GroupValue | null;
}

export interface FigureSummary {
  /** Every transaction that counts, once. */
  total: Figures;
  /** The groups by size, largest first; `null`, the transactions without a value, comes last. */
  groups: FigureGroup[];
  /** The groups beyond the limit, each of their transactions once; `null` when all are named. */
  other: (Figures & { groups: number }) | null;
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

function byText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** By the money moved in and out, then by the count; name and id make the order repeatable. */
function largestFirst(a: Figures & { value: GroupValue }, b: Figures & { value: GroupValue }): number {
  const [sizeA, sizeB] = [a.income + a.outcome, b.income + b.outcome];
  if (sizeA !== sizeB) return sizeA > sizeB ? -1 : 1;
  return b.count - a.count || byText(a.value.name ?? a.value.id, b.value.name ?? b.value.id) || byText(a.value.id, b.value.id);
}

/** One group per value: a transaction with several values is in each of their groups. */
function valueGroups(rows: readonly FigureRow[]): Array<Figures & { value: GroupValue }> {
  const found = new Map<string, { value: GroupValue; rows: FigureRow[] }>();
  for (const row of rows) {
    for (const value of row.values) {
      const group = found.get(value.id);
      if (group) group.rows.push(row);
      else found.set(value.id, { value, rows: [row] });
    }
  }
  return [...found.values()].map((group) => ({ value: group.value, ...sum(group.rows) }));
}

/** Orders the groups of what `LedgerStore.figures` read and names at most `limit` of them. */
export function summarise(found: readonly FigureRow[], limit: number): FigureSummary {
  const counted = found.filter((row) => row.left_out === null);
  const without = counted.filter((row) => row.values.length === 0);
  const named = valueGroups(counted).sort(largestFirst);
  const rest = new Set(named.slice(limit).map(({ value }) => value.id));
  return {
    total: sum(counted),
    groups: [...named.slice(0, limit), ...(without.length > 0 ? [{ value: null, ...sum(without) }] : [])],
    other: rest.size > 0 ? { groups: rest.size, ...sum(counted.filter((row) => row.values.some(({ id }) => rest.has(id)))) } : null,
    left_out: LEFT_OUT_REASONS.flatMap((reason) => (
      found.filter((row) => row.left_out === reason).map((row) => ({ reason, ...sum([row]) }))
    )),
  };
}

/** `part` of `total` in tenths of a percent, rounded half up; `null` when there is no total. */
export function shareTenths(part: bigint, total: bigint): bigint | null {
  return total === 0n ? null : (2000n * part + total) / (2n * total);
}
