import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type express from 'express';
import { createMcpHost, normalizeBasePath, type McpHost } from '@raidenyn/mcp-runtime';
import { SqliteMessageCache } from '@raidenyn/line-client-sqlite';
import {
  LineAuthProvider,
  publicEndpointConfig,
  FileCredentialStore,
  ImportService,
  resolveOAuthConfig,
  startSyncLoop,
  type LinePrincipal,
  type LineToolDeps,
} from '@raidenyn/line-mcp';
import { checkLineSession, type AuthData } from '@raidenyn/line-client';
import {
  TemplateStore,
  PresetStore,
  RegexExecutor,
  LedgerStore,
  LedgerRefresher,
  normalizeRefreshIntervalMs,
  createLineSourcePort,
  getHistoricalRate,
  LEDGER_INSTRUCTIONS,
  type BankToolDeps,
} from '@raidenyn/bank-mcp';
import { resolveDataLayout } from './data-layout';
import { bootstrapPersistence, type ActivePersistence } from './persistence-migration';
import { createServerRequestClientFactory } from './request-client';
import { buildRegistrations } from './registrations';

const SERVER_VERSION = '1.0.0';
/** The longest time that ledger_health waits for LINE. */
const LINE_AUTH_CHECK_MS = 10_000;

// The executable owns secret loading: importing @raidenyn/line-mcp never reads
// or creates data/secret. The signing key is loaded here and injected into
// LineAuthProvider.
function loadOrCreateSecret(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    const secret = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, secret, 'utf8');
    return secret;
  }
}

export interface ServerOptions {
  /** Explicit data root — the executable (cli.ts) resolves DATA_DIR/process.cwd(); this factory never does. */
  dataRoot: string;
  port?: number;
  basePath?: string;
  /** Overrides the auto-derived public base URL used in import upload links. */
  publicUrl?: string;
  /** OAuth redirect URI allowlist; defaults to `OAUTH_ALLOWED_REDIRECT_URIS`. */
  oauthAllowedRedirectUris?: string;
  /** Express proxy trust; defaults to `TRUST_PROXY`. */
  trustProxy?: string;
  lineApiBaseUrl?: string;
  /** Per-regex-operation timeout in ms (clamped to 10–1000). Defaults to 100. */
  regexTimeoutMs?: number;
  /** How often the ledger refreshes itself, in ms (held between one minute and one day). Defaults to one hour. */
  bankRefreshIntervalMs?: number;
  /** `false` refuses every new write for accounts without LINE (the rollback guard). Defaults to `true`. */
  bankReconciliationWrites?: boolean;
  /**
   * e2e-test-only bearer bypass. Never set in production; cli.ts is the only
   * caller that reads the TEST_TOKEN / LINE_AUTH_DATA environment variables
   * that populate this, keeping this factory itself free of that env read.
   */
  testAuth?: ReadonlyArray<{ token: string; authData: AuthData }>;
}

export interface StartResult {
  /** The bound port (useful when `port: 0` was requested). */
  port: number;
  /** The committed persistence generation this boot is running against. */
  active: ActivePersistence;
}

export interface ComposedServer {
  start(): Promise<StartResult>;
  stop(): Promise<void>;
}

/**
 * Builds the fully composed LINE + bank transaction MCP server: one
 * `LineAuthProvider`, one owner-scoped message cache, one shared (trusted-
 * tenant) template store, one import service, one request-client
 * factory, one sync loop — all wired through `createMcpHost` from
 * `@raidenyn/mcp-runtime`, which hands every registration a genuinely fresh
 * `McpServer` + `RequestContext` per request. Constructing this object has NO
 * side effects; nothing is created, opened, migrated, or listened on until
 * `.start()` is called.
 */
