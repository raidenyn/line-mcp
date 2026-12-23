import type { MessageReader } from '@raidenyn/line-client';
import type { Principal } from '@raidenyn/mcp-runtime';
import type { TemplateStore } from '../template-store';
import type { CategoryStore } from '../category-store';
import type { PresetStore } from '../preset-store';
import type { RegexExecutorPort } from '../regex-executor';
import type { LedgerStore } from '../ledger/ledger-store';
import type { RateLookup } from '../ledger/rates';
import type { SourcePort } from '../ledger/source-port';

/**
 * Everything the eight bank tools need, injected explicitly rather than
 * reached for through module globals.
 *
 * Two per-owner seams give two different principals two isolated views:
 * `createMessageReader(principal)` yields the cache-backed `MessageReader` of
 * the message tools, and `createSourcePort(principal)` the source port that
 * only the ledger's refresh calls. The stores, by contrast, are shared across every
 * principal on one data root: bank categories and templates are the explicit
 * trusted-tenant model (one set of spending categories / per-chat templates for
 * the whole server), deliberately unlike the owner-scoped line-message cache.
 *
 * `ledger` is the owner-scoped exception: one connection on the data root,
 * but every row and lookup inside it is scoped to the calling principal.
 */
export interface BankToolDeps<P extends Principal> {
  createMessageReader(principal: P): Promise<MessageReader>;
  createSourcePort(principal: P): SourcePort;
  templates: TemplateStore;
  categories: CategoryStore;
  presets: PresetStore;
  regex: RegexExecutorPort;
  ledger: LedgerStore;
  /** Historical exchange rates for the ledger's base amounts. */
  rates: RateLookup;
}
