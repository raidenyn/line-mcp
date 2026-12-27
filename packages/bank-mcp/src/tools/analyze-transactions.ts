import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { intoBuckets } from '../ledger/buckets';
import { daysPassed, previousPeriod, sameSpan, type Days } from '../ledger/comparison';
import { invalidArgument } from '../ledger/errors';
import type { Period } from '../ledger/period';
import {
  ANSWER_GROUPS_MAX, BREAKDOWNS, GROUPS_DEFAULT, GROUPS_MAX, NO_FIGURES, TIME_BUCKETS, isTimeBucket, shareTenths, summarise, withPrevious,
  type Breakdown, type ComparedFigures, type FigureGroup, type FigureRow, type Figures, type GroupValue, type Grouping,
} from '../ledger/figures';
import { FILTER_SCHEMA, UNCATEGORISED, parseFilter, type TransactionFilter } from '../ledger/filter';
import type { LedgerStore, ResolvedFilter } from '../ledger/ledger-store';
import { formatAmount, minorDigits, perDay } from '../ledger/money';
import type { SourceRefresh } from '../ledger/refresh';
import { optionalChoice, parseLimit } from '../ledger/validation';
import type { BankToolDeps } from './deps';
import { runTool, toUnvalued, transactionsResult } from './envelope';
import { fetchFields, refuseUnknownArguments, toFigures, toLeftOut, toPeriod } from './query';

const DESCRIPTION =
  'Total the stored transactions of the signed-in owner, after fetching new messages from LINE: income, outcome, net and count in base_currency ' +
  'over everything that `filter` matches. Use it for every question about how much, for a period or any other filter; ' +
  'list_transactions shows the rows. Never add amounts up. ' +
  '`filter` is the filter of list_transactions, and all filter fields go inside it. ' +
  '`group_by` names one breakdown, such as ["category"]: groups then has the figures of each value, largest first, and share, its percentage of the ' +
  'income and of the outcome of total, null when that is zero. ' +
  'day, week (Saturday to Friday), month, quarter and year break down over time: every bucket of the period in time order, with its first and last day. ' +
  'The bucket before is the comparison. ' +
  'Without a time bucket previous, in total, every group and other, has the figures of the period before, whose days and own unvalued are in previous_period: ' +
  'the month, quarter or year before, otherwise the same number of days before; null when the period has an open end. ' +
  'Compare an unfinished period with previous_same_span instead, the total of the first days of the period before, as many as have passed in this one; null for any other period. ' +
  'daily_average is the figure per calendar day passed, today included, over its days; never divide yourself. ' +
  'Two breakdowns, such as ["month", "category"], give each group of the first its own groups and other by the second; at most one of them is a time bucket. ' +
  'The transactions without a value are the last group (category "uncategorised", otherwise null). ' +
  'other sums the groups beyond `limit`, never a time bucket: raise limit or narrow the filter to see them. ' +
  'With "tag" a transaction is in the group of each of its tags, so groups may overlap and need not add up to total. ' +
  'left_out gives what is no income or spending, by reason: hidden, duplicate, reversal, refunded, refund_pair and internal_transfer; it is in no other figure. ' +
  'A purchase and its refund that are paired count in neither figure when the requested period has both; with one side inside, that one counts. ' +
  'Transactions without a base amount are in each count and in no amount: report unvalued beside the figures. ' +
  'To see the rows behind a figure, call list_transactions with the filter of the answer; for a group, first replace in it the fields of the filter of the group, which for a group inside another has the fields of both. ' +
  'sources gives the last successful catch-up of every LINE source in the query; accounts without LINE are not fetched. It waits at most 15 seconds for LINE. ' +
  'When a source could not be caught up, incomplete names it with the error: the figures may not be full, so tell the owner.';

