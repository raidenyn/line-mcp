import * as crypto from 'crypto';
import { addAbortListener } from 'node:events';
import { getHmac, initStorageKey, signForAccount } from './signer';

const DEFAULT_LINE_API_BASE_URL = 'https://line-chrome-gw.line-apps.com';

const BASE_HEADERS: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'en-US',
  'content-type': 'application/json',
  origin: 'chrome-extension://ophjlpahpchlmihnnnihgmmeilfjmjjc',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
  'x-lal': 'en_US',
  'x-line-chrome-version': '3.7.2',
};

export interface AuthData {
  accessToken: string;
  refreshToken: string;
  certificate: string;
  mid: string;
  wrappedNonce: string;
  kdfParameter1: string;
  kdfParameter2: string;
}

export interface Chat {
  mid: string;
  name: string;
  type: 'group' | 'user';
  memberCount?: number;
  pictureUrl?: string;
}

export interface Message {
  id: string;
  from: string;
  senderName?: string;
  to: string;
  toType: number;
  createdTime: string;
  contentType: number;
  text?: string;
  hasContent: boolean;
  contentMetadata?: Record<string, string>;
  previewUrl?: string;
  downloadUrl?: string;
}

interface RawMessage {
  id: string;
  from: string;
  to: string;
  toType: number;
  createdTime: string;
  deliveredTime?: string;
  contentType: number;
  text?: string;
  hasContent: boolean;
  contentMetadata?: Record<string, string>;
}

export class LineHttpError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly apiStatus?: number,
    // LINE answers some business errors with a non-2xx status while still
    // carrying its usual { code, message, data } envelope. Keep those codes so
    // callers can branch on them without re-reading the body.
    readonly lineCode?: number,
    readonly lineNestedCode?: number,
  ) {
    super(`HTTP ${status} on ${path}`);
  }
}

export class LineApiError extends Error {
  constructor(
    readonly code: number,
    readonly path: string,
    readonly nestedCode?: number,
  ) {
    super(`LINE API error ${code} on ${path}`);
  }
}

export type LineReadErrorKind = 'session_expired' | 'unavailable';
export interface LineReadError {
  kind: LineReadErrorKind;
  message: string;
  cause?: unknown;
}
/**
 * What a check of a session found. `renewal_due`: LINE wants the access token
 * renewed first, so the check, which never renews it, cannot tell more.
 */
export type LineSessionState = 'alive' | 'session_expired' | 'renewal_due' | 'unavailable';
export type RangeCoverage = 'complete' | 'history_end' | 'truncated';
export interface MessageRange {
  messages: Message[];
  coverage: RangeCoverage;
  oldestReachedMs: number | null;
}
export type LineReadResult =
  | { ok: true; value: MessageRange }
  | { ok: false; error: LineReadError };
export interface MessageRangeOptions {
  signal?: AbortSignal;
}

// Internal: outcome of a token refresh, shared with callers that joined it.
type RefreshLockResult =
  | { data: { accessToken: string; refreshToken?: string } }
  | { failedStatus: number };

// Internal: thrown when the client has no usable session. `cause` carries the
// underlying failure when a login attempt failed.
export class LineNotAuthenticatedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'LineNotAuthenticatedError';
    if (options && 'cause' in options) {
      Object.defineProperty(this, 'cause', {
        value: options.cause,
        enumerable: false,
        writable: true,
        configurable: true,
      });
    }
  }
}

// Internal: one login() call. `generation` tells whether a newer call replaced it.
interface LoginAttempt {
  generation: number;
  authSessionId: string;
  signal: AbortSignal;
}

function isCertificateRejection(err: unknown): boolean {
  return (err instanceof LineApiError && err.code === 10051 && err.nestedCode === 2) ||
    // Real LINE reports the same rejection as HTTP 400 with the business
    // envelope intact, so it surfaces as a LineHttpError carrying the codes.
    (err instanceof LineHttpError && err.lineCode === 10051 && err.lineNestedCode === 2);
}

const TOKEN_REFRESH_PATH = '/api/auth/tokenRefresh';
const TALK_SERVICE_PREFIX = '/api/talk/thrift/Talk/';
const PROFILE_PATH = '/api/talk/thrift/Talk/TalkService/getProfile';
// Gateway code: the refresh could not be done now, try again.
const AUTH_RETRY_REQUIRED = 10202;
// Talk code: LINE wants the access token renewed, whatever its expiry says.
const MUST_REFRESH_V3_TOKEN = 119;
const MAX_REFRESH_LEAD_SECONDS = 86400;

const SESSION_EXPIRED_MESSAGE = 'LINE session expired; log in again';

