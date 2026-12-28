import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { BankToolDeps } from './deps';
import { runTool } from './envelope';
import { SKILL_OFFER } from '../skill-offer';
import { PAGING_FIELDS, planSourcePage } from './paging';

const DESCRIPTION =
  'Fetch new messages of every source (chat) from LINE into the expense ledger, then report its status for the signed-in owner: ' +
  'the base currency and owner timezone, and every source with its label, effective timezone, review start, revision, ' +
  'last successful catch-up (last_caught_up_at) and the number of open transactions without marked duplicates and hidden ones, of those that need review, hidden ones with a proposed correction or evidence_changed among them, and of checked ones with a proposed correction (proposed_corrections). ' +
  'An account without LINE is listed as a source with provider standalone; nothing is fetched for it and both its times stay null. ' +
  'It waits at most 15 seconds for LINE. When LINE cannot be read it answers from the stored ledger, and the source\'s last_error ' +
  'says why: line_session_expired (the owner signs in to LINE again) or unavailable (try later; a long first catch-up goes on). ' +
  'Before any source exists the answer is the structured error setup_required with an action that names manage_accounts add_source, ' +
  'a base_currency and an owner_timezone. ' +
  'Sources come in pages: follow next_cursor until it is null. ' +
  SKILL_OFFER;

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
