// Shared, offline test-only fixtures for the composition/isolation/trusted-
// tenant test suites in this package. Never imported by production code
// (server.ts/cli.ts/registrations.ts never reference this file) — it exists
// purely so composition.test.ts and trusted-tenant.test.ts can drive the REAL
// production registration wiring (`buildRegistrations`, the real
// `SqliteMessageCache`, the real `CategoryStore`/`TemplateStore`, the real
// `withMessageCache` binding) without ever making a live LINE network call.
// Only the raw LINE HTTP surface (`LineApiClient`) is faked; everything else
// downstream of it (caching, isolation-by-mid, sharing, tool/resource
// registration, the MCP protocol itself) is exercised for real.
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { withMessageCache, type LineReadClient, type MessageCache } from '@raidenyn/line-client';
import { SqliteMessageCache } from '@raidenyn/line-client-sqlite';
import { ImportService, type LineToolDeps, type LinePrincipal } from '@raidenyn/line-mcp';
import { CategoryStore, TemplateStore, PresetStore, RegexExecutor, LedgerStore, LedgerRefresher, createLineSourcePort, type BankToolDeps } from '@raidenyn/bank-mcp';
import type { RequestLineClient } from './request-client';
import { buildRegistrations, type ComposedDeps } from './registrations';

export function mkdtemp(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** A LineReadClient stub that never touches the network — every LINE call site
 * used by the composed tools returns an empty/no-op result, so the ONLY data
 * a test observes comes from whatever was pre-seeded directly into the real
 * SqliteMessageCache. */
export function fakeLineApi(): LineReadClient {
  return {
    isAuthenticated: () => true,
    getCompletedAuth: () => null,
    getProfileDisplayName: () => Promise.resolve('Test User'),
    waitForPin: () => Promise.resolve(null),
    waitForCompletion: () => Promise.resolve(),
    login: () => Promise.resolve({ qrUrl: 'https://example.test/qr' }),
    listChats: () => Promise.resolve([]),
    getMessages: () => Promise.resolve([]),
    getMessagesInRange: () => Promise.resolve([]),
    getMessagesBetween: () => Promise.resolve({
      ok: true,
      value: { messages: [], coverage: 'complete', oldestReachedMs: null },
    }),
    getImageBuffer: () => Promise.reject(
      new Error('fakeLineApi: getImageBuffer is not exercised by this test fixture'),
    ),
  };
}

/**
 * A `createRequestClient` factory backed by a REAL cache: `api` is the network
 * stub above (uncached, per Step 2's contract); `messages` is the SAME
 * `withMessageCache` binding production uses, keyed by `principal.mid` — so
 * isolation between two principals is enforced by the real cache, exactly as
 * in production.
 */
export function fakeCreateRequestClient(cache: MessageCache) {
  return (principal: LinePrincipal): Promise<RequestLineClient> => {
    const api = fakeLineApi();
    return Promise.resolve({ api, messages: withMessageCache(api, cache, principal.mid) });
  };
}

export interface ComposedFixture {
  dataRoot: string;
  cache: SqliteMessageCache;
  categories: CategoryStore;
  ledger: LedgerStore;
  templates: TemplateStore;
  deps: ComposedDeps;
  cleanup(): Promise<void>;
}

/**
 * Builds the exact same `ComposedDeps` shape `createServer` assembles in
 * production (real cache, real shared category/template stores, real
 * `ImportService`), swapping in `fakeCreateRequestClient` as the ONLY
 * test-double seam. `buildRegistrations(fixture.deps)` then yields the real
 * production registration closures.
 */
export function buildComposedFixture(guideDir: string): ComposedFixture {
  const dataRoot = mkdtemp('server-composition-');
  const cacheInstance = new SqliteMessageCache({ dbPath: path.join(dataRoot, 'line', 'messages.db') });
  const categories = new CategoryStore(path.join(dataRoot, 'bank', 'bank.db'));
  const ledger = new LedgerStore(path.join(dataRoot, 'bank', 'bank.db'));
  const templates = new TemplateStore(path.join(dataRoot, 'templates'));
  const presets = new PresetStore();
  const regex = new RegexExecutor();

  const createRequestClient = fakeCreateRequestClient(cacheInstance);
  const importService = new ImportService({ basePath: '', cache: cacheInstance, createRequestClient });

  const line: LineToolDeps = { createRequestClient, importService };
  const bank: BankToolDeps<LinePrincipal> = {
    createMessageReader: async (principal) => (await createRequestClient(principal)).messages,
    refresher: new LedgerRefresher({
      store: ledger,
      openPort: (owner) => createLineSourcePort({
        ownerMid: owner,
        cache: cacheInstance,
        openClient: () => Promise.resolve(fakeLineApi()),
      }),
      templates,
      regex,
      rates: () => Promise.resolve(null),
    }),
    templates,
    categories,
    presets,
    regex,
    ledger,
  };

  return {
    dataRoot,
    cache: cacheInstance,
    categories,
    ledger,
    templates,
    deps: { line, bank, guideDir },
    async cleanup(): Promise<void> {
      await regex.close();
      cacheInstance.close();
      ledger.close();
      categories.close();
      fs.rmSync(dataRoot, { recursive: true, force: true });
    },
  };
}

export { buildRegistrations };
