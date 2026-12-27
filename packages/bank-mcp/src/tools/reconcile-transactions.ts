import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { decodeCursor, encodeCursor, isPosition, queryHash } from '../ledger/cursor';
import { invalidArgument } from '../ledger/errors';
import type { WriteKeys } from '../ledger/ledger-store';
import { requestHash } from '../ledger/request-hash';
import type { Comparison, ComparisonItem } from '../ledger/statement-comparison';
import { STATEMENT_SCHEMA, parseStatement } from '../ledger/statements';
import { optionalBoolean, optionalIdempotencyKey, optionalRevision, parseLimit, requireString } from '../ledger/validation';
import { field, parseAction, refuseUnusedFields } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { PAGING_FIELDS, planListPage } from './paging';
import { fetchFields, refuseUnknownArguments } from './query';
import { truncateRawText } from './raw-text';

const TOOL = 'reconcile_transactions';

const DESCRIPTION =
  'Check a bank statement or card bill of the owner, save it and read saved ones again. ' +
  'You read the bill and send `statement` as structured data: never a file, a full card number or a credential. ' +
  'action "preview" checks it and writes nothing: pages, period, dates and balances, with a problem for each thing that is wrong. ' +
  '"save" stores what was previewed, with its validation_token and an idempotency_key; a statement with a problem is kept as a draft. ' +
  'A draft is corrected by saving it again with statement_id and expected_revision; an open statement is never replaced. ' +
  '"compare" fetches new messages and says of every entry of a saved statement whether the ledger has it: ' +
  'matched, different, doubtful, missing or decided before, with the transactions that no entry names and whether an entry could be linked or added. ' +
  'It changes nothing, and no action links or adds yet. ' +
  '"list" and "get" return saved statements. ' +
  '"delete" removes one, when the owner says so: call it with statement_id, show what would be deleted, then confirm with confirm_token, expected_revision and idempotency_key. ' +
  'Saving changes no transaction and no figure. ' +
  'When the server has turned these writes off, save and delete answer conflict: tell the owner and do not retry. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const INPUT = {
  action: field('One of preview, save, compare, list, get, delete.', 'string'),
  statement: z.unknown().optional().meta({ ...STATEMENT_SCHEMA, description: 'For preview and save: the statement as read from the bill.' }),
  statement_id: field('A saved statement: for compare, get and delete, and for a correction of a draft with preview and save.', 'string'),
  expected_revision: field('For save: the revision of the draft that is corrected. For the confirming delete: the current_revision of the first call.', 'integer'),
  version_id: field('For get: an earlier version. The current one without it.', 'string'),
  account_id: field('For list: the statements of this account only.', 'string'),
  validation_token: field('For save: the validation_token of the preview.', 'string'),
  confirm_token: field('For the confirming delete: the confirm_token of the first call.', 'string'),
  include_raw_text: field('For compare: with the raw message text of the transactions, shortened.', 'boolean'),
  idempotency_key: field('For save and the confirming delete: a write key of 1-200 characters, a new one for each request of the owner. A repeat with the same arguments returns the stored answer.', 'string'),
  ...PAGING_FIELDS,
};

const ACTIONS = ['preview', 'save', 'compare', 'list', 'get', 'delete'] as const;
type Action = (typeof ACTIONS)[number];

const ARGUMENTS: Record<Action, { allowed: readonly string[]; required: readonly string[] }> = {
  preview: { allowed: ['statement', 'statement_id'], required: ['statement'] },
  save: {
    allowed: ['statement', 'statement_id', 'expected_revision', 'validation_token', 'idempotency_key'],
    required: ['statement', 'validation_token', 'idempotency_key'],
  },
  compare: { allowed: ['statement_id', 'include_raw_text', 'limit', 'cursor'], required: ['statement_id'] },
  list: { allowed: ['account_id', 'limit', 'cursor'], required: [] },
  get: { allowed: ['statement_id', 'version_id', 'limit', 'cursor'], required: ['statement_id'] },
  delete: { allowed: ['statement_id', 'confirm_token', 'expected_revision', 'idempotency_key'], required: ['statement_id'] },
};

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
  const keys: WriteKeys = { tool: TOOL, idempotencyKey: optionalIdempotencyKey(input.idempotency_key), requestHash: requestHash(input) };
  return { ...deps.ledger.bankStatements.save(owner, statement, target, keys) };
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
  const keys: WriteKeys = { tool: TOOL, idempotencyKey: optionalIdempotencyKey(input.idempotency_key), requestHash: requestHash(input) };
  return { ...statements.delete(owner, statementId, confirm, keys) };
}

const WORK = { preview, save, compare, list, get, delete: remove };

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
