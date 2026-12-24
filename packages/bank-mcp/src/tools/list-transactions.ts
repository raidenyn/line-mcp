import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { encodeAckToken, fingerprint, isReviewList } from '../ledger/acknowledge';
import { decodeCursor, encodeCursor, isPosition, queryHash } from '../ledger/cursor';
import { fetchError, invalidArgument } from '../ledger/errors';
import { summarise, type CategorySummary, type Figures } from '../ledger/figures';
import { FILTER_SCHEMA, UNCATEGORISED, comparedFilter, parseFilter, type TransactionFilter } from '../ledger/filter';
import type { LedgerStore, LedgerTransaction, ListPosition, ResolvedFilter } from '../ledger/ledger-store';
import { formatAmount, minorDigits, rateText } from '../ledger/money';
import type { SourceRefresh } from '../ledger/refresh';
import { isDay, optionalBoolean, optionalChoice, optionalTexts, parseLimit } from '../ledger/validation';
import type { BankToolDeps } from './deps';
import { runTool, transactionsResult } from './envelope';
import { toFactValues, toLoggedValues } from './logged-values';
import { PAGING_FIELDS } from './paging';
import { truncateRawText } from './raw-text';

const ORDERS = ['ingest', 'date'] as const;

const DESCRIPTION =
  'List the stored transactions of the signed-in owner, one row per bank message, after fetching new messages from LINE. ' +
  '`filter` narrows the list: every field given must match. All filter fields go inside `filter`. ' +
  'Rows come in ingest order, or by transaction date with order "date"; follow next_cursor with the same arguments until it is null. ' +
  'Amounts are exact decimals in the currency of the transaction. base_amount is the amount in base_currency, without a sign; ' +
  'converted means an exchange rate (rate) was applied. It is null while there is no rate, and unvalued gives the number of such ' +
  'transactions that the query matches, on every page, with their incoming and outgoing totals per currency. ' +
  'balance_mismatch marks a converted amount that disagrees widely with the change of the account balance. ' +
  'Never add amounts up: include_summary adds summary, with income, outcome, net and count per category in base_currency over everything ' +
  'the query matches, not only the page. summary.other sums the categories beyond the largest, and summary.left_out gives what is in no ' +
  'category figure, by reason. Transactions without a base amount are in each count and in no amount: report unvalued beside the figures. ' +
  'sources gives the last successful catch-up of every source in the query. It waits at most 15 seconds for LINE. ' +
  'When a source could not be caught up, incomplete names it with the error: the list may not be full, so tell the owner. ' +
  'Without incomplete, LINE was read up to last_caught_up_at; bank messages that no template reads are not listed. ' +
  'account and card name the records of manage_accounts that hold the account_identifier of the row, null without one. ' +
  'state is auto when the merchant of the row gave it its category, suggested when the merchant has several, listed in suggested_categories, ' +
  'unidentified when no merchant or more than one matches merchant_code, and checked when the owner answered. ' +
  'merchant is the name of a merchant of manage_merchants, null without one. ' +
  'category is the name of the transaction\'s category of manage_categories, null without one; classify_transactions stores the owner\'s answer. ' +
  'reversal marks a message in which the bank cancelled a charge; the cancelled charge is a row of its own that the owner marks as refunded. ' +
  'refunded marks a purchase refunded in full. counts_in_totals is false for an internal transfer, a reversal, a refunded transaction and a marked duplicate: they are no income or spending. ' +
  'tags names the tags of the row, which classify_transactions puts on and takes off; they change neither state nor totals. ' +
  'classification_revision is the expected_revision of classify_transactions. ' +
  'ack_token comes with each page of a list with needs_review: true or state: "open" in ingest order: once the owner saw the page and accepts its auto rows, ' +
  'send it in acknowledge of classify_transactions. ' +
  'possible_duplicates names other transactions that may be the same payment; ask the owner, nothing is decided. ' +
  'When the owner says that a row is a duplicate, mark it with duplicates of classify_transactions: duplicate_of then names the row that stays. ' +
  'Marked duplicates are hidden and in no summary, unless filter.marked_duplicate is true or transaction_ids names them; one with a correction is on the needs_review list. ' +
  'correction is null, or the facts that the latest read of the bank message gave for a checked row instead of its own: old_values are stored and ' +
  'count in every figure, new_values are only proposed. Such a row needs review whatever its date: show the owner both, and send their decision with correction.id in corrections of classify_transactions. ' +
  'include_changes adds the change log of each row, which explains a total that moved. ' +
  'Bank message text is returned only with include_raw_text and is shortened.';

