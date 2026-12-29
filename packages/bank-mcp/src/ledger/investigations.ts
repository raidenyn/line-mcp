/**
 * Investigations of a payment whose amount differs from the bill: the only writer of `ledger_investigations`. An
 * investigation changes nothing of its row but the revision and the history.
 */
import { randomUUID } from 'crypto';
import { LedgerError } from './errors';
import type { WriteKeys } from './ledger-store';
import { formatAmount, minorDigits } from './money';
import {
  amountChanged, investigationsOf, openInvestigations, type InvestigationRecord, type Money, type OpenInvestigations, type Outcome,
} from './open-investigations';
import { readDecided, type DecidedRow } from './overrides';
import { entryFactsOf, type ComparisonItem, type StatementComparison } from './statement-comparison';
import { directionDiffers, wrongAccount, type Target } from './statement-links';
import type { EntryFacts } from './statement-match';
import type { CurrentStatement, StatementHost } from './statement-store';

export const INVESTIGATING = 'Investigating differences';

export interface Investigate {
  transaction_id: string;
  expected_revision: number;
  reason: string;
  evidence: string;
  owner_confirmed: boolean;
  about: (Target & { entry_id: string }) | null;
}

export interface OpenedInvestigation {
  transaction_id: string;
  revision: number;
  investigation: InvestigationRecord;
}

export interface Resolve {
  investigation_id: string;
  expected_revision: number;
  outcome: Outcome;
  reason: string;
  evidence: string;
}

export interface ResolvedInvestigation {
  transaction_id: string;
  revision: number;
  investigation_id: string;
  investigation_revision: number;
  outcome: Outcome;
  resolved_at: number;
  statement_id: string | null;
  entry_id: string | null;
}

/** A step of the owner that can take back what an outcome rests on. */
export type BreakingStep = 'restore' | 'unmark' | 'correct' | 'revert';

export interface Reopened {
  revision: number;
  investigation: { investigation_id: string; revision: number };
}

/** An investigation as it is stored, with the statement of its entry. */
interface Stored {
  id: string;
  transaction_id: string;
  entry: string | null;
  statement_id: string | null;
  revision: number;
  outcome: Outcome | null;
  resolved_amount: number | null;
  resolved_currency: string | null;
}

/** What the ledger shows of an investigated payment; `entry` is one of the version in force. */
interface Shown { row: DecidedRow; entry: EntryFacts | null }
type Missing = (shown: Shown) => string | false;

const amountsDiffer: Missing = ({ row, entry }) =>
  entry !== null && (row.shown.amount !== entry.amount || row.shown.currency !== entry.currency) && 'amount';

/** What each outcome still needs, the first that holds. */
const MISSING: Record<Outcome, readonly Missing[]> = {
  corrected: [({ row }) => row.corrected === null && 'correction', amountsDiffer],
  hidden: [({ row }) => !row.hidden && 'hidden'],
  duplicate: [({ row }) => row.duplicate_of === null && 'duplicate_mark'],
  different_payments: [
    ({ entry }) => entry === null && 'entry',
    ({ row, entry }) => row.link !== null && row.link.entry_id === entry?.entry_id && 'unlink',
  ],
  confirmed: [({ row }) => row.hidden && 'restore', ({ row }) => row.duplicate_of !== null && 'unmark', amountsDiffer],
};

function firstMissing(outcome: Outcome, shown: Shown): string | undefined {
  for (const check of MISSING[outcome]) {
    const found = check(shown);
    if (found) return found;
  }
  return undefined;
}

const money = ({ amount, currency }: Money): Record<string, string> => ({ amount: formatAmount(amount, minorDigits(currency)), currency });

/** The outcomes that each step can break, and what the history says of it. */
const BREAKS: Record<BreakingStep, { outcomes: readonly Outcome[]; reason: string }> = {
  restore: { outcomes: ['hidden'], reason: 'Restored.' },
  unmark: { outcomes: ['duplicate'], reason: 'The duplicate mark was taken off.' },
  correct: { outcomes: ['corrected', 'confirmed'], reason: 'Corrected again.' },
  revert: { outcomes: ['corrected', 'confirmed'], reason: 'The correction was reverted.' },
};

/**
 * Whether the step took back what the outcome rests on: a correction or its revert does when it changes the amount
 * from the one kept at the outcome, or ends the correction that alone stood for `corrected` without an entry.
 */
function broken(found: Stored, before: DecidedRow, after: DecidedRow, step: BreakingStep): boolean {
  if (step === 'restore' || step === 'unmark') return true;
  const { amount, currency } = after.shown;
  const changed = before.shown.amount !== amount || before.shown.currency !== currency;
  const kept = found.resolved_amount === amount && found.resolved_currency === currency;
  return (changed && !kept) || (found.outcome === 'corrected' && found.entry === null && after.corrected === null);
}