const INPUT = {
  filter: z.unknown().optional().meta({ ...FILTER_SCHEMA, description: 'What to total. Without it, everything but marked duplicates and hidden transactions.' }),
  group_by: z.unknown().optional().meta({
    type: 'array', items: { type: 'string', enum: [...BREAKDOWNS] }, maxItems: 2,
    description: `The breakdowns, at most two, the first one outside; at most one of ${TIME_BUCKETS.join(', ')}. Without it, only the totals.`,
  }),
  limit: z.unknown().optional().meta({
    type: 'integer', description: `The most groups to name of each breakdown, 1 to ${GROUPS_MAX}. Default ${GROUPS_DEFAULT}. The group without a value comes on top; time buckets are never limited.`,
  }),
};

/** The checked arguments of one call. */
interface AnalyzeRequest {
  filter: TransactionFilter;
  breakdowns: Breakdown[];
  limit: number;
}

function parseGroupBy(value: unknown): Breakdown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 2) {
    throw invalidArgument('group_by', `group_by must be a list of at most two of ${BREAKDOWNS.join(', ')}`);
  }
  const breakdowns = value.map((entry: unknown) => optionalChoice(entry ?? null, 'group_by', BREAKDOWNS)!);
  if (breakdowns.length === 2 && breakdowns[0] === breakdowns[1]) {
    throw invalidArgument('group_by', `group_by names ${breakdowns[0]} twice`);
  }
  if (breakdowns.filter(isTimeBucket).length > 1) {
    throw invalidArgument('group_by', `group_by takes at most one of ${TIME_BUCKETS.join(', ')}`);
  }
  return breakdowns;
}

function parseRequest(input: Record<string, unknown>): AnalyzeRequest {
  refuseUnknownArguments('analyze_transactions', INPUT, input);
  return {
    filter: parseFilter(input.filter),
    breakdowns: parseGroupBy(input.group_by),
    limit: parseLimit(input.limit, 'limit', GROUPS_DEFAULT, GROUPS_MAX),
  };
}

/** The filter fields that select the transactions with a value of a breakdown and those without one. */
interface Selection {
  value: (value: GroupValue) => TransactionFilter;
  none?: TransactionFilter;
}

const TIME_BUCKET: Selection = { value: ({ days }) => ({ date_from: days!.from, date_to: days!.to }) };

const SELECT: Record<Breakdown, Selection> = {
  category: { value: ({ id }) => ({ categories: [id] }), none: { categories: [UNCATEGORISED] } },
  source: { value: ({ id }) => ({ sources: [id] }) },
  account: { value: ({ id }) => ({ accounts: [id] }), none: { has_account: false } },
  card: { value: ({ id }) => ({ cards: [id] }), none: { has_card: false } },
  merchant: { value: ({ id }) => ({ merchants: [id] }), none: { has_merchant: false } },
  currency: { value: ({ id }) => ({ currency: id }) },
  tag: { value: ({ id }) => ({ tags: [id] }), none: { has_tag: false } },
  day: TIME_BUCKET, week: TIME_BUCKET, month: TIME_BUCKET, quarter: TIME_BUCKET, year: TIME_BUCKET,
};

/** The value as the rows of a list show it; a source comes with its label, a time bucket with its days. */
function toValue(breakdown: Breakdown, value: GroupValue | null): unknown {
  if (value === null) return breakdown === 'category' ? UNCATEGORISED : null;
  if (value.days) return value.days;
  if (breakdown === 'source') return { source_id: value.id, label: value.name };
  return breakdown === 'account' || breakdown === 'card' ? value : value.id;
}

/** What every figure of an answer needs besides itself. */
interface AnswerParts {
  /** The totals for the share of a group. */
  total: Figures;
  base: string;
  /** Whether anything the query matches can count. */
  counts: boolean;
  today: string;
  /** Whether there is a previous period; `undefined` in a time breakdown, which says nothing about one. */
  compared: boolean | undefined;
}

