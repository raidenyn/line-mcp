/**
 * Pairs the entries of a saved statement with transactions of the ledger. A pure function: the same entries and
 * transactions give the same result in any order.
 */
import { dayMs, dayText } from './dates';
import { type Fit, merchantComparer } from './merchant-words';
import type { DecidedRow } from './overrides';

export interface EntryFacts {
  entry_id: string; section: number; card_id: string | null;
  transaction_date: string | null; transaction_time: string | null; posting_date: string | null; // complete days only
  occurred_at: number | null; // of date and time in the timezone of the source
  description: string; direction: 'in' | 'out';
  billed: number; amount: number; currency: string; // the original amount and currency when printed, else the billed ones
  original_printed: boolean;
  merchant: number | null; // of the owner's merchants, for the description
  informational: boolean; // printed by the bill and not posted: never an input of matchStatement
}

export interface RowFacts {
  id: string; seq: number; date: string;
  own_date: string; // the corrected day, else that of the message
  occurred_at: number | null; amount: number; currency: string; direction: 'in' | 'out';
  /** Those of the message or addition, which an adopted original lies over. */
  own_amount: number; own_currency: string;
  base_amount: number | null; merchant_code: string | null; merchant: number | null;
  account: string | null; card: string | null; // account null: unassigned
  origin: 'line' | 'manual' | 'statement'; revision: number; hidden: boolean; duplicate_of: string | null;
  hold: boolean;
  correction: { // the pending proposal
    id: string; date: string; amount: number; currency: string; direction: 'in' | 'out'; merchant_code: string | null;
    merchant: number | null; same_account: boolean;
  } | null;
  linked_entry: string | null; // the entry of its active match, of any statement
  corrected_amount: boolean; // the owner laid an amount over that of the message
  evidence_changed: boolean; // its message no longer says what it said at a decision of the owner
  late: string[]; // the added rows or the alerts that may be the same payment
  /** The amount and currency of the evidence of its link, `null` without one. */
  decided: { amount: number; currency: string } | null;
}

export type StatementResult = 'matched' | 'settlement_difference' | 'description_difference' | 'amount_difference'
  | 'ambiguous' | 'statement_only' | 'ledger_only' | 'prior_decision';

export interface Days { from: string; to: string }

export interface MatchInput {
  account: string; // of the statement
  sections: ReadonlyArray<{ card_id: string | null }>; // EntryFacts.section is the index
  period: Days | null;
  entries: readonly EntryFacts[]; // in the order of saving
  rows: readonly RowFacts[];
  rejected: ReadonlySet<string>; // rejectionKey of each rejected pairing
  window?: Days | null; // the searched days: an unassigned row of them is left over
  kept?: ReadonlySet<string>; // rows that are left over whatever their day and card
}

export interface EntryResult { entry_id: string; result: StatementResult; reasons: string[]; rows: string[] } // rows by seq
export interface RowResult { row: string; result: 'ledger_only' | 'prior_decision'; reasons: string[] }
export interface MatchResult { entries: EntryResult[]; left: RowResult[] }

export const rejectionKey = (entryId: string, rowId: string): string => `${entryId} ${rowId}`;

const DAY_MS = 86_400_000;

export const addDays = (day: string, days: number): string => dayText(dayMs(day) + days * DAY_MS);

const around = (day: string, before: number, after: number): Days => ({ from: addDays(day, -before), to: addDays(day, after) });

/** Worked out once for each entry: they are asked for every transaction. */
const perEntry = (work: (entry: EntryFacts) => Days | null): ((entry: EntryFacts) => Days | null) => {
  const known = new WeakMap<EntryFacts, Days | null>();
  return (entry) => {
    let days = known.get(entry);
    if (days === undefined) known.set(entry, days = work(entry));
    return days;
  };
};

export const pairDays = perEntry((entry) => {
  if (entry.transaction_date !== null) return around(entry.transaction_date, 1, 1);
  return entry.posting_date === null ? null : around(entry.posting_date, 5, 1);
});

export const searchDays = perEntry((entry) => {
  if (entry.transaction_date !== null) return around(entry.transaction_date, 5, 5);
  return entry.posting_date === null ? null : around(entry.posting_date, 45, 5);
});

