import { AccountSession } from './account-session';
import { LineNotAuthenticatedError } from './errors';
import { LONG_POLL_LIMIT_MS, REQUEST_LIMIT_MS } from './limits';
import type { PendingLogin } from './login';
import type { LineTransport, Operation, RequestOptions } from './transport';
import { startTurn } from './turn';
import type { AuthData } from './types';

/** What joins a client to the sessions that other clients use too. Without it the client has a session of its own. */
export interface LineAccountLink {
  /** The session of the account that the client works for. The login given to the client is then ignored. */
  session?: AccountSession;
  /**
   * The session of the account that a QR login of this client turns out to be for. The last requests of the login wait
   * in its queue. The caller must then install the completed login there; the client does not.
   */
  sessionFor?: (mid: string) => AccountSession;
}

/** What one client sends: its requests go through the session of the account, or belong to a login that it runs. */
export class LineSession {
  private account: AccountSession;
  // The session that this client made itself, and may therefore drop. Null while it only has the one it was given.
  private own: AccountSession | null;
  // The login that this client received and that no session has yet.
  private received: AuthData | null = null;

  constructor(
    auth: AuthData | null | undefined,
    private readonly transport: LineTransport,
    private readonly pending: PendingLogin,
    private readonly onTokenRefreshed?: (snapshot: Readonly<AuthData>) => void | Promise<void>,
    private readonly link: LineAccountLink = {},
  ) {
    this.account = link.session ?? new AccountSession(auth ?? null, onTokenRefreshed);
    this.own = link.session ? null : this.account;
  }

  /** The login that the next request signs with. */
  get auth(): Readonly<AuthData> | null {
    return this.received ?? this.account.current;
  }

  isAuthenticated(): boolean {
    return this.auth !== null || this.pending.completion !== null;
  }

  /** Sends a request as a turn of the account's queue. */
  request<T>(path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    return this.received
      ? this.account.requestWith<T>(this.received, this.transport, path, args, opts)
      : this.account.request<T>(this.transport, path, args, opts);
  }

  /** Sends a request of a login whose account is not known yet: outside every queue and without a login. */
  requestBeforeLogin<T>(path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    const limitMs = opts.longPoll ? LONG_POLL_LIMIT_MS : REQUEST_LIMIT_MS;
    return startTurn(turn => this.transport.send<T>(turn, null, path, args, opts), { limitMs, signal: opts.signal }).answer;
  }

  /** A QR login starts: this client has no login until it ends. A session shared with others keeps its own. */
  startLogin(): void {
    this.own?.drop();
    this.own = new AccountSession(null, this.onTokenRefreshed);
    this.account = this.own;
    this.received = null;
  }

  /** LINE has named the account and issued its tokens. From here the login waits in the queue of that account. */
  receiveLogin(login: AuthData): void {
    this.account = this.link.sessionFor?.(login.mid) ?? this.account;
    this.received = login;
  }

  /** The login is complete. A session of the client's own takes it at once; others wait for AccountSession.install(). */
  completeLogin(login: AuthData): void {
    this.received = login;
    if (this.link.sessionFor) return;
    this.account.adopt(login);
    this.received = null;
  }

  async ensureAuthenticated(): Promise<Operation> {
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
    return { mayRenew: true, refreshFailedStatus: null };
  }

  /** The check before a typed read. Unlike ensureAuthenticated it never waits for a pending login. */
  requireLogin(): void {
    if (this.pending.completion) throw new LineNotAuthenticatedError('Login in progress');
    if (this.pending.error) {
      throw new LineNotAuthenticatedError('Login failed', { cause: this.pending.error });
    }
    if (!this.auth) throw new LineNotAuthenticatedError('Not authenticated');
  }
}