/** The figures per day passed of their period or bucket, `null` when there is none. */
function toDailyAverage({ income, outcome }: Figures, days: number | null, base: string): Record<string, unknown> | null {
  if (days === null) return null;
  const average = (amount: bigint): string => formatAmount(perDay(amount, days), minorDigits(base));
  return { income: average(income), outcome: average(outcome), net: average(income - outcome), days };
}

/** The figures with their daily average and those of the previous period. */
function toCompared(figures: ComparedFigures, days: number | null, { base, compared }: AnswerParts): Record<string, unknown> {
  return {
    ...toFigures(figures, base),
    daily_average: toDailyAverage(figures, days, base),
    ...(compared !== undefined && { previous: compared ? toFigures(figures.previous ?? NO_FIGURES, base) : null }),
  };
}

/** The same with their share of the totals, each a percentage with one digit after the point. */
function toShared(figures: ComparedFigures, days: number | null, parts: AnswerParts): Record<string, unknown> {
  const share = (of: 'income' | 'outcome'): string | null => {
    const tenths = shareTenths(figures[of], parts.total[of]);
    return tenths === null ? null : formatAmount(tenths, 1);
  };
  return { ...toCompared(figures, days, parts), share: { income: share('income'), outcome: share('outcome') } };
}

/** A group around others: its filter, how many of its days have passed, and the window of the call for a time bucket. */
interface Outside {
  filter: TransactionFilter;
  days: number | null;
  /** `null` when the owner has no refund pair, so that no filter needs it. */
  window: Period | null;
}

/** The groups of the first breakdown, with those of the second inside. */
function toGroups(
  [breakdown, ...inside]: readonly Breakdown[], { groups, other }: Grouping, parts: AnswerParts, outside: Outside,
): Record<string, unknown> {
  const toGroup = ({ value, inner, ...figures }: FigureGroup): Record<string, unknown> => {
    const filter = {
      ...outside.filter, ...(value === null ? SELECT[breakdown].none : SELECT[breakdown].value(value)),
      ...(value?.days && outside.window ? { report_period: outside.window } : {}),
    };
    const days = value?.days ? daysPassed(value.days, parts.today) : outside.days;
    return {
      [breakdown]: toValue(breakdown, value), ...toShared(figures, days, parts), filter: parts.counts ? filter : null,
      ...(inner && toGroups(inside, inner, parts, { filter, days, window: outside.window })),
    };
  };
  return {
    groups: groups.map(toGroup),
    other: other && { group_count: other.groups, ...toShared(other, outside.days, parts) },
  };
}

/** Refuses an answer that would be too long, and says what makes it shorter. */
function refuseTooManyGroups(breakdowns: readonly Breakdown[], groups: readonly FigureGroup[]): void {
  const count = groups.reduce((sum, { inner }) => sum + 1 + (inner?.groups.length ?? 0), 0);
  if (count <= ANSWER_GROUPS_MAX) return;
  const helps = [
    ...(breakdowns.some(isTimeBucket) ? ['a longer time bucket'] : []),
    'a shorter period',
    ...(breakdowns.length > 1 ? ['a lower limit'] : []),
  ];
  throw invalidArgument('group_by', `This would give more than ${ANSWER_GROUPS_MAX} groups. What helps: ${helps.join(', ')}.`);
}

/** The filter that lists what was totalled, with the days of a preset; `null` when nothing the query matches counts. */
function countedFilter({ filter, period }: ResolvedFilter): TransactionFilter | null {
  if (filter.counts_in_totals === false) return null;
  return {
    ...filter, period: undefined, date_from: period.from ?? undefined, date_to: period.to ?? undefined, counts_in_totals: true,
  };
}

/** The periods of one call beside its own, worked out from the same day. */
interface Comparison {
  /** `undefined` in a time breakdown, `null` for a period that is compared with none. */
  previous: Days | null | undefined;
  span: Days | null;
}

