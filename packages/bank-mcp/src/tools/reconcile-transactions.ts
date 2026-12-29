import { CLOSING } from '../ledger/statement-closing';
import { DEFERRING, type Deferring, type DeferredPayment } from '../ledger/statement-deferrals';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { parseProof } from '../ledger/adjustments';
import { decodeCursor, encodeCursor, isPosition, queryHash } from '../ledger/cursor';
import { invalidArgument } from '../ledger/errors';
import type { WriteKeys } from '../ledger/ledger-store';
import { requestHash } from '../ledger/request-hash';
import type { Comparison, ComparisonItem } from '../ledger/statement-comparison';
import { INVESTIGATING, type Investigate, type Resolve } from '../ledger/investigations';
import { OUTCOMES, type Outcome } from '../ledger/open-investigations';
import { LINK_WRITES, type LinkPair, type Target } from '../ledger/statement-links';
import { STATEMENT_SCHEMA, parseStatement } from '../ledger/statements';
import type { Decision, OrderBasis, ReviewItem } from '../ledger/statement-replacement';
import { REPLACING } from '../ledger/statement-store';
import { optionalBoolean, optionalIdempotencyKey, optionalRevision, parseLimit, requireString } from '../ledger/validation';
import { field, parseAction, refuseUnusedFields } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { PAGING_FIELDS, planListPage } from './paging';
import { fetchFields, refuseUnknownArguments } from './query';
import { truncateRawText } from './raw-text';
import { toRow } from './transaction-row';

const TOOL = 'reconcile_transactions';

const DESCRIPTION =
  'Check a bank statement or card bill of the owner, save it and read saved ones again. ' +
  'You read the bill and send `statement` as structured data: never a file, a full card number or a credential. ' +
  'action "preview" checks it and writes nothing: pages, period, dates and balances, with a problem for each thing that is wrong. ' +
  '"save" stores what was previewed, with its validation_token and an idempotency_key; a statement with a problem is kept as a draft. ' +
  'A draft is corrected by saving it again with statement_id and expected_revision. ' +
  '"save" does not change an open statement. "stage" keeps a changed bill of an open statement beside the version in force, with the replacement.validation_token of "preview"; ' +
  '"discard" takes it away again. The version in force stays in force for comparisons, links and additions. ' +
  '"activate" with statement_id only fetches new messages and reviews the staged version: which links and references need the owner, which lines disappear and which are new. It changes nothing. ' +
  'When automatic.allowed is true, the staged version differs only in the billed amounts of purchases from abroad: "activate" with confirm_token, expected_revision, reason, idempotency_key, automatic: true and order_basis then puts it in force, keeps every link and settles those payments, with no decision of the owner. ' +
  'Otherwise show the owner the review. When they agree, "activate" with its confirm_token, expected_revision (current_revision), their reason, an idempotency_key and a decision for every link to review puts the staged version in force and settles all links together; no payment is added, removed or hidden. ' +
  '"confirm_overlap" records, when the owner says so, that overlapping statements are two bills, so that they no longer block each other. ' +
  '"compare" fetches new messages and says of every entry of a saved statement whether the ledger has it: ' +
  'matched, different, doubtful, missing or decided before, with the transactions that no entry names and whether an entry could be linked or added. ' +
  'It changes nothing; add_transactions adds the entries that may be added. ' +
  '"link" fetches new messages and ties entries to payments that are there, with the comparison_token of "compare": each gets the printed day of purchase and, on a row of no account, the card of the bill; nothing is added or removed. ' +
  '"unlink" takes such a tie back, when the owner says so, and puts back what the payment had. ' +
  '"investigate" puts a payment whose amount differs from the bill under investigation: it changes no figure and keeps the reason and evidence. Without owner_confirmed: true only a pair that the comparison offers with the action investigate is taken; ask the owner for every other one. ' +
  '"resolve" ends an investigation with the outcome corrected, hidden, duplicate, different_payments or confirmed, when the ledger shows it: take that step first. It changes no figure and hides nothing. ' +
  '"list" and "get" return saved statements. ' +
  '"close" fetches new messages and marks a statement closed, with the comparison_token of "compare" and the revision of the statement, when compare answers closure.closable: true; it changes no transaction and no figure. ' +
  '"defer" records, only at the owner\'s word, that payments without an entry are not of this bill: to next_bill or elsewhere, with the comparison_token of "compare" and their revisions; they stay listed and counted. "undefer" takes that back. ' +
  '"delete" removes one, when the owner says so: call it with statement_id, show what would be deleted, then confirm with confirm_token, expected_revision and idempotency_key. ' +
  'Saving changes no transaction and no figure. ' +
  'When the server has turned these writes off, save, link, unlink, close, defer, undefer, investigate, resolve, delete, stage, discard, confirm_overlap and the confirming call of activate answer conflict: tell the owner and do not retry. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const PAIRS_MAX = 500;
