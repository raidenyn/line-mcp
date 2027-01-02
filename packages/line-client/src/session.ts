import {
  LineHttpError,
  LineNotAuthenticatedError,
  SESSION_EXPIRED_MESSAGE,
  isRefreshDemand,
  isTransientStatus,
  refreshFailureStatus,
} from './errors';
import type { PendingLogin } from './login';
import type { LineTransport, RequestOptions } from './transport';
import type { AuthData } from './types';

const TOKEN_REFRESH_PATH = '/api/auth/tokenRefresh';
const TALK_SERVICE_PREFIX = '/api/talk/thrift/Talk/';
const MAX_REFRESH_LEAD_SECONDS = 86400;

// Internal: outcome of a token refresh, shared with callers that joined it.
type RefreshLockResult =
  | { data: { accessToken: string; refreshToken?: string } }
  | { failedStatus: number };

// Shared by all clients of the process — deduplicates concurrent LINE token refreshes per mid.
// The promise resolves to the outcome of the refresh, so callers that join an
// in-flight refresh learn whether it succeeded (and with which HTTP status it failed).
const refreshLocks = new Map<string, Promise<RefreshLockResult>>();
// The last finished refresh per mid. A client that still holds the replaced
// token takes the renewed pair from here: its refresh token is already spent.
const lastRenewals = new Map<string, { replaced: string; accessToken: string; refreshToken: string }>();

// The issue and expiry times of a JWT in epoch seconds, each 0 when it cannot be read.
export function jwtTimes(token: string): { iat: number; exp: number } {
  try {
    const payload = Buffer.from(token.split('.')[1], 'base64').toString('utf8');
    const { iat, exp } = JSON.parse(payload) as { iat?: unknown; exp?: unknown };
    return { iat: typeof iat === 'number' ? iat : 0, exp: typeof exp === 'number' ? exp : 0 };
  } catch {
    return { iat: 0, exp: 0 };
  }
}

// Seconds before expiry at which a token is refreshed: half its lifetime, at
// most 24 h. A fixed 24 h would refresh a token that lives 24 h or less on every
// request; less than half could let one expire between two daily syncs.
function refreshLead(iat: number, exp: number): number {
  return iat > 0 && exp > iat ? Math.min(MAX_REFRESH_LEAD_SECONDS, (exp - iat) / 2) : MAX_REFRESH_LEAD_SECONDS;
}

// Ends a request whose demanded renewal failed. Not async, so that nothing can
// run between the check of the login before it and the repeat after it.
function throwIfNotRenewed(failedStatus: number | null, demand: unknown): void {
  if (failedStatus === null) return;
  if (isTransientStatus(failedStatus)) throw new LineHttpError(failedStatus, TOKEN_REFRESH_PATH);
  throw new LineNotAuthenticatedError(SESSION_EXPIRED_MESSAGE, { cause: demand });
}

/** The login one client uses: requests in its name, and the renewal of its tokens. */
export class LineSession {
  /**
   * The login in use, read from here by everything that sends a request. A renewal changes it in place, a new
   * login replaces it. After a login it is the same object as LineLogin.completedAuth.
   */
  auth: AuthData | null;

  constructor(
    auth: AuthData | null | undefined,
    private readonly transport: LineTransport,
    private readonly pending: PendingLogin,
    private readonly onTokenRefreshed?: (snapshot: Readonly<AuthData>) => void | Promise<void>,
  ) {
    // Clone rather than store the caller's reference: renewAccessToken() mutates
    // this.auth in place, and doing that on the caller's own object would be a
    // hidden side effect on state the caller still holds a reference to. The
    // refreshed data is instead surfaced explicitly via onTokenRefreshed below.
    this.auth = auth ? { ...auth } : null;
  }

  isAuthenticated(): boolean {
    return this.auth !== null || this.pending.completion !== null;
  }

  // Sends a request. When LINE demands a token refresh for a completed login,
  // renews the token and repeats the request once (every Talk call is a read).
  async request<T>(path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    const auth = this.auth;
    const sentToken = auth?.accessToken;
    try {
      return await this.send<T>(path, args, opts);
    } catch (err) {
      const canRenew = auth !== null && auth === this.auth && auth.wrappedNonce !== ''
        && !opts.unauthenticated && path.startsWith(TALK_SERVICE_PREFIX);
      if (!canRenew || !isRefreshDemand(err)) throw err;
      if (auth.accessToken === sentToken) {
        opts.read?.signal?.throwIfAborted();
        // A login started meanwhile: never repeat with another session, and
        // report this request's own error, also when the refresh got no answer.
        const { failedStatus } = await this.renewAccessToken(auth).catch((refreshErr: unknown) => {
          throw auth === this.auth ? refreshErr : err;
        });
        if (auth !== this.auth) throw err;
        throwIfNotRenewed(failedStatus, err);
      }
    }
    return this.send<T>(path, args, opts);
  }

  // Not async: the login is read at the moment of the call.
  private send<T>(path: string, args: unknown, opts?: RequestOptions): Promise<T> {
    return this.transport.send<T>(this.auth, path, args, opts);
  }

  private async refreshIfExpired(): Promise<void> {
    await this.refreshOutcome();
  }