const STORED = `
  SELECT i.id, i.transaction_id, i.entry, v.statement AS statement_id, i.revision, i.outcome, i.resolved_amount, i.resolved_currency
  FROM ledger_investigations i
  LEFT JOIN ledger_statement_entries n ON n.id = i.entry
  LEFT JOIN ledger_statement_versions v ON v.id = n.version
  WHERE i.owner = ?`;

function refuseOutcome([reason, more]: Refusal): never {
  throw new LedgerError('conflict', 'The investigation cannot be resolved, so nothing was stored.', {
    action: 'Show the owner what the ledger shows, and take the step of the outcome first.',
    details: { reason, ...more },
  });
}

/** The entry that the difference is about, with what the comparison says of it. */
interface About {
  entry: EntryFacts;
  item: ComparisonItem;
  current: CurrentStatement;
}

interface Judged {
  request: Investigate;
  row: DecidedRow;
  open: OpenInvestigations;
  about: About | null;
}

type Refusal = [reason: string, more?: Record<string, unknown>];
type Check = (judged: Judged) => Refusal | false;
type EntryCheck = (judged: Judged & { about: About }) => Refusal | false;

const linkedHere = ({ row, about }: Judged & { about: About }): boolean => row.link?.entry_id === about.entry.entry_id;

const decidedMoney = ({ override }: DecidedRow): Money | null => {
  const { amount, currency } = override.evidence ?? { amount: null, currency: null };
  return amount === null || currency === null ? null : { amount, currency };
};

const adopted = ({ override }: DecidedRow): boolean => override.settlement?.adopted != null;

const OF_THE_ROW: readonly Check[] = [
  ({ request, row }) => row.revision !== request.expected_revision && ['stale', { current_revision: row.revision }],
  ({ open, row, about }) => {
    const found = open.rows.get(row.id) ?? (about ? open.entries.get(about.entry.entry_id) : undefined);
    return found !== undefined && ['under_investigation', { investigation_id: found }];
  },
  ({ row }) => row.hidden && ['hidden'],
  ({ row }) => row.duplicate_of !== null && ['marked_duplicate', { duplicate_of: row.duplicate_of }],
];

/** Of the pair, asked only with an entry. */
const OF_THE_PAIR: readonly EntryCheck[] = [
  ({ about }) => about.entry.informational && ['not_posted'],
  (judged) => judged.about.item.link !== null && !linkedHere(judged) && ['entry_linked', { link_id: judged.about.item.link.link_id }],
  (judged) => judged.row.link !== null && !linkedHere(judged)
    && ['transaction_linked', { link_id: judged.row.link.link_id, statement_id: judged.row.link.statement_id }],
  ({ row, about }) => row.source !== about.current.account.source && ['wrong_source'],
  ({ row, about }) => wrongAccount({ row, entry: about.entry, account: about.current.account.id }),
  ({ row, about }) => directionDiffers({ row, entry: about.entry, account: about.current.account.id }),
  (judged) => {
    const { row, about: { entry } } = judged;
    const otherMessage = linkedHere(judged) && !adopted(row) && row.own.currency !== entry.currency;
    return (row.shown.currency !== entry.currency || otherMessage) && ['currency_differs'];
  },
  (judged) => {
    const { row, about: { entry } } = judged;
    const changed = linkedHere(judged) && amountChanged(entry, row.own, decidedMoney(row));
    return row.shown.amount === entry.amount && !changed && ['no_difference'];
  },
];

/** Whether the comparison would investigate exactly this pair by itself. */
function offered({ row, about }: Judged): boolean {
  if (!about) return false;
  const { automatic_action: action, transactions } = about.item;
  return action!.action === 'investigate' && action!.allowed && transactions.length === 1 && transactions[0].id === row.id;
}

const needsOwner: Check = (judged) => {
  if (judged.request.owner_confirmed || offered(judged)) return false;
  if (!judged.about) return ['needs_owner'];
  const { result, reasons, automatic_action: action } = judged.about.item;
  return ['needs_owner', { result, reasons, blocked_by: action!.blocked_by }];
};

function refusalOf(judged: Judged): Refusal | undefined {
  const { about } = judged;
  const checks: readonly Check[] = [
    ...OF_THE_ROW,
    ...(about ? OF_THE_PAIR.map((check): Check => () => check({ ...judged, about })) : []),
    needsOwner,
  ];
  for (const check of checks) {
    const found = check(judged);
    if (found) return found;
  }
  return undefined;
}

