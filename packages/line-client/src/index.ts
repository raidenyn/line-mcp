// Public entry point for @raidenyn/line-client.
//
// Importing this module must have no side effects: no happy-dom import, no
// filesystem reads, no timers, no sockets. Everything WASM/sandbox-related
// (in ./signer) is lazy and only initializes on the first real signing call.

export { LineClient } from './client';
export { AccountSession } from './account-session';
export type { LineAccountLink } from './session';
export { LineHttpError, LineNotAuthenticatedError, classifyLineReadError } from './errors';
export type {
  AuthData,
  Chat,
  Message,
  LineReadError,
  LineReadErrorKind,
  LineReadResult,
  MessageRange,
  MessageRangeOptions,
  RangeCoverage,
} from './types';

export { fetchMessageRange } from './message-range';
export type { MessageRangeRequest } from './message-range';

export { parseExportFile, parseExportHeader } from './export-parser';

export { signForAccount } from './signer';
export type { StorageKeyMaterial, HmacInput } from './signer';

export { withMessageCache } from './cached-message-reader';
export type { MessageReader, MessageCache, ImportMessagesResult } from './cached-message-reader';

import type { AccountSession } from './account-session';
import { LineClient } from './client';
import type { AuthData, Message, LineReadResult, MessageRangeOptions } from './types';
import type { MessageReader } from './cached-message-reader';

/**
 * The public surface a caller gets back from createLineClient(). A narrower,
 * stable contract than the LineClient class itself: getMessagesInRange() here
 * always resolves sender names (matching every real call site in this
 * codebase) and takes no `resolveNames` parameter, so this interface is
 * assignable wherever a generic MessageReader is expected (e.g. to
 * withMessageCache()).
 */
export interface LineApiClient extends MessageReader {
  isAuthenticated(): boolean;
  getCompletedAuth(): AuthData | null;
  getProfileDisplayName(): Promise<string>;
  waitForPin(): Promise<string | null>;
  waitForCompletion(): Promise<void>;
  login(certificate?: string): Promise<{ qrUrl: string }>;
  listChats(): ReturnType<LineClient['listChats']>;
  getMessages(chatMid: string, count?: number): Promise<Message[]>;
  getMessagesInRange(chatMid: string, sinceMs: number, pageSize?: number): Promise<Message[]>;
  getImageBuffer(url: string): Promise<{ buffer: Buffer; mimeType: string }>;
}

/**
 * LineApiClient plus the typed bounded-range read. Kept separate so existing
 * structural implementations of LineApiClient stay valid.
 */
export interface LineReadClient extends LineApiClient {
  getMessagesBetween(
    chatMid: string,
    sinceMs: number,
    untilMs: number,
    options?: MessageRangeOptions,
  ): Promise<LineReadResult>;
}

export interface LineClientOptions {
  fetch?: typeof globalThis.fetch;
  onAuthRefreshed?: (snapshot: Readonly<AuthData>) => void | Promise<void>;
  lineApiBaseUrl?: string;
  /** The account session to work through. `auth` and `onAuthRefreshed` are then not used. */
  session?: AccountSession;
}

/**
 * Builds the public LineReadClient surface on top of a LineClient instance.
 * `auth` is cloned (see account-session.ts), and refreshed
 * credentials are surfaced to `options.onAuthRefreshed` as an immutable
 * snapshot rather than by mutating the `auth` the caller passed in.
 *
 * A client built from `auth` has an account session of its own. Two such
 * clients of one account do not share a renewal and do not wait for each
 * other: to share the login and its queue, give both the same
 * `options.session`.
 */
export function createLineClient(auth: AuthData | null, options: LineClientOptions = {}): LineReadClient {
  const inner = new LineClient(
    auth,
    options.fetch ?? globalThis.fetch,
    options.onAuthRefreshed,
    options.lineApiBaseUrl,
    { session: options.session },
  );

  return {
    isAuthenticated: () => inner.isAuthenticated(),
    getCompletedAuth: () => inner.getCompletedAuth(),
    getProfileDisplayName: () => inner.getProfileDisplayName(),
    waitForPin: () => inner.waitForPin(),
    waitForCompletion: () => inner.waitForCompletion(),
    login: (certificate?: string) => inner.login(certificate),
    listChats: () => inner.listChats(),
    getMessages: (chatMid: string, count?: number) => inner.getMessages(chatMid, count),
    // The richer LineClient method always resolves names when asked to; we
    // pin `resolveNames = true` here since every caller of the public
    // LineApiClient wants names resolved, and dropping the parameter is what
    // lets this interface satisfy the generic MessageReader shape.
    getMessagesInRange: (chatMid: string, sinceMs: number, pageSize?: number) =>
      inner.getMessagesInRange(chatMid, sinceMs, true, pageSize),
    getMessagesBetween: (chatMid, sinceMs, untilMs, opts) =>
      inner.getMessagesBetween(chatMid, sinceMs, untilMs, opts),
    getImageBuffer: (url: string) => inner.getImageBuffer(url),
  };
}