const INPUT = {
  filter: z.unknown().optional().meta({ ...FILTER_SCHEMA, description: 'What to list. Without it, everything but marked duplicates.' }),
  transaction_ids: z.unknown().optional().meta({
    type: 'array', items: { type: 'string' }, description: 'Only these transactions, 1 to 100 ids. An unknown id is not_found.',
  }),
  order: z.unknown().optional().meta({
    type: 'string', enum: [...ORDERS], description: '"ingest" (default): new rows always come last. "date": by transaction date.',
  }),
  include_summary: z.unknown().optional().meta({
    type: 'boolean', description: 'Add summary: figures by category over everything the query matches. One page is enough: it is the same on each.',
  }),
  include_changes: z.unknown().optional().meta({ type: 'boolean', description: 'Add the change log of each row, oldest entry first.' }),
  include_raw_text: z.unknown().optional().meta({ type: 'boolean', description: 'Add the shortened bank message to each row.' }),
  ...PAGING_FIELDS,
};

const isDayOrNull = (entry: unknown): entry is string | null => entry === null || isDay(entry);

type Bounds = [string | null, string | null];

/** The cursor keeps the days of the first page, so a preset does not move at midnight. */
function readCursor(value: unknown, query: string, order: (typeof ORDERS)[number]): { period: Bounds; after: ListPosition } | undefined {
  const position = order === 'ingest'
    ? decodeCursor<[...Bounds, number]>(value, 'transactions', query, [isDayOrNull, isDayOrNull, isPosition])
    : decodeCursor<[...Bounds, string, number, number]>(
        value, 'transactions', query, [isDayOrNull, isDayOrNull, isDay, isPosition, isPosition],
      );
  if (!position) return undefined;
  const [from, to, ...after] = position;
  return { period: [from, to], after };
}

function toRow(
  { amount, currency, text, changes, correction, base_amount: baseAmount, fx_rate: rate, ...row }: LedgerTransaction,
  base: string, withText: boolean, withChanges: boolean,
): Record<string, unknown> {
  return {
    id: row.id,
    provider: row.provider,
    source_id: row.source_id,
    date: row.date,
    occurred_at: row.occurred_at,
    first_seen_at: row.first_seen_at,
    amount: formatAmount(amount, minorDigits(currency)),
    currency,
    direction: row.direction,
    base_amount: baseAmount === null ? null : formatAmount(baseAmount, minorDigits(base)),
    rate: rate === null ? null : rateText(rate),
    converted: rate !== null,
    balance_mismatch: row.balance_mismatch,
    merchant_code: row.merchant_code,
    account_identifier: row.account_identifier,
    account: row.account,
    card: row.card,
    state: row.state,
    merchant: row.merchant,
    category: row.category,
    suggested_categories: row.suggested_categories,
    reversal: row.reversal,
    refunded: row.refunded,
    tags: row.tags,
    needs_review: row.needs_review,
    counts_in_totals: row.counts_in_totals,
    duplicate_of: row.duplicate_of,
    possible_duplicates: row.possible_duplicates,
    correction: correction && {
      id: correction.id,
      at: correction.at,
      old_values: toFactValues(correction.old_values, base),
      new_values: toFactValues(correction.new_values, base),
    },
    ...(withChanges ? {
      changes: changes.map(({ kind, at, old_values: before, new_values: after }) => ({
        kind, at, old_values: toLoggedValues(before, base), new_values: toLoggedValues(after, base),
      })),
    } : {}),
    ...(withText ? { raw_text: text === null ? null : truncateRawText(text) } : {}),
  };
}

function toFigures({ income, outcome, count }: Figures, base: string): Record<string, unknown> {
  const digits = minorDigits(base);
  return {
    income: formatAmount(income, digits), outcome: formatAmount(outcome, digits), net: formatAmount(income - outcome, digits), count,
  };
}

function toSummary({ total, groups, other, left_out: leftOut }: CategorySummary, base: string): Record<string, unknown> {
  return {
    total: toFigures(total, base),
    groups: groups.map((group) => ({ category: group.category ?? UNCATEGORISED, ...toFigures(group, base) })),
    other: other && { categories: other.categories, ...toFigures(other, base) },
    left_out: leftOut.map((group) => ({ reason: group.reason, ...toFigures(group, base) })),
  };
}

/** Says, for each source whose catch-up failed, that the list may not be full. */
function incompleteEntries(refreshed: readonly SourceRefresh[]): Array<Record<string, unknown>> {
  return refreshed.flatMap(({ provider, source_id, last_caught_up_at, error }) => error
    ? [{
        provider,
        source_id,
        last_caught_up_at,
        error: fetchError(error),
        message: 'The transaction list may not be full: LINE could not be read, so ' + (last_caught_up_at === null
          ? 'any message may be missing: this source has never been read to the end.'
          : 'messages after last_caught_up_at may be missing.') + ' Tell the owner.',
      }]
    : []);
}