const DECISIONS_MAX = 500;
const DECISION_FIELDS = ['link_id', 'entry_id', 'drop'];
const OVERLAPS_MAX = 100;
const PAIR_FIELDS = ['entry_id', 'transaction_id', 'owner_confirmed', 'reason'];
const DEFERRED_MAX = 100;
const DEFERRED_FIELDS = ['transaction_id', 'expected_revision'];
const DEFERRED_TO = ['next_bill', 'elsewhere'] as const;

const LINKS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      entry_id: { type: 'string' },
      transaction_id: { type: 'string' },
      owner_confirmed: { type: 'boolean', description: 'true: the owner says that these two are one purchase.' },
      reason: { type: 'string', description: 'With owner_confirmed only: why, in their words.' },
    },
    required: ['entry_id', 'transaction_id'],
  },
};

const DECISIONS_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      link_id: { type: 'string' },
      entry_id: { type: 'string', description: 'Move the link or reference to this entry of the staged version.' },
      drop: { type: 'boolean', description: 'true: end it. Either entry_id or drop.' },
    },
    required: ['link_id'],
  },
};

const INPUT = {
  action: field('One of preview, save, compare, link, unlink, list, get, delete, stage, activate, discard, confirm_overlap, investigate, resolve, close, defer, undefer.', 'string'),
  statement: z.unknown().optional().meta({ ...STATEMENT_SCHEMA, description: 'For preview, save and stage: the statement as read from the bill.' }),
  statement_id: field('A saved statement: for compare, close, defer, undefer, investigate, link, unlink, get, delete, stage, activate, discard and confirm_overlap, and for preview and save of a statement that changed.', 'string'),
  expected_revision: field('For save: the revision of the draft that is corrected. For stage and discard, and for the confirming activate (current_revision): the revision of the statement. For the confirming delete: the current_revision of the first call. For unlink: the revision of the link. For investigate: the revision of the transaction. For resolve: the revision of the investigation. For close: the revision of the statement.', 'integer'),
  version_id: field('For get: an earlier or a staged version; the current one without it. For discard: the staged version.', 'string'),
  account_id: field('For list: the statements of this account only.', 'string'),
  validation_token: field('For save: the validation_token of the preview. For stage: replacement.validation_token of the preview.', 'string'),
  confirm_token: field('For the confirming delete and the confirming activate: the confirm_token of the first call.', 'string'),
  include_raw_text: field('For compare: with the raw message text of the transactions, shortened.', 'boolean'),
  comparison_token: field('For link, unlink, close, confirm_overlap, defer, undefer and investigate with an entry: the comparison_token of compare.', 'string'),
  transaction_id: field('For investigate: the payment.', 'string'),
  entry_id: field('For investigate: the statement entry that the difference is about, with statement_id and comparison_token; all three or none.', 'string'),
  investigation_id: field('For resolve: the investigation_id of the row.', 'string'),
  outcome: field('For resolve: corrected, hidden, duplicate, different_payments or confirmed.', 'string'),
  evidence: field('For investigate and resolve: what shows the difference or the outcome. 1 to 500 characters and no full card number.', 'string'),
  owner_confirmed: field('For investigate: true when the owner says so. Needed for every pair that the comparison does not offer.', 'boolean'),
  links: z.unknown().optional().meta({ ...LINKS_SCHEMA, description: 'For link: the pairs, 1 to 500, no entry and no transaction twice.' }),
  overlap_ids: z.unknown().optional().meta({
    type: 'array', items: { type: 'string' },
    description: 'For confirm_overlap, and the confirming activate for the staged version: the ids of the overlapping statements that the owner says are other bills, 1 to 100, none twice.',
  }),
  decisions: z.unknown().optional().meta({ ...DECISIONS_SCHEMA, description: 'For the confirming activate: one decision for every link and reference to review, 1 to 500, no link_id and no entry_id twice.' }),
  automatic: field('For the confirming activate, only true: put a newer bill in force that the review says is automatic.allowed, without a decision; not with decisions or overlap_ids.', 'boolean'),
  order_basis: field('With automatic: true. printed when the bill shows that it is the newer one, owner when the owner said so.', 'string'),
  link_id: field('For unlink: the link_id of the link.', 'string'),
  reason: field('For defer, undefer, investigate, resolve, unlink, confirm_overlap and the confirming activate: why, in the words of the owner; for an automatic activate, why you accept the bill. 1 to 500 characters and no full card number.', 'string'),
  idempotency_key: field('For save, link, unlink, close, defer, undefer, investigate, resolve, stage, discard, confirm_overlap, the confirming activate and the confirming delete: a write key of 1-200 characters, a new one for each request of the owner. A repeat with the same arguments returns the stored answer.', 'string'),
  to: field('For defer: next_bill when the payments are on a later bill of this account, elsewhere when they are of another card, account or an earlier bill.', 'string'),
  transactions: z.unknown().optional().meta({
    type: 'array',
    items: {
      type: 'object',
      properties: { transaction_id: { type: 'string' }, expected_revision: { type: 'integer' } },
      required: ['transaction_id', 'expected_revision'],
    },
    description: 'For defer and undefer: 1 to 100 payments with the revision of each, none twice.',
  }),
  ...PAGING_FIELDS,
};

