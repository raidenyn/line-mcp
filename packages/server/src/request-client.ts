import {
  createRequestClientFactory,
  type LineReadRequestClient,
  type RequestLineClient,
  type LinePrincipal,
} from '@raidenyn/line-mcp';
import type { AccountSession, MessageCache } from '@raidenyn/line-client';

/**
 * The composed server's request-client seam. It reuses `@raidenyn/line-mcp`'s
 * already-tested `createRequestClientFactory` verbatim — this wrapper exists
 * purely as this package's own import surface (`@raidenyn/server` re-exports
 * `RequestLineClient` from here), not to add behavior; every option is passed
 * straight through.
 *
 * The returned factory, for a given principal:
 *   - finds the one session of that account (via `resolveSession`);
 *   - builds a fresh, UNCACHED LINE API client on it;
 *   - binds the shared owner-scoped message cache to the SAME MID, exposing it
 *     as `messages` (`{ api, messages }`).
 */
export interface ServerRequestClientOptions {
  cache: MessageCache;
  /** Resolves the one session of a principal's account; `null` ⇒ reauthorize. */
  readonly resolveSession: (principal: LinePrincipal) => Promise<AccountSession | null>;
  lineApiBaseUrl?: string;
}

/** Builds the `(principal) => Promise<LineReadRequestClient>` factory the composed server wires everywhere. */
export function createServerRequestClientFactory(
  options: ServerRequestClientOptions,
): (principal: LinePrincipal) => Promise<LineReadRequestClient> {
  return createRequestClientFactory({
    cache: options.cache,
    resolveSession: options.resolveSession,
    lineApiBaseUrl: options.lineApiBaseUrl,
  });
}

export type { RequestLineClient };