function lineReadError(kind: LineReadErrorKind, message: string, cause?: unknown): LineReadError {
  const result: LineReadError = { kind, message };
  if (cause !== undefined) {
    Object.defineProperty(result, 'cause', {
      value: cause,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
  return result;
}

// The issue and expiry times of a JWT in epoch seconds, each 0 when it cannot be read.
function jwtTimes(token: string): { iat: number; exp: number } {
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

function isRefreshDemand(err: unknown): boolean {
  return (err instanceof LineHttpError && err.lineNestedCode === MUST_REFRESH_V3_TOKEN)
    || (err instanceof LineApiError && err.nestedCode === MUST_REFRESH_V3_TOKEN);
}

/**
 * The HTTP status that stands for a failed token refresh, or null when `err`
 * is no answer from LINE (a rejected fetch or signer). 502 and 503 also stand
 * for unusable answers and for LINE's own "retry" code, so that
 * isTransientStatus() separates them from a refusal.
 */
function refreshFailureStatus(err: unknown): number | null {
  if (err instanceof LineHttpError) return err.lineCode === AUTH_RETRY_REQUIRED ? 503 : err.status;
  if (err instanceof LineApiError) {
    if (err.code === AUTH_RETRY_REQUIRED) return 503;
    return Number.isInteger(err.code) ? 400 : 502;
  }
  return err instanceof SyntaxError ? 502 : null;
}

function isTransientStatus(status: number): boolean {
  return Number.isInteger(status) && (status >= 500 || status === 429);
}

// LINE's answers to a session that a sign-in to the same account elsewhere has
// ended. Only pairs seen on a real account: other codes can also come during an
// outage, when a new sign-in would not help. Seen on 2026-12-25 with HTTP 400.
const SESSION_ENDED_ANSWERS: readonly { code: number; nestedCode?: number }[] = [
  { code: 10051, nestedCode: 8 },
];

function endsSession(code: number | undefined, nestedCode: number | undefined): boolean {
  return SESSION_ENDED_ANSWERS.some((answer) => answer.code === code && answer.nestedCode === nestedCode);
}

/**
 * Map any failure from a LINE read into a typed result. Never throws and never
 * copies text from `err` into `message`.
 */
export function classifyLineReadError(
  err: unknown,
  context?: { refreshFailedTransiently?: boolean },
): LineReadError {
  try {
    if (err instanceof LineNotAuthenticatedError) {
      return lineReadError('session_expired', SESSION_EXPIRED_MESSAGE, err);
    }
    if (err instanceof LineHttpError) {
      if (err.status === 401) {
        return context?.refreshFailedTransiently
          ? lineReadError('unavailable', 'LINE unavailable: token refresh failed', err)
          : lineReadError('session_expired', SESSION_EXPIRED_MESSAGE, err);
      }
      if (endsSession(err.lineCode, err.lineNestedCode)) {
        return lineReadError('session_expired', SESSION_EXPIRED_MESSAGE, err);
      }
      return lineReadError(
        'unavailable',
        Number.isInteger(err.status)
          ? `LINE unavailable: HTTP ${err.status}`
          : 'LINE unavailable: HTTP error',
        err,
      );
    }
    if (err instanceof LineApiError) {
      if (endsSession(err.code, err.nestedCode)) {
        return lineReadError('session_expired', SESSION_EXPIRED_MESSAGE, err);
      }
      return lineReadError(
        'unavailable',
        Number.isInteger(err.code)
          ? `LINE unavailable: LINE error ${err.code}`
          : 'LINE unavailable: LINE error',
        err,
      );
    }
    if (err instanceof TypeError) {
      return lineReadError('unavailable', 'LINE unavailable: network error', err);
    }
  } catch {
    // fall through to the generic result
  }
  return lineReadError('unavailable', 'LINE unavailable: unexpected error', err);
}

// The state of a session whose check failed. A 401 to a token past its expiry
// says nothing about the refresh token, which LINE may still accept.
function failedSessionState(err: unknown, accessToken: string): LineSessionState {
  if (isRefreshDemand(err)) return 'renewal_due';
  const { exp } = jwtTimes(accessToken);
  if (err instanceof LineHttpError && err.status === 401 && exp > 0 && exp <= Date.now() / 1000) return 'renewal_due';
  return classifyLineReadError(err).kind;
}

// One line per failed answer of LINE. Only integers of the answer are written,
// never its text; the nested code appears only beside a usable code.
function logFailedAnswer(status: number, path: string, code: unknown, nestedCode: unknown): void {
  let numbers = '';
  if (Number.isSafeInteger(code)) {
    numbers = `: code ${code as number}`;
    if (Number.isSafeInteger(nestedCode)) numbers += `, nested code ${nestedCode as number}`;
  }
  process.stderr.write(`[LINE] HTTP ${status} on ${path}${numbers}\n`);
}

// A non-2xx answer as an error, with the codes of its envelope when it has one.
function lineHttpError(status: number, path: string, body: string): LineHttpError {
  let apiStatus: number | undefined;
  let lineCode: number | undefined;
  let lineNestedCode: number | undefined;
  try {
    const parsed = JSON.parse(body) as { statusCode?: unknown; code?: unknown; data?: unknown };
    if (typeof parsed.statusCode === 'number') apiStatus = parsed.statusCode;
    if (typeof parsed.code === 'number') {
      lineCode = parsed.code;
      const nested = (parsed.data as { code?: unknown } | null)?.code;
      if (typeof nested === 'number') lineNestedCode = nested;
    }
  } catch {
    // Non-JSON error responses have no status metadata beyond HTTP status.
  }
  return new LineHttpError(status, path, apiStatus, lineCode, lineNestedCode);
}

function abortedReadResult(): LineReadResult {
  return { ok: false, error: lineReadError('unavailable', 'LINE unavailable: aborted') };
}

// Request option set only by the typed read (getMessagesBetween), see request().
type ReadRequest = { signal?: AbortSignal };

interface RequestOptions {
  longPoll?: boolean;
  sessionId?: string;
  signal?: AbortSignal;
  unauthenticated?: boolean;
  // Typed read: stop before fetch when read.signal has aborted.
  read?: ReadRequest;
}

export class LineClient {
  private auth: AuthData | null = null;
  private completedAuth: AuthData | null = null;
  private contactNameCache = new Map<string, string>();
  private pendingLogin: (() => Promise<void>) | null = null;
  private pendingLoginError: Error | null = null;
  private pendingAuthSessionId: string | null = null;
  private pendingCertificate: string | null = null;
  private pendingLongPollingMaxCount = 2;
  // Resolves with the PIN code once createPinCode is called, or null if no PIN needed
  private loginPinPromise: Promise<string | null> | null = null;
  private loginPinResolve: ((v: string | null) => void) | null = null;
  private pinAcknowledged = false;
  // Aborts all in-flight fetch calls when a new login() cancels the previous session
  private loginAbortController: AbortController | null = null;
  private loginGeneration = 0;
  private readonly lineApiBaseUrl: string;
  // Page size of the getMessagesBetween walk; must be >= 2 because LINE's
  // previous page includes its boundary message. Tests override it.
  private rangePageSize = 200;

  // Shared across all instances — deduplicates concurrent LINE token refreshes per mid
  // The promise resolves to the outcome of the refresh, so callers that join an
  // in-flight refresh learn whether it succeeded (and with which HTTP status it failed).
  private static readonly refreshLocks = new Map<string, Promise<RefreshLockResult>>();
  // The last finished refresh per mid. A client that still holds the replaced
  // token takes the renewed pair from here: its refresh token is already spent.
  private static readonly lastRenewals = new Map<
    string,
    { replaced: string; accessToken: string; refreshToken: string }
  >();

  constructor(
    auth?: AuthData | null,
    private readonly fetchFn: typeof globalThis.fetch = globalThis.fetch,
    private readonly onTokenRefreshed?: (snapshot: Readonly<AuthData>) => void | Promise<void>,
    lineApiBaseUrl = DEFAULT_LINE_API_BASE_URL,
  ) {
    this.lineApiBaseUrl = lineApiBaseUrl.replace(/\/$/, '');
    // Clone rather than store the caller's reference: refreshIfExpired() mutates
    // this.auth in place, and doing that on the caller's own object would be a
    // hidden side effect on state the caller still holds a reference to. The
    // refreshed data is instead surfaced explicitly via onTokenRefreshed below.
    if (auth) this.auth = { ...auth };
  }

  isAuthenticated(): boolean {
    return this.auth !== null || this.pendingLogin !== null;
  }

  getCompletedAuth(): AuthData | null {
    return this.completedAuth;
  }

  async getProfileDisplayName(): Promise<string> {
    if (!this.auth) throw new Error('Not authenticated');
    const profile = await this.request<{ mid: string; displayName: string }>(
      PROFILE_PATH,
      [2],
    );
    if (profile.mid !== this.auth.mid) throw new Error('LINE profile MID mismatch');
    const displayName = profile.displayName?.trim();
    if (!displayName) throw new Error('LINE profile missing display name');
    return displayName;
  }

  /**
   * Asks LINE once whether it accepts the session. Never renews the token, not
   * even one close to expiry or when LINE demands it, and never throws.
   */
  async checkSession(signal?: AbortSignal): Promise<LineSessionState> {
    const auth = this.auth;
    if (!auth) return 'session_expired';
    let resolveAborted!: () => void;
    const aborted = new Promise<'unavailable'>(resolve => { resolveAborted = () => resolve('unavailable'); });
    const listener = signal ? addAbortListener(signal, () => resolveAborted()) : undefined;
    try {
      // sendRequest and not request(), which renews the token on demand. Signing
      // does not know the signal, so the race ends a wait for it.
      const answered = this.sendRequest<{ mid?: unknown } | null>(PROFILE_PATH, [2], { read: { signal } }).then(
        (profile): LineSessionState => (profile?.mid === auth.mid ? 'alive' : 'unavailable'),
        (err: unknown) => failedSessionState(err, auth.accessToken),
      );
      return await Promise.race([answered, aborted]);
    } finally {
      listener?.[Symbol.dispose]();
    }
  }

  async waitForPin(): Promise<string | null> {
    return this.loginPinPromise;
  }

  async waitForCompletion(): Promise<void> {
    if (this.pendingLogin) await this.pendingLogin();
    if (this.pendingLoginError) throw this.pendingLoginError;
  }

  // Sends a request. When LINE demands a token refresh for a completed login,
  // renews the token and repeats the request once (every Talk call is a read).
  private async request<T>(path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    const auth = this.auth;
    const sentToken = auth?.accessToken;
    try {
      return await this.sendRequest<T>(path, args, opts);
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
        if (failedStatus !== null) {
          if (isTransientStatus(failedStatus)) throw new LineHttpError(failedStatus, TOKEN_REFRESH_PATH);
          throw new LineNotAuthenticatedError(SESSION_EXPIRED_MESSAGE, { cause: err });
        }
      }
    }
    return this.sendRequest<T>(path, args, opts);
  }

  private async sendRequest<T>(path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    const body = JSON.stringify(args);
    const accessToken = opts.unauthenticated ? '' : this.auth?.accessToken ?? '';
    // Once the account's real storage-key material is known (wrappedNonce is
    // populated), sign via signForAccount(): it checks the loaded storage key
    // and computes the HMAC as one atomic queued operation, so a concurrent
    // request for a *different* account can't swap the loaded storage key out
    // from under this one between the check and the sign (see signer.ts).
    // Unauthenticated calls and the brief in-flight window during login (after
    // qrCodeLoginV2 but before getEncryptedIdentityV3 resolves the identity,
    // when wrappedNonce is still '') fall back to plain getHmac, exactly as
    // before — there is no account-scoped storage key to coordinate yet.
    const hmac = !opts.unauthenticated && this.auth?.wrappedNonce
      ? await signForAccount(
          {
            mid: this.auth.mid,
            wrappedNonce: this.auth.wrappedNonce,
            kdfParameter1: this.auth.kdfParameter1,
            kdfParameter2: this.auth.kdfParameter2,
          },
          { accessToken, path, body },
        )
      : await getHmac({ accessToken, path, body });

    const headers: Record<string, string> = {
      ...BASE_HEADERS,
      'x-hmac': hmac,
    };
    // Always the token that was signed: a refresh during signing may have
    // changed this.auth, and LINE rejects a mismatched pair.
    if (accessToken) {
      headers['x-line-access'] = accessToken;
    }
    if (opts.longPoll) {
      headers['x-lst'] = '150000';
      if (opts.sessionId) headers['x-line-session-id'] = opts.sessionId;
    }

    opts.read?.signal?.throwIfAborted();
    const response = await this.fetchFn(this.lineApiBaseUrl + path, {
      method: 'POST',
      headers,
      body,
      signal: opts.read ? opts.read.signal : opts.signal,
    });

    if (!response.ok) {
      const error = lineHttpError(response.status, path, await response.text().catch(() => ''));
      logFailedAnswer(response.status, path, error.lineCode, error.lineNestedCode);
      throw error;
    }
    const rawText = await response.text();
    const json = JSON.parse(rawText) as { code: number; message: string; data: T } | null;
    if (json === null) throw new SyntaxError('LINE answered with an empty JSON body');
    if (json.code !== 0) {
      const nestedCode = typeof (json.data as { code?: unknown } | null)?.code === 'number'
        ? (json.data as { code: number }).code
        : undefined;
      logFailedAnswer(response.status, path, json.code, nestedCode);
      throw new LineApiError(json.code, path, nestedCode);
    }
    return json.data;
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
    let pending = LineClient.refreshLocks.get(mid);
    if (!pending) {
      const finished = LineClient.lastRenewals.get(mid);
      if (finished?.replaced === auth.accessToken) {
        auth.accessToken = finished.accessToken;
        auth.refreshToken = finished.refreshToken;
        return { failedStatus: null };
      }
      pending = this.refreshTokens(auth).finally(() => { LineClient.refreshLocks.delete(mid); });
      LineClient.refreshLocks.set(mid, pending);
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
      data = await this.sendRequest(TOKEN_REFRESH_PATH, { refreshToken: auth.refreshToken });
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
      LineClient.lastRenewals.set(auth.mid, { replaced, accessToken, refreshToken: auth.refreshToken });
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

  private async ensureAuthenticated(): Promise<void> {
    if (this.pendingLogin) {
      // If PIN hasn't been shown yet, wait for it to become available, then surface it
      if (this.loginPinPromise && !this.pinAcknowledged) {
        const pin = await this.loginPinPromise;
        if (pin !== null) {
          this.pinAcknowledged = true;
          throw new Error(
            `PIN required: Enter "${pin}" in your LINE mobile app to confirm the login, then call list_chats again.`,
          );
        }
      }
      // PIN not needed (certificate accepted) or already acknowledged — wait for full completion
      await this.pendingLogin();
      // If we reach here, the current session succeeded. An aborted previous session's .catch()
      // may have set pendingLoginError (AbortError) before we got here — clear it so callers
      // don't see a stale failure after a successful re-login.
      this.pendingLoginError = null;
    }
    if (this.pendingLoginError) {
      throw new Error(`Login failed: ${this.pendingLoginError.message}`);
    }
    if (!this.auth) {
      throw new Error('Not authenticated. Call the login tool first and scan the QR code.');
    }
    // Storage-key selection now happens inside request() itself, atomically with
    // the HMAC computation (see signForAccount in signer.ts) — no separate
    // ensure-then-sign pair of queued operations that a concurrent request for
    // another account could interleave with.
    await this.refreshIfExpired();
  }

  // Authentication for the typed read (design D3). Unlike ensureAuthenticated it
  // never waits for a pending login, and it returns the token-refresh outcome to
  // this caller instead of storing it on the instance.
  private async authenticateForRead(): Promise<{ refreshFailedStatus: number | null }> {
    if (this.pendingLogin) throw new LineNotAuthenticatedError('Login in progress');
    if (this.pendingLoginError) {
      throw new LineNotAuthenticatedError('Login failed', { cause: this.pendingLoginError });
    }
    if (!this.auth) throw new LineNotAuthenticatedError('Not authenticated');
    const { failedStatus } = await this.refreshOutcome();
    return { refreshFailedStatus: failedStatus };
  }

  async login(certificate?: string): Promise<{ qrUrl: string }> {
    const generation = ++this.loginGeneration;
    // Cancel any in-flight HTTP requests from a previous login session
    if (this.loginAbortController) {
      this.loginAbortController.abort();
    }
    const abortController = new AbortController();
    this.loginAbortController = abortController;
    // QR bootstrap must not reuse an existing account credential.
    this.auth = null;
    this.completedAuth = null;
    this.pendingLogin = null;
    this.pendingLoginError = null;
    this.pendingAuthSessionId = null;
    this.pendingCertificate = null;

    const { authSessionId } = await this.request<{ authSessionId: string }>(
      '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/createSession',
      [{}],
      { unauthenticated: true },
    );

    const { callbackUrl, longPollingMaxCount } = await this.request<{
      callbackUrl: string;
      longPollingMaxCount: number;
      longPollingIntervalSec: number;
    }>(
      '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/createQrCode',
      [{ authSessionId }],
      { unauthenticated: true },
    );

    if (generation !== this.loginGeneration) return { qrUrl: callbackUrl };

    // Generate a valid X25519 (Curve25519) keypair — LINE mobile app performs
    // ECDH with the public key, so it must be a valid curve point.
    const { publicKey: pubKeyObj } = crypto.generateKeyPairSync('x25519', {
      publicKeyEncoding: { type: 'spki', format: 'der' },
    });
    // SPKI DER wraps the 32-byte raw key with a 12-byte header; strip the header.
    const rawPublicKey = Buffer.from(pubKeyObj).slice(-32);
    // Chrome extension uses window.btoa (standard base64) and adds e2eeVersion=1
    const qrUrlObj = new URL(callbackUrl);
    qrUrlObj.searchParams.set('secret', rawPublicKey.toString('base64'));
    qrUrlObj.searchParams.set('e2eeVersion', '1');
    const qrUrl = qrUrlObj.toString();

    // Save the caller-selected certificate for verification after QR scan confirmation.
    this.pendingCertificate = certificate?.trim() ? certificate : null;

    this.pendingAuthSessionId = authSessionId;
    this.pendingLongPollingMaxCount = longPollingMaxCount ?? 2;

    // Set up PIN signal promise before starting background task
    this.pinAcknowledged = false;
    this.loginPinPromise = new Promise<string | null>(resolve => {
      this.loginPinResolve = resolve;
    });

    // Start the long-poll immediately so it's active while the user scans.
    // completeLogin() blocks on checkQrCodeVerified — must be running before scan.
    this.pendingLoginError = null;
    const completionPromise = this.completeLogin(
      { generation, authSessionId, signal: abortController.signal },
      this.pendingCertificate,
      this.pendingLongPollingMaxCount,
    ).catch((err: Error) => {
      if (generation !== this.loginGeneration) return;
      this.pendingLoginError = err;
      if (this.pendingLogin === loginCompletion) {
        this.pendingLogin = null;
      }
      this.loginPinResolve?.(null);
      this.loginPinResolve = null;
      process.stderr.write('[LINE] Login completion failed\n');
    });
    const loginCompletion = () => completionPromise;
    this.pendingLogin = loginCompletion;

    return { qrUrl };
  }

  // Runs the login to its end. A newer login() supersedes this one: after every
  // await the attempt is checked again, right before the next request or change of state.
  private async completeLogin(attempt: LoginAttempt, certificate: string | null, longPollingMaxCount: number): Promise<void> {
    await this.waitForQrScan(attempt, longPollingMaxCount);
    if (this.isSuperseded(attempt)) return;

    const certificateAccepted = await this.verifyCertificate(attempt, certificate);
    if (this.isSuperseded(attempt)) return;

    if (certificateAccepted) {
      this.loginPinResolve?.(null);
      this.loginPinResolve = null;
    } else {
      await this.confirmPin(attempt);
      if (this.isSuperseded(attempt)) return;
    }

    await this.establishSession(attempt);
  }

  private isSuperseded(attempt: LoginAttempt): boolean {
    return attempt.generation !== this.loginGeneration;
  }

  // Long-poll until QR is scanned. A 400 means the session may already be confirmed
  // (race: mobile confirmed before our poll registered) — treat as success and proceed.
  private async waitForQrScan(attempt: LoginAttempt, longPollingMaxCount: number): Promise<void> {
    const { authSessionId, signal } = attempt;
    for (let i = 0; i < longPollingMaxCount; i++) {
      try {
        process.stderr.write(`[LINE] checkQrCodeVerified attempt ${i + 1}/${longPollingMaxCount}\n`);
        await this.request(
          '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginPermitNoticeService/checkQrCodeVerified',
          [{ authSessionId }],
          { longPoll: true, sessionId: authSessionId, signal },
        );
        return;
      } catch (err) {
        process.stderr.write('[LINE] checkQrCodeVerified failed\n');
        if (this.isSuperseded(attempt)) return;
        // 400/403 may mean the scan already completed before our poll arrived — proceed anyway
        if (err instanceof LineHttpError && (err.status === 400 || err.status === 403)) return;
        if (i === longPollingMaxCount - 1) throw err;
      }
    }
  }

  // verifyCertificate is always required as a state-machine transition on the server.
  // With a valid saved certificate it skips PIN; with no/invalid certificate the server
  // returns an error and we proceed to PIN flow. Returns whether the certificate was accepted.
  private async verifyCertificate(attempt: LoginAttempt, certificate: string | null): Promise<boolean> {
    try {
      await this.request(
        '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/verifyCertificate',
        [{ authSessionId: attempt.authSessionId, certificate: certificate ?? '' }],
      );
      return true;
    } catch (err) {
      if (this.isSuperseded(attempt)) return false;
      if (!isCertificateRejection(err)) throw err; // Transient network or 5xx — don't silently swallow
      process.stderr.write('[LINE] verifyCertificate: certificate rejected, proceeding with PIN\n');
      return false;
    }
  }

  // Gets a PIN from the server, signals it to any waiting list_chats call and
  // waits until the user entered it.
  private async confirmPin(attempt: LoginAttempt): Promise<void> {
    const { pinCode } = await this.request<{ pinCode: string }>(
      '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/createPinCode',
      [{ authSessionId: attempt.authSessionId }],
    );
    if (this.isSuperseded(attempt)) return;
    this.loginPinResolve?.(pinCode);
    this.loginPinResolve = null;

    process.stderr.write(`[LINE] Waiting for PIN entry...\n`);
    await this.waitForPinEntry(attempt);
    if (this.isSuperseded(attempt)) return;
    process.stderr.write(`[LINE] PIN confirmed\n`);
  }

  // Long-poll until user enters PIN in LINE mobile app. LINE may return 410
  // when the long-poll window expires without a response — retry in that case.
  private async waitForPinEntry(attempt: LoginAttempt): Promise<void> {
    const { authSessionId, signal } = attempt;
    for (let poll = 1; poll <= 10; poll++) {
      try {
        await this.request(
          '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginPermitNoticeService/checkPinCodeVerified',
          [{ authSessionId }],
          { longPoll: true, sessionId: authSessionId, signal },
        );
        return; // confirmed
      } catch (err) {
        if (this.isSuperseded(attempt)) return;
        // 410 = long-poll window expired but session is still alive — retry
        const expired = err instanceof LineHttpError && err.status === 400 && err.apiStatus === 410;
        if (!expired) throw err;
        process.stderr.write(`[LINE] checkPinCodeVerified poll expired (attempt ${poll}), retrying...\n`);
      }
    }
  }

  // Exchanges the confirmed QR session for tokens and the account's identity keys.
  private async establishSession(attempt: LoginAttempt): Promise<void> {
    const loginData = await this.request<{
      certificate: string;
      tokenV3IssueResult: { accessToken: string; refreshToken: string };
      mid: string;
    }>(
      '/api/talk/thrift/LoginQrCode/SecondaryQrCodeLoginService/qrCodeLoginV2',
      [{ systemName: 'CHROMEOS', modelName: 'CHROME', autoLoginIsRequired: false, authSessionId: attempt.authSessionId }],
    );

    const { accessToken, refreshToken } = loginData.tokenV3IssueResult;

    if (this.isSuperseded(attempt)) return;

    // Set auth so HMAC uses accessToken for the identity fetch below
    this.auth = {
      accessToken,
      refreshToken,
      certificate: loginData.certificate,
      mid: loginData.mid,
      wrappedNonce: '',
      kdfParameter1: '',
      kdfParameter2: '',
    };

    const identityData = await this.request<{
      wrappedNonce: string;
      kdfParameter1: string;
      kdfParameter2: string;
    }>('/api/talk/thrift/Talk/TalkService/getEncryptedIdentityV3', []);

    if (this.isSuperseded(attempt)) return;

    await initStorageKey({
      mid: loginData.mid,
      wrappedNonce: identityData.wrappedNonce,
      kdfParameter1: identityData.kdfParameter1,
      kdfParameter2: identityData.kdfParameter2,
    });

    if (this.isSuperseded(attempt)) return;

    this.completedAuth = {
      accessToken,
      refreshToken,
      certificate: loginData.certificate,
      mid: loginData.mid,
      wrappedNonce: identityData.wrappedNonce,
      kdfParameter1: identityData.kdfParameter1,
      kdfParameter2: identityData.kdfParameter2,
    };
    this.auth = this.completedAuth;

    this.pendingLogin = null;
    this.pendingAuthSessionId = null;
  }

  async listChats(): Promise<Chat[]> {
    await this.ensureAuthenticated();

    const [chatMidsData, contactIds] = await Promise.all([
      this.request<{ memberChatMids: string[]; invitedChatMids: string[] }>(
        '/api/talk/thrift/Talk/TalkService/getAllChatMids',
        [{ withMemberChats: true, withInvitedChats: true }, 2],
      ),
      this.request<string[]>('/api/talk/thrift/Talk/TalkService/getAllContactIds', [2]),
    ]);

    const groupMids = chatMidsData.memberChatMids ?? [];

    const [groupChatsData, contactsData] = await Promise.all([
      groupMids.length > 0
        ? this.request<{ chats: Array<{ chatMid: string; chatName: string; memberCount: number; picturePath?: string }> }>(
            '/api/talk/thrift/Talk/TalkService/getChats',
            [{ chatMids: groupMids }, 2],
          )
        : Promise.resolve({ chats: [] }),
      contactIds.length > 0
        ? this.fetchContactsV2(contactIds)
        : Promise.resolve([] as Array<{ mid: string; displayName: string; pictureStatus?: string }>),
    ]);

    const groups: Chat[] = (groupChatsData.chats ?? []).map((c) => ({
      mid: c.chatMid,
      name: c.chatName,
      type: 'group' as const,
      memberCount: c.memberCount,
      pictureUrl: c.picturePath ? `https://profile.line-scdn.net${c.picturePath}/preview` : undefined,
    }));

    const contacts: Chat[] = contactsData.map((c) => ({
      mid: c.mid,
      name: c.displayName,
      type: 'user' as const,
      pictureUrl: c.pictureStatus ? `https://profile.line-scdn.net/${c.pictureStatus}/preview` : undefined,
    }));

    for (const c of contactsData) {
      this.contactNameCache.set(c.mid, c.displayName);
    }

    return [...groups, ...contacts];
  }

  private async fetchContactsV2(
    mids: string[],
    read?: ReadRequest,
  ): Promise<Array<{ mid: string; displayName: string; pictureStatus?: string }>> {
    const batches: string[][] = [];
    for (let i = 0; i < mids.length; i += 50) {
      batches.push(mids.slice(i, i + 50));
    }
    const batchResults = await Promise.all(
      batches.map(async (batch) => {
        const data = await this.request<{
          contacts: Record<string, { contact: { mid: string; displayName: string; pictureStatus?: string } }>;
        }>('/api/talk/thrift/Talk/TalkService/getContactsV2', [{ targetUserMids: batch }], { read });
        return Object.values(data.contacts ?? {})
          .filter((entry) => entry?.contact != null)
          .map((entry) => ({
            mid: entry.contact.mid,
            displayName: entry.contact.displayName,
            pictureStatus: entry.contact.pictureStatus,
          }));
      }),
    );
    return batchResults.flat();
  }

  private async fetchRawPage(chatMid: string, count: number, read?: ReadRequest): Promise<RawMessage[]> {
    return this.request<RawMessage[]>(
      '/api/talk/thrift/Talk/TalkService/getRecentMessagesV2',
      [chatMid, count],
      { read },
    );
  }

  private async fetchPreviousRawPage(
    chatMid: string,
    endMessageId: { messageId: string; deliveredTime: string },
    count: number,
    read?: ReadRequest,
  ): Promise<RawMessage[]> {
    return this.request<RawMessage[]>(
      '/api/talk/thrift/Talk/TalkService/getPreviousMessagesV2WithRequest',
      [{ messageBoxId: chatMid, endMessageId, messagesCount: count }, 1],
      { read },
    );
  }

  private async resolveContactNames(mids: string[], read?: ReadRequest): Promise<void> {
    const unknownMids = [...new Set(mids)].filter(mid => !this.contactNameCache.has(mid));
    if (unknownMids.length > 0) {
      const resolved = await this.fetchContactsV2(unknownMids, read);
      for (const c of resolved) this.contactNameCache.set(c.mid, c.displayName);
    }
  }

  private mapRawMessages(raw: RawMessage[]): Message[] {
    return (raw ?? []).map((m) => ({
      id: m.id,
      from: m.from,
      senderName: this.contactNameCache.get(m.from),
      to: m.to,
      toType: m.toType,
      createdTime: m.createdTime,
      contentType: m.contentType,
      text: m.text,
      hasContent: m.hasContent,
      contentMetadata: m.contentMetadata,
      previewUrl: m.contentType === 1 ? m.contentMetadata?.['PREVIEW_URL'] : undefined,
      downloadUrl: m.contentType === 1 ? m.contentMetadata?.['DOWNLOAD_URL'] : undefined,
    }));
  }

  async getMessages(chatMid: string, count = 50, resolveNames = true): Promise<Message[]> {
    await this.ensureAuthenticated();
    const raw = await this.fetchRawPage(chatMid, count);
    if (resolveNames) {
      await this.resolveContactNames((raw ?? []).map(m => m.from));
    }
    return this.mapRawMessages(raw);
  }

  async getMessagesInRange(
    chatMid: string,
    sinceMs: number,
    resolveNames = true,
    pageSize = 200,
  ): Promise<Message[]> {
    await this.ensureAuthenticated();

    const { raw: allRaw } = await this.walkHistory(chatMid, sinceMs, pageSize, { keepNonAdvancing: false });

    const filtered = allRaw.filter(m => parseInt(m.createdTime, 10) >= sinceMs);

    if (resolveNames) {
      await this.resolveContactNames(filtered.map(m => m.from));
    }

    return this.mapRawMessages(filtered);
  }

  // Walks the history backwards from the newest message until it passes
  // sinceMs, LINE serves nothing older, or a safety stop (progress guard,
  // replay, iteration cap) ends it. `read` is set only by the typed read.
  private async walkHistory(
    chatMid: string,
    sinceMs: number,
    pageSize: number,
    opts: { read?: ReadRequest; keepNonAdvancing: boolean },
  ): Promise<{ raw: RawMessage[]; stop: 'reached_since' | 'history_end' | 'truncated' }> {
    const MAX_ITERATIONS = 1000;
    const signal = opts.read?.signal;

    signal?.throwIfAborted();
    const firstPage = await this.fetchRawPage(chatMid, pageSize, opts.read);
    const page0 = firstPage ?? [];

    // Dedupe by message id. A Set is seeded from the first page so that any
    // boundary message re-included by getPreviousMessagesV2WithRequest is
    // dropped on subsequent iterations rather than accumulated.
    const seenIds = new Set<string>(page0.map(m => m.id));
    const allRaw: RawMessage[] = [...page0];

    let currentPage = page0;
    let iterations = 0;
    // Stop reason decided by the last previous page; null when the loop
    // condition (short page or iteration cap) ended the walk.
    let pageStop: 'history_end' | 'truncated' | null = null;
    while (currentPage.length >= pageSize && iterations < MAX_ITERATIONS) {
      iterations++;

      const oldest = currentPage.reduce((a, b) =>
        parseInt(a.createdTime, 10) < parseInt(b.createdTime, 10) ? a : b,
      );
      const oldestTime = parseInt(oldest.createdTime, 10);
      if (oldestTime < sinceMs) break;

      signal?.throwIfAborted();
      const prevPage = await this.fetchPreviousRawPage(
        chatMid,
        { messageId: oldest.id, deliveredTime: oldest.deliveredTime ?? oldest.createdTime },
        pageSize,
        opts.read,
      );
      const page = prevPage ?? [];

      // Keep only genuinely new messages, dropping any boundary re-includes.
      const fresh = page.filter(m => !seenIds.has(m.id));

      // Progress guard (issue #37): the oldest timestamp of the fresh
      // messages must move strictly backwards relative to the current
      // page's oldest. If the API re-uses the boundary (fresh is empty) or
      // returns a full page pinned to the same millisecond (clock tie),
      // there is no forward progress and we break to avoid a non-terminating
      // loop. An empty page or one holding only the boundary is the end of
      // served history; any other replay is a safety stop.
      if (fresh.length === 0) {
        pageStop = page.length === 0 || (page.length === 1 && page[0].id === oldest.id)
          ? 'history_end'
          : 'truncated';
        break;
      }
      const freshOldestTime = fresh.reduce((min, m) => {
        const t = parseInt(m.createdTime, 10);
        return t < min ? t : min;
      }, Infinity);
      if (freshOldestTime >= oldestTime) {
        // getMessagesInRange discards the non-advancing messages; the typed
        // read keeps what it received before stopping.
        if (opts.keepNonAdvancing) allRaw.push(...fresh);
        pageStop = 'truncated';
        break;
      }

      for (const m of fresh) seenIds.add(m.id);
      allRaw.push(...fresh);

      currentPage = page;
    }

    if (allRaw.some(m => parseInt(m.createdTime, 10) < sinceMs)) return { raw: allRaw, stop: 'reached_since' };
    if (pageStop) return { raw: allRaw, stop: pageStop };
    // The loop condition ended the walk: a short page is the end of history;
    // a full, advancing page at the iteration cap needed another request.
    return { raw: allRaw, stop: currentPage.length < pageSize ? 'history_end' : 'truncated' };
  }

  /**
   * Fetches every message created within [sinceMs, untilMs] (inclusive) and
   * reports how far back the walk reached. LINE, authentication, network and
   * abort failures resolve to `{ ok: false, error }`; invalid bounds reject
   * with a RangeError before any request.
   */
  async getMessagesBetween(
    chatMid: string,
    sinceMs: number,
    untilMs: number,
    options: MessageRangeOptions = {},
  ): Promise<LineReadResult> {
    if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs) || sinceMs < 0 || sinceMs > untilMs) {
      throw new RangeError('getMessagesBetween requires finite bounds with 0 <= sinceMs <= untilMs');
    }
    const { signal } = options;
    if (signal?.aborted) return abortedReadResult();

    // Register before starting the work: the work can reach the injected
    // fetch synchronously (token refresh) and abort there. addAbortListener
    // fires even if an earlier listener stops immediate propagation.
    let resolveAborted!: () => void;
    const aborted = new Promise<null>(resolve => { resolveAborted = () => resolve(null); });
    const listener = signal ? addAbortListener(signal, () => resolveAborted()) : undefined;
    try {
      if (signal?.aborted) return abortedReadResult();

      // Per-read refresh outcome; never stored on the instance (design D3).
      let refreshFailedStatus: number | null = null;
      const read: ReadRequest = { signal };
      const work = (async (): Promise<MessageRange> => {
        ({ refreshFailedStatus } = await this.authenticateForRead());
        signal?.throwIfAborted();
        const { raw, stop } = await this.walkHistory(chatMid, sinceMs, this.rangePageSize, {
          read,
          keepNonAdvancing: true,
        });
        const inRange = raw.filter(m => {
          const t = parseInt(m.createdTime, 10);
          return t >= sinceMs && t <= untilMs;
        });
        signal?.throwIfAborted();
        await this.resolveContactNames(inRange.map(m => m.from), read);
        let oldestReachedMs: number | null = null;
        for (const m of raw) {
          const t = parseInt(m.createdTime, 10);
          if (Number.isFinite(t) && (oldestReachedMs === null || t < oldestReachedMs)) oldestReachedMs = t;
        }
        return {
          messages: this.mapRawMessages(inRange),
          coverage: stop === 'reached_since' ? 'complete' : stop,
          oldestReachedMs,
        };
      })();

      // The losing work finishes or fails silently: its rejection is handled
      // here and its checkpoints stop it from issuing further requests.
      const outcome = await Promise.race([
        work.then(value => ({ value }), (error: unknown) => ({ error })),
        aborted,
      ]);
      // Cancellation has precedence over whatever the work produced.
      if (signal?.aborted || outcome === null) return abortedReadResult();
      if ('error' in outcome) {
        const refreshFailedTransiently = refreshFailedStatus !== null && isTransientStatus(refreshFailedStatus);
        return { ok: false, error: classifyLineReadError(outcome.error, { refreshFailedTransiently }) };
      }
      return { ok: true, value: outcome.value };
    } finally {
      listener?.[Symbol.dispose]();
    }
  }

  async getImageBuffer(url: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const response = await this.fetchFn(url);
    if (!response.ok) throw new Error(`Image fetch failed: ${response.status} ${url}`);
    const buffer = Buffer.from(await response.arrayBuffer());
    const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? 'image/jpeg';
    return { buffer, mimeType };
  }
}