/** The checked arguments of one call. */
interface ListRequest {
  filter: TransactionFilter;
  ids: string[] | undefined;
  order: (typeof ORDERS)[number];
  withText: boolean;
  withChanges: boolean;
  withSummary: boolean;
  limit: number;
  query: string;
  cursor: ReturnType<typeof readCursor>;
}

function refuseUnknownArguments(input: Record<string, unknown>): void {
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(INPUT, name)) {
      throw invalidArgument(name, Object.hasOwn(FILTER_SCHEMA.properties, name)
        ? `${name} belongs inside filter`
        : `list_transactions has no argument ${JSON.stringify(name)}`);
    }
  }
}

function parseRequest(input: Record<string, unknown>): ListRequest {
  refuseUnknownArguments(input);
  const filter = parseFilter(input.filter);
  const ids = optionalTexts(input.transaction_ids, 'transaction_ids');
  const order = optionalChoice(input.order, 'order', ORDERS) ?? 'ingest';
  const withText = optionalBoolean(input.include_raw_text, 'include_raw_text') ?? false;
  const withChanges = optionalBoolean(input.include_changes, 'include_changes') ?? false;
  const withSummary = optionalBoolean(input.include_summary, 'include_summary') ?? false;
  const limit = parseLimit(input.limit);
  const query = queryHash({ filter: comparedFilter(filter), ids, order });
  const cursor = readCursor(input.cursor, query, order);
  return { filter, ids, order, withText, withChanges, withSummary, limit, query, cursor };
}

type ListedPage = ReturnType<LedgerStore['listTransactions']>;

/** The token that accepts the page, `null` when the list is not one to review in ingest order. */
function pageAckToken(
  owner: string, { filter, ids, order }: ListRequest, period: ResolvedFilter['period'], { rows, range }: ListedPage,
): string | null {
  return range && !ids && order === 'ingest' && isReviewList(filter)
    ? encodeAckToken(owner, { filter, period, ...range, fingerprint: fingerprint(rows) })
    : null;
}

/** Reads the page and its figures with no await in between, so all show one state. */
function readAnswer(
  store: LedgerStore, owner: string, request: ListRequest, resolved: ResolvedFilter, refreshed: readonly SourceRefresh[],
): Record<string, unknown> {
  const { ids, order, limit, cursor, query, withText, withChanges, withSummary } = request;
  const page = store.listTransactions(owner, {
    resolved, ids, order, limit, after: cursor?.after, text: withText, changes: withChanges,
  });
  const unvalued = store.unvalued(owner, { resolved, ids });
  const summary = withSummary ? summarise(store.figures(owner, { resolved, ids })) : undefined;
  const classificationRevision = store.classificationRevision(owner);
  const { from, to } = resolved.period;
  const incomplete = incompleteEntries(refreshed);
  const base = store.getSettings(owner).base_currency;
  const ackToken = pageAckToken(owner, request, resolved.period, page);
  return transactionsResult(base, unvalued, {
    period: from === null && to === null ? null : { from, to, timezone: resolved.timezone },
    ...(summary ? { summary: toSummary(summary, base) } : {}),
    transactions: page.rows.map((row) => toRow(row, base, withText, withChanges)),
    classification_revision: classificationRevision,
    next_cursor: page.last === null ? null : encodeCursor('transactions', query, [from, to, ...page.last]),
    ...(ackToken === null ? {} : { ack_token: ackToken }),
    sources: refreshed.map(({ provider, source_id, last_caught_up_at }) => ({ provider, source_id, last_caught_up_at })),
    ...(incomplete.length > 0 ? { incomplete } : {}),
  });
}

export function registerListTransactions<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  // Loose, so that a filter field given outside `filter` is refused and not dropped.
  server.registerTool('list_transactions', { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
    const input = args as Record<string, unknown>;
    const principal = context.principal;
    const owner = principal.subject;
    const store = deps.ledger;
    return runTool(async () => {
      const request = parseRequest(input);
      const { filter, ids, cursor } = request;
      const resolved = store.resolveFilter(owner, filter, cursor && { from: cursor.period[0], to: cursor.period[1] });
      if (ids) store.requireTransactions(owner, ids);
      const refreshed = await deps.refresher.refresh(owner, resolved.sources);
      return readAnswer(store, owner, request, resolved, refreshed);
    });
  });
}