const ACTIONS = ['preview', 'save', 'compare', 'link', 'unlink', 'list', 'get', 'delete', 'stage', 'activate', 'discard', 'confirm_overlap', 'investigate', 'resolve', 'close', 'defer', 'undefer'] as const;
type Action = (typeof ACTIONS)[number];

const ARGUMENTS: Record<Action, { allowed: readonly string[]; required: readonly string[] }> = {
  preview: { allowed: ['statement', 'statement_id'], required: ['statement'] },
  save: {
    allowed: ['statement', 'statement_id', 'expected_revision', 'validation_token', 'idempotency_key'],
    required: ['statement', 'validation_token', 'idempotency_key'],
  },
  compare: { allowed: ['statement_id', 'include_raw_text', 'limit', 'cursor'], required: ['statement_id'] },
  link: {
    allowed: ['statement_id', 'comparison_token', 'links', 'idempotency_key'],
    required: ['statement_id', 'comparison_token', 'links', 'idempotency_key'],
  },
  unlink: {
    allowed: ['statement_id', 'comparison_token', 'link_id', 'expected_revision', 'reason', 'idempotency_key'],
    required: ['statement_id', 'comparison_token', 'link_id', 'expected_revision', 'reason', 'idempotency_key'],
  },
  investigate: {
    allowed: ['transaction_id', 'expected_revision', 'reason', 'evidence', 'idempotency_key', 'statement_id', 'entry_id', 'comparison_token', 'owner_confirmed'],
    required: ['transaction_id', 'expected_revision', 'reason', 'evidence', 'idempotency_key'],
  },
  resolve: {
    allowed: ['investigation_id', 'expected_revision', 'outcome', 'reason', 'evidence', 'idempotency_key'],
    required: ['investigation_id', 'expected_revision', 'outcome', 'reason', 'evidence', 'idempotency_key'],
  },
  close: {
    allowed: ['statement_id', 'comparison_token', 'expected_revision', 'idempotency_key'],
    required: ['statement_id', 'comparison_token', 'expected_revision', 'idempotency_key'],
  },
  defer: {
    allowed: ['statement_id', 'comparison_token', 'to', 'transactions', 'reason', 'idempotency_key'],
    required: ['statement_id', 'comparison_token', 'to', 'transactions', 'reason', 'idempotency_key'],
  },
  undefer: {
    allowed: ['statement_id', 'comparison_token', 'transactions', 'reason', 'idempotency_key'],
    required: ['statement_id', 'comparison_token', 'transactions', 'reason', 'idempotency_key'],
  },
  list: { allowed: ['account_id', 'limit', 'cursor'], required: [] },
  get: { allowed: ['statement_id', 'version_id', 'limit', 'cursor'], required: ['statement_id'] },
  delete: { allowed: ['statement_id', 'confirm_token', 'expected_revision', 'idempotency_key'], required: ['statement_id'] },
  stage: {
    allowed: ['statement', 'statement_id', 'expected_revision', 'validation_token', 'idempotency_key'],
    required: ['statement', 'statement_id', 'expected_revision', 'validation_token', 'idempotency_key'],
  },
  activate: {
    allowed: ['statement_id', 'confirm_token', 'expected_revision', 'reason', 'idempotency_key', 'decisions', 'overlap_ids', 'automatic', 'order_basis', 'limit', 'cursor'],
    required: ['statement_id'],
  },
  discard: {
    allowed: ['statement_id', 'version_id', 'expected_revision', 'idempotency_key'],
    required: ['statement_id', 'version_id', 'expected_revision', 'idempotency_key'],
  },
  confirm_overlap: {
    allowed: ['statement_id', 'comparison_token', 'overlap_ids', 'reason', 'idempotency_key'],
    required: ['statement_id', 'comparison_token', 'overlap_ids', 'reason', 'idempotency_key'],
  },
};