/** Whether a day is on or after the fifth day before the last day of the period. */
export const nearEnd = (day: string, period: Days): boolean => day >= addDays(period.to, -5);

const within = (day: string, days: Days | null): boolean => days !== null && day >= days.from && day <= days.to;

type Relation = 'own' | 'unsure' | null;

/** `own`: of the card of the section. `unsure`: it could be. */
export function relationOf(row: Pick<RowFacts, 'account' | 'card'>, cardId: string | null, account: string): Relation {
  if (row.account === null) return 'unsure';
  if (row.card === cardId) return cardId !== null || row.account === account ? 'own' : null;
  return row.account === account && (row.card === null || cardId === null) ? 'unsure' : null;
}

/**
 * Whether an entry and a transaction could be a pair: the question a rejected pairing is carried over by. The entry is
 * posted and the card, direction, amount and day fit.
 */
export function couldPair(entry: EntryFacts, row: DecidedRow, account: string): boolean {
  return !entry.informational && relationOf(row, entry.card_id, account) !== null && row.own.direction === entry.direction
    && row.shown.currency === entry.currency && row.shown.amount === entry.amount && within(row.shown.date, pairDays(entry));
}

/** The facts of a transaction that a proposed correction can change. */
type Facts = Pick<RowFacts, 'date' | 'amount' | 'currency' | 'direction' | 'merchant_code' | 'merchant'>;

type FitOf = (entry: EntryFacts, facts: Facts) => Fit;

function fitter(): FitOf {
  const compare = merchantComparer();
  return (entry, facts) => compare(
    { text: entry.description, merchant: entry.merchant }, { text: facts.merchant_code, merchant: facts.merchant });
}

const exact = (entry: EntryFacts, facts: Facts): boolean => facts.direction === entry.direction
  && facts.currency === entry.currency && facts.amount === entry.amount;

/** Exact and within the days of a pair. */
const fits = (entry: EntryFacts, facts: Facts): boolean => exact(entry, facts) && within(facts.date, pairDays(entry));

