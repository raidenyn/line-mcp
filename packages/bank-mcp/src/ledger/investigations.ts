/**
 * Investigations of a payment whose amount differs from the bill: the only writer of `ledger_investigations`. An
 * investigation changes nothing of its row but the revision and the history.
 */
import { randomUUID } from 'crypto';
import { LedgerError } from './errors';
import type { WriteKeys } from './ledger-store';
import { amountChanged, investigationsOf, openInvestigations, type InvestigationRecord, type Money, type OpenInvestigations } from './open-investigations';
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
      const about = request.about && this.about(owner, request.about);
      const row = readDecided(this.sql, owner, request.transaction_id);
      if (!row) throw unknown('transaction_id');
      const found = refusalOf({ request, row, about, open: openInvestigations(this.sql, owner) });
      if (found) refuse(found);
      return this.store(owner, request, row);
    });
  }

  private readonly sql = (text: string) => this.host.prepared(text);

  /** The entry of a call with its comparison of now; a blocked statement is refused before its ids are looked up. */
  private about(owner: string, { statementId, token, entry_id: id }: NonNullable<Investigate['about']>): About {
    const comparison = this.comparison.requireCurrent(owner, statementId, token);
    const current = this.statements.current(owner, statementId);
    if (current.blocked.length > 0) refuse(['blocked', { blocked_by: current.blocked }]);
    const { timezone } = this.host.source(current.account.source);
    const facts = entryFactsOf(current, { timezone, currency: current.statement.currency, merchantOf: this.host.merchantOf(owner) });
    const entry = facts.find(({ entry_id }) => entry_id === id);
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