/** The arguments of the confirming call of an activation, which come together. */
const ACTIVATION = ['confirm_token', 'expected_revision', 'reason', 'idempotency_key'] as const;

/** The arguments of the confirming call of a deletion, which come together. */
const CONFIRMATION = ['confirm_token', 'expected_revision', 'idempotency_key'] as const;

interface Call<P extends Principal> {
  owner: string;
  input: Record<string, unknown>;
  deps: BankToolDeps<P>;
}

const textOf = (input: Record<string, unknown>, name: string): string | undefined =>
  (input[name] === undefined ? undefined : requireString(input[name], name));

function preview<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const statement = parseStatement(input.statement);
  return { ...deps.ledger.bankStatements.preview(owner, statement, textOf(input, 'statement_id')) };
}

function save<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const statement = parseStatement(input.statement);
  const statementId = textOf(input, 'statement_id');
  const expectedRevision = optionalRevision(input.expected_revision);
  if (expectedRevision !== undefined && statementId === undefined) {
    throw invalidArgument('statement_id', 'expected_revision needs a statement_id');
  }
  const target = { validationToken: requireString(input.validation_token, 'validation_token'), statementId, expectedRevision };
  return { ...deps.ledger.bankStatements.save(owner, statement, target, keysOf(input)) };
}

function stage<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const statement = parseStatement(input.statement);
  const target = {
    statementId: requireString(input.statement_id, 'statement_id'),
    expectedRevision: optionalRevision(input.expected_revision)!,
    validationToken: requireString(input.validation_token, 'validation_token'),
  };
  return { ...deps.ledger.bankStatements.stage(owner, statement, target, keysOf(input)) };
}

function discard<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const target = {
    statementId: requireString(input.statement_id, 'statement_id'),
    versionId: requireString(input.version_id, 'version_id'),
    expectedRevision: optionalRevision(input.expected_revision)!,
  };
  return { ...deps.ledger.bankStatements.discard(owner, target, keysOf(input)) };
}

const keysOf = (input: Record<string, unknown>): WriteKeys =>
  ({ tool: TOOL, idempotencyKey: optionalIdempotencyKey(input.idempotency_key), requestHash: requestHash(input) });

/** The statement and the comparison that a link or unlink acts on. */
const targetOf = (input: Record<string, unknown>): Target => ({
  statementId: requireString(input.statement_id, 'statement_id'),
  token: requireString(input.comparison_token, 'comparison_token'),
});

/** A pair of `links`; `reason` comes with `owner_confirmed: true` and only with it. */
function parsePair(value: unknown, at: string): LinkPair {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalidArgument(at, `${at} must be an object`);
  const pair = value as Record<string, unknown>;
  const unknown = Object.keys(pair).find((name) => !PAIR_FIELDS.includes(name));
  if (unknown !== undefined) throw invalidArgument(`${at}.${unknown}`, `${at} has no field ${unknown}`);
  const confirmed = optionalBoolean(pair.owner_confirmed, `${at}.owner_confirmed`) ?? false;
  if (!confirmed && pair.reason !== undefined) throw invalidArgument(`${at}.reason`, 'a reason needs owner_confirmed: true');
  return {
    entry_id: requireString(pair.entry_id, `${at}.entry_id`),
    transaction_id: requireString(pair.transaction_id, `${at}.transaction_id`),
    owner_confirmed: confirmed,
    reason: confirmed ? parseProof(pair.reason, `${at}.reason`) : null,
  };
}

/** The `links` of a call, with no entry and no transaction twice. */
function parseLinks(value: unknown): LinkPair[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > PAIRS_MAX) {
    throw invalidArgument('links', `links must be a list of 1 to ${PAIRS_MAX} pairs`);
  }
  const pairs = value.map((pair, index) => parsePair(pair, `links[${index}]`));
  for (const name of ['entry_id', 'transaction_id'] as const) {
    const seen = new Set<string>();
    pairs.forEach((pair, index) => {
      if (seen.has(pair[name])) throw invalidArgument(`links[${index}].${name}`, `two pairs name one ${name}`);
      seen.add(pair[name]);
    });
  }
  return pairs;
}

