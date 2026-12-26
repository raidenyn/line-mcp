import { fetchError, invalidArgument } from '../ledger/errors';
import type { Figures, LeftOutReason } from '../ledger/figures';
import { FILTER_SCHEMA } from '../ledger/filter';
import type { ResolvedFilter } from '../ledger/ledger-store';
import { formatAmount, minorDigits } from '../ledger/money';
import type { SourceRefresh } from '../ledger/refresh';

/** What the tools that take the filter set share: the check of the argument names and the parts of the answer. */

export function refuseUnknownArguments(tool: string, known: object, input: Record<string, unknown>): void {
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(known, name)) {
      throw invalidArgument(name, Object.hasOwn(FILTER_SCHEMA.properties, name)
        ? `${name} belongs inside filter`
        : `${tool} has no argument ${JSON.stringify(name)}`);
    }
  }
}

/** The resolved days of a query, `null` without a period. */
export function toPeriod({ period: { from, to }, timezone }: ResolvedFilter): Record<string, unknown> | null {
  return from === null && to === null ? null : { from, to, timezone };
}

export function toFigures({ income, outcome, count }: Figures, base: string): Record<string, unknown> {
  const digits = minorDigits(base);
  return {
    income: formatAmount(income, digits), outcome: formatAmount(outcome, digits), net: formatAmount(income - outcome, digits), count,
  };
}

export function toLeftOut(leftOut: ReadonlyArray<Figures & { reason: LeftOutReason }>, base: string): Array<Record<string, unknown>> {
  return leftOut.map((group) => ({ reason: group.reason, ...toFigures(group, base) }));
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

/** The last fields of an answer: the catch-up of every LINE source in the query, and `incomplete` when one failed. */
export function fetchFields(refreshed: readonly SourceRefresh[]): Record<string, unknown> {
  const incomplete = incompleteEntries(refreshed);
  return {
    sources: refreshed.map(({ provider, source_id, last_caught_up_at }) => ({ provider, source_id, last_caught_up_at })),
    ...(incomplete.length > 0 ? { incomplete } : {}),
  };
}
