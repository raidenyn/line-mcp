import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { PAGING_FIELDS, planSourcePage } from './paging';

const DESCRIPTION =
  'Fetch new messages of every source (chat) from LINE into the expense ledger, then report its status for the signed-in owner: ' +
  'the base currency and owner timezone, and every source with its label, effective timezone, review start, revision, ' +
  'last successful catch-up (last_caught_up_at) and the number of open transactions and of those that need review. ' +
  'Save a chat\'s templates with manage_templates first: a message that no template reads is not read again when a template is added later. ' +
  'It waits at most 15 seconds for LINE. When LINE cannot be read it answers from the stored ledger, and the source\'s last_error ' +
  'says why: line_session_expired (the owner signs in to LINE again) or unavailable (try later; a long first catch-up goes on). ' +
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
      await deps.refresher.refresh(owner, registered);
      const page = readPage(store, owner);
      return {
        ...page,
        sources: page.sources.map((source) => ({ ...source, transactions: store.transactionCounts(owner, source) })),
      };
    });
  });
}
