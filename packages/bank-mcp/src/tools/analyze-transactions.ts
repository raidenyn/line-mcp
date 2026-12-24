import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { invalidArgument } from '../ledger/errors';
import {
  BREAKDOWNS, GROUPS_DEFAULT, GROUPS_MAX, shareTenths, summarise,
  type Breakdown, type FigureGroup, type FigureSummary, type Figures, type GroupValue,
} from '../ledger/figures';
import { FILTER_SCHEMA, UNCATEGORISED, parseFilter, type TransactionFilter } from '../ledger/filter';
import type { LedgerStore, ResolvedFilter } from '../ledger/ledger-store';
import { formatAmount } from '../ledger/money';
import type { SourceRefresh } from '../ledger/refresh';
import { optionalChoice, parseLimit } from '../ledger/validation';
import type { BankToolDeps } from './deps';
import { runTool, transactionsResult } from './envelope';
import { fetchFields, refuseUnknownArguments, toFigures, toLeftOut, toPeriod } from './query';

const DESCRIPTION =
  'Total the stored transactions of the signed-in owner, after fetching new messages from LINE: income, outcome, net and count in base_currency ' +
  'over everything that `filter` matches. Use it for every question about how much, for a period or any other filter; ' +
  'list_transactions shows the rows. Never add amounts up. ' +
  '`filter` is the filter of list_transactions, and all filter fields go inside it. ' +
  '`group_by` names one breakdown, such as ["category"]: groups then has the figures of each value, largest first, and share, its percentage of the ' +
  'income and of the outcome of total, null when that is zero. ' +
  'The transactions without a value are the last group (category "uncategorised", otherwise null). ' +
  'other sums the groups beyond `limit`: raise limit or narrow the filter to see them. ' +
  'With "tag" a transaction is in the group of each of its tags, so groups may overlap and need not add up to total. ' +
  'left_out gives what is no income or spending, by reason: duplicate, reversal, refunded and internal_transfer; it is in no other figure. ' +
  'Transactions without a base amount are in each count and in no amount: report unvalued beside the figures. ' +
  'To see the rows behind a figure, call list_transactions with the filter of the answer; for a group, first replace in it the fields of the filter of the group. ' +
  'sources gives the last successful catch-up of every source in the query. It waits at most 15 seconds for LINE. ' +
  'When a source could not be caught up, incomplete names it with the error: the figures may not be full, so tell the owner.';

const INPUT = {
  filter: z.unknown().optional().meta({ ...FILTER_SCHEMA, description: 'What to total. Without it, everything but marked duplicates.' }),
  group_by: z.unknown().optional().meta({
    type: 'array', items: { type: 'string', enum: [...BREAKDOWNS] }, maxItems: 1,
    description: 'The breakdown, at most one. Without it, only the totals.',
  }),
  limit: z.unknown().optional().meta({
    type: 'integer', description: `The most groups to name, 1 to ${GROUPS_MAX}. Default ${GROUPS_DEFAULT}. The group without a value comes on top.`,
  }),
};

/** The checked arguments of one call. */
interface AnalyzeRequest {
  filter: TransactionFilter;
  breakdown: Breakdown | null;
  limit: number;
}

function parseGroupBy(value: unknown): Breakdown | null {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > 1) {
    throw invalidArgument('group_by', `group_by must be a list of at most one of ${BREAKDOWNS.join(', ')}`);
  }
  return value.length === 0 ? null : optionalChoice(value[0] ?? null, 'group_by', BREAKDOWNS)!;
}

function parseRequest(input: Record<string, unknown>): AnalyzeRequest {
  refuseUnknownArguments('analyze_transactions', INPUT, input);
  return {
    filter: parseFilter(input.filter),
    breakdown: parseGroupBy(input.group_by),
    limit: parseLimit(input.limit, 'limit', GROUPS_DEFAULT, GROUPS_MAX),
  };
}

/** For each breakdown, the filter fields that select the transactions with a value and those without one. */
const SELECT: Record<Breakdown, { value: (id: string) => TransactionFilter; none?: TransactionFilter }> = {
  category: { value: (id) => ({ categories: [id] }), none: { categories: [UNCATEGORISED] } },
  source: { value: (id) => ({ sources: [id] }) },
  account: { value: (id) => ({ accounts: [id] }), none: { has_account: false } },
  card: { value: (id) => ({ cards: [id] }), none: { has_card: false } },
  merchant: { value: (id) => ({ merchants: [id] }), none: { has_merchant: false } },
  currency: { value: (id) => ({ currency: id }) },
  tag: { value: (id) => ({ tags: [id] }), none: { has_tag: false } },
};

/** The value as the rows of a list show it; a source comes with its label. */
function toValue(breakdown: Breakdown, value: GroupValue | null): unknown {
  if (value === null) return breakdown === 'category' ? UNCATEGORISED : null;
  if (breakdown === 'source') return { source_id: value.id, label: value.name };
  return breakdown === 'account' || breakdown === 'card' ? value : value.id;
}

/** The figures with their share of the totals, each a percentage with one digit after the point. */
function toShared(figures: Figures, total: Figures, base: string): Record<string, unknown> {
  const share = (of: 'income' | 'outcome'): string | null => {
    const tenths = shareTenths(figures[of], total[of]);
    return tenths === null ? null : formatAmount(tenths, 1);
  };
  return { ...toFigures(figures, base), share: { income: share('income'), outcome: share('outcome') } };
}

function toGroups(breakdown: Breakdown, { total, groups, other }: FigureSummary, base: string): Record<string, unknown> {
  const toGroup = ({ value, ...figures }: FigureGroup): Record<string, unknown> => {
    const filter = value === null ? SELECT[breakdown].none : SELECT[breakdown].value(value.id);
    return { [breakdown]: toValue(breakdown, value), ...toShared(figures, total, base), filter };
  };
  return {
    groups: groups.map(toGroup),
    other: other && { group_count: other.groups, ...toShared(other, total, base) },
  };
}

/** The filter that lists what was totalled, with the days of a preset; `null` when nothing the query matches counts. */
function countedFilter({ filter, period }: ResolvedFilter): TransactionFilter | null {
  if (filter.counts_in_totals === false) return null;
  return {
    ...filter, period: undefined, date_from: period.from ?? undefined, date_to: period.to ?? undefined, counts_in_totals: true,
  };
}

/** Reads every figure with no await in between, so all show one state. */
function readAnswer(
  store: LedgerStore, owner: string, { breakdown, limit }: AnalyzeRequest, resolved: ResolvedFilter, refreshed: readonly SourceRefresh[],
): Record<string, unknown> {
  const unvalued = store.unvalued(owner, { resolved });
  const summary = summarise(store.figures(owner, { resolved }, breakdown === null ? [] : [breakdown]), limit);
  const base = store.getSettings(owner).base_currency;
  return transactionsResult(base, unvalued, {
    period: toPeriod(resolved),
    filter: countedFilter(resolved),
    total: toFigures(summary.total, base),
    ...(breakdown === null ? {} : toGroups(breakdown, summary, base)),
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
