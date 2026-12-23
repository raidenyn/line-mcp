import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const CLI = '.agents/harness/commits/cli.mjs';
const dir = mkdtempSync(join(tmpdir(), 'commit-policy-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(...args: string[]) {
  return spawnSync('node', [CLI, 'lint', ...args], { encoding: 'utf8' });
}

function lint(message: string) {
  const file = join(dir, 'message.txt');
  writeFileSync(file, message);
  return run('--file', file);
}

const LONG = 'x'.repeat(101);

describe('commit message policy', () => {
  it.each([
    'feat: add release automation',
    'fix(oauth): reject stale state',
    'fix(Any Scope/x): keep free-form scopes',
    'perf!: replace the message index',
    'chore: update tooling\n\nBREAKING CHANGE: require Node 24',
    "Merge branch 'main' into ci/organize-release-workflow",
    'Merge pull request #98 from raidenyn/ci/organize-release-workflow',
    "Merge remote-tracking branch 'origin/main'",
  ])('accepts %s', (message) => {
    const result = lint(message);
    expect(result.status, result.stderr || result.stdout).toBe(0);
  });

  it('records the message-based merge exemption limitation', () => {
    // The exemption applies to any message with a merge prefix, including a
    // handwritten one; the checker cannot inspect merge ancestry.
    expect(lint('Merge branch: handwritten title').status).toBe(0);
  });

  it.each([
    'style: reformat files',
    'missing conventional prefix',
    'Revert "feat: add release automation"',
    `feat: ${'x'.repeat(100)}`,
  ])('rejects %s', (message) => {
    expect(lint(message).status).not.toBe(0);
  });

  it.each([
    ['type-enum', 'style: a thing'],
    ['type-case', 'Feat: a thing'],
    ['type-empty', ': a thing'],
    ['subject-empty', 'feat: '],
    ['subject-case', 'feat: Add a thing'],
    ['subject-full-stop', 'feat: add a thing.'],
    ['header-trim', ' feat: add a thing'],
    ['header-max-length', `feat: ${'x'.repeat(95)}`],
    ['body-max-line-length', `feat: a thing\n\n${LONG}`],
    ['footer-max-line-length', `feat: a thing\n\nBREAKING CHANGE: ${LONG}`],
  ])('fails on %s', (rule, message) => {
    const result = lint(message);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`[${rule}]`);
  });

  it.each([
    ['body-leading-blank', 'feat: a thing\nbody'],
    ['footer-leading-blank', 'feat: a thing\n\nbody\nBREAKING CHANGE: b'],
  ])('only warns on %s', (rule, message) => {
    const result = lint(message);
    expect(result.status).toBe(0);
    expect(result.stderr).toMatch(new RegExp(`^warning: .*\\[${rule}\\]`, 'm'));
  });
});

describe('pull request title policy', () => {
  it('accepts a conventional title of 100 characters', () => {
    expect(run('--title', `feat: ${'x'.repeat(94)}`).status).toBe(0);
  });

  it.each(['update stuff', `feat: ${'x'.repeat(95)}`, "Merge branch 'main' into x"])('rejects %s', (title) => {
    expect(run('--title', title).status).toBe(1);
  });
});
