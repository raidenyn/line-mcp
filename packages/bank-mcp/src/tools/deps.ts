import type { LineSessionState, MessageReader } from '@raidenyn/line-client';
import type { Principal } from '@raidenyn/mcp-runtime';
import type { TemplateStore } from '../template-store';
import type { PresetStore } from '../preset-store';
import type { RegexExecutorPort } from '../regex-executor';
import type { LedgerStore } from '../ledger/ledger-store';
import type { LedgerRefresher } from '../ledger/refresh';

/**
 * Everything the thirteen bank tools need, injected explicitly rather than
 * reached for through module globals.
 *
 * Two per-owner seams give two different principals two isolated views:
 * `createMessageReader(principal)` yields the cache-backed `MessageReader` of
 * the message tools, and the source port the `refresher` opens per owner, which
 * only the refresh calls. The stores, by contrast, are shared across every
 * principal on one data root: templates are the explicit trusted-tenant
 * model (one set of per-chat templates for the whole server), deliberately
 * unlike the owner-scoped line-message cache.
 *
 * `ledger` is the owner-scoped exception: one connection on the data root,
 * but every row and lookup inside it is scoped to the calling principal.
 */
export interface BankToolDeps<P extends Principal> {
  createMessageReader(principal: P): Promise<MessageReader>;
  /**
   * Asks LINE once whether it accepts the sign-in of `principal`. It must not
   * renew or store a token: `ledger_health`, which calls it, is marked read-only.
   */
  checkLineAuth(principal: P): Promise<LineSessionState>;
  refresher: LedgerRefresher;
  templates: TemplateStore;
  presets: PresetStore;
  regex: RegexExecutorPort;
  ledger: LedgerStore;
}
