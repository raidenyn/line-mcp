import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { ADJUSTMENTS_SCHEMA, parseAdjustments, type Adjustment, type AdjustResult } from '../ledger/adjustments';
import { invalidArgument } from '../ledger/errors';
import { ADDING } from '../ledger/additions';
import type { WriteKeys } from '../ledger/ledger-store';
import { requestHash } from '../ledger/request-hash';
import { optionalIdempotencyKey } from '../ledger/validation';
import { field } from './actions';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { refuseUnknownArguments } from './query';

const TOOL = 'adjust_transactions';

const DESCRIPTION =
  'Hide a payment of the expense ledger that was added, or a bank alert that is no payment, or bring it back, put a bank transaction of no account under a card, take back a purchase date and an assignment, correct a wrong amount or day, or pair a purchase with its full refund, when the owner says so; and settle a linked purchase at the amount its bank billed. ' +
  '`adjustments` has one entry per transaction, and either the whole call is stored or nothing of it. ' +
  'operation "hide" takes a payment, or a bank alert that is no payment, out of lists, review and totals, only when the owner says so; "restore" shows it again, with its category, tags and comment. A hidden alert whose message changes comes back into the review, never into totals. ' +
  'expected_revision is the revision of the row that the owner saw, from list_transactions. reason says why and evidence what it rests on: both are kept and shown with include_adjustment_history. ' +
  'operation "assign" puts a row of a bank message that has account null under account_id or card_id, one of the two, of its own source; its facts and category stay. ' +
  'operation "revert" takes away the purchase date, the correction, the settlement and, on a row of a bank message, the assigned account or card, so that it shows what its message says, or what was added. A linked row is refused: unlink it with reconcile_transactions first. ' +
  'operation "pair_refund" ties a purchase (transaction_id, expected_revision) to its full refund (refund_id, refund_revision), the same currency and amount, so that a period with both counts neither; "unpair_refund" with either side takes it off. ' +
  'operation "correct" lays another amount, currency, day or time over a payment whose message or addition is wrong, only when the owner says so after seeing both; what the message says is kept in corrected, "revert" takes it back, and a linked payment is unlinked first. ' +
  'With adopt_original: true and owner_confirmed: true, "set_settlement" also adopts the original of the bill, for a payment that has only the base currency: its amount and currency become the original that the entry prints, beside the billed amount. All three come from the entry, and "unset_settlement" takes all three back. ' +
  'operation "accept_evidence" keeps what was decided about a row whose message changed (evidence_changed: true): a link, an assignment, a correction, a hiding or a duplicate mark. Send it only after the owner saw what the message says now and said that the decision still holds; it changes no amount, day, account or total. ' +
  'When the call does not fit, it is refused with conflict and details names the entries: read the rows again and show the owner what differs. ' +
  'idempotency_key is required. Every operation but set_settlement works on the stored ledger and does not ask LINE. ' +
  'operation "set_settlement" counts a linked purchase at the amount the bank billed: it names the link_id of the row, and the server takes the amount from the statement entry. Use it for what compare of reconcile_transactions offers as settle; send owner_confirmed only after the owner said yes to what blocks it. It first fetches the new bank messages of the sources of those rows from LINE. "unset_settlement" takes a settlement back and keeps the link. ' +
  'When the server has turned these writes off, it answers conflict: tell the owner and do not retry. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const INPUT = {
  adjustments: z.unknown().optional().meta({ ...ADJUSTMENTS_SCHEMA, description: 'The adjustments, 1 to 100, each transaction at most once.' }),
  idempotency_key: field('A write key of 1-200 characters, a new one for each request of the owner. A repeat with the same arguments returns the stored answer.', 'string'),
};

/**
 * What comes before a write with a settlement: the stored answer of a repeated key, or else the new messages of the
 * sources, so that the write judges the rows as LINE has them. A failed fetch then blocks as `refresh_failed`.
 */
async function prepareSettlements<P extends Principal>(
  deps: BankToolDeps<P>, owner: string, adjustments: readonly Adjustment[], keys: WriteKeys,
): Promise<AdjustResult | undefined> {
  const stored = deps.ledger.replayed<AdjustResult>(owner, keys);
  if (stored !== undefined) return stored;
  deps.ledger.requireReconciliationWrites(ADDING);
  await deps.refresher.refresh(owner, deps.ledger.settlementSources(owner, adjustments));
  return undefined;
}

export function registerAdjustTransactions<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  // Loose, so that an argument the tool does not have is refused and not dropped.
  server.registerTool(TOOL, { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
    const input = args as Record<string, unknown>;
    const owner = context.principal.subject;
    return runTool(async () => {
      refuseUnknownArguments(TOOL, INPUT, input);
      const adjustments = parseAdjustments(input.adjustments);
      const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
      if (idempotencyKey === undefined) throw invalidArgument('idempotency_key', `${TOOL} needs an idempotency_key`);
      const keys = { tool: TOOL, idempotencyKey, requestHash: requestHash(input) };
      const settles = adjustments.some(({ operation }) => operation === 'set_settlement');
      const stored = settles ? await prepareSettlements(deps, owner, adjustments, keys) : undefined;
      return { ...(stored ?? deps.ledger.adjustTransactions(owner, adjustments, keys)) };
    });
  });
}
