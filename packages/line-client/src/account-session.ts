import {
  LineHttpError,
  LineNotAuthenticatedError,
  SESSION_EXPIRED_MESSAGE,
  isRefreshDemand,
  isTransientStatus,
  refreshFailureStatus,
} from './errors';
import { REQUEST_LIMIT_MS } from './limits';
import type { LineTransport, RequestOptions } from './transport';
import { TurnQueue, type Turn } from './turn';
import type { AuthData } from './types';

const TOKEN_REFRESH_PATH = '/api/auth/tokenRefresh';
const TALK_SERVICE_PREFIX = '/api/talk/thrift/Talk/';
const MAX_REFRESH_LEAD_SECONDS = 86400;

// What a renewal brought: new tokens, or the HTTP status that stands for its failure.
type IssuedTokens = { accessToken: string; refreshToken?: string };
type RenewalAnswer = IssuedTokens | { failedStatus: number };

/** One request, and the client that sends it. */
interface AccountRequest {
  transport: LineTransport;
  path: string;
  args: unknown;
  opts: RequestOptions;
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

function isCloseToExpiry(accessToken: string): boolean {
  const { iat, exp } = jwtTimes(accessToken);
  return exp > 0 && exp - Date.now() / 1000 < refreshLead(iat, exp);
}

const isToken = (value: unknown): value is string => typeof value === 'string' && value !== '';

function refreshFailed(failedStatus: number): { failedStatus: number } {
  process.stderr.write(`[LINE] Token refresh failed: status ${failedStatus}\n`);
  return { failedStatus };
}

// One token refresh. LINE requires the current access token and a signature
// on it, also when that token has expired.
async function askForTokens(turn: Turn, transport: LineTransport, login: AuthData): Promise<RenewalAnswer> {
  let data: { accessToken?: unknown; refreshToken?: unknown } | null;
  try {
    data = await transport.send(turn, login, TOKEN_REFRESH_PATH, { refreshToken: login.refreshToken });
  } catch (err) {
    const failedStatus = refreshFailureStatus(err);
    if (failedStatus !== null) return refreshFailed(failedStatus);
    process.stderr.write('[LINE] Token refresh failed: no answer\n');
    throw err;
  }
  const accessToken = data?.accessToken;
  const refreshToken = data?.refreshToken ?? undefined;
  if (!isToken(accessToken) || (refreshToken !== undefined && !isToken(refreshToken))) return refreshFailed(502);
  return { accessToken, refreshToken };
}

function throwIfNotRenewed(failedStatus: number | null, demand: unknown): void {
  if (failedStatus === null) return;
  if (isTransientStatus(failedStatus)) throw new LineHttpError(failedStatus, TOKEN_REFRESH_PATH);
  throw new LineNotAuthenticatedError(SESSION_EXPIRED_MESSAGE, { cause: demand });
}

/**
 * The one session of a LINE account: its only current login, and the queue of its requests. A turn of the queue is one
 * request with its signing, and with the renewal that it needs. Code inside a turn must not wait for another turn.
 */
export class AccountSession {
  private readonly queue = new TurnQueue();
  private login: AuthData | null;
  private dropped = false;

  /** `saveRenewed` stores a renewed login. When it fails, the session goes on with the new tokens. */
  constructor(
    login: Readonly<AuthData> | null = null,
    private readonly saveRenewed?: (login: Readonly<AuthData>) => void | Promise<void>,
  ) {
    // A copy: a renewal must not change the caller's object.
    this.login = login ? { ...login } : null;
  }

  /** The login in use. A renewal or a new login replaces it. */
  get current(): Readonly<AuthData> | null {
    return this.login;
  }

  /** Takes a stored login, unless the session has one already. */
  adopt(stored: Readonly<AuthData>): void {
    this.login ??= { ...stored };
  }

  /** Forgets the login without a turn. A request that waits for a renewal is not repeated. */
  drop(): void {
    this.login = null;
    this.dropped = true;
  }

  /** Waits for its turn, then sends the request with the login in use at that moment, and renews that login when needed. */
  request<T>(transport: LineTransport, path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    return this.queue.run(async turn => {
      await this.renewIfDue(turn, this.loginInUse(), transport, opts);
      // Read again: the renewal replaced it, or a new login of the client dropped it.
      const login = this.loginInUse();
      try {
        return await transport.send<T>(turn, login, path, args, opts);
      } catch (err) {
        if (login.wrappedNonce === '' || !path.startsWith(TALK_SERVICE_PREFIX) || !isRefreshDemand(err)) throw err;
        return await this.answerDemand<T>(turn, login, err, { transport, path, args, opts });
      }
    }, { limitMs: REQUEST_LIMIT_MS, signal: opts.signal ?? opts.operation?.signal });
  }

  /** The same with the login given here, which is not installed yet: it is never renewed, and no other request sees it. */
  requestWith<T>(login: AuthData, transport: LineTransport, path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    return this.queue.run(
      turn => transport.send<T>(turn, login, path, args, opts),
      { limitMs: REQUEST_LIMIT_MS, signal: opts.signal ?? opts.operation?.signal },
    );
  }

  /** Waits for its turn, saves a new login and then puts it in use. When saving fails, the old one stays. */
  install(login: Readonly<AuthData>, save: () => Promise<void>): Promise<void> {
    return this.queue.run(turn => turn.write(async () => {
      await save();
      this.login = { ...login };
    }), { limitMs: REQUEST_LIMIT_MS });
  }

  private loginInUse(): AuthData {
    if (!this.login) throw new LineNotAuthenticatedError('Not authenticated');
    return this.login;
  }

  // The first turn of an operation renews a token that is close to expiry. Best-effort: a refusal is
  // noted in the operation, and the request is sent with the old token.
  private async renewIfDue(turn: Turn, login: AuthData, transport: LineTransport, { operation }: RequestOptions): Promise<void> {
    if (!operation?.mayRenew) return;
    operation.mayRenew = false;
    if (isCloseToExpiry(login.accessToken)) {
      operation.refreshFailedStatus = await this.renew(turn, login, transport);
    }
  }

  // LINE demanded a renewal: renew, then repeat the request once.
  private async answerDemand<T>(turn: Turn, login: AuthData, demand: unknown, request: AccountRequest): Promise<T> {
    const { transport, path, args, opts } = request;
    // These report the demand itself, whatever became of the renewal.
    const gaveUp = (): boolean => opts.once === true || this.dropped;
    if (opts.once) turn.failure = { reason: demand };
    const failedStatus = await this.renew(turn, login, transport).catch((err: unknown) => {
      throw gaveUp() ? demand : err;
    });
    if (gaveUp()) throw demand;
    throwIfNotRenewed(failedStatus, demand);
    return transport.send<T>(turn, this.login, path, args, opts);
  }

  // Renews the login in use. Returns null, or the status that stands for the failure.
  private renew(turn: Turn, login: AuthData, transport: LineTransport): Promise<number | null> {
    return turn.renewal(async () => {
      const answer = await askForTokens(turn, transport, login);
      if ('failedStatus' in answer) return answer.failedStatus;
      await turn.write(async () => {
        const { accessToken, refreshToken = login.refreshToken } = answer;
        const renewed = { ...login, accessToken, refreshToken };
        if (!this.dropped) this.login = renewed;
        const hours = Math.floor((jwtTimes(accessToken).exp - Date.now() / 1000) / 3600);
        process.stderr.write(`[LINE] Token refreshed${hours > 0 ? `, valid for ${hours} h` : ''}\n`);
        await this.saveRenewed?.({ ...renewed });
      });
      return null;
    });
  }
}
