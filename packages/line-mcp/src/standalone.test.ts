import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFileSync, spawn } from 'child_process';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTokenCodec, type RequestContext } from '@raidenyn/mcp-runtime';
import { registerLineTools, type LineToolDeps } from './tools';
import { registerLineResources } from './resources';
import { ImportService } from './import-service';
import type { LinePrincipal } from './auth/line-auth-provider';
import { createStandaloneServer } from './standalone';

function fakeDeps(): LineToolDeps {
  const cache = {
    upsertMessages: vi.fn(),
    getMessages: vi.fn(() => []),
    latestTimestamp: vi.fn(() => null),
    getDistinctChatMids: vi.fn(() => []),
  };
  return {
    createRequestClient: vi.fn(),
    importService: new ImportService({ basePath: '', cache, createRequestClient: vi.fn() }),
  };
}

function fakeContext(): RequestContext<LinePrincipal> {
  return {
    principal: { provider: 'line', subject: 'u1', mid: 'u1', scopes: [] },
    // Only property access is exercised by the tools under test here.
    request: {} as RequestContext<LinePrincipal>['request'],
  };
}

function registeredToolNames(server: McpServer): string[] {
  return Object.keys((server as unknown as { _registeredTools: Record<string, unknown> })._registeredTools).sort();
}

function registeredResourceUris(server: McpServer): string[] {
  return Object.keys((server as unknown as { _registeredResources: Record<string, unknown> })._registeredResources).sort();
}

describe('registerLineTools — standalone registration', () => {
  it('registers exactly the five messenger tools', () => {
    const server = new McpServer({ name: 'test', version: '0.0.0' });
    registerLineTools(server, fakeContext(), fakeDeps());
    expect(registeredToolNames(server)).toEqual(
      ['complete_import', 'get_image', 'get_messages', 'initiate_import', 'list_chats'].sort(),
    );
  });
});

describe('registerLineResources — standalone registration', () => {
  it('registers exactly six resources (overview + five tool guides) by default', () => {
    const server = new McpServer({ name: 'test', version: '0.0.0' });
    registerLineResources(server);
    expect(registeredResourceUris(server)).toHaveLength(6);
    expect(registeredResourceUris(server)).toContain('line://guide');
  });

  it('omits the overview URI when includeOverview is false, leaving exactly five resources', () => {
    const server = new McpServer({ name: 'test', version: '0.0.0' });
    registerLineResources(server, { includeOverview: false });
    const uris = registeredResourceUris(server);
    expect(uris).toHaveLength(5);
    expect(uris).not.toContain('line://guide');
  });
});

const PACKAGE_ROOT = path.resolve(__dirname, '..');
const DIST_INDEX = path.join(PACKAGE_ROOT, 'dist', 'index.js');
const DIST_CLI = path.join(PACKAGE_ROOT, 'dist', 'cli.js');

describe('@raidenyn/line-mcp package import — no side effects', () => {
  it('requiring the compiled package root creates no files, opens no listeners, and exits promptly', () => {
    if (!fs.existsSync(DIST_INDEX)) {
      throw new Error(`${DIST_INDEX} does not exist — run \`pnpm run build\` before this test`);
    }
    const tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-import-check-'));
    try {
      const before = fs.readdirSync(tmpCwd);
      // A bare `require` of the package root. If importing it opened a
      // listener, started a timer, or touched the filesystem, this process
      // would either hang (caught by the timeout below) or leave files behind.
      execFileSync(process.execPath, ['-e', `require(${JSON.stringify(DIST_INDEX)});`], {
        cwd: tmpCwd,
        timeout: 5_000,
        env: { ...process.env, DATA_DIR: undefined },
      });
      const after = fs.readdirSync(tmpCwd);
      expect(after).toEqual(before);
    } finally {
      fs.rmSync(tmpCwd, { recursive: true, force: true });
    }
  });
});

describe('compiled CLI — start and stop', () => {
  let child: ReturnType<typeof spawn> | undefined;
  let tmpDataDir: string | undefined;

  afterEach(() => {
    if (child && !child.killed) {
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ }
    }
    if (tmpDataDir) fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  it('starts listening on an ephemeral port and shuts down cleanly on SIGTERM', async () => {
    if (!fs.existsSync(DIST_CLI)) {
      throw new Error(`${DIST_CLI} does not exist — run \`pnpm run build\` before this test`);
    }
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-cli-'));

    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CLI did not report listening in time')), 10_000);
      child = spawn(process.execPath, [DIST_CLI], {
        cwd: PACKAGE_ROOT,
        env: { ...process.env, DATA_DIR: tmpDataDir, PORT: '0' },
        stdio: ['ignore', 'ignore', 'pipe'],
        detached: true,
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        if (/listening on port/.test(chunk.toString())) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code !== 0 && code !== null) reject(new Error(`CLI exited early with code ${code}`));
      });
    });

    await ready;

    const exited = new Promise<number | null>((resolve) => {
      child!.on('exit', (code) => resolve(code));
    });
    process.kill(-child!.pid!, 'SIGTERM');
    const code = await exited;
    expect(code === 0 || code === null).toBe(true);
  }, 20_000);
});

