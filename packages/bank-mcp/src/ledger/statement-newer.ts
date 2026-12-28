/**
 * What a newer bill may differ in from the one in force without the owner: the billed amounts of foreign
 * purchases, and the totals that follow from them. Pure.
 */
import { canonicalJson } from './request-hash';
import type { StatementEntryRecord, VersionContent } from './statement-store';
import { entryKey, type Correspondence } from './statement-versions';
import { cardsOf, type Statement, type StatementEntry, type StatementSection } from './statements';

const DIFFERENCES = ['statement_changed', 'entries_changed', 'totals_changed', 'entries_alike'] as const;
export type NewerDifference = typeof DIFFERENCES[number];

export type Compared = Pick<VersionContent, 'statement' | 'entries'>;

export interface Newer {
  /** In the order of the type, each once. */
  differences: NewerDifference[];
  /** The partner of each entry that has one, billed amounts aside; `alike` is empty. */
  correspondence: Correspondence;
  /** Entries of the active version that are billed at another amount, also those that cannot be told apart. */
  changed: ReadonlySet<string>;
}

interface Group {
  pairs: Array<[string, string]>;
  changed: string[];
  difference?: NewerDifference;
}

const HEADER = ['statement_date', 'bank_reference', 'currency', 'period_from', 'period_to', 'period_basis'] as const;

const sameHeader = (active: Statement, next: Statement): boolean =>
  HEADER.every((field) => active[field] === next[field])
  && canonicalJson(cardsOf(active)) === canonicalJson(cardsOf(next));

const signed = (entries: readonly StatementEntry[]): bigint => entries.reduce((sum, entry) => {
  if (entry.informational) return sum;
  return entry.direction === 'debit' ? sum + BigInt(entry.billed_amount) : sum - BigInt(entry.billed_amount);
}, 0n);

interface Totals {
  opening_balance: number | null;
  closing_balance: number | null;
  posted: bigint;
}

const wholeOf = (statement: Statement): Totals => ({
  opening_balance: statement.opening_balance, closing_balance: statement.closing_balance,
  posted: signed(statement.sections.flatMap(({ entries }) => entries)),
});

const sectionOf = (section: StatementSection): Totals => ({
  opening_balance: section.opening_balance, closing_balance: section.closing_balance, posted: signed(section.entries),
});

/** The closing balance moves by what the posted entries moved, and by nothing else. */
function follows(active: Totals, next: Totals): boolean {
  if (active.opening_balance !== next.opening_balance) return false;
  if (active.closing_balance === null || next.closing_balance === null) return active.closing_balance === next.closing_balance;
  return BigInt(next.closing_balance) - BigInt(active.closing_balance) === next.posted - active.posted;
}

function sameTotals(active: Statement, next: Statement): boolean {
  const others = new Map(next.sections.map((section) => [section.card_id, section]));
  return follows(wholeOf(active), wholeOf(next)) && active.sections.every((section) => {
    const other = others.get(section.card_id);
    return other === undefined || follows(sectionOf(section), sectionOf(other));
  });
}

/** A posted entry with an original in another currency: only its billed amount follows the rate of the day. */
const isForeign = (entry: StatementEntryRecord, currency: string): boolean =>
  !entry.informational && entry.original_currency !== null && entry.original_currency !== currency;

/** What two entries have to share to be of one group. */
const looseKey = (entry: StatementEntryRecord, currency: string): string =>
  (isForeign(entry, currency)
    ? `foreign${entryKey({ ...entry, billed_amount: '' })}`
    : `exact${entryKey(entry)}`);

function grouped({ statement, entries }: Compared): Map<string, StatementEntryRecord[]> {
  const found = new Map<string, StatementEntryRecord[]>();
  for (const entry of entries) {
    const key = looseKey(entry, statement.currency);
    found.set(key, [...found.get(key) ?? [], entry]);
  }
  return found;
}

const byAmount = (entries: readonly StatementEntryRecord[]): StatementEntryRecord[] =>
  [...entries].sort((a, b) => a.billed_amount.localeCompare(b.billed_amount));

const pairsOf = (old: readonly StatementEntryRecord[], next: readonly StatementEntryRecord[]): Array<[string, string]> =>
  old.map((entry, i) => [entry.entry_id, next[i].entry_id]);

/** The pairs, the changed entries and the difference of the entries that share a loose key. */
function groupOf(old: readonly StatementEntryRecord[], next: readonly StatementEntryRecord[]): Group {
  if (old.length !== next.length) return { pairs: [], changed: [], difference: 'entries_changed' };
  const [were, are] = [byAmount(old), byAmount(next)];
  if (were.every((entry, i) => entry.billed_amount === are[i].billed_amount)) {
    return { pairs: pairsOf(were, are), changed: [] };
  }
  const amount = next[0].billed_amount;
  if (next.every((entry) => entry.billed_amount === amount)) {
    const changed = old.filter((entry) => entry.billed_amount !== amount).map(({ entry_id }) => entry_id);
    return { pairs: pairsOf(old, next), changed };
  }
  return { pairs: [], changed: old.map(({ entry_id }) => entry_id), difference: 'entries_alike' };
}

function groupsOf(active: Compared, next: Compared): Group[] {
  const [old, others] = [grouped(active), grouped(next)];
  const keys = new Set([...old.keys(), ...others.keys()]);
  return [...keys].map((key) => groupOf(old.get(key) ?? [], others.get(key) ?? []));
}

export function compareVersions(active: Compared, next: Compared): Newer {
  const groups = groupsOf(active, next);
  const partner = new Map(groups.flatMap(({ pairs }) => pairs));
  const taken = new Set(partner.values());
  const found = new Set<NewerDifference>(groups.flatMap(({ difference }) => (difference ? [difference] : [])));
  if (!sameHeader(active.statement, next.statement)) found.add('statement_changed');
  if (!sameTotals(active.statement, next.statement)) found.add('totals_changed');
  return {
    differences: DIFFERENCES.filter((difference) => found.has(difference)),
    correspondence: {
      partner, alike: new Set(),
      removed: active.entries.filter(({ entry_id }) => !partner.has(entry_id)).map(({ entry_id }) => entry_id),
      added: next.entries.filter(({ entry_id }) => !taken.has(entry_id)).map(({ entry_id }) => entry_id),
    },
    changed: new Set(groups.flatMap(({ changed }) => changed)),
  };
}
