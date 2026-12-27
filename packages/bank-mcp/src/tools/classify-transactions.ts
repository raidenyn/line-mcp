import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { ACKNOWLEDGE_SCHEMA, parseAcknowledge } from '../ledger/acknowledge';
import { ANSWERS_SCHEMA, parseAnswers, type ClassifyRequest } from '../ledger/answers';
import { COMMENTS_SCHEMA, COMMENT_MAX, parseComments } from '../ledger/comments';
import { CORRECTIONS_SCHEMA, parseDecisions } from '../ledger/corrections';
import { DUPLICATES_SCHEMA, parseMarks } from '../ledger/duplicates';
import { invalidArgument } from '../ledger/errors';
import { requestHash } from '../ledger/request-hash';
import { TAGS_MAX, TAGS_SCHEMA, parseTagEntries } from '../ledger/tags';
import { optionalIdempotencyKey, optionalRevision } from '../ledger/validation';
import { field } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';

const TOOL = 'classify_transactions';

const DESCRIPTION =
  'Store the owner\'s answers for transactions of the expense ledger, accept the automatic categories of the pages they saw, accept or reject proposed corrections, mark duplicates, put tags on transactions or take them off, and keep the owner\'s comments. ' +
  'A call has at least one of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`. ' +
  '`answers` has one entry per transaction, with its category of manage_categories, refunded: true for a purchase that was refunded in full or whose charge the bank cancelled, or both; ' +
  'what an entry leaves out stays as it is. A row with reversal: true needs neither: its id alone checks it. Any number of transactions fits in one call, and either the whole call is stored or nothing of it. ' +
  'Send only what the owner decided: an answered transaction becomes checked, no longer needs review unless it has a proposed correction, and never becomes open again. ' +
  'The category "internal transfer" and the refunded mark leave a transaction out of income and spending; its amount stays. ' +
  'A later answer replaces an earlier one, for one checked transaction per call. ' +
  'The mark can be taken off with refunded: false; a transaction without a category that is no reversal then needs one in the same entry. ' +
  '`acknowledge` has the ack_token of each page of list_transactions that the owner saw and accepts: every auto row of these pages becomes checked with its category, ' +
  'the rows without a category stay open, and an answer for a row in the same call wins. ' +
  'When an auto row of a page changed since, the whole call is refused with conflict and stale_tokens names the pages: read these again, show the owner what changed, and repeat the call. ' +
  '`corrections` has the owner\'s decision for each correction of list_transactions they saw, by correction.id, any number in one call: ' +
  'accept stores new_values as the facts, with the base amount they have at the stored rates, reject keeps old_values, and the same facts are not proposed again. ' +
  'Category, marks, tags and state stay, and no token and no answer decides a correction. ' +
  'When a correction was replaced, withdrawn or decided meanwhile, the whole call is refused with conflict and not_pending names it. ' +
  '`duplicates` marks a row (transaction_id) as the same payment as another one (duplicate_of), when the owner said so: the marked one is hidden from lists, no longer counts and needs no review; ' +
  'the other stays as it is, and duplicate_of: null takes the mark off again. State and category stay. The row that stays must not be marked itself; the entries are judged together, so one call can also point the duplicates of a row elsewhere and mark that row. ' +
  'The row that stays must not be a hidden payment either. Otherwise the whole call is refused with conflict: marked names each duplicate_of that is marked itself, pointed_to each row that others are duplicates of, hidden each duplicate_of that is hidden. No token of the call checks a row it marks. ' +
  'Write merchants first, then read the list again, then answer, acknowledge, decide and mark in one call. ' +
  '`tags` has entries that add or remove tags of manage_categories, on the given transaction_ids or on every stored transaction that a filter of list_transactions matches, whatever its number: ' +
  'use one filter instead of many ids. Filters match the state before the call, and entries apply in their order. ' +
  `Tags are labels only: they fit a transaction in any state, checked included, change no state, category or mark, and a transaction carries at most ${TAGS_MAX}. ` +
  `\`comments\` keeps what the owner said a payment was when that is more than a category: transaction_id and text, in the owner's own words and language, at most ${COMMENT_MAX} characters. ` +
  'It fits a transaction in any state and changes no state, category, mark or total. Store only what the owner said or what you know for certain about this payment, never a guess. ' +
  'text replaces the comment that is there, and the old one is gone: do not overwrite it unless the owner corrects it; to add to it, send the old text with the addition. An empty text removes it. ' +
  'The answer gives checked, the number of open transactions that became checked; changed, the number of checked ones with another answer; ' +
  'open, how many transactions of the owner are still open, without marked duplicates and hidden ones; with acknowledge, open_on_pages, how many of those are on the acknowledged pages; with corrections, the numbers accepted and rejected; with duplicates, the numbers marked and unmarked; with tags, for each entry the numbers matched and changed; with comments, the numbers set and removed; and classification_revision. ' +
  'It works on the stored ledger and fetches nothing. ' +
  'Accepts idempotency_key and expected_revision, the classification_revision of list_transactions. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const INPUT = {
  answers: z.unknown().optional().meta({ ...ANSWERS_SCHEMA, description: 'The answers, each transaction at most once.' }),
  acknowledge: z.unknown().optional().meta({ ...ACKNOWLEDGE_SCHEMA, description: 'The ack_token of each page the owner accepts, unchanged and each once.' }),
  corrections: z.unknown().optional().meta({ ...CORRECTIONS_SCHEMA, description: 'The owner\'s decisions on proposed corrections, each correction at most once.' }),
  duplicates: z.unknown().optional().meta({ ...DUPLICATES_SCHEMA, description: 'Rows to mark as a duplicate of another row, or to unmark, each at most once.' }),
  tags: z.unknown().optional().meta({ ...TAGS_SCHEMA, description: 'Entries with add, remove or both, and with either transaction_ids or filter.' }),
  comments: z.unknown().optional().meta({ ...COMMENTS_SCHEMA, description: 'The owner\'s own words about a transaction, each transaction at most once.' }),
  idempotency_key: field('A write key of 1-200 characters. A repeat with the same arguments returns the stored answer.', 'string'),
  expected_revision: field('Refuse the call with conflict when this is not the current classification_revision.', 'integer'),
};