/** Fetches before it closes, as a link does; a fetch that failed refuses the closing by itself. */
async function closeStatement<P extends Principal>({ owner, input, deps }: Call<P>): Promise<Record<string, unknown>> {
  const { statementId, token } = targetOf(input);
  const request = { statementId, comparisonToken: token, expectedRevision: optionalRevision(input.expected_revision)! };
  const keys = keysOf(input);
  const stored = deps.ledger.replayed<Record<string, unknown>>(owner, keys);
  if (stored !== undefined) return stored;
  deps.ledger.requireReconciliationWrites(CLOSING);
  const statements = deps.ledger.bankStatements;
  await deps.refresher.refresh(owner, [statements.comparison.source(owner, statementId)]);
  return { ...statements.closing.close(owner, request, keys) };
}

/** The `transactions` of a call of `defer` or `undefer`, none twice. */
function parseDeferred(value: unknown): DeferredPayment[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > DEFERRED_MAX) {
    throw invalidArgument('transactions', `transactions must be a list of 1 to ${DEFERRED_MAX} payments`);
  }
  const payments = value.map((one, index) => parsePayment(one, `transactions[${index}]`));
  const seen = new Set<string>();
  payments.forEach(({ transaction_id }, index) => {
    if (seen.has(transaction_id)) throw invalidArgument(`transactions[${index}].transaction_id`, 'transactions names one payment twice');
    seen.add(transaction_id);
  });
  return payments;
}

function parsePayment(value: unknown, at: string): DeferredPayment {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalidArgument(at, `${at} must be an object`);
  const payment = value as Record<string, unknown>;
  const unknown = Object.keys(payment).find((name) => !DEFERRED_FIELDS.includes(name));
  if (unknown !== undefined) throw invalidArgument(`${at}.${unknown}`, `${at} has no field ${unknown}`);
  const revision = payment.expected_revision;
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) {
    throw invalidArgument(`${at}.expected_revision`, `${at}.expected_revision must be an integer of at least 1`);
  }
  return { transaction_id: requireString(payment.transaction_id, `${at}.transaction_id`), expected_revision: revision };
}

const deferringOf = (input: Record<string, unknown>): Deferring => {
  const { statementId, token } = targetOf(input);
  return { statementId, comparisonToken: token, transactions: parseDeferred(input.transactions), reason: parseProof(input.reason, 'reason') };
};

/** Records what the owner said without asking a source. */
function deferring<P extends Principal, T>({ deps }: Call<P>, owner: string, keys: WriteKeys, work: () => T): T | Record<string, unknown> {
  const stored = deps.ledger.replayed<Record<string, unknown>>(owner, keys);
  if (stored !== undefined) return stored;
  deps.ledger.requireReconciliationWrites(DEFERRING);
  return work();
}

function defer<P extends Principal>(call: Call<P>): Record<string, unknown> {
  const { owner, input, deps } = call;
  const to = DEFERRED_TO.find((one) => one === input.to);
  if (to === undefined) throw invalidArgument('to', `to must be one of ${DEFERRED_TO.join(', ')}`);
  const request = { ...deferringOf(input), to };
  const keys = keysOf(input);
  return { ...deferring(call, owner, keys, () => deps.ledger.bankStatements.deferrals.defer(owner, request, keys)) };
}

function undefer<P extends Principal>(call: Call<P>): Record<string, unknown> {
  const { owner, input, deps } = call;
  const request = deferringOf(input);
  const keys = keysOf(input);
  return { ...deferring(call, owner, keys, () => deps.ledger.bankStatements.deferrals.undefer(owner, request, keys)) };
}

/** Fetches before it links, so that a message that came since the comparison refuses its token. */
async function link<P extends Principal>({ owner, input, deps }: Call<P>): Promise<Record<string, unknown>> {
  const target = targetOf(input);
  const pairs = parseLinks(input.links);
  const keys = keysOf(input);
  const stored = deps.ledger.replayed<Record<string, unknown>>(owner, keys);
  if (stored !== undefined) return stored;
  deps.ledger.requireReconciliationWrites(LINK_WRITES);
  const statements = deps.ledger.bankStatements;
  await deps.refresher.refresh(owner, [statements.comparison.source(owner, target.statementId)]);
  return { ...statements.links.link(owner, target, pairs, keys) };
}

function unlink<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const found = {
    link_id: requireString(input.link_id, 'link_id'),
    expected_revision: optionalRevision(input.expected_revision)!,
    reason: parseProof(input.reason, 'reason'),
  };
  return { ...deps.ledger.bankStatements.links.unlink(owner, targetOf(input), found, keysOf(input)) };
}

/** The arguments that name the entry of an investigation, which come together. */
const ABOUT = ['statement_id', 'entry_id', 'comparison_token'] as const;