  // Refreshes the access token when it is close to expiry (refreshLead). Best-effort: a
  // non-2xx answer is reported as `failedStatus`, never thrown; a rejected fetch
  // still propagates. The outcome is returned to the caller only — never stored
  // on the instance — so each caller classifies its own read.
  private async refreshOutcome(): Promise<{ failedStatus: number | null }> {
    if (!this.auth) return { failedStatus: null };
    const { iat, exp } = jwtTimes(this.auth.accessToken);
    if (exp <= 0 || exp - Date.now() / 1000 >= refreshLead(iat, exp)) return { failedStatus: null };

    return this.renewAccessToken(this.auth);
  }

  // Renews `auth` in place, sharing a refresh already in progress for the mid.
  private async renewAccessToken(auth: AuthData): Promise<{ failedStatus: number | null }> {
    const { mid } = auth;
    let pending = refreshLocks.get(mid);
    if (!pending) {
      const finished = lastRenewals.get(mid);
      if (finished?.replaced === auth.accessToken) {
        auth.accessToken = finished.accessToken;
        auth.refreshToken = finished.refreshToken;
        return { failedStatus: null };
      }
      pending = this.refreshTokens(auth).finally(() => { refreshLocks.delete(mid); });
      refreshLocks.set(mid, pending);
    }
    const result = await pending;
    if ('failedStatus' in result) return result;
    // Another client's refresh may have been joined: apply its result here too.
    auth.accessToken = result.data.accessToken;
    if (result.data.refreshToken) auth.refreshToken = result.data.refreshToken;
    return { failedStatus: null };
  }

  // One token refresh. LINE requires the current access token and a signature
  // on it, also when that token has expired. `auth` changes only on success.
  private async refreshTokens(auth: AuthData): Promise<RefreshLockResult> {
    let data: { accessToken?: unknown; refreshToken?: unknown } | null;
    try {
      data = await this.send(TOKEN_REFRESH_PATH, { refreshToken: auth.refreshToken });
    } catch (err) {
      const failedStatus = refreshFailureStatus(err);
      if (failedStatus === null) {
        process.stderr.write('[LINE] Token refresh failed: no answer\n');
        throw err;
      }
      return this.refreshFailed(failedStatus);
    }
    const accessToken = data?.accessToken;
    const refreshToken = data?.refreshToken ?? undefined;
    if (typeof accessToken !== 'string' || accessToken === ''
      || (refreshToken !== undefined && (typeof refreshToken !== 'string' || refreshToken === ''))) {
      return this.refreshFailed(502);
    }

    const replaced = auth.accessToken;
    auth.accessToken = accessToken;
    if (refreshToken) auth.refreshToken = refreshToken;
    if (accessToken !== replaced) {
      lastRenewals.set(auth.mid, { replaced, accessToken, refreshToken: auth.refreshToken });
    }
    const hours = Math.floor((jwtTimes(accessToken).exp - Date.now() / 1000) / 3600);
    process.stderr.write(`[LINE] Token refreshed${hours > 0 ? `, valid for ${hours} h` : ''}\n`);
    // Pass an immutable snapshot rather than relying on the caller having
    // kept a reference to the (now-mutated) internal `auth` object.
    await this.onTokenRefreshed?.({ ...auth });
    return { data: { accessToken, refreshToken } };
  }

  private refreshFailed(failedStatus: number): RefreshLockResult {
    process.stderr.write(`[LINE] Token refresh failed: status ${failedStatus}\n`);
    return { failedStatus };
  }

  async ensureAuthenticated(): Promise<void> {
    if (this.pending.completion) {
      // If PIN hasn't been shown yet, wait for it to become available, then surface it
      if (this.pending.pin && !this.pending.pinAcknowledged) {
        const pin = await this.pending.pin;
        if (pin !== null) {
          this.pending.pinAcknowledged = true;
          throw new Error(
            `PIN required: Enter "${pin}" in your LINE mobile app to confirm the login, then call list_chats again.`,
          );
        }
      }
      // PIN not needed (certificate accepted) or already acknowledged — wait for full completion
      await this.pending.completion();
      // If we reach here, the current session succeeded. An aborted previous session's .catch()
      // may have set pending.error (AbortError) before we got here — clear it so callers
      // don't see a stale failure after a successful re-login.
      this.pending.error = null;
    }
    if (this.pending.error) {
      throw new Error(`Login failed: ${this.pending.error.message}`);
    }
    if (!this.auth) {
      throw new Error('Not authenticated. Call the login tool first and scan the QR code.');
    }
    // Storage-key selection happens in LineTransport.send (transport.ts), atomically
    // with the HMAC computation (see signForAccount in signer.ts) — no separate
    // ensure-then-sign pair of queued operations that a concurrent request for
    // another account could interleave with.
    await this.refreshIfExpired();
  }

  // Authentication for the typed read (design D3). Unlike ensureAuthenticated it
  // never waits for a pending login, and it returns the token-refresh outcome to
  // this caller instead of storing it on the instance.
  async authenticateForRead(): Promise<{ refreshFailedStatus: number | null }> {
    if (this.pending.completion) throw new LineNotAuthenticatedError('Login in progress');
    if (this.pending.error) {
      throw new LineNotAuthenticatedError('Login failed', { cause: this.pending.error });
    }
    if (!this.auth) throw new LineNotAuthenticatedError('Not authenticated');
    const { failedStatus } = await this.refreshOutcome();
    return { refreshFailedStatus: failedStatus };
  }
}
