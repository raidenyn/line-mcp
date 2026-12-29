/**
 * Whether a statement can be closed. It judges what a comparison read and writes nothing, so that the comparison,
 * `close` and the reopening of a closed statement ask the same question.
 */
import { createHash } from 'crypto';
import type { OpenInvestigations } from './open-investigations';
import { canonicalJson } from './request-hash';
import type { RowFacts } from './statement-match';
import type { Check } from './statements';

/** In the order of the answer. */
export const CLOSURE_CODES = [
  'draft', 'overlap', 'staged_version', 'refresh_failed', 'not_caught_up', 'unread_messages', 'failed_read', 'deferred_read',
  'entry_open', 'hidden_link', 'duplicate_link', 'not_at_billed_amount', 'possible_double', 'transaction_open', 'evidence_changed',
  'correction_pending', 'under_investigation', 'extracted_difference', 'linked_difference',
] as const;
export type ClosureCode = typeof CLOSURE_CODES[number];

export interface Named { entry_id: string | null; transaction_id: string | null }
/** `items` is `null` for a code that is not about an entry or a transaction. */
export interface Finding { code: ClosureCode; items: Named[] | null }

export type ClosingRow = Pick<RowFacts, 'id' | 'hidden' | 'duplicate_of' | 'origin' | 'base_amount' | 'evidence_changed' | 'correction'
  | 'linked_entry' | 'late'>;

export interface ClosureFacts {
  /** Of the statement and its source: `draft` to `deferred_read`, those that hold. */
  held: ReadonlySet<ClosureCode>;
  /** The posted entries in the order of saving, each with the transaction of its active link. */
  posted: ReadonlyArray<{ entry_id: string; billed: number; row: ClosingRow | null }>;
  /** The transactions without an entry, in the order of the comparison. */
  left: ReadonlyArray<{ row: ClosingRow; deferred: boolean }>;
  /** The origins of the rows of `late` of the linked ones, and which of all these alerts the owner has checked. */
  origins: ReadonlyMap<string, RowFacts['origin']>;
  checked: ReadonlySet<string>;
  /** The open investigations, and the entries of the version in force, informational ones too. */
  open: OpenInvestigations;
  entries: ReadonlySet<string>;
  checks: { extracted: readonly Check[]; linked: readonly Check[] };
}

type Posted = ClosureFacts['posted'][number];
/** A transaction of the bill: of an entry, or left without one. */
interface Held { entry_id: string | null; row: ClosingRow; deferred: boolean }

const named = (entry_id: string | null, row: ClosingRow | null): Named => ({ entry_id, transaction_id: row?.id ?? null });

/** A linked row, or a row left that no other statement linked. */
function transactionsOf({ posted, left }: ClosureFacts): Held[] {
  const linked = posted.flatMap(({ entry_id, row }) => (row ? [{ entry_id, row, deferred: false }] : []));
  const free = left.filter(({ row }) => row.linked_entry === null).map(({ row, deferred }) => ({ entry_id: null, row, deferred }));
  return [...linked, ...free];
}

const linkedWhere = (facts: ClosureFacts, holds: (row: ClosingRow, entry: Posted) => boolean): Named[] =>
  facts.posted.flatMap((entry) => (entry.row && holds(entry.row, entry) ? [named(entry.entry_id, entry.row)] : []));

const heldWhere = (facts: ClosureFacts, holds: (held: Held) => boolean): Named[] =>
  transactionsOf(facts).filter(holds).map(({ entry_id, row }) => named(entry_id, row));

/** Whether `row` and another one are an added purchase and an alert of it that the owner has not checked. */
function doubled(facts: ClosureFacts, row: ClosingRow): boolean {
  return row.late.some((other) => {
    const origin = facts.origins.get(other);
    if (origin === undefined || (row.origin === 'line') === (origin === 'line')) return false;
    return !facts.checked.has(row.origin === 'line' ? row.id : other);
  });
}

/** Each open investigation of the bill once, with what of it the bill names. */
function investigated(facts: ClosureFacts): Named[] {
  const found = new Map<string, Named>();
  for (const { entry_id, row } of transactionsOf(facts)) {
    const id = facts.open.rows.get(row.id);
    if (id !== undefined) found.set(id, named(entry_id, row));
  }
  for (const [entry, id] of facts.open.entries) {
    if (!facts.entries.has(entry)) continue;
    found.set(id, { entry_id: entry, transaction_id: found.get(id)?.transaction_id ?? null });
  }
  return [...found.values()];
}

