import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const prepare = (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }).scripts.prepare;

// Git exports these to a hook, and this suite can run from one.
const env: NodeJS.ProcessEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'git-hooks-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function sh(command: string) {
  return spawnSync('/bin/sh', ['-c', command], { cwd: dir, env, encoding: 'utf8' });
}

describe('git hooks', () => {
  it('are switched on by the prepare script and reject a bad header', () => {
    execFileSync('git', ['init', '-q'], { cwd: dir, env });
    cpSync('.githooks', join(dir, '.githooks'), { recursive: true });
    cpSync('.agents', join(dir, '.agents'), { recursive: true });
    expect(sh(prepare).status).toBe(0);
    expect(sh('git config core.hooksPath').stdout.trim()).toBe('.githooks');

    const commit = 'git -c user.name=t -c user.email=t@example.com commit -q --allow-empty';
    const bad = sh(`${commit} -m "update stuff"`);
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain('invalid commit header');
    const good = sh(`${commit} -m "feat: add a thing"`);
    expect(good.status, good.stderr).toBe(0);
  });

  it('do not fail an install outside a git repository', () => {
    // The Docker builder installs with only the manifests present.
    expect(prepare).not.toContain('scripts/');
    expect(spawnSync('/bin/sh', ['-c', prepare], { cwd: dir, env: { ...env, GIT_CEILING_DIRECTORIES: tmpdir() } }).status).toBe(0);
  });

  it('leave a merge commit with a custom message to the CI script', () => {
    const script = join(process.cwd(), 'scripts/lint-merge-messages.mjs');
    const git = 'git -c user.name=t -c user.email=t@example.com';
    const setup = sh(
      `git init -q -b main && ${git} commit -q --allow-empty -m "feat: a" && git switch -q -c b && ` +
        `${git} commit -q --allow-empty -m "feat: b" && git switch -q main && ${git} merge -q --no-ff b -m "Merge branch 'b'"`,
    );
    expect(setup.status, setup.stderr).toBe(0);
    const lint = () => spawnSync('node', [script, 'main~1..main'], { cwd: dir, env, encoding: 'utf8' });
    expect(lint().status).toBe(0);
    expect(sh(`${git} commit -q --amend -m "update stuff"`).status).toBe(0);
    const bad = lint();
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("invalid commit header: 'update stuff'");
  });
});