function parseInvestigation(input: Record<string, unknown>): Investigate {
  const given = ABOUT.some((name) => input[name] !== undefined);
  const missing = given ? ABOUT.find((name) => input[name] === undefined) : undefined;
  if (missing !== undefined) throw invalidArgument(missing, `an investigation of an entry needs ${missing}`);
  return {
    transaction_id: requireString(input.transaction_id, 'transaction_id'),
    expected_revision: optionalRevision(input.expected_revision)!,
    reason: parseProof(input.reason, 'reason'),
    evidence: parseProof(input.evidence, 'evidence'),
    owner_confirmed: optionalBoolean(input.owner_confirmed, 'owner_confirmed') ?? false,
    about: given ? { ...targetOf(input), entry_id: requireString(input.entry_id, 'entry_id') } : null,
  };
}

/** Fetches before it opens one about an entry, as a link does. */
async function investigate<P extends Principal>({ owner, input, deps }: Call<P>): Promise<Record<string, unknown>> {
  const request = parseInvestigation(input);
  const keys = keysOf(input);
  const stored = deps.ledger.replayed<Record<string, unknown>>(owner, keys);
  if (stored !== undefined) return stored;
  deps.ledger.requireReconciliationWrites(INVESTIGATING);
  const statements = deps.ledger.bankStatements;
  if (request.about) await deps.refresher.refresh(owner, [statements.comparison.source(owner, request.about.statementId)]);
  return { ...statements.investigations.open(owner, request, keys) };
}

function parseOutcome(value: unknown): Outcome {
  const found = OUTCOMES.find((outcome) => outcome === value);
  if (found === undefined) throw invalidArgument('outcome', `outcome must be one of ${OUTCOMES.join(', ')}`);
  return found;
}

function resolve<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const request: Resolve = {
    investigation_id: requireString(input.investigation_id, 'investigation_id'),
    expected_revision: optionalRevision(input.expected_revision)!,
    outcome: parseOutcome(input.outcome),
    reason: parseProof(input.reason, 'reason'),
    evidence: parseProof(input.evidence, 'evidence'),
  };
  return { ...deps.ledger.bankStatements.investigations.resolve(owner, request, keysOf(input)) };
}

/** The most transactions and messages that an item of a comparison lists. */
const TRANSACTIONS_SHOWN = 10;
const MESSAGES_SHOWN = 5;

/** An item of a comparison as it is answered: its lists cut, and text only where it was asked for or is the evidence. */
function shownItem({ transactions, messages, ...item }: ComparisonItem, withText: boolean): Record<string, unknown> {
  return {
    ...item,
    transactions: transactions.slice(0, TRANSACTIONS_SHOWN).map(({ correction_id: _correction, raw_text, ...row }) => (
      withText ? { ...row, raw_text: raw_text === null ? null : truncateRawText(raw_text) } : row
    )),
    messages: messages.slice(0, MESSAGES_SHOWN).map((message) => ({ ...message, raw_text: truncateRawText(message.raw_text) })),
  };
}

const isToken = (value: unknown): value is string => typeof value === 'string';

/** The comparison of now after a fetch, or, for a later page, the one the cursor was made of. */
async function comparisonFor<P extends Principal>(
  { owner, deps }: Call<P>, statementId: string, token: string | undefined,
): Promise<{ comparison: Comparison; fetched: Record<string, unknown> }> {
  const comparisons = deps.ledger.bankStatements.comparison;
  if (token !== undefined) return { comparison: comparisons.requireCurrent(owner, statementId, token), fetched: {} };
  const refreshed = await deps.refresher.refresh(owner, [comparisons.source(owner, statementId)]);
  return { comparison: comparisons.compare(owner, statementId), fetched: fetchFields(refreshed) };
}

async function compare<P extends Principal>(call: Call<P>): Promise<Record<string, unknown>> {
  const { input } = call;
  const statementId = requireString(input.statement_id, 'statement_id');
  const withText = optionalBoolean(input.include_raw_text, 'include_raw_text') ?? false;
  const limit = parseLimit(input.limit);
  const query = queryHash({ statementId, withText });
  const position = decodeCursor<[string, number]>(input.cursor, 'comparison', query, [isToken, isPosition]);
  const { comparison: { head, token, items }, fetched } = await comparisonFor(call, statementId, position?.[0]);
  const from = position?.[1] ?? 0;
  return {
    ...head,
    comparison_token: token,
    items: items.slice(from, from + limit).map((item) => shownItem(item, withText)),
    next_cursor: from + limit < items.length ? encodeCursor('comparison', query, [token, from + limit]) : null,
    ...fetched,
  };
}

function list<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const accountId = textOf(input, 'account_id');
  return planListPage(input, 'statements', accountId,
    (limit, after) => deps.ledger.bankStatements.page(owner, accountId, limit, after))();
}