/** The codes that are about an entry or a transaction. */
const ABOUT_ITEMS: Partial<Record<ClosureCode, (facts: ClosureFacts) => Named[]>> = {
  entry_open: (facts) => facts.posted.filter(({ row }) => !row).map(({ entry_id }) => named(entry_id, null)),
  hidden_link: (facts) => linkedWhere(facts, (row) => row.hidden),
  duplicate_link: (facts) => linkedWhere(facts, (row) => row.duplicate_of !== null),
  not_at_billed_amount: (facts) => linkedWhere(facts, (row, { billed }) => row.base_amount !== billed),
  possible_double: (facts) => linkedWhere(facts, (row) => doubled(facts, row)),
  transaction_open: (facts) => heldWhere(facts, ({ entry_id, row, deferred }) =>
    entry_id === null && !row.hidden && row.duplicate_of === null && !deferred),
  evidence_changed: (facts) => heldWhere(facts, ({ row }) => row.evidence_changed),
  correction_pending: (facts) => heldWhere(facts, ({ row }) => row.correction !== null),
  under_investigation: investigated,
};

const differs = (checks: readonly Check[]): boolean =>
  checks.some((check) => check.expected_closing_balance === null || check.expected_closing_balance !== check.closing_balance);

function findingOf(facts: ClosureFacts, code: ClosureCode): Finding | null {
  const about = ABOUT_ITEMS[code];
  if (about) {
    const items = about(facts);
    return items.length === 0 ? null : { code, items };
  }
  if (code === 'extracted_difference') return differs(facts.checks.extracted) ? { code, items: null } : null;
  if (code === 'linked_difference') return differs(facts.checks.linked) ? { code, items: null } : null;
  return facts.held.has(code) ? { code, items: null } : null;
}

/** What a statement was closed as: `closed_as`. It holds no text of a message or a bill. */
export interface ClosedAs { version: string; coverage: string; linked: string; deferred: string[] }

export interface BasisFacts {
  version: string;
  /** As an overlap review keeps it: canonical JSON. */
  coverage: string;
  /** For each linked row: entry, row, amount, currency, direction, date, occurred_at, base_amount, account, card. */
  linked: ReadonlyArray<ReadonlyArray<string | number | null>>;
  deferred: Iterable<string>;
}

/** By code units, not by locale: the digest is compared with one that an earlier process stored. */
const byEntry = (a: BasisFacts['linked'][number], b: BasisFacts['linked'][number]): number => (String(a[0]) < String(b[0]) ? -1 : 1);

export function basisOf({ version, coverage, linked, deferred }: BasisFacts): ClosedAs {
  const sorted = [...linked].sort(byEntry);
  return { version, coverage, linked: createHash('sha256').update(canonicalJson(sorted)).digest('hex'), deferred: [...deferred].sort() };
}

/** What keeps a statement from being closed, and what it would be closed as. */
export interface Standing { findings: Finding[]; basis: ClosedAs }

export type ChangeReason = 'version_changed' | 'coverage_changed' | 'linked_row_changed' | 'deferral_ended';

/** What a closed statement says differently now than at its closing. */
export function changedSince(basis: ClosedAs, now: ClosedAs): ChangeReason[] {
  const sameVersion = basis.version === now.version;
  const deferred = new Set(now.deferred);
  const reasons: Array<ChangeReason | false> = [
    !sameVersion && 'version_changed',
    basis.coverage !== now.coverage && 'coverage_changed',
    sameVersion && basis.linked !== now.linked && 'linked_row_changed',
    basis.deferred.some((id) => !deferred.has(id)) && 'deferral_ended',
  ];
  return reasons.filter((reason) => reason !== false);
}

/** The codes that do not open a closed statement: they pass by themselves, or the version is not decided yet. */
const LEFT_ASIDE: ReadonlySet<ClosureCode> = new Set([
  'staged_version', 'refresh_failed', 'not_caught_up', 'unread_messages', 'failed_read', 'deferred_read',
]);

/** The reasons to open a closed statement: what changed, then the codes that reopening does not leave aside. */
export function reasonsToOpen(basis: ClosedAs, now: Standing): Array<ChangeReason | ClosureCode> {
  return [...changedSince(basis, now.basis), ...now.findings.map(({ code }) => code).filter((code) => !LEFT_ASIDE.has(code))];
}

export function judge(facts: ClosureFacts): Finding[] {
  return CLOSURE_CODES.flatMap((code) => findingOf(facts, code) ?? []);
}

/** Whether no finding names the entry, or the transaction of an item without one. */
export function resolvedBy(findings: readonly Finding[]): (item: Named) => boolean {
  const items = findings.flatMap((finding) => finding.items ?? []);
  const entries = new Set(items.map(({ entry_id }) => entry_id));
  const rows = new Set(items.map(({ transaction_id }) => transaction_id));
  return ({ entry_id, transaction_id }) => (entry_id !== null ? !entries.has(entry_id) : !rows.has(transaction_id));
}
