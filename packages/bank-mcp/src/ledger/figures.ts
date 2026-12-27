/** Why a transaction is in no figure, in the order in which a reason wins when several hold. */
export const LEFT_OUT_REASONS = ['hidden', 'duplicate', 'reversal', 'refunded', 'refund_pair', 'internal_transfer'] as const;
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number];

/** The breakdowns over time, shortest first. */
export const TIME_BUCKETS = ['day', 'week', 'month', 'quarter', 'year'] as const;
export type TimeBucket = (typeof TIME_BUCKETS)[number];

/** What figures can be broken down by. */
export const BREAKDOWNS = ['category', 'source', 'account', 'card', 'merchant', 'currency', 'tag', ...TIME_BUCKETS] as const;
export type Breakdown = (typeof BREAKDOWNS)[number];

export function isTimeBucket(breakdown: Breakdown): breakdown is TimeBucket {
  return (TIME_BUCKETS as readonly Breakdown[]).includes(breakdown);
}

/** How many groups an answer names unless it is asked for another number; `other` sums the rest. */
export const GROUPS_DEFAULT = 20;
export const GROUPS_MAX = 100;
/** The most groups of an answer, those inside other groups included. */
export const ANSWER_GROUPS_MAX = 1000;

/** Sums in minor units of the base currency. An unvalued transaction adds to the count only. */
export interface Figures {
  income: bigint;
  outcome: bigint;
  count: number;
}

/** Figures with those of the previous period; these are absent when no transaction of it is among them. */
export interface ComparedFigures extends Figures {
  previous?: Figures;
}

/** One value of a breakdown. What has no id of its own is known by its name; `name` is `null` for a source without a label. */
export interface GroupValue {
  id: string;
  name: string | null;
  /** The first and the last day of a time bucket. */
  days?: { from: string; to: string };
}

/** Transactions that count and share the same values of a breakdown (several tags, or none), or those left out for one reason. */
export interface FigureRow extends ComparedFigures {
  values: readonly GroupValue[];
  /** The values of the second breakdown. */
  within?: readonly GroupValue[];
  left_out: LeftOutReason | null;
}

/** The transactions with one value, `null` for those without any. */
export interface FigureGroup extends ComparedFigures {
  value: GroupValue | null;
  /** The same transactions by the second breakdown. */
  inner?: Grouping;
}

export interface Grouping {
  /** The groups by size, largest first; `null`, the transactions without a value, comes last. Time buckets stand in time order. */
  groups: FigureGroup[];
  /** The groups beyond the limit, each of their transactions once; `null` when all are named. */
  other: (ComparedFigures & { groups: number }) | null;
}

export interface FigureSummary extends Grouping {
  /** Every transaction that counts, once. */
  total: ComparedFigures;
  left_out: Array<Figures & { reason: LeftOutReason }>;
}

/** The groups of one breakdown: these time buckets, or `null` for the largest values. */
export type Level = readonly GroupValue[] | null;

export const NO_FIGURES: Readonly<Figures> = { income: 0n, outcome: 0n, count: 0 };

function add(total: Figures, { income, outcome, count }: Figures): void {
  total.income += income;
  total.outcome += outcome;
  total.count += count;
}

function sum(figures: readonly ComparedFigures[]): ComparedFigures {
  const total: ComparedFigures = { ...NO_FIGURES };
  for (const each of figures) {
    add(total, each);
    if (each.previous) add(total.previous ??= { ...NO_FIGURES }, each.previous);
  }
  return total;
}

/** The rows of a period with those of the previous one, which add to no figure but `previous`; what they leave out is dropped. */
export function withPrevious(rows: readonly FigureRow[], previous: readonly FigureRow[]): FigureRow[] {
  const before = previous.filter((row) => row.left_out === null);
  return [...rows, ...before.map(({ income, outcome, count, ...row }) => ({ ...row, ...NO_FIGURES, previous: { income, outcome, count } }))];
}

function byText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** By the money moved in and out, then by the count. */
function bySize(a: Figures, b: Figures): number {
  const [sizeA, sizeB] = [a.income + a.outcome, b.income + b.outcome];
  if (sizeA !== sizeB) return sizeA > sizeB ? -1 : 1;
  return b.count - a.count;
}

