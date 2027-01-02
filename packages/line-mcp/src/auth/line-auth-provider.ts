import { type Express, type Request as ExpressRequest } from 'express';
import { AccountSession, type AuthData } from '@raidenyn/line-client';
import {
  type AuthProvider,
  type Principal,
  createTokenCodec,
  type TokenCodec,
} from '@raidenyn/mcp-runtime';
import {
  type CredentialStore,
  maskMid,
  persistAuthData,
} from './credential-store';
import {
  mountOAuthRoutes,
  makeWwwAuthenticate,
  type IssuedTokenPair,
} from './oauth-router';
import { createRedirectPolicy, type RedirectPolicy } from './redirect-policy';
import { resolvePublicOrigin } from '../public-url';

// ─── Injected canonical endpoint configuration ──────────────────────────────
//
// Every externally-visible URL — the AS/PR metadata, the token claims'
// issuer/audience, the challenge metadata URL, redirect-scope decisions, and
// the import public base — derives from this ONE object. Nothing in the auth
// layer computes `http://localhost:PORT...` on its own.
export interface PublicEndpointConfig {
  issuer: URL;
  resource: URL;
  basePath: string;
  requiredScopes: readonly string[];
}

// Build the canonical endpoint configuration from a port + normalized base
// path. Without `publicUrl` the historical `http://localhost:PORT<base>` form
// is kept (issuer), with `<issuer>/mcp` as the protected resource. With a
// validated public origin, every advertised URL derives from it instead.
export function publicEndpointConfig(
  port: number,
  basePath: string,
  requiredScopes: readonly string[] = ['line'],
  publicUrl?: string,
): PublicEndpointConfig {
  const origin = publicUrl?.trim()
    // `resolveOAuthConfig` already warned about a non-loopback http origin;
    // this second pass is idempotent and must not warn again.
    ? resolvePublicOrigin(publicUrl, port, () => {})
    : `http://localhost:${port}`;
  return {
    issuer: new URL(`${origin}${basePath}`),
    resource: new URL(`${origin}${basePath}/mcp`),
    basePath,
    requiredScopes,
  };
}

// ─── MID-only principal ─────────────────────────────────────────────────────

export interface LinePrincipal extends Principal {
  readonly provider: 'line';
  readonly mid: string;
}

export interface LineAuthProviderOptions {
  /** HMAC signing secret. Injected by the executable; never read from disk here. */
  secret: string;
  endpoints: PublicEndpointConfig;
  credentialStore: CredentialStore;
  /**
   * Directory the account selector / login persistence read and write auth
   * records in. Same directory the `credentialStore` closes over — passed
   * explicitly so the router's synchronous selector enumeration stays cheap.
   */
  authStoreDir: string;
  lineApiBaseUrl?: string;
  /**
   * Which client redirect URIs `/authorize` and `/register` accept. Defaults
   * to loopback-only (the pre-existing behavior).
   */
  redirectPolicy?: RedirectPolicy;
  /** Injectable clock (ms since epoch); defaults to `Date.now`. */
  now?: () => number;
  /** Access-token lifetime in seconds. Default 24h. */
  accessTtlSeconds?: number;
  /** Refresh-token lifetime in seconds. Default 90 days. */
  refreshTtlSeconds?: number;
}

const DEFAULT_ACCESS_TTL_SECONDS = 86_400; // 24h
const DEFAULT_REFRESH_TTL_SECONDS = 90 * 86_400; // 90 days

function bearerToken(request: ExpressRequest): string {
  const header = request.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}

/**
 * The concrete LINE authentication scheme: a real implementation of
 * mcp-runtime's `AuthProvider<LinePrincipal>`.
 *
 * Breaking cutover: tokens are finite-lived, MID-only, typed claims produced by
 * mcp-runtime's schema-checked codec. Neither access nor refresh tokens embed
 * any LINE credential (access/refresh token, certificate, nonce, KDF values).
 * The two historical embedded-auth payloads (`{ authData, expiresAt }` and
 * `{ authData }`) have no `version`/`kind` field and are rejected by the codec's
 * total schema check — never migrated — so every previously issued token
 * requires a one-time reauthorization.
 */
export class LineAuthProvider implements AuthProvider<LinePrincipal> {
  private readonly codec: TokenCodec;
  private readonly base: string;
  private readonly audience: string;
  private readonly scopes: readonly string[];
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;
  // e2e-only bearer bypass; never populated in production.
  private readonly testOverrides = new Map<string, AuthData>();
  // The one session of each LINE account, owned by THIS provider instance —
  // never a module-level map: two providers with different data roots in one
  // process must not see each other's logins.
  private readonly sessions = new Map<string, AccountSession>();

