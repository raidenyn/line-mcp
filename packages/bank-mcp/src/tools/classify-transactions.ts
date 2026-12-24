import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { ACKNOWLEDGE_SCHEMA, parseAcknowledge } from '../ledger/acknowledge';
import { ANSWERS_SCHEMA, parseAnswers } from '../ledger/answers';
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
  'Store the owner\'s answers for transactions of the expense ledger, accept the automatic categories of the pages they saw, accept or reject proposed corrections, mark duplicates, and put tags on transactions or take them off. ' +
  'A call has at least one of `answers`, `acknowledge`, `corrections`, `duplicates` and `tags`. ' +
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
  'Otherwise the whole call is refused with conflict: marked names each duplicate_of that is marked itself, pointed_to each row that others are duplicates of. No token of the call checks a row it marks. ' +
  'Write merchants first, then read the list again, then answer, acknowledge, decide and mark in one call. ' +
  '`tags` has entries that add or remove tags of manage_categories, on the given transaction_ids or on every stored transaction that a filter of list_transactions matches, whatever its number: ' +
  'use one filter instead of many ids. Filters match the state before the call, and entries apply in their order. ' +
  `Tags are labels only: they fit a transaction in any state, checked included, change no state, category or mark, and a transaction carries at most ${TAGS_MAX}. ` +
  'The answer gives checked, the number of open transactions that became checked; changed, the number of checked ones with another answer; ' +
  'open, how many transactions of the owner are still open, without marked duplicates; with acknowledge, open_on_pages, how many of those are on the acknowledged pages; with corrections, the numbers accepted and rejected; with duplicates, the numbers marked and unmarked; with tags, for each entry the numbers matched and changed; and classification_revision. ' +
  'It works on the stored ledger and fetches nothing. ' +
  'Accepts idempotency_key and expected_revision, the classification_revision of list_transactions. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const INPUT = {
  answers: z.unknown().optional().meta({ ...ANSWERS_SCHEMA, description: 'The answers, each transaction at most once.' }),
  acknowledge: z.unknown().optional().meta({ ...ACKNOWLEDGE_SCHEMA, description: 'The ack_token of each page the owner accepts, unchanged and each once.' }),
  corrections: z.unknown().optional().meta({ ...CORRECTIONS_SCHEMA, description: 'The owner\'s decisions on proposed corrections, each correction at most once.' }),
  duplicates: z.unknown().optional().meta({ ...DUPLICATES_SCHEMA, description: 'Rows to mark as a duplicate of another row, or to unmark, each at most once.' }),
  tags: z.unknown().optional().meta({ ...TAGS_SCHEMA, description: 'Entries with add, remove or both, and with either transaction_ids or filter.' }),
  idempotency_key: field('A write key of 1-200 characters. A repeat with the same arguments returns the stored answer.', 'string'),
  expected_revision: field('Refuse the call with conflict when this is not the current classification_revision.', 'integer'),
};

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
      for (const name of Object.keys(input)) {
        if (!Object.hasOwn(INPUT, name)) throw invalidArgument(name, `${TOOL} has no argument ${JSON.stringify(name)}`);
      }
      if ([input.answers, input.tags, input.acknowledge, input.corrections, input.duplicates].every((list) => list === undefined)) {
        throw invalidArgument('answers', `${TOOL} needs answers, acknowledge, corrections, duplicates or tags`);
      }
      const answers = input.answers === undefined ? undefined : parseAnswers(input.answers);
      const tags = input.tags === undefined ? undefined : parseTagEntries(input.tags);
      const acknowledge = input.acknowledge === undefined ? undefined : parseAcknowledge(input.acknowledge, owner);
      const corrections = input.corrections === undefined ? undefined : parseDecisions(input.corrections);
      const duplicates = input.duplicates === undefined ? undefined : parseMarks(input.duplicates);
      const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
      return { ...deps.ledger.classify(owner, { answers, tags, acknowledge, corrections, duplicates }, {
        tool: TOOL,
        idempotencyKey,
        requestHash: idempotencyKey === undefined ? undefined : requestHash(input),
        expectedRevision: optionalRevision(input.expected_revision),
      }) };
    });
  });
}
