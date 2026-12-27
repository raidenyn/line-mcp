import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { ADJUSTMENTS_SCHEMA, parseAdjustments } from '../ledger/adjustments';
import { invalidArgument } from '../ledger/errors';
import { requestHash } from '../ledger/request-hash';
import { optionalIdempotencyKey } from '../ledger/validation';
import { field } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { refuseUnknownArguments } from './query';

const TOOL = 'adjust_transactions';

const DESCRIPTION =
  'Undo an added payment of the expense ledger or bring it back, put a bank transaction of no account under a card, take back a purchase date and an assignment, or pair a purchase with its full refund, when the owner says so. ' +
  '`adjustments` has one entry per transaction, and either the whole call is stored or nothing of it. ' +
  'operation "hide" takes a payment with origin "manual" or "statement" out of lists, review and totals; "restore" shows it again, with its category, tags and comment. ' +
  'expected_revision is the revision of the row that the owner saw, from list_transactions. reason says why and evidence what it rests on: both are kept and shown with include_adjustment_history. ' +
  'operation "assign" puts a row of a bank message that has account null under account_id or card_id, one of the two, of its own source; its facts and category stay. ' +
  'operation "revert" takes away the purchase date and, on a row of a bank message, the assigned account or card, so that it shows what its message says. A linked row is refused: unlink it with reconcile_transactions first. ' +
  'operation "pair_refund" ties a purchase (transaction_id, expected_revision) to its full refund (refund_id, refund_revision), the same currency and amount, so that a period with both counts neither; "unpair_refund" with either side takes it off. ' +
  'A row of a bank message cannot be hidden. There is no editor: hide a wrong payment and add it again with add_transactions. ' +
  'When the call does not fit, it is refused with conflict and details names the entries: read the rows again and show the owner what differs. ' +
  'idempotency_key is required. It works on the stored ledger and does not ask LINE. ' +
  'When the server has turned these writes off, it answers conflict: tell the owner and do not retry. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const INPUT = {
  adjustments: z.unknown().optional().meta({ ...ADJUSTMENTS_SCHEMA, description: 'The adjustments, 1 to 100, each transaction at most once.' }),
  idempotency_key: field('A write key of 1-200 characters, a new one for each request of the owner. A repeat with the same arguments returns the stored answer.', 'string'),
};

export function registerAdjustTransactions<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  // Loose, so that an argument the tool does not have is refused and not dropped.
  server.registerTool(TOOL, { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
    const input = args as Record<string, unknown>;
    const owner = context.principal.subject;
    return runTool(() => {
      refuseUnknownArguments(TOOL, INPUT, input);
      const adjustments = parseAdjustments(input.adjustments);
      const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
      if (idempotencyKey === undefined) throw invalidArgument('idempotency_key', `${TOOL} needs an idempotency_key`);
      return { ...deps.ledger.adjustTransactions(owner, adjustments, {
        tool: TOOL, idempotencyKey, requestHash: requestHash(input),
      }) };
    });
  });
}