function comparisonOf({ period, today }: ResolvedFilter, breakdowns: readonly Breakdown[]): Comparison {
  const previous = previousPeriod(period);
  return { previous: breakdowns.some(isTimeBucket) ? undefined : previous, span: sameSpan(period, previous, today) };
}

/** The days compared with, and what has no base amount in them. */
function toComparedDays(store: LedgerStore, owner: string, resolved: ResolvedFilter): Record<string, unknown> {
  return { ...toPeriod(resolved), unvalued: toUnvalued(store.unvalued(owner, { resolved })) };
}

/** The same filter over other days, which alone then judge the refund pairs. */
function during(resolved: ResolvedFilter, period: Days): ResolvedFilter {
  return { ...resolved, period, window: period };
}

/** `previous_period`, which a time breakdown has not, and `previous_same_span`. */
function toComparison(
  store: LedgerStore, owner: string, resolved: ResolvedFilter, { previous, span }: Comparison, base: string,
): Record<string, unknown> {
  const spanTotal = (period: Days): Figures =>
    summarise(store.figures(owner, { resolved: during(resolved, period) }, []), GROUPS_DEFAULT).total;
  return {
    ...(previous !== undefined && { previous_period: previous && toComparedDays(store, owner, during(resolved, previous)) }),
    previous_same_span: span && { ...toComparedDays(store, owner, during(resolved, span)), total: toFigures(spanTotal(span), base) },
  };
}

/** The rows of the figures, with those of the previous period when there is one. */
function readRows(
  store: LedgerStore, owner: string, resolved: ResolvedFilter, breakdowns: readonly Breakdown[], previous: Comparison['previous'],
): FigureRow[] {
  const rows = store.figures(owner, { resolved }, breakdowns);
  return previous ? withPrevious(rows, store.figures(owner, { resolved: during(resolved, previous) }, breakdowns)) : rows;
}

/** Reads every figure with no await in between, so all show one state. */
function readAnswer(
  store: LedgerStore, owner: string, { breakdowns, limit }: AnalyzeRequest, resolved: ResolvedFilter, refreshed: readonly SourceRefresh[],
): Record<string, unknown> {
  const { period, today } = resolved;
  const unvalued = store.unvalued(owner, { resolved });
  const comparison = comparisonOf(resolved, breakdowns);
  const { rows, levels } = intoBuckets(
    readRows(store, owner, resolved, breakdowns, comparison.previous), breakdowns, period, today, ANSWER_GROUPS_MAX + 1,
  );
  const summary = summarise(rows, limit, levels);
  refuseTooManyGroups(breakdowns, summary.groups);
  const base = store.getSettings(owner).base_currency;
  const filter = countedFilter(resolved);
  const parts: AnswerParts = {
    total: summary.total, base, counts: filter !== null, today,
    compared: comparison.previous === undefined ? undefined : comparison.previous !== null,
  };
  const days = daysPassed({ from: period.from ?? store.firstDay(owner, { resolved }), to: period.to }, today);
  return transactionsResult(base, unvalued, {
    period: toPeriod(resolved),
    filter,
    ...toComparison(store, owner, resolved, comparison, base),
    total: toCompared(summary.total, days, parts),
    ...(breakdowns.length > 0 && toGroups(breakdowns, summary, parts, {
      filter: {}, days, window: store.hasRefundPairs(owner) ? resolved.window : null,
    })),
    left_out: toLeftOut(summary.left_out, base),
    ...fetchFields(refreshed),
  });
}

export function registerAnalyzeTransactions<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  // Loose, so that a filter field given outside `filter` is refused and not dropped.
  server.registerTool('analyze_transactions', { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
    const input = args as Record<string, unknown>;
    const owner = context.principal.subject;
    const store = deps.ledger;
    return runTool(async () => {
      const request = parseRequest(input);
      const resolved = store.resolveFilter(owner, request.filter);
      const refreshed = await deps.refresher.refresh(owner, resolved.sources);
      return readAnswer(store, owner, request, resolved, refreshed);
    });
  });
}