/** The list arguments, in the order in which they are checked. A call has at least one of them. */
const LISTS: { [name in keyof ClassifyRequest]-?: (value: unknown, owner: string) => ClassifyRequest[name] } = {
  answers: parseAnswers,
  tags: parseTagEntries,
  acknowledge: parseAcknowledge,
  corrections: parseDecisions,
  duplicates: parseMarks,
  comments: parseComments,
};

/** Checks the lists of a call, without the store. */
function parseRequest(input: Record<string, unknown>, owner: string): ClassifyRequest {
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(INPUT, name)) throw invalidArgument(name, `${TOOL} has no argument ${JSON.stringify(name)}`);
  }
  const given = Object.entries(LISTS).filter(([name]) => input[name] !== undefined);
  if (given.length === 0) throw invalidArgument('answers', `${TOOL} needs answers, acknowledge, corrections, duplicates, tags or comments`);
  return Object.fromEntries(given.map(([name, parse]) => [name, parse(input[name], owner)]));
}

export function registerClassifyTransactions<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  // Loose, so that an argument the tool does not have is refused and not dropped.
  server.registerTool(TOOL, { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
    const input = args as Record<string, unknown>;
    const owner = context.principal.subject;
    return runTool(() => {
      const request = parseRequest(input, owner);
      const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
      return { ...deps.ledger.classify(owner, request, {
        tool: TOOL,
        idempotencyKey,
        requestHash: idempotencyKey === undefined ? undefined : requestHash(input),
        expectedRevision: optionalRevision(input.expected_revision),
      }) };
    });
  });
}