export function createServer(options: ServerOptions): ComposedServer {
  const dataRoot = options.dataRoot;
  const basePath = normalizeBasePath(options.basePath ?? process.env.BASE_PATH);
  const port = options.port ?? parseInt(process.env.PORT ?? '3000', 10);

  let cache: SqliteMessageCache | undefined;
  // The owner-scoped ledger store: its own better-sqlite3 connection on
  // bank.db (separate from the line cache), closed by stop().
  let ledgerStore: LedgerStore | undefined;
  let refresher: LedgerRefresher | undefined;
  // RegexExecutor owns a small worker pool; retained here so stop() can close
  // it before resolving, releasing the worker threads cleanly across repeated
  // start/stop cycles (e.g. tests).
  let regexExecutor: RegexExecutor | undefined;
  // SyncLoopHandle.stop() awaits the in-flight run before resolving, so the
  // line cache is never closed underneath a still-running sync.
  let syncHandle: ReturnType<typeof startSyncLoop> | undefined;
  let httpServer: ReturnType<express.Express['listen']> | undefined;

  return {
    async start(): Promise<StartResult> {
      // Validate every OAuth-facing variable before ANY side effect (no
      // migration, database, secret or worker): a bad value leaves the data
      // root untouched.
      const oauth = resolveOAuthConfig({
        publicUrl: options.publicUrl ?? process.env.PUBLIC_URL,
        allowedRedirectUris: options.oauthAllowedRedirectUris ?? process.env.OAUTH_ALLOWED_REDIRECT_URIS,
        trustProxy: options.trustProxy ?? process.env.TRUST_PROXY,
        port,
      });

      // The composed server performs legacy migration before opening either
      // store — bootstrapPersistence() must run BEFORE SqliteMessageCache or
      // LedgerStore ever touch a database file.
      const active = bootstrapPersistence({ dataRoot });
      const layout = resolveDataLayout(dataRoot);

      // Two separate DB files (Task 2) — line messages and bank data no longer
      // share a single SQLite file the way the pre-migration schema did. The
      // bank template store (Task 10) is shared across every principal on this
      // data root — the explicit trusted-tenant model, unlike the owner-scoped
      // line-message cache.
      const messageCache = new SqliteMessageCache({ dbPath: active.lineDbPath });
      cache = messageCache;
      // The ledger applies its ordered schema steps on open. Assign it at once
      // so a later failure in start() still gets it closed by stop().
      const ledger = new LedgerStore(active.bankDbPath, { reconciliationWrites: options.bankReconciliationWrites });
      ledgerStore = ledger;
      const templates = new TemplateStore(layout.templatesDir);
      // Built-in bank presets ship inside @raidenyn/bank-mcp and resolve
      // relative to that package, not the data root — constructing this
      // performs no filesystem I/O (assets are read lazily on first use).
      const presets = new PresetStore();

      // Bounded regex worker pool (issue #61) — every bank-domain regex call
      // site routes through this executor, keeping catastrophic backtracking
      // off the main thread and capped at `regexTimeoutMs` per operation.
      regexExecutor = new RegexExecutor({ timeoutMs: options.regexTimeoutMs });

      const secret = loadOrCreateSecret(layout.secretPath);
      const credentialStore = new FileCredentialStore(layout.authDir);
      // Endpoint config derives issuer/audience from the *requested* port. With
      // `port: 0` (ephemeral, tests-only), the OAuth discovery docs and token
      // claims embed `:0` while the server actually listens elsewhere — token
      // verification stays self-consistent (same codec config both sides), but
      // any client dereferencing the advertised metadata URL will fail. Tests
      // using `port: 0` do not rely on externally dereferencable metadata.
      const authProvider = new LineAuthProvider({
        secret,
        endpoints: publicEndpointConfig(port, basePath, undefined, oauth.publicOrigin),
        credentialStore,
        authStoreDir: layout.authDir,
        redirectPolicy: oauth.redirectPolicy,
        lineApiBaseUrl: options.lineApiBaseUrl,
      });
      for (const { token, authData } of options.testAuth ?? []) {
        authProvider.seedTestToken(token, authData);
      }

      // The SAME request-client factory backs the messenger tools, the bank
      // tools' message reader, and the sync loop below — one seam, one
      // credential-resolution/cache-wrapping behavior.
      const createRequestClient = createServerRequestClientFactory({
        cache,
        resolveCredentials: (principal) => authProvider.resolveCredentials(principal),
        onAuthRefreshed: (fresh) => authProvider.recordRefreshedAuth(fresh),
        lineApiBaseUrl: options.lineApiBaseUrl,
      });

      const importService = new ImportService({
        basePath,
        cache,
        createRequestClient,
        // With PUBLIC_URL set the import URL is the same validated origin as
        // the OAuth issuer and never consults request headers.
        publicUrl: oauth.explicitPublicUrl ? oauth.publicOrigin : undefined,
      });

      const lineToolDeps: LineToolDeps = { createRequestClient, importService };
      // One per server: it owns the running fetches, so tool calls share them.
      refresher = new LedgerRefresher({
        store: ledger,
        openPort: (owner) => {
          const principal: LinePrincipal = { provider: 'line', subject: owner, mid: owner, scopes: [] };
          return createLineSourcePort({
            ownerMid: owner,
            cache: messageCache,
            openClient: async () =>
              (await authProvider.resolveCredentials(principal)) ? (await createRequestClient(principal)).api : null,
          });
        },
        templates,
        regex: regexExecutor,
        rates: getHistoricalRate,
      });
      const bankToolDeps: BankToolDeps<LinePrincipal> = {
        createMessageReader: async (principal) => (await createRequestClient(principal)).messages,
        // Not createRequestClient: its client renews the token and stores the new one.
        checkLineAuth: async (principal) => {
          const auth = await authProvider.resolveCredentials(principal);
          return auth
            ? checkLineSession(auth, { lineApiBaseUrl: options.lineApiBaseUrl, signal: AbortSignal.timeout(LINE_AUTH_CHECK_MS) })
            : 'session_expired';
        },
        refresher,
        templates,
        presets,
        regex: regexExecutor,
        ledger,
      };

      const host: McpHost = createMcpHost<LinePrincipal>({
        name: 'line-mcp',
        version: SERVER_VERSION,
        instructions: LEDGER_INSTRUCTIONS,
        basePath,
        authProvider,
        trustProxy: oauth.trustProxy,
        // The longest statement of reconcile_transactions, 500 entries of 200 escaped characters, is above 100 KB.
        jsonLimit: '1mb',
        registrations: buildRegistrations({ line: lineToolDeps, bank: bankToolDeps, guideDir: layout.guideDir }),
      });

      // Import-upload route: mounted independently of OAuth's routes, per the
      // import service's own contract (issue #75, Task 9).
      importService.mountRoutes(host.app);

      host.app.get(`${basePath}/healthz`, (_req, res) => {
        res.status(200).json({ status: 'ok', version: SERVER_VERSION });
      });

      host.app.get(`${basePath}/`, (_req, res) => {
        // index.html ships inside @raidenyn/line-mcp's own assets/ (issue #75,
        // Task 9). require.resolve() follows the package's "main" (dist/index.js)
        // in both ts-node and compiled dist modes, so this resolves correctly
        // either way.
        const packageEntry = require.resolve('@raidenyn/line-mcp');
        res.sendFile(path.join(packageEntry, '..', '..', 'assets', 'index.html'));
      });

      // Scoped to this generation's credentialStore/cache — never the
      // process-wide default when a caller (e.g. a test) has passed an
      // explicit dataRoot override.
      syncHandle = startSyncLoop({ credentialStore, cache, createRequestClient }, 24 * 60 * 60 * 1000);
      refresher.start(normalizeRefreshIntervalMs(options.bankRefreshIntervalMs));

      const publicBase = oauth.explicitPublicUrl
        ? `${oauth.publicOrigin}${basePath}`
        : `http://localhost:${port}${basePath}`;
      httpServer = await new Promise<ReturnType<express.Express['listen']>>((resolvePromise) => {
        const s = host.app.listen(port, '0.0.0.0', () => {
          process.stderr.write(`LINE MCP server listening on ${publicBase}/mcp\n`);
          process.stderr.write(`Add to Claude Code: claude mcp add --transport http --scope user line ${publicBase}/mcp\n`);
          resolvePromise(s);
        });
      });
      const address = httpServer.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;

      return { port: actualPort, active };
    },

    async stop(): Promise<void> {
      // Running fetches end first, so nothing writes to the stores later.
      await refresher?.close();
      // Stop the sync loop FIRST and await its in-flight run, so the cache is
      // never closed while a sync is still using it.
      await syncHandle?.stop();
      if (httpServer) {
        await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
      }
      // Close the regex worker pool after HTTP is down but before DB stores
      // close — no in-flight tool request can still be holding the executor.
      // A degraded executor reports its failure from close(); the stores must
      // still close so no DB handle outlives stop(), and the error is rethrown
      // after cleanup.
      let executorFailure: unknown;
      let executorFailed = false;
      try {
        await regexExecutor?.close();
      } catch (error) {
        executorFailure = error;
        executorFailed = true;
      }
      // Close every DB-backed store the composed server owns: the ledger and
      // the line-message cache. Each opens its own
      // better-sqlite3 connection, so without an explicit close() the handles
      // would outlive stop() and leak across repeated start/stop cycles (e.g.
      // tests). Each close runs even when another one fails; the first close
      // error is rethrown after all have run, and the executor failure keeps
      // precedence.
      let closeFailure: unknown;
      let closeFailed = false;
      const closeOrRecord = (close: (() => void) | undefined): void => {
        try {
          close?.();
        } catch (error) {
          if (!closeFailed) {
            closeFailure = error;
            closeFailed = true;
          }
        }
      };
      closeOrRecord(ledgerStore ? () => ledgerStore!.close() : undefined);
      closeOrRecord(cache ? () => cache!.close() : undefined);
      if (executorFailed) throw executorFailure;
      if (closeFailed) throw closeFailure;
    },
  };
}
