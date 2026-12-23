import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { PAGING_FIELDS, planSourcePage } from './paging';
import { refreshSources } from '../ledger/refresh';

const DESCRIPTION =
  'Fetch new messages of every source (chat) from LINE into the expense ledger, then report its status for the signed-in owner: ' +
  'the base currency and owner timezone, and every source with its label, effective timezone, review start, revision, ' +
  'last successful catch-up (last_caught_up_at) and the number of open transactions and of those that need review. ' +
  'When LINE cannot be reached it answers from the stored ledger and last_caught_up_at stays as it was. ' +
  'Before any source exists the answer is the structured error setup_required with an action that names manage_accounts add_source, ' +
  'a base_currency and an owner_timezone. ' +
  'Sources come in pages: follow next_cursor until it is null.';

export function registerLedgerStatus<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  server.registerTool('ledger_status', { description: DESCRIPTION, inputSchema: PAGING_FIELDS }, async (args) => {
    const principal = context.principal;
    const owner = principal.subject;
    const store = deps.ledger;
    return runTool(async () => {
      const readPage = planSourcePage(args);
      // Before setup this throws `setup_required`, so nothing is fetched.
      const registered = store.listSources(owner).sources;
      await refreshSources(
        { store, port: deps.createSourcePort(principal), templates: deps.templates, regex: deps.regex, rates: deps.rates },
        owner,
        registered,
      );
      const page = readPage(store, owner);
      return {
        ...page,
        sources: page.sources.map((source) => ({ ...source, transactions: store.transactionCounts(owner, source) })),
      };
    });
  });
}
