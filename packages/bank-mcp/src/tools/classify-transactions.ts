import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { ANSWERS_SCHEMA, parseAnswers } from '../ledger/answers';
import { invalidArgument } from '../ledger/errors';
import { requestHash } from '../ledger/request-hash';
import { optionalIdempotencyKey, optionalRevision } from '../ledger/validation';
import { field } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';

const TOOL = 'classify_transactions';

const DESCRIPTION =
  'Store the owner\'s answers for transactions of the expense ledger. ' +
  '`answers` has one entry per transaction, with its category of manage_categories, refunded: true for a purchase that was refunded in full or whose charge the bank cancelled, or both; ' +
  'what an entry leaves out stays as it is. A row with reversal: true needs neither: its id alone checks it. Any number of transactions fits in one call, and either all answers are stored or none. ' +
  'Send only what the owner decided: an answered transaction becomes checked, no longer needs review, and never becomes open again. ' +
  'The category "internal transfer" and the refunded mark leave a transaction out of income and spending; its amount stays. ' +
  'A later answer replaces an earlier one, for one checked transaction per call. ' +
  'The mark can be taken off with refunded: false; a transaction without a category that is no reversal then needs one in the same entry. ' +
  'The answer gives checked, the number of open transactions that became checked; changed, the number of checked ones with another answer; ' +
  'open, how many transactions of the owner are still open; and classification_revision. ' +
  'It works on the stored ledger and fetches nothing. ' +
  'Accepts idempotency_key and expected_revision, the classification_revision of list_transactions. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const INPUT = {
  answers: z.unknown().optional().meta({ ...ANSWERS_SCHEMA, description: 'Required. The answers, each transaction at most once.' }),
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
      const answers = parseAnswers(input.answers);
      const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
      return { ...deps.ledger.classify(owner, answers, {
        tool: TOOL,
        idempotencyKey,
        requestHash: idempotencyKey === undefined ? undefined : requestHash(input),
        expectedRevision: optionalRevision(input.expected_revision),
      }) };
    });
  });
}