interface State {
  input: MatchInput;
  fitOf: FitOf;
  rows: Map<string, RowFacts>;
  byDay: Map<string, RowFacts[]>; // by the stored day and by the proposed one
  rejectedRows: Map<string, Set<RowFacts>>; // by entry
  versionEntries: Set<string>;
  results: Map<string, { result: StatementResult; reasons: string[]; rows: RowFacts[] }>;
  settled: Set<string>; // linked rows of the version and rows of the pairs that step 2 kept
  grouped: Set<string>; // rows that a group of step 2 had
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

function start(input: MatchInput): State {
  const state: State = {
    input, fitOf: fitter(), rows: new Map(input.rows.map((row) => [row.id, row])), byDay: new Map(), rejectedRows: new Map(),
    versionEntries: new Set(input.entries.map((entry) => entry.entry_id)), results: new Map(), settled: new Set(), grouped: new Set(),
  };
  for (const row of input.rows) {
    push(state.byDay, row.date, row);
    if (row.correction && row.correction.date !== row.date) push(state.byDay, row.correction.date, row);
  }
  for (const key of input.rejected) {
    const [entryId, rowId] = key.split(' ');
    const row = state.rows.get(rowId);
    if (row) state.rejectedRows.set(entryId, (state.rejectedRows.get(entryId) ?? new Set()).add(row));
  }
  return state;
}

/** Every row with a day, stored or proposed, in `days`, each once. */
function rowsIn(state: State, days: Days | null): RowFacts[] {
  if (days === null) return [];
  const found = new Set<RowFacts>();
  for (const [day, rows] of state.byDay) {
    if (within(day, days)) for (const row of rows) found.add(row);
  }
  return [...found];
}

const isRejected = (state: State, entry: EntryFacts, row: RowFacts): boolean =>
  state.rejectedRows.get(entry.entry_id)?.has(row) ?? false;

const relation = (state: State, row: RowFacts, entry: EntryFacts): Relation =>
  relationOf(row, entry.card_id, state.input.account);

/** Neither decided nor doubted by itself. */
const undecided = (state: State, entry: EntryFacts, row: RowFacts): boolean => !row.hidden && row.duplicate_of === null
  && !row.hold && row.linked_entry === null && !isRejected(state, entry, row);

/** The reason of a row for which a late alert or an added purchase may be the same payment. */
const doubleOf = (row: RowFacts): string | null => (row.late.length > 0 ? 'possible_double' : null);

// Step 1.
function link(state: State): void {
  const linked = state.input.rows.filter((row) => row.linked_entry !== null && state.versionEntries.has(row.linked_entry));
  for (const row of linked) {
    const reasons = present([
      'linked', row.evidence_changed ? 'evidence_changed' : null, row.correction ? 'correction_pending' : null, doubleOf(row),
    ]);
    state.results.set(row.linked_entry!, { result: 'prior_decision', reasons, rows: [row] });
    state.settled.add(row.id);
  }
}

interface Pair { entry: EntryFacts; row: RowFacts; reason: string | null }
interface Group { entries: EntryFacts[]; rows: RowFacts[]; pairs: Pair[] }
type Edges = Map<EntryFacts, RowFacts[]>;

const CLOSE_MS = 15 * 60_000;

/** Why the two are one purchase even among several: close times, or without them the same day of purchase. */
function strength(entry: EntryFacts, row: RowFacts): string | null {
  if (entry.transaction_date === null) return null;
  if (entry.occurred_at !== null && row.occurred_at !== null) {
    return Math.abs(entry.occurred_at - row.occurred_at) <= CLOSE_MS ? 'same_time' : null;
  }
  return row.date === entry.transaction_date ? 'same_day' : null;
}

/** The strong edges of a group when they give every entry and every row exactly one partner. */
function strongPairs({ entries, rows }: Group, edges: Edges): Pair[] | null {
  const pairs = entries.flatMap((entry) => edges.get(entry)!.map((row) => ({ entry, row, reason: strength(entry, row) })))
    .filter(({ reason }) => reason !== null);
  const all = pairs.length === entries.length && pairs.length === rows.length;
  const once = new Set(pairs.map(({ entry }) => entry)).size === pairs.length
    && new Set(pairs.map(({ row }) => row)).size === pairs.length;
  return all && once ? pairs : null;
}

/** The entries and rows that edges join, from one entry on. */
function component(first: EntryFacts, edges: Edges, entriesOf: Map<RowFacts, EntryFacts[]>): Group {
  const entries = new Set([first]);
  const rows = new Set<RowFacts>();
  for (const entry of entries) {
    for (const row of edges.get(entry)!) {
      rows.add(row);
      for (const other of entriesOf.get(row)!) entries.add(other);
    }
  }
  return { entries: [...entries], rows: [...rows], pairs: [] };
}

function groupsOf(edges: Edges): Group[] {
  const entriesOf = new Map<RowFacts, EntryFacts[]>();
  for (const [entry, rows] of edges) for (const row of rows) push(entriesOf, row, entry);
  const seen = new Set<EntryFacts>();
  const groups: Group[] = [];
  for (const entry of edges.keys()) {
    if (seen.has(entry)) continue;
    const group = component(entry, edges, entriesOf);
    for (const one of group.entries) seen.add(one);
    groups.push(group);
  }
  return groups;
}

/** Step 2 asks for the same merchant; step 3 takes any. */
interface Round { sameMerchant: boolean }

const merchantAllows = (state: State, round: Round, entry: EntryFacts, facts: Facts): boolean =>
  !round.sameMerchant || state.fitOf(entry, facts) !== 'other';

function edgesOf(state: State, round: Round): Edges {
  const edges: Edges = new Map();
  for (const entry of state.input.entries) {
    if (state.results.has(entry.entry_id)) continue;
    const rows = rowsIn(state, pairDays(entry)).filter((row) => fits(entry, row) && relation(state, row, entry) === 'own'
      && undecided(state, entry, row) && row.correction === null && !state.grouped.has(row.id)
      && (!round.sameMerchant || state.fitOf(entry, row) === 'same'));
    if (rows.length > 0) edges.set(entry, rows);
  }
  return edges;
}

/** The proposed facts of a row, with its relation then: another account identifier could be any card. */
function proposed(state: State, entry: EntryFacts, row: RowFacts): { facts: Facts; relation: Relation } | null {
  if (!row.correction) return null;
  return { facts: row.correction, relation: row.correction.same_account ? relation(state, row, entry) : 'unsure' };
}

/** Whether a row of no pair could be what the entry records, so that no pair of the entry is certain. */
function isRival(state: State, round: Round, entry: EntryFacts, row: RowFacts): boolean {
  if (!undecided(state, entry, row)) return false;
  const readings = [{ facts: row as Facts, relation: relation(state, row, entry) }, proposed(state, entry, row)];
  return readings.some((reading) => reading !== null && reading.relation !== null && fits(entry, reading.facts)
    && merchantAllows(state, round, entry, reading.facts));
}

/** Whether the row of a pair could be of another section, for another entry. */
function unsureElsewhere(state: State, round: Round, { entry, row }: Pair): boolean {
  return state.input.entries.some((other) => other !== entry && state.results.get(other.entry_id)?.result !== 'prior_decision'
    && relation(state, row, other) === 'unsure' && fits(other, row) && !isRejected(state, other, row)
    && merchantAllows(state, round, other, row));
}

function falls(state: State, round: Round, group: Group, paired: ReadonlySet<string>): boolean {
  const rivalled = group.entries.some((entry) => rowsIn(state, pairDays(entry))
    .some((row) => !paired.has(row.id) && isRival(state, round, entry, row)));
  return rivalled || group.pairs.some((pair) => unsureElsewhere(state, round, pair));
}

/** Takes the pairs of every group with a rival away, until no further pair falls. */
function dropRivalled(state: State, round: Round, groups: readonly Group[]): void {
  let fallen = true;
  while (fallen) {
    fallen = false;
    const paired = new Set([...state.settled, ...groups.flatMap(({ pairs }) => pairs.map(({ row }) => row.id))]);
    for (const group of groups) {
      if (group.pairs.length === 0 || !falls(state, round, group, paired)) continue;
      group.pairs = [];
      fallen = true;
    }
  }
}

function settlement(entry: EntryFacts, row: RowFacts): string | null {
  if (row.base_amount === null) return 'not_valued';
  return row.base_amount === entry.billed ? null : 'settlement_differs';
}

const present = (values: ReadonlyArray<string | null>): string[] => values.filter((value) => value !== null);

function samePair({ entry, row, reason }: Pair): { result: StatementResult; reasons: string[] } {
  const settled = settlement(entry, row);
  return { result: settled ? 'settlement_difference' : 'matched', reasons: present([reason, settled]) };
}

function otherPair(state: State, { entry, row }: Pair): { result: StatementResult; reasons: string[] } {
  const merchant = state.fitOf(entry, row) === 'other' ? 'merchant_differs' : 'merchant_missing';
  return { result: 'description_difference', reasons: present([merchant, settlement(entry, row)]) };
}

function record(state: State, round: Round, group: Group): void {
  if (group.pairs.length === 0) {
    for (const entry of group.entries) state.results.set(entry.entry_id, { result: 'ambiguous', reasons: [], rows: [] });
    return;
  }
  for (const pair of group.pairs) {
    const outcome = round.sameMerchant ? samePair(pair) : otherPair(state, pair);
    state.results.set(pair.entry.entry_id, { ...outcome, rows: [pair.row] });
    if (round.sameMerchant) state.settled.add(pair.row.id);
  }
}

// Steps 2 and 3.
function pairUp(state: State, round: Round): void {
  const edges = edgesOf(state, round);
  const groups = groupsOf(edges);
  for (const group of groups) {
    const single = group.entries.length === 1 && group.rows.length === 1;
    if (single) group.pairs = [{ entry: group.entries[0], row: group.rows[0], reason: null }];
    else if (round.sameMerchant) group.pairs = strongPairs(group, edges) ?? [];
  }
  dropRivalled(state, round, groups);
  for (const group of groups) record(state, round, group);
  if (round.sameMerchant) for (const group of groups) for (const row of group.rows) state.grouped.add(row.id);
}

/** In the order of the answer. */
const REASONS = [
  'hidden', 'marked_duplicate', 'linked_elsewhere', 'pairing_rejected', 'authorization_hold', 'correction_pending', 'unassigned',
  'card_unclear', 'date_differs', 'amount_differs', 'currency_differs', 'merchant_differs', 'merchant_missing',
];
const ordered = (reasons: ReadonlySet<string>): string[] => REASONS.filter((reason) => reasons.has(reason));

interface Candidate { row: RowFacts; reasons: string[]; decided: boolean }

const near = (value: number, of: number): boolean => Math.abs(value - of) * 10 <= of;

/** Whether a day is within the days that an amount alone can speak for. */
const nearDaysOf = (entry: EntryFacts, date: string): boolean =>
  within(date, entry.transaction_date === null ? searchDays(entry) : pairDays(entry));

/** The amount within a tenth, or no base amount to compare one in another currency with. */
const nearAmount = (entry: EntryFacts, facts: Facts, baseAmount: number | null): boolean => (facts.currency === entry.currency
  ? near(facts.amount, entry.amount) : baseAmount === null || near(baseAmount, entry.billed));

/**
 * Whether a transaction that another decision holds is a candidate: by its amount only, since its merchant is evidence
 * for the entry that holds it.
 */
export function candidateByAmount(entry: EntryFacts, facts: Facts, baseAmount: number | null): boolean {
  if (facts.direction !== entry.direction || !within(facts.date, searchDays(entry))) return false;
  return exact(entry, facts) || (nearDaysOf(entry, facts.date) && nearAmount(entry, facts, baseAmount));
}

/** Whether the facts of a transaction with a base amount make it a candidate of the entry. */
function isCandidate(state: State, entry: EntryFacts, facts: Facts, baseAmount: number | null): boolean {
  if (facts.direction !== entry.direction || !within(facts.date, searchDays(entry))) return false;
  if (exact(entry, facts)) return true;
  const nearDays = nearDaysOf(entry, facts.date);
  const same = state.fitOf(entry, facts) === 'same';
  if (facts.currency === entry.currency) {
    return (same && within(facts.date, pairDays(entry))) || (nearDays && near(facts.amount, entry.amount));
  }
  return nearDays && (same || baseAmount === null || near(baseAmount, entry.billed));
}

/** How the stored facts differ from the entry. */
function differences(state: State, entry: EntryFacts, row: RowFacts): Array<string | null> {
  const fit = state.fitOf(entry, row);
  const sameCurrency = row.currency === entry.currency;
  return [
    within(row.date, pairDays(entry)) ? null : 'date_differs',
    sameCurrency && row.amount !== entry.amount ? 'amount_differs' : null,
    sameCurrency ? null : 'currency_differs',
    fit === 'other' ? 'merchant_differs' : null,
    fit === 'unknown' ? 'merchant_missing' : null,
  ];
}

const linkedElsewhere = (state: State, row: RowFacts): boolean =>
  row.linked_entry !== null && !state.versionEntries.has(row.linked_entry);

/** What was decided about the transaction before. */
const decisions = (state: State, row: RowFacts): Array<string | null> => [
  row.hidden ? 'hidden' : null,
  row.duplicate_of === null ? null : 'marked_duplicate',
  linkedElsewhere(state, row) ? 'linked_elsewhere' : null,
];

/** Linked to another statement, or marked as a duplicate of a transaction that is. */
function heldElsewhere(state: State, row: RowFacts): boolean {
  const original = row.duplicate_of === null ? undefined : state.rows.get(row.duplicate_of);
  return linkedElsewhere(state, row) || (original !== undefined && linkedElsewhere(state, original));
}

type Rule = (entry: EntryFacts, facts: Facts, baseAmount: number | null, of: Relation) => boolean;

/**
 * Which rule says what a candidate the transaction is. A hidden one that was added from a statement stands for what
 * its bill said, so only the same card, amount and currency make it one.
 */
function ruleOf(state: State, row: RowFacts): Rule {
  if (row.hidden && row.origin === 'statement') {
    return (entry, facts, _base, of) => of === 'own' && facts.direction === entry.direction && exact(entry, facts)
      && within(facts.date, searchDays(entry));
  }
  return heldElsewhere(state, row) ? candidateByAmount : (entry, facts, base) => isCandidate(state, entry, facts, base);
}

const unclear = (row: RowFacts, of: Relation): string | null => {
  if (of !== 'unsure') return null;
  return row.account === null ? 'unassigned' : 'card_unclear';
};

/** A row as a candidate by its stored facts, or by its proposed ones, or `null`. */
function candidate(state: State, entry: EntryFacts, row: RowFacts): Candidate | null {
  const rule = ruleOf(state, row);
  const stored = relation(state, row, entry);
  const byStored = stored !== null && rule(entry, row, row.base_amount, stored);
  const next = proposed(state, entry, row);
  const byProposal = !byStored && next !== null && next.relation !== null && rule(entry, next.facts, null, next.relation);
  if (!byStored && !byProposal) return null;
  const decided = decisions(state, row);
  const reasons = new Set(present([
    ...decided, row.hold ? 'authorization_hold' : null, row.correction ? 'correction_pending' : null,
    unclear(row, byStored ? stored : next!.relation), ...(byStored ? differences(state, entry, row) : []),
  ]));
  return { row, reasons: ordered(reasons), decided: present(decided).length > 0 };
}

const rejectedCandidate = (row: RowFacts): Candidate => ({ row, reasons: ['pairing_rejected'], decided: true });

const sameShownMoney = (a: RowFacts, b: RowFacts): boolean => a.currency === b.currency && a.amount === b.amount;
const sameOwnMoney = (a: RowFacts, b: RowFacts): boolean => a.own_currency === b.own_currency && a.own_amount === b.own_amount;

/** Whether the row repeats the money of a settled one, by what both show or by what both of their messages say. */
function repeatsSettled(state: State, row: RowFacts): boolean {
  const settled = state.settled.has(row.duplicate_of!) ? state.rows.get(row.duplicate_of!)! : null;
  return settled !== null && settled.direction === row.direction && (sameShownMoney(settled, row) || sameOwnMoney(settled, row));
}

/** A transaction marked as a duplicate adds nothing beside the one it duplicates, or once that one is settled. */
function withoutDoubles(state: State, found: readonly Candidate[]): Candidate[] {
  const ids = new Set(found.map(({ row }) => row.id));
  return found.filter(({ row }) => row.duplicate_of === null || !(ids.has(row.duplicate_of) || repeatsSettled(state, row)));
}

// Step 4.
function candidatesOf(state: State, entry: EntryFacts): Candidate[] {
  const rejected = [...state.rejectedRows.get(entry.entry_id) ?? []];
  const others = rowsIn(state, searchDays(entry))
    .filter((row) => !state.settled.has(row.id) && !isRejected(state, entry, row))
    .map((row) => candidate(state, entry, row)).filter((one) => one !== null);
  return [...rejected.map(rejectedCandidate), ...withoutDoubles(state, others)].sort((a, b) => a.row.seq - b.row.seq);
}

/** Entries that are open after the pairs: ambiguous by a group, or without a result. */
function openCandidates(state: State): Map<EntryFacts, Candidate[]> {
  const open = state.input.entries.filter((entry) => (state.results.get(entry.entry_id)?.result ?? 'ambiguous') === 'ambiguous');
  return new Map(open.map((entry) => [entry, candidatesOf(state, entry)]));
}

/** In how many entries each row is named. */
function namings(state: State, open: Map<EntryFacts, Candidate[]>): Map<string, number> {
  const counts = new Map<string, number>();
  const named = [...state.results.values()].flatMap(({ rows }) => rows)
    .concat([...open.values()].flatMap((found) => found.map(({ row }) => row)));
  for (const { id } of named) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

/** The result of an entry that no group made ambiguous and whose candidates were not all decided before. */
function doubt(found: readonly Candidate[], shared: boolean, reasons: string[]): StatementResult {
  const [first] = found;
  const amountOnly = found.length === 1 && !shared && first.reasons.length === 1 && reasons[0] === 'amount_differs';
  return amountOnly ? 'amount_difference' : 'ambiguous';
}

function conclude(entry: EntryFacts, found: readonly Candidate[], grouped: boolean, counts: Map<string, number>) {
  const rows = found.map(({ row }) => row);
  const reasons = ordered(new Set(found.flatMap((one) => one.reasons)));
  const shared = found.some(({ row }) => counts.get(row.id)! > 1);
  if (!grouped && found.length === 0) {
    return pairDays(entry) === null
      ? { result: 'ambiguous' as const, reasons: ['date_incomplete'], rows }
      : { result: 'statement_only' as const, reasons, rows };
  }
  if (!grouped && found.every(({ decided }) => decided)) return { result: 'prior_decision' as const, reasons, rows };
  const result = grouped ? 'ambiguous' as const : doubt(found, shared, reasons);
  const several = grouped || (result === 'ambiguous' && (found.length > 1 || shared));
  return { result, reasons: several ? [...reasons, 'several_candidates'] : reasons, rows };
}

// Step 5.
function decide(state: State): void {
  const open = openCandidates(state);
  const counts = namings(state, open);
  for (const [entry, found] of open) {
    state.results.set(entry.entry_id, conclude(entry, found, state.results.has(entry.entry_id), counts));
  }
}

/** The days a transaction without an entry counts in: the period, else those the entries span. */
function scopeDays({ period, entries }: MatchInput): Days | null {
  if (period) return period;
  const days = present(entries.map((entry) => entry.transaction_date ?? entry.posting_date)).sort();
  return days.length === 0 ? null : { from: days[0], to: days.at(-1)! };
}

function leftResult(state: State, row: RowFacts): RowResult {
  const decided = present(decisions(state, row));
  if (decided.length > 0) return { row: row.id, result: 'prior_decision', reasons: decided };
  const { account, sections, period } = state.input;
  const own = sections.some(({ card_id }) => relationOf(row, card_id, account) === 'own');
  return {
    row: row.id, result: 'ledger_only', reasons: present([
      row.account === null ? 'unassigned' : null,
      row.account !== null && !own ? 'card_unclear' : null,
      row.hold ? 'authorization_hold' : null,
      row.correction ? 'correction_pending' : null,
      period && nearEnd(row.date, period) ? 'near_cutoff' : null,
      doubleOf(row),
    ]),
  };
}

function leftRows(state: State): RowResult[] {
  const named = new Set([...state.results.values()].flatMap(({ rows }) => rows.map(({ id }) => id)));
  const asked = askedFor(state);
  return state.input.rows
    .filter((row) => !named.has(row.id) && asked(row))
    .sort((a, b) => a.seq - b.seq)
    .map((row) => leftResult(state, row));
}

/** Whether a transaction that no entry names is one the bill asks for. */
function askedFor(state: State): (row: RowFacts) => boolean {
  const days = scopeDays(state.input);
  const { account, sections, window, kept } = state.input;
  const linked = new Set(state.input.rows
    .filter((row) => row.linked_entry !== null && state.versionEntries.has(row.linked_entry)).map(({ id }) => id));
  /** An alert of a linked added purchase is shown whatever its day. */
  const lateForLinked = (row: RowFacts): boolean => row.origin === 'line' && row.late.some((id) => linked.has(id));
  const ofTheBill = (row: RowFacts): boolean => (within(row.date, days) || lateForLinked(row))
    && sections.some(({ card_id }) => relationOf(row, card_id, account) !== null);
  return (row) => ofTheBill(row) || (row.account === null && within(row.date, window ?? null)) || (kept?.has(row.id) ?? false);
}

/** The candidates of an informational entry: what it could repeat, by the amounts alone. */
function repeatedRows(account: string, entry: EntryFacts, rows: readonly RowFacts[]): RowFacts[] {
  return rows.filter((row) => !row.hidden && relationOf(row, entry.card_id, account) !== null
    && candidateByAmount(entry, row, row.base_amount)).sort((a, b) => a.seq - b.seq);
}

/**
 * The results of the entries that the bill does not post. Each names the transaction the owner referred it to, else
 * those with its amount; it takes none away from any other entry.
 */
export function referenceResults(
  account: string, entries: readonly EntryFacts[], rows: readonly RowFacts[], referred: ReadonlyMap<string, string>,
): EntryResult[] {
  return entries.map((entry) => {
    const referredTo = referred.get(entry.entry_id);
    const result = { entry_id: entry.entry_id, result: 'prior_decision' as const };
    return referredTo === undefined
      ? { ...result, reasons: ['informational'], rows: repeatedRows(account, entry, rows).map(({ id }) => id) }
      : { ...result, reasons: ['informational', 'referenced'], rows: [referredTo] };
  });
}

export function matchStatement(input: MatchInput): MatchResult {
  const state = start(input);
  link(state);
  pairUp(state, { sameMerchant: true });
  pairUp(state, { sameMerchant: false });
  decide(state);
  return {
    entries: input.entries.map(({ entry_id }) => {
      const { result, reasons, rows } = state.results.get(entry_id)!;
      return { entry_id, result, reasons, rows: rows.map(({ id }) => id) };
    }),
    left: leftRows(state),
  };
}