/** By size, then by that in the previous period; name and id make the order repeatable. */
function largestFirst(a: ComparedFigures & { value: GroupValue }, b: ComparedFigures & { value: GroupValue }): number {
  return bySize(a, b) || bySize(a.previous ?? NO_FIGURES, b.previous ?? NO_FIGURES)
    || byText(a.value.name ?? a.value.id, b.value.name ?? b.value.id) || byText(a.value.id, b.value.id);
}

type ValuesOf = (row: FigureRow) => readonly GroupValue[];

/** The values that get a group of their own, `null` last, and the ids of those that go into `other`. */
interface Choice {
  named: Array<GroupValue | null>;
  rest: ReadonlySet<string>;
}

/** The rows of each value, `null` holding those without one: a transaction with several values is in each of theirs. */
function rowsByValue(rows: readonly FigureRow[], valuesOf: ValuesOf): Map<string | null, { value: GroupValue | null; rows: FigureRow[] }> {
  const found = new Map<string | null, { value: GroupValue | null; rows: FigureRow[] }>();
  for (const row of rows) {
    const values = valuesOf(row);
    for (const value of values.length > 0 ? values : [null]) {
      const id = value && value.id;
      const group = found.get(id);
      if (group) group.rows.push(row);
      else found.set(id, { value, rows: [row] });
    }
  }
  return found;
}

function chooseLargest(rows: readonly FigureRow[], valuesOf: ValuesOf, limit: number): Choice {
  const found = rowsByValue(rows, valuesOf);
  const values = [...found.values()]
    .flatMap((group) => (group.value === null ? [] : [{ value: group.value, ...sum(group.rows) }]))
    .sort(largestFirst)
    .map(({ value }) => value);
  return { named: [...values.slice(0, limit), ...(found.has(null) ? [null] : [])], rest: new Set(values.slice(limit).map(({ id }) => id)) };
}

function group(
  rows: readonly FigureRow[], valuesOf: ValuesOf, { named, rest }: Choice, innerOf?: (rows: readonly FigureRow[]) => Grouping,
): Grouping {
  const found = rowsByValue(rows, valuesOf);
  return {
    groups: named.map((value) => {
      const own = found.get(value && value.id)?.rows ?? [];
      return { value, ...sum(own), ...(innerOf && { inner: innerOf(own) }) };
    }),
    other: rest.size > 0 ? { groups: rest.size, ...sum(rows.filter((row) => valuesOf(row).some(({ id }) => rest.has(id)))) } : null,
  };
}

/**
 * Groups what `LedgerStore.figures` read by one breakdown or by two, the first one outside, and names at most `limit`
 * values of each. Within time buckets the same values are named in each, chosen by their size over all of them.
 */
export function summarise(found: readonly FigureRow[], limit: number, [outer, inner]: readonly Level[] = [null]): FigureSummary {
  const counted = found.filter((row) => row.left_out === null);
  const choose = (level: Level, rows: readonly FigureRow[], valuesOf: ValuesOf): Choice => (
    level ? { named: [...level], rest: new Set() } : chooseLargest(rows, valuesOf, limit)
  );
  const values: ValuesOf = (row) => row.values;
  const within: ValuesOf = (row) => row.within ?? [];
  const same = inner !== undefined && outer ? choose(inner, counted, within) : null;
  const innerOf = inner === undefined
    ? undefined
    : (rows: readonly FigureRow[]): Grouping => group(rows, within, same ?? choose(inner, rows, within));
  return {
    total: sum(counted),
    ...group(counted, values, choose(outer, counted, values), innerOf),
    left_out: LEFT_OUT_REASONS.flatMap((reason) => (
      found.filter((row) => row.left_out === reason).map((row) => ({ reason, ...sum([row]) }))
    )),
  };
}

/** `part` of `total` in tenths of a percent, rounded half up; `null` when there is no total. */
export function shareTenths(part: bigint, total: bigint): bigint | null {
  return total === 0n ? null : (2000n * part + total) / (2n * total);
}