describe('createStandaloneServer — in-process start/stop', () => {
  it('starts on an ephemeral port and stops cleanly, deriving data paths from the explicit dataRoot rather than process.cwd()', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-standalone-'));
    // A decoy cwd: if the factory ever fell back to process.cwd() for
    // persistent data, its files would land here instead of under dataRoot.
    const decoyCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-decoy-cwd-'));
    const originalCwd = process.cwd();
    process.chdir(decoyCwd);
    try {
      const server = createStandaloneServer({ dataRoot: tmpDataDir, port: 0 });
      const { port } = await server.start();
      expect(port).toBeGreaterThan(0);

      // /healthz answers { status: 'ok', version } — the same liveness contract
      // the composed server exposes, and what the Docker HEALTHCHECK probes.
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: 'ok', version: '1.0.0' });

      await server.stop();

      expect(fs.existsSync(path.join(tmpDataDir, 'secret'))).toBe(true);
      expect(fs.existsSync(path.join(decoyCwd, 'secret'))).toBe(false);
      expect(fs.existsSync(path.join(decoyCwd, 'data'))).toBe(false);
    } finally {
      process.chdir(originalCwd);
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
      fs.rmSync(decoyCwd, { recursive: true, force: true });
    }
  });

  it('sends no instructions and names no skill, since it has no ledger', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-instructions-'));
    const server = createStandaloneServer({ dataRoot: tmpDataDir, port: 0 });
    const client = new Client({ name: 'standalone-test', version: '0.0.0' });
    try {
      const { port } = await server.start();
      const token = createTokenCodec({
        secret: fs.readFileSync(path.join(tmpDataDir, 'secret'), 'utf8').trim(),
        issuer: 'http://localhost:0', audience: 'http://localhost:0/mcp',
      }).issueAccessToken({ subject: 'u1', scopes: ['line'], ttlSeconds: 60 });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }));
      expect(client.getInstructions()).toBeUndefined();
      expect(JSON.stringify([await client.listTools(), await client.listResources()])).not.toContain('line://skills');
    } finally {
      await client.close();
      await server.stop();
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  });

  it('refuses to start against a legacy-only database (no persistence-current.json pointer)', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-legacy-'));
    try {
      fs.mkdirSync(path.join(tmpDataDir, 'cache'), { recursive: true });
      fs.writeFileSync(path.join(tmpDataDir, 'cache', 'messages.db'), '');
      const server = createStandaloneServer({ dataRoot: tmpDataDir, port: 0 });
      await expect(server.start()).rejects.toThrow(/legacy combined database/);
    } finally {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  });

  it('restarts cleanly against its own previously-persisted dataRoot (no false legacy-database refusal)', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-restart-'));
    try {
      // First run against a completely fresh dataRoot: no pointer, no
      // cache/messages.db — this is the "first ever start" case.
      const first = createStandaloneServer({ dataRoot: tmpDataDir, port: 0 });
      await first.start();
      await first.stop();

      // The standalone server must have created its own dedicated DB file,
      // and must NOT have created (or touched) the legacy monolith path.
      const ownDbPath = path.join(tmpDataDir, 'line-mcp', 'messages.db');
      const legacyDbPath = path.join(tmpDataDir, 'cache', 'messages.db');
      expect(fs.existsSync(ownDbPath)).toBe(true);
      expect(fs.existsSync(legacyDbPath)).toBe(false);

      // Second run against the SAME dataRoot simulates a process restart.
      // Before the fix, this incorrectly threw "legacy combined database"
      // because the standalone server's own first run had left a file at
      // cache/messages.db with no persistence-current.json pointer.
      const second = createStandaloneServer({ dataRoot: tmpDataDir, port: 0 });
      await expect(second.start()).resolves.toMatchObject({ port: expect.any(Number) });
      await second.stop();

      // Same dedicated DB file is reused across the restart, not replaced.
      expect(fs.existsSync(ownDbPath)).toBe(true);
      expect(fs.existsSync(legacyDbPath)).toBe(false);
    } finally {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  });
});

describe('createStandaloneServer — size of a request', () => {
  it('refuses a body above 100 KB', async () => {
    const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-size-'));
    const server = createStandaloneServer({ dataRoot, port: 0 });
    try {
      const { port } = await server.start();
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'a'.repeat(110_000) }),
      });
      expect(response.status).toBe(413);
    } finally {
      await server.stop();
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  });
});

describe('createStandaloneServer — OAuth configuration validation', () => {
  const invalidCases: Array<{ label: string; options: Record<string, string>; pattern: RegExp }> = [
    { label: 'PUBLIC_URL path', options: { publicUrl: 'https://mcp.example.com/line-mcp' }, pattern: /PUBLIC_URL/ },
    { label: 'redirect list', options: { oauthAllowedRedirectUris: 'http://a.com/cb' }, pattern: /OAUTH_ALLOWED_REDIRECT_URIS/ },
    { label: 'TRUST_PROXY', options: { trustProxy: 'yes' }, pattern: /TRUST_PROXY/ },
  ];

  it.each(invalidCases)('rejects an invalid $label before creating anything', async ({ options, pattern }) => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-bad-config-'));
    try {
      const server = createStandaloneServer({ dataRoot: tmpDataDir, port: 0, ...options });
      await expect(server.start()).rejects.toThrow(pattern);
      expect(fs.readdirSync(tmpDataDir)).toEqual([]);
    } finally {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  });

  it('treats blank values as unset and starts normally', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-blank-config-'));
    try {
      const server = createStandaloneServer({
        dataRoot: tmpDataDir,
        port: 0,
        publicUrl: '',
        oauthAllowedRedirectUris: ' , ',
        trustProxy: '',
      });
      await expect(server.start()).resolves.toMatchObject({ port: expect.any(Number) });
      await server.stop();
    } finally {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  });

  it('warns once on real stderr for a non-loopback http PUBLIC_URL', async () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-mcp-http-warning-'));
    const writes: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stderr.write);
    try {
      const server = createStandaloneServer({
        dataRoot: tmpDataDir,
        port: 0,
        publicUrl: 'http://192.168.1.10:3000',
      });
      await server.start();
      await server.stop();
      expect(writes.filter(message => message.includes('PUBLIC_URL'))).toHaveLength(1);
    } finally {
      spy.mockRestore();
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    }
  });
});
