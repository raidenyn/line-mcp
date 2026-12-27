/**
 * Which entries of two versions of a statement are the same. Pure. An entry has no identity of its own across versions:
 * entries that say the same are partners only when both versions have the same number of them.
 */
import { canonicalJson } from './request-hash';
import type { StatementEntryRecord } from './statement-store';

export interface VersionEntry {
  entry_id: string;
  key: string;
}

export interface Correspondence {
  /** The entry of the next version for each old one that has a partner. */
  partner: Map<string, string>;
  /** Old entries that say what another number of entries of the next version says. */
  alike: Set<string>;
  /** Without a partner, in the order of saving. */
  removed: string[];
  added: string[];
}

/** What an entry says; its page and its place are not part of it. */
export const entryKey = (entry: StatementEntryRecord): string => canonicalJson([
  entry.card_id, entry.transaction_date, entry.transaction_time, entry.posting_date, entry.description, entry.direction,
  entry.billed_amount, entry.original_amount, entry.original_currency, entry.informational === true,
]);

const groups = (entries: readonly VersionEntry[]): Map<string, string[]> => {
  const found = new Map<string, string[]>();
  for (const { entry_id, key } of entries) found.set(key, [...found.get(key) ?? [], entry_id]);
  return found;
};

export function correspond(old: readonly VersionEntry[], next: readonly VersionEntry[]): Correspondence {
  const others = groups(next);
  const partner = new Map<string, string>();
  const alike = new Set<string>();
  for (const [key, ids] of groups(old)) {
    const same = others.get(key) ?? [];
    if (same.length === ids.length) ids.forEach((id, i) => partner.set(id, same[i]));
    else if (same.length > 0) for (const id of ids) alike.add(id);
  }
  const taken = new Set(partner.values());
  return {
    partner, alike,
    removed: old.filter(({ entry_id }) => !partner.has(entry_id)).map(({ entry_id }) => entry_id),
    added: next.filter(({ entry_id }) => !taken.has(entry_id)).map(({ entry_id }) => entry_id),
  };
}