  constructor(private readonly options: LineAuthProviderOptions) {
    const { endpoints } = options;
    // Canonical issuer/audience strings, derived once from the injected config.
    // `new URL('http://localhost:3000').href` yields a trailing slash; strip it
    // so the emitted issuer matches the historical `http://localhost:PORT` form.
    this.base = endpoints.issuer.href.replace(/\/$/, '');
    this.audience = endpoints.resource.href.replace(/\/$/, '');
    this.scopes = [...endpoints.requiredScopes];
    this.accessTtlSeconds = options.accessTtlSeconds ?? DEFAULT_ACCESS_TTL_SECONDS;
    this.refreshTtlSeconds = options.refreshTtlSeconds ?? DEFAULT_REFRESH_TTL_SECONDS;
    this.codec = createTokenCodec({
      secret: options.secret,
      issuer: this.base,
      audience: this.audience,
      now: options.now,
    });
  }

  mountRoutes(app: Express): void {
    mountOAuthRoutes(app, {
      base: this.base,
      origin: this.options.endpoints.issuer.origin,
      basePath: this.options.endpoints.basePath,
      requiredScopes: this.scopes,
      redirectPolicy: this.options.redirectPolicy ?? createRedirectPolicy(undefined),
      authStoreDir: this.options.authStoreDir,
      credentialStore: this.options.credentialStore,
      lineApiBaseUrl: this.options.lineApiBaseUrl,
      issueTokens: (authData) => this.issueTokens(authData),
      issueFromRefresh: (token) => this.issueFromRefresh(token),
      sessionFor: (mid) => this.sessionFor(mid),
    });
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- implements AuthProvider's Promise contract; token verification is synchronous
  async authenticate(request: ExpressRequest): Promise<LinePrincipal | null> {
    const token = bearerToken(request);
    if (!token) return null;

    // e2e bypass: a seeded token maps straight to its AuthData. The session
    // takes it only when it has no login yet, so a renewed one is never undone.
    const override = this.testOverrides.get(token);
    if (override) {
      this.sessionFor(override.mid).adopt(override);
      return this.makePrincipal(override.mid, this.scopes);
    }

    const claims = this.codec.verifyAccessToken(token, { requiredScopes: this.scopes });
    if (!claims) return null;
    return this.makePrincipal(claims.subject, claims.scopes);
  }

  challenge(_request: ExpressRequest): string {
    return makeWwwAuthenticate(this.options.endpoints.issuer.origin, this.options.endpoints.basePath);
  }

  /** The session of the principal's account, or null when the account must reauthorize. */
  async resolveSession(principal: LinePrincipal): Promise<AccountSession | null> {
    if (principal.subject !== principal.mid) return null;
    return this.loadSession(principal.mid);
  }

  /** The login that the principal's account uses now, or null when the account must reauthorize. */
  async resolveCredentials(principal: LinePrincipal): Promise<Readonly<AuthData> | null> {
    return (await this.resolveSession(principal))?.current ?? null;
  }

  /** e2e-only: register a bearer token that bypasses the codec. */
  seedTestToken(token: string, authData: AuthData): void {
    this.testOverrides.set(token, authData);
  }

  /** The one session of an account. It has no login until one is loaded or installed. */
  private sessionFor(mid: string): AccountSession {
    let session = this.sessions.get(mid);
    if (!session) {
      session = new AccountSession(null, login => this.saveRenewed(login));
      this.sessions.set(mid, session);
    }
    return session;
  }

  // A renewed login that cannot be written is still served from memory until
  // the restart, so the failure is logged, without credentials, and not thrown.
  private saveRenewed(login: Readonly<AuthData>): void {
    try {
      persistAuthData(login, undefined, this.options.authStoreDir);
    } catch {
      process.stderr.write(
        `[OAuth] Refreshed LINE auth for ${maskMid(login.mid)} but could not persist it\n`,
      );
    }
  }

  // Loads the stored login when the session has none. One that was installed
  // during the load wins over what the disk returned.
  private async loadSession(mid: string): Promise<AccountSession | null> {
    const session = this.sessionFor(mid);
    if (!session.current) {
      const stored = await this.options.credentialStore.load(mid);
      if (stored) session.adopt(stored);
    }
    return session.current ? session : null;
  }

  // ─── Token issuance (used by the OAuth router) ──────────────────────────

  private issueTokens(authData: Readonly<AuthData>): IssuedTokenPair {
    const mid = authData.mid;
    return {
      access_token: this.codec.issueAccessToken({ subject: mid, scopes: this.scopes, ttlSeconds: this.accessTtlSeconds }),
      refresh_token: this.codec.issueRefreshToken({ subject: mid, scopes: this.scopes, ttlSeconds: this.refreshTtlSeconds }),
    };
  }

  private async issueFromRefresh(refreshToken: string): Promise<IssuedTokenPair | null> {
    const claims = this.codec.verifyRefreshToken(refreshToken, { requiredScopes: this.scopes });
    if (!claims) return null; // legacy or malformed refresh token → reauthorize
    // Reload credentials by MID: memory first, then the store. No record → the
    // account must reauthorize (the refresh token alone carries no credential).
    const session = await this.loadSession(claims.subject);
    return session?.current ? this.issueTokens(session.current) : null;
  }

  private makePrincipal(mid: string, scopes: readonly string[]): LinePrincipal {
    // The one identity invariant: a LINE principal's subject IS its MID.
    return { provider: 'line', subject: mid, mid, scopes: [...scopes] };
  }
}