function refuse([reason, more]: Refusal): never {
  throw new LedgerError('conflict', 'The payment cannot be put under investigation, so nothing was stored.', {
    action: 'Show the owner why. A pair that is not offered needs their yes, sent as owner_confirmed.',
    details: { reason, ...more },
  });
}

const unknown = (field: string): LedgerError =>
  new LedgerError('not_found', 'No such entry of this statement or transaction.', { details: { field } });

export class StatementInvestigations {
  constructor(
    private readonly host: StatementHost,
    private readonly statements: { current(owner: string, statementId: string): CurrentStatement },
    private readonly comparison: StatementComparison,
  ) {}

  open(owner: string, request: Investigate, keys: WriteKeys): OpenedInvestigation {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(INVESTIGATING);
      this.host.settings(owner);
      const about = request.about && this.about(owner, request.about);
      const row = readDecided(this.sql, owner, request.transaction_id);
      if (!row) throw unknown('transaction_id');
      const found = refusalOf({ request, row, about, open: openInvestigations(this.sql, owner) });
      if (found) refuse(found);
      return this.store(owner, request, row);
    });
  }

  /** Ends an investigation with an outcome that the ledger shows. It asks no source and changes no figure. */
  resolve(owner: string, request: Resolve, keys: WriteKeys): ResolvedInvestigation {
    return this.host.write(owner, keys, () => {
      this.host.requireWrites(INVESTIGATING);
      this.host.settings(owner);
      const found = this.stored(owner, request.investigation_id);
      if (found.outcome !== null) refuseOutcome(['already_resolved', { outcome: found.outcome, current_revision: found.revision }]);
      if (found.revision !== request.expected_revision) refuseOutcome(['stale', { current_revision: found.revision }]);
      const row = readDecided(this.sql, owner, found.transaction_id)!;
      const entry = this.entryInForce(owner, found);
      const missing = firstMissing(request.outcome, { row, entry });
      if (missing !== undefined) {
        refuseOutcome(['not_resolved', {
          outcome: request.outcome, missing, shown: money(row.shown), ...(entry ? { entry: money(entry) } : {}),
        }]);
      }
      return this.close(owner, request, found, row);
    });
  }

  /** Inside the write of a step; `null` when nothing was opened. `revision` is that of the transaction. */
  reopen(owner: string, before: DecidedRow, after: DecidedRow, step: BreakingStep): Reopened | null {
    if (openInvestigations(this.sql, owner).rows.has(after.id)) return null;
    const { outcomes, reason } = BREAKS[step];
    const found = this.host.prepared(`${STORED} AND i.transaction_id = ? AND i.outcome IN (SELECT value FROM json_each(?))
      ORDER BY i.resolved_at DESC, i.rowid DESC LIMIT 1`).get(owner, after.id, JSON.stringify(outcomes)) as Stored | undefined;
    if (!found || !broken(found, before, after, step)) return null;
    const entry = found.entry !== null && this.free(owner, found.entry, after.id) ? found.entry : null;
    this.host.prepared(`
      UPDATE ledger_investigations SET outcome = NULL, resolved_at = NULL, resolved_amount = NULL, resolved_currency = NULL,
        entry = ?, revision = revision + 1
      WHERE id = ?
    `).run(entry, found.id);
    const revision = this.host.adjusted(owner, after.id, {
      operation: 'reopen_investigation', actor: 'owner', reason, evidence: `Investigation ${found.id}`,
      old_values: { under_investigation: false, outcome: found.outcome! },
      new_values: { under_investigation: true, investigation_id: found.id, entry_id: entry },
    });
    return { revision, investigation: { investigation_id: found.id, revision: found.revision + 1 } };
  }

  /**
   * Called by a switch of versions: the investigations of the entries that were in force go to the entries in their
   * place. One whose entry has none stays on its transaction, without an entry.
   */
  carry(owner: string, partner: ReadonlyMap<string, string>, entries: readonly string[]): void {
    const found = this.host.prepared(`
      SELECT id, entry FROM ledger_investigations WHERE entry IN (SELECT value FROM json_each(?)) AND owner = ?
    `).all(JSON.stringify(entries), owner) as Array<{ id: string; entry: string }>;
    const move = this.host.prepared('UPDATE ledger_investigations SET entry = ?, revision = revision + 1 WHERE id = ?');
    for (const { id, entry } of found) move.run(partner.get(entry) ?? null, id);
  }

  /** Called by the deletion of a statement before its entries go: its investigations stay, without an entry. */
  release(owner: string, statementId: string): void {
    this.host.prepared(`
      UPDATE ledger_investigations SET entry = NULL, revision = revision + 1
      WHERE owner = ? AND entry IN (
        SELECT n.id FROM ledger_statement_entries n JOIN ledger_statement_versions v ON v.id = n.version WHERE v.statement = ?
      )
    `).run(owner, statementId);
  }

  private readonly sql = (text: string) => this.host.prepared(text);

  private stored(owner: string, id: string): Stored {
    const found = this.host.prepared(`${STORED} AND i.id = ?`).get(owner, id) as Stored | undefined;
    if (!found) throw new LedgerError('not_found', 'No such investigation.', { details: { field: 'investigation_id' } });
    return found;
  }

  /** The entry of an investigation, `null` when it has none or its version was superseded. */
  private entryInForce(owner: string, { entry: id, statement_id: statementId }: Stored): EntryFacts | null {
    if (id === null) return null;
    return this.factsOf(owner, this.statements.current(owner, statementId!)).find(({ entry_id }) => entry_id === id) ?? null;
  }

  private factsOf(owner: string, current: CurrentStatement): EntryFacts[] {
    const { timezone } = this.host.source(current.account.source);
    return entryFactsOf(current, { timezone, currency: current.statement.currency, merchantOf: this.host.merchantOf(owner) });
  }

  /** Whether an entry has no payment but this one and no open investigation. */
  private free(owner: string, entry: string, id: string): boolean {
    if (openInvestigations(this.sql, owner).entries.has(entry)) return false;
    return this.host.prepared(`
      SELECT 1 FROM ledger_statement_matches WHERE owner = ? AND entry = ? AND state = 'active' AND transaction_id <> ?
    `).get(owner, entry, id) === undefined;
  }

  private close(owner: string, request: Resolve, found: Stored, row: DecidedRow): ResolvedInvestigation {
    const { investigation_id: investigation, outcome, reason, evidence } = request;
    const now = this.host.now();
    if (outcome === 'different_payments') {
      this.host.prepared(`
        INSERT INTO ledger_statement_matches (owner, entry, transaction_id, state, created_at, updated_at)
        VALUES (?, ?, ?, 'rejected', ?, ?) ON CONFLICT DO NOTHING
      `).run(owner, found.entry, row.id, now, now);
    }
    this.host.prepared(`
      UPDATE ledger_investigations SET outcome = ?, resolved_at = ?, resolved_amount = ?, resolved_currency = ?, revision = revision + 1
      WHERE id = ?
    `).run(outcome, now, row.shown.amount, row.shown.currency, found.id);
    const revision = this.host.adjusted(owner, row.id, {
      operation: 'resolve', actor: 'owner', reason, evidence,
      old_values: { under_investigation: true },
      new_values: { under_investigation: false, investigation_id: investigation, entry_id: found.entry, outcome },
    });
    return {
      transaction_id: row.id, revision, investigation_id: investigation, investigation_revision: found.revision + 1,
      outcome, resolved_at: now, statement_id: found.statement_id, entry_id: found.entry,
    };
  }

  /** The entry of a call with its comparison of now; a blocked statement is refused before its ids are looked up. */
  private about(owner: string, { statementId, token, entry_id: id }: NonNullable<Investigate['about']>): About {
    const comparison = this.comparison.requireCurrent(owner, statementId, token);
    const current = this.statements.current(owner, statementId);
    if (current.blocked.length > 0) refuse(['blocked', { blocked_by: current.blocked }]);
    const entry = this.factsOf(owner, current).find(({ entry_id }) => entry_id === id);
    if (!entry) throw unknown('entry_id');
    return { entry, current, item: comparison.items.find((item) => item.entry?.entry_id === id)! };
  }

  private store(owner: string, request: Investigate, row: DecidedRow): OpenedInvestigation {
    const { transaction_id: id, reason, evidence } = request;
    const actor = request.owner_confirmed ? 'owner' : 'agent';
    const investigation = randomUUID();
    const entry = request.about?.entry_id ?? null;
    this.host.prepared(`
      INSERT INTO ledger_investigations (id, owner, transaction_id, entry, reason, evidence, message_id, opened_at, opened_by)
      VALUES (@investigation, @owner, @id, @entry, @reason, @evidence,
        (SELECT message_id FROM ledger_messages WHERE owner = @owner AND transaction_id = @id), @now, @actor)
    `).run({ investigation, owner, id, entry, reason, evidence, now: this.host.now(), actor });
    const revision = this.host.adjusted(owner, row.id, {
      operation: 'investigate', actor, reason, evidence,
      old_values: { under_investigation: false },
      new_values: { under_investigation: true, investigation_id: investigation, entry_id: entry },
    });
    return { transaction_id: id, revision, investigation: investigationsOf(this.sql, owner, [id]).get(id)! };
  }
}