function get<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const statements = deps.ledger.bankStatements;
  const statementId = requireString(input.statement_id, 'statement_id');
  // Before the lookup, so that a wrong limit is answered for any statement.
  parseLimit(input.limit);
  // A cursor belongs to one version.
  const versionId = statements.versionId(owner, statementId, textOf(input, 'version_id'));
  return planListPage(input, 'statement_entries', versionId,
    (limit, after) => statements.version(owner, statementId, versionId, limit, after))();
}

function remove<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const statements = deps.ledger.bankStatements;
  const statementId = requireString(input.statement_id, 'statement_id');
  if (CONFIRMATION.every((name) => input[name] === undefined)) return { ...statements.planDeletion(owner, statementId) };
  const missing = CONFIRMATION.find((name) => input[name] === undefined);
  if (missing !== undefined) throw invalidArgument(missing, `a confirming delete needs ${missing}`);
  const confirm = {
    token: requireString(input.confirm_token, 'confirm_token'),
    expectedRevision: optionalRevision(input.expected_revision)!,
  };
  return { ...statements.delete(owner, statementId, confirm, keysOf(input)) };
}

/** The `overlap_ids` of a call, none twice. */
function parseOverlapIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > OVERLAPS_MAX) {
    throw invalidArgument('overlap_ids', `overlap_ids must be a list of 1 to ${OVERLAPS_MAX} statement ids`);
  }
  const ids = value.map((id, index) => requireString(id, `overlap_ids[${index}]`));
  ids.forEach((id, index) => {
    if (ids.indexOf(id) !== index) throw invalidArgument(`overlap_ids[${index}]`, 'overlap_ids names one statement twice');
  });
  return ids;
}

function confirmOverlap<P extends Principal>({ owner, input, deps }: Call<P>): Record<string, unknown> {
  const call = { ids: parseOverlapIds(input.overlap_ids), reason: parseProof(input.reason, 'reason') };
  return { ...deps.ledger.bankStatements.overlapReviews.confirm(owner, targetOf(input), call, keysOf(input)) };
}

/** One decision: a `link_id` with exactly one of `entry_id` and `drop: true`. */
function parseDecision(value: unknown, at: string): Decision {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalidArgument(at, `${at} must be an object`);
  const decision = value as Record<string, unknown>;
  const unknown = Object.keys(decision).find((name) => !DECISION_FIELDS.includes(name));
  if (unknown !== undefined) throw invalidArgument(`${at}.${unknown}`, `${at} has no field ${unknown}`);
  const link_id = requireString(decision.link_id, `${at}.link_id`);
  if (decision.drop === undefined) return { link_id, entry_id: requireString(decision.entry_id, `${at}.entry_id`) };
  if (decision.drop !== true) throw invalidArgument(`${at}.drop`, 'drop is true or not there');
  if (decision.entry_id !== undefined) throw invalidArgument(`${at}.drop`, `${at} has both entry_id and drop`);
  return { link_id, drop: true };
}

/** The `decisions` of a call, with no link and no entry twice. */
function parseDecisions(value: unknown): Decision[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > DECISIONS_MAX) {
    throw invalidArgument('decisions', `decisions must be a list of 1 to ${DECISIONS_MAX} decisions`);
  }
  const decisions = value.map((one, index) => parseDecision(one, `decisions[${index}]`));
  for (const name of ['link_id', 'entry_id'] as const) {
    const seen = new Set<string>();
    decisions.forEach((decision, index) => {
      const id = (decision as Partial<Record<typeof name, string>>)[name];
      if (id === undefined) return;
      if (seen.has(id)) throw invalidArgument(`decisions[${index}].${name}`, `two decisions name one ${name}`);
      seen.add(id);
    });
  }
  return decisions;
}

/** An item of the review with its transaction as every list shows it. */
const toReviewItem = (item: ReviewItem, base: string): Record<string, unknown> =>
  ('transaction' in item ? { ...item, transaction: toRow(item.transaction, base) } : { ...item });

/** A page of the review of the staged version; a later page is of the review the cursor was made of. */
async function reviewPage<P extends Principal>({ owner, input, deps }: Call<P>, statementId: string): Promise<Record<string, unknown>> {
  const limit = parseLimit(input.limit);
  const query = queryHash({ statementId });
  const position = decodeCursor<[string, number]>(input.cursor, 'activation', query, [isToken, isPosition]);
  const { comparison, replacement } = deps.ledger.bankStatements;
  let fetched: Record<string, unknown> = {};
  if (position === undefined) {
    fetched = fetchFields(await deps.refresher.refresh(owner, [comparison.source(owner, statementId)]));
  }
  const found = position === undefined ? replacement.review(owner, statementId) : replacement.requireCurrent(owner, statementId, position[0]);
  const from = position?.[1] ?? 0;
  const base = deps.ledger.getSettings(owner).base_currency;
  return {
    ...found.head,
    items: found.items.slice(from, from + limit).map((item) => toReviewItem(item, base)),
    confirm_token: found.blocked_by.length > 0 ? null : found.token,
    next_cursor: from + limit < found.items.length ? encodeCursor('activation', query, [found.token, from + limit]) : null,
    ...fetched,
  };
}

