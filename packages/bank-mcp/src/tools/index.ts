import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestContext, Principal } from '@raidenyn/mcp-runtime';
import type { BankToolDeps } from './deps';
import { registerManageTemplates } from './manage-templates';
import { registerSampleMessages } from './sample-messages';
import { registerLedgerStatus } from './ledger-status';
import { registerLedgerHealth } from './ledger-health';
import { registerManageAccounts } from './manage-accounts';
import { registerManageCategories } from './manage-categories';
import { registerManageMerchants } from './manage-merchants';
import { registerListTransactions } from './list-transactions';
import { registerAnalyzeTransactions } from './analyze-transactions';
import { registerClassifyTransactions } from './classify-transactions';
import { registerAddTransactions } from './add-transactions';
import { registerAdjustTransactions } from './adjust-transactions';
import { registerReconcileTransactions } from './reconcile-transactions';

export type { BankToolDeps } from './deps';

/**
 * Registers all thirteen bank tools (manage_templates, sample_messages,
 * ledger_status, ledger_health, manage_accounts, manage_categories, manage_merchants,
 * list_transactions, analyze_transactions, classify_transactions, add_transactions,
 * adjust_transactions, reconcile_transactions) against `server`.
 *
 * `context.principal`/`context.request` are read via property access inside
 * each handler body — never destructured here — so the exact same function
 * works both against a `RequestContext` whose fields are live getters backed
 * by AsyncLocalStorage (the composed server's current one-time-registration
 * model) and against `createMcpHost`'s fresh-context-per-request object.
 */
export function registerBankTools<P extends Principal>(
  server: McpServer,
  context: RequestContext<P>,
  deps: BankToolDeps<P>,
): void {
  registerManageTemplates(server, context, deps);
  registerSampleMessages(server, context, deps);
  registerLedgerStatus(server, context, deps);
  registerLedgerHealth(server, context, deps);
  registerManageAccounts(server, context, deps);
  registerManageCategories(server, context, deps);
  registerManageMerchants(server, context, deps);
  registerListTransactions(server, context, deps);
  registerAnalyzeTransactions(server, context, deps);
  registerClassifyTransactions(server, context, deps);
  registerAddTransactions(server, context, deps);
  registerAdjustTransactions(server, context, deps);
  registerReconcileTransactions(server, context, deps);
}
