import {
  LineNotAuthenticatedError,
  createLineClient,
  withMessageCache,
  type AuthData,
  type LineApiClient,
  type LineReadClient,
  type MessageCache,
  type MessageReader,
} from '@raidenyn/line-client';
import type { LinePrincipal } from './auth/line-auth-provider';

/**
 * The per-request LINE client surface handed to messenger tool handlers and
 * the sync loop alike. `api` is the raw LINE API surface (listChats,
 * getImageBuffer, ...); `messages` is the same surface wrapped with the
 * shared message cache so get_messages/get_messages_in_range only fetch what
 * isn't already cached.
 */
export interface RequestLineClient {
  api: LineApiClient;
  messages: MessageReader;
}

/** What the factory builds: `api` also has the typed read of a time range. */
export interface LineReadRequestClient extends RequestLineClient {
  api: LineReadClient;
}

export interface RequestClientFactoryOptions {
  cache: MessageCache;
  /**
   * Resolves the freshest LINE credential for a principal. Returning `null`
   * means the account must reauthorize; the factory throws in that case
   * rather than returning a half-built client.
   */
  resolveCredentials(principal: LinePrincipal): Promise<Readonly<AuthData> | null>;
  /** Fired synchronously by the underlying LineClient when a token is refreshed mid-request. */
  onAuthRefreshed?: (authData: Readonly<AuthData>) => void;
  lineApiBaseUrl?: string;
}

/**
 * Builds a `(principal) => Promise<LineReadRequestClient>` factory — the single
 * seam both `registerLineTools` (via `LineToolDeps.createRequestClient`) and
 * the sync loop use to construct a LINE client for a given account. Kept as
 * one function so both call sites share identical credential-resolution and
 * cache-wrapping behavior.
 */
export function createRequestClientFactory(
  options: RequestClientFactoryOptions,
): (principal: LinePrincipal) => Promise<LineReadRequestClient> {
  return async (principal: LinePrincipal): Promise<LineReadRequestClient> => {
    const authData = await options.resolveCredentials(principal);
    if (!authData) {
      throw new LineNotAuthenticatedError(`No LINE credentials available for ${principal.mid}`);
    }
    const api = createLineClient(authData, {
      onAuthRefreshed: options.onAuthRefreshed,
      lineApiBaseUrl: options.lineApiBaseUrl,
    });
    const messages = withMessageCache(api, options.cache, principal.mid);
    return { api, messages };
  };
}