/** The basis of the order of an automatic activation; `undefined` when the owner decides. */
function parseAutomatic(input: Record<string, unknown>): OrderBasis | undefined {
  const { automatic, order_basis: basis } = input;
  if (automatic === undefined) {
    if (basis !== undefined) throw invalidArgument('order_basis', 'order_basis belongs to an automatic activate');
    return undefined;
  }
  if (automatic !== true) throw invalidArgument('automatic', 'automatic can only be true');
  const decided = ['decisions', 'overlap_ids'].find((name) => input[name] !== undefined);
  if (decided !== undefined) throw invalidArgument(decided, `an automatic activate takes no ${decided}`);
  if (basis !== 'printed' && basis !== 'owner') throw invalidArgument('order_basis', 'order_basis must be printed or owner');
  return basis;
}

/** Fetches before it switches, so that what came since the review refuses its token. */
async function switchStatement<P extends Principal>({ owner, input, deps }: Call<P>, statementId: string): Promise<Record<string, unknown>> {
  const orderBasis = parseAutomatic(input);
  const confirmation = {
    token: requireString(input.confirm_token, 'confirm_token'),
    expectedRevision: optionalRevision(input.expected_revision)!,
    reason: parseProof(input.reason, 'reason'),
    decisions: input.decisions === undefined ? [] : parseDecisions(input.decisions),
    overlapIds: input.overlap_ids === undefined ? [] : parseOverlapIds(input.overlap_ids),
  };
  const keys = keysOf(input);
  const stored = deps.ledger.replayed<Record<string, unknown>>(owner, keys);
  if (stored !== undefined) return stored;
  deps.ledger.requireReconciliationWrites(REPLACING);
  const statements = deps.ledger.bankStatements;
  await deps.refresher.refresh(owner, [statements.comparison.source(owner, statementId)]);
  const { replacement } = statements;
  return orderBasis === undefined
    ? { ...replacement.activate(owner, statementId, confirmation, keys) }
    : { ...replacement.activateAutomatically(owner, statementId, { ...confirmation, orderBasis }, keys) };
}

/** Without any argument of the confirmation the review; with all of them the switch. */
async function activate<P extends Principal>(call: Call<P>): Promise<Record<string, unknown>> {
  const { input } = call;
  const statementId = requireString(input.statement_id, 'statement_id');
  const given = ACTIVATION.some((name) => input[name] !== undefined);
  const misplaced = (given ? ['limit', 'cursor'] : ['decisions', 'overlap_ids', 'automatic', 'order_basis']).find((name) => input[name] !== undefined);
  if (misplaced !== undefined) {
    throw invalidArgument(misplaced, `${misplaced} belongs to the ${given ? 'review' : 'confirming'} call of activate`);
  }
  if (!given) return reviewPage(call, statementId);
  const missing = ACTIVATION.find((name) => input[name] === undefined);
  if (missing !== undefined) throw invalidArgument(missing, `a confirming activate needs ${missing}`);
  return switchStatement(call, statementId);
}

const WORK = { preview, save, compare, link, unlink, list, get, delete: remove, stage, activate, discard, confirm_overlap: confirmOverlap, investigate, resolve, close: closeStatement, defer, undefer };

/** The action of a call, with every argument it needs and none that it does not use. */
function requireArguments(input: Record<string, unknown>): Action {
  refuseUnknownArguments(TOOL, INPUT, input);
  const action = parseAction(input.action, ACTIONS);
  const { allowed, required } = ARGUMENTS[action];
  refuseUnusedFields(input, action, Object.keys(INPUT).filter((name) => name !== 'action'), allowed);
  const missing = required.find((name) => input[name] === undefined);
  if (missing !== undefined) throw invalidArgument(missing, `action ${action} needs ${missing}`);
  return action;
}

export function registerReconcileTransactions<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  // Loose, so that an argument the tool does not have is refused and not dropped.
  server.registerTool(TOOL, { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
    const input = args as Record<string, unknown>;
    const owner = context.principal.subject;
    return runTool(() => WORK[requireArguments(input)]({ owner, input, deps }));
  });
}
