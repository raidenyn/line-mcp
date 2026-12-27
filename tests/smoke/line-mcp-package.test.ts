import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFileSync, spawn } from 'child_process';

// Starts the compiled package in processes of its own, so it is no unit test.
const PACKAGE_ROOT = path.resolve(__dirname, '../../packages/line-mcp');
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
