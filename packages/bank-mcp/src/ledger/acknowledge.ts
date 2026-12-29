import { isPosition, queryHash } from './cursor';
import { LedgerError, invalidArgument } from './errors';
import { parseFilter, type TransactionFilter } from './filter';
import type { LedgerTransaction } from './ledger-store';
import type { Period } from './period';
import { isDay } from './validation';

/** A page of a list for review, as the owner was shown it. */
export interface ShownPage {
  filter: TransactionFilter;
  /** The days of the page, so a preset does not move at midnight. */
  period: Period;
  /** The numbers (`seq`) of its first and last row. */
  first: number;
  last: number;
  /** What `fingerprint` gave for its rows. */
  fingerprint: string;
}

/** A page that a call acknowledges. */
export interface Acknowledged extends ShownPage {
  token: string;
}

/** The JSON Schema of the `acknowledge` argument, for `tools/list`. The checks are in `parseAcknowledge`. */
export const ACKNOWLEDGE_SCHEMA = { type: 'array', items: { type: 'string' } };

/** Whether the pages of a list in ingest order can be acknowledged: one of what needs review, or of open transactions. */
export function isReviewList(filter: TransactionFilter): boolean {
  return filter.needs_review === true || filter.state === 'open';
}

/** What the message of a corrected row says; nothing for another, so that the token of its page stays. */
function ownValues({ corrected }: LedgerTransaction): unknown[] {
  if (!corrected) return [];
  const { amount, currency, date, occurred_at: at, base_amount: value, fx_rate: rate } = corrected.original;
  return ['corrected', amount, currency, date, at, value, rate];
}

/** Added for a row under investigation only, so that the token of other pages stays. */
function underInvestigation({ investigation }: LedgerTransaction): unknown[] {
  return investigation ? ['under_investigation', investigation.investigation_id, investigation.revision] : [];
}

/** Changes with everything that an acknowledgement of these rows freezes, and with which of them are `auto`. */
export function fingerprint(rows: readonly LedgerTransaction[]): string {
  return queryHash(rows.filter(({ state }) => state === 'auto').map((row) => [
    row.id, row.amount, row.currency, row.direction, row.date, row.occurred_at, row.account_identifier, row.merchant_code,
    row.base_amount, row.fx_rate, row.merchant, row.category, row.reversal, row.refunded, row.duplicate_of,
    row.evidence_changed,
    ...(row.settlement ? [row.settlement.valuation.base_amount, row.settlement.valuation.fx_rate] : []),
    ...(row.settlement?.original ? [row.settlement.original.amount, row.settlement.original.currency] : []),
    // Added for a corrected row only, as the next one for a hidden row, so that the token of other pages stays.
    ...ownValues(row),
    // Added for a hidden row only, so that the token of a page without one stays as it was.
    ...(row.hidden ? ['hidden'] : []),
    ...underInvestigation(row),
  ]));
}

/**
 * The `ack_token` of a page. Nothing about it is stored on the server. Its last
 * part ties the others to the owner, so a damaged token and one of another
 * owner are known without a look at the ledger.
 */
export function encodeAckToken(owner: string, { filter, period, first, last, fingerprint: shown }: ShownPage): string {
  const page = [filter, period.from, period.to, first, last, shown];
  return Buffer.from(JSON.stringify([...page, queryHash([owner, ...page])])).toString('base64url');
}

/** The page of a token that `encodeAckToken` made for this owner, else `undefined`. */
function decodeAckToken(owner: string, token: string): Acknowledged | undefined {
  try {
    const [filter, from, to, first, last, shown] = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as unknown[];
    const days = [from, to].every((day) => day === null || isDay(day));
    if (!days || !isPosition(first) || !isPosition(last) || first > last || typeof shown !== 'string') return undefined;
    const page: ShownPage = {
      filter: parseFilter(filter), period: { from, to } as Period, first, last, fingerprint: shown,
    };
    return isReviewList(page.filter) && encodeAckToken(owner, page) === token ? { ...page, token } : undefined;
  } catch (error) {
    // Not JSON, no list, or a filter that no list has.
    if (error instanceof SyntaxError || error instanceof TypeError || error instanceof LedgerError) return undefined;
    throw error;
  }
}

/** Checks the `acknowledge` argument: at least one token, each of this owner and none twice. */
export function parseAcknowledge(value: unknown, owner: string): Acknowledged[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw invalidArgument('acknowledge', 'acknowledge must be a list of at least one ack_token');
  }
  const seen = new Set<unknown>();
  return value.map((token: unknown, index) => {
    const field = `acknowledge[${index}]`;
    if (seen.has(token)) throw invalidArgument(field, `${field} repeats a token before it`);
    seen.add(token);
    const page = typeof token === 'string' ? decodeAckToken(owner, token) : undefined;
    if (!page) throw invalidArgument(field, `${field} must be an ack_token of list_transactions, unchanged`);
    return page;
  });
}
