import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import { ADDITIONS_SCHEMA, parseAdditions } from '../ledger/additions';
import { invalidArgument } from '../ledger/errors';
import type { AddedTransactions, WriteKeys } from '../ledger/ledger-store';
import { requestHash } from '../ledger/request-hash';
import { optionalIdempotencyKey } from '../ledger/validation';
import { field } from './actions';
import type { BankToolDeps } from './deps';
import { runTool, transactionsResult } from './envelope';
import { refuseUnknownArguments } from './query';
import { toRow, unvaluedOf } from './transaction-row';

const TOOL = 'add_transactions';

const DESCRIPTION =
  'Add payments that no bank message reports to the expense ledger, such as cash, when the owner says so. ' +
  '`transactions` has one entry per payment, and either the whole call is stored or nothing of it; two equal entries are two payments. ' +
  'First look for the payment with list_transactions, so that nothing is counted twice, and ask the owner for what is missing: never guess an amount, a day or an account. ' +
  'Amounts are texts, such as "350.00", in the currency of the entry. The answer gives the stored rows as list_transactions shows them, with their ids: ' +
  'settle a category that is missing with classify_transactions by id. It works on the stored ledger and does not ask LINE. ' +
  'idempotency_key is required: a repeat of one request with its key stores nothing twice. ' +
  'When the server has turned these writes off, it answers conflict: tell the owner and do not retry. ' +
  'Every answer is structured: a result or an error with a code, message and sometimes an action or details.';

const INPUT = {
  transactions: z.unknown().optional().meta({ ...ADDITIONS_SCHEMA, description: 'The payments, 1 to 100.' }),
  idempotency_key: field('A write key of 1-200 characters, a new one for each request of the owner. A repeat with the same arguments returns the stored answer.', 'string'),
};

function toAnswer({ base_currency: base, rows }: AddedTransactions): Record<string, unknown> {
  return transactionsResult(base, unvaluedOf(rows), { transactions: rows.map((row) => toRow(row, base)) });
}

function writeKeys(input: Record<string, unknown>): WriteKeys {
  const idempotencyKey = optionalIdempotencyKey(input.idempotency_key);
  if (idempotencyKey === undefined) throw invalidArgument('idempotency_key', `${TOOL} needs an idempotency_key`);
  return { tool: TOOL, idempotencyKey, requestHash: requestHash(input) };
}

export function registerAddTransactions<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  // Loose, so that an argument the tool does not have is refused and not dropped.
  server.registerTool(TOOL, { description: DESCRIPTION, inputSchema: z.looseObject(INPUT) }, async (args) => {
    const input = args as Record<string, unknown>;
    const owner = context.principal.subject;
    const { ledger, refresher } = deps;
    return runTool(async () => {
      refuseUnknownArguments(TOOL, INPUT, input);
      const rows = parseAdditions(input.transactions);
      const keys = writeKeys(input);
      const stored = ledger.replayed<AddedTransactions>(owner, keys);
      if (stored !== undefined) return toAnswer(stored);
      const rateKeys = ledger.planAdditions(owner, rows).map(({ facts }) => ({ date: facts.date, currency: facts.currency }));
      return toAnswer(await refresher.withRates(owner, rateKeys, (rates) => ledger.addTransactions(owner, rows, rates, keys)));
    });
  });
}
