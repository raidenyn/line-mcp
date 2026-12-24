import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// Plain ESM without declarations: a script, not part of the TypeScript build.
import { looseLimits, readScores } from '../../scripts/complexity.mjs';

const RULE = 'noExcessiveCognitiveComplexity';
// Composed, so that this file does not contain the word the check rejects.
const IGNORE = ['biome', 'ignore'].join('-');
const SCRIPT = resolve('scripts/complexity.mjs');

type RuleSetting = { level: string; options: { maxAllowedComplexity: number } };
type Override = { includes: string[]; linter: { rules: { complexity: Record<string, RuleSetting> } } };
type Config = Record<string, unknown> & { overrides?: Override[] };

const rootConfig = () => JSON.parse(readFileSync('biome.json', 'utf8')) as Config;
const manifest = () =>
  JSON.parse(readFileSync('package.json', 'utf8')) as { devDependencies: Record<string, string> };

const override = (path: string, limit: number): Override => ({
  includes: [path],
  linter: { rules: { complexity: { [RULE]: { level: 'error', options: { maxAllowedComplexity: limit } } } } },
});

/** A function whose cognitive complexity is exactly `score`. */
const source = (score: number) =>
  `export function f(a) {\n${Array.from({ length: score }, (_, i) => `  if (a === ${i}) return ${i};\n`).join('')}}\n`;

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function write(root: string, path: string, content: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

/** A throwaway repository with the root config and the given `overrides`. */
function repo(files: Record<string, string>, overrides: Override[] = [], { git = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'complexity-'));
  folders.push(root);
  if (git) spawnSync('git', ['init', '-q'], { cwd: root });
  write(root, 'biome.json', JSON.stringify({ ...rootConfig(), overrides }));
  for (const [path, content] of Object.entries(files)) write(root, path, content);
  return root;
}

function run(root: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const check = (root: string, env?: Record<string, string>) => run(root, ['--check'], env);

describe('complexity check', () => {
  it.each([
    'packages/x/src/a.ts',
    'packages/x/src/a.test.ts',
    'packages/x/src/a.tsx',
    'scripts/a.mjs',
    'scripts/a.jsx',
    'tests/a.test.ts',
  ])(
    'passes at 15 and fails at 16: %s',
    (file) => {
      expect(check(repo({ [file]: source(15) }))).toMatchObject({ status: 0 });
      const above = check(repo({ [file]: source(16) }));
      expect(above.status).toBe(1);
      expect(above.output).toContain(`${file}:1`);
      expect(above.output).toContain('16');
    },
  );

  it('does not check assets, dist or other folders', () => {
    const root = repo({
      'packages/line-client/assets/a.js': source(16),
      'packages/x/dist/a.js': source(16),
      '.agents/harness/a.mjs': source(16),
      'scripts/a.mjs': source(1),
    });
    expect(check(root)).toMatchObject({ status: 0 });
  });

  it.each(['.claude/worktrees/w', '.worktrees/w'])('leaves a checkout inside %s alone', (folder) => {
    const root = repo({
      'scripts/a.mjs': source(1),
      [`${folder}/biome.json`]: JSON.stringify(rootConfig()),
      [`${folder}/scripts/b.mjs`]: source(16),
    });
    spawnSync('git', ['init', '-q'], { cwd: join(root, folder) });
    expect(check(root)).toMatchObject({ status: 0 });
  });

  it('finds a suppression in a file that git takes for binary', () => {
    const result = check(repo({ 'scripts/a.mjs': `// ${IGNORE} lint: x\n${source(16)}// \0\n` }));
    expect(result.status).toBe(1);
    expect(result.output).toContain('scripts/a.mjs:1');
  });

  it('finds a suppression in a tracked file that git ignores', () => {
    const root = repo({
      '.gitignore': 'out\n',
      'scripts/out/a.mjs': `// ${IGNORE} lint: x\n${source(16)}`,
    });
    spawnSync('git', ['add', '--force', 'scripts/out/a.mjs'], { cwd: root });
    const result = check(root);
    expect(result.status).toBe(1);
    expect(result.output.match(/suppression comment: scripts\/out\/a\.mjs:1/g)).toHaveLength(1);
  });

  it('rejects an option it does not know', () => {
    const result = run(repo({ 'scripts/a.mjs': source(1) }), ['--chek']);
    expect(result.status).toBe(1);
    expect(result.output).toContain('--chek');
  });

  it('holds a listed file at its limit', () => {
    const limits = [override('scripts/a.mjs', 18)];
    expect(check(repo({ 'scripts/a.mjs': source(18) }, limits))).toMatchObject({ status: 0 });
    expect(check(repo({ 'scripts/a.mjs': source(19) }, limits)).status).toBe(1);
  });

  it.each([
    `// ${IGNORE} lint/complexity/${RULE}: x`,
    `/* ${IGNORE} lint: x */`,
    `/** ${IGNORE} lint: x */`,
    `// ${IGNORE}-all lint: x`,
    `// ${IGNORE}-start lint: x`,
  ])('rejects the suppression %s', (comment) => {
    const result = check(repo({ 'scripts/a.mjs': `${comment}\n${source(16)}` }));
    expect(result.status).toBe(1);
    expect(result.output).toContain('scripts/a.mjs:1');
  });

  it.each(['biome.json', '.biome.json', 'biome.jsonc', '.biome.jsonc'])('rejects a nested %s', (name) => {
    const result = check(
      repo({
        'scripts/a.mjs': source(1),
        [`packages/x/${name}`]: '{"root":false,"linter":{"enabled":false}}',
      }),
    );
    expect(result.status).toBe(1);
    expect(result.output).toContain(`packages/x/${name}`);
  });

  it('fails when git fails', () => {
    const root = repo({ 'scripts/a.mjs': source(1) }, [], { git: false });
    expect(check(root, { GIT_CEILING_DIRECTORIES: dirname(root) }).status).toBe(1);
  });
});

describe('score listing', () => {
  it('lists the scores of a path, highest first', () => {
    const root = repo({
      'scripts/a.mjs': source(4),
      'scripts/b.mjs': source(20),
      'tests/c.ts': source(3),
    });
    const { status, output } = run(root, ['scripts']);
    expect(status).toBe(0);
    expect(output).toMatch(/20 +15 +scripts\/b\.mjs:1 +f\n[\s\S]* 4 +15 +scripts\/a\.mjs:1 +f\n/);
    expect(output).not.toContain('c.ts');
  });

  it('ignores the `--` that pnpm passes on', () => {
    const root = repo({ 'scripts/a.mjs': source(4), 'tests/c.ts': source(3) });
    const { status, output } = run(root, ['--', 'scripts']);
    expect(status).toBe(0);
    expect(output).toContain('scripts/a.mjs');
    expect(output).not.toContain('c.ts');
  });

  it('names a limit that can go down', () => {
    const root = repo({ 'scripts/a.mjs': source(20) }, [override('scripts/a.mjs', 30)]);
    const { status, output } = run(root, ['scripts/a.mjs']);
    expect(status).toBe(0);
    expect(output).toMatch(/scripts\/a\.mjs.*lower.*30.*20/i);
  });

  it.each([
    [['nosuch'], 'nosuch'],
    [['docs'], 'docs'],
    [['scripts', 'docs'], 'docs'],
  ])('fails on a path it cannot read: %s', (args, named) => {
    const root = repo({ 'scripts/a.mjs': source(1), 'docs/a.md': '# a\n' });
    const { status, output } = run(root, args);
    expect(status).toBe(1);
    expect(output).toContain(named);
  });

  it('fails on a file that does not parse', () => {
    const { status, output } = run(repo({ 'scripts/a.mjs': 'let = = 3\n' }), ['scripts/a.mjs']);
    expect(status).toBe(1);
    expect(output).toContain('scripts/a.mjs');
  });
});

describe('the limits of this repository', () => {
  it('freezes each listed file at its highest score', () => {
    expect(looseLimits(rootConfig(), readScores())).toEqual([]);
  });

  it('reports a limit that is too high, too low, not needed or without a file', () => {
    const config = {
      overrides: ['high.ts', 'low.ts', 'unneeded.ts', 'gone.ts'].map((path) => override(path, 20)),
    };
    const scores = [
      { path: 'low.ts', line: 1, name: 'f', score: 22 },
      { path: 'high.ts', line: 1, name: 'f', score: 18 },
      { path: 'unneeded.ts', line: 1, name: 'f', score: 12 },
    ];
    expect(looseLimits(config, scores)).toEqual([
      { path: 'high.ts', limit: 20, highest: 18 },
      { path: 'low.ts', limit: 20, highest: 22 },
      { path: 'unneeded.ts', limit: 20, highest: 12 },
      { path: 'gone.ts', limit: 20, highest: 0 },
    ]);
  });

  it('runs one rule, with the limit of 15', () => {
    const { overrides, ...config } = rootConfig();
    expect(manifest().devDependencies['@biomejs/biome']).toMatch(/^\d+\.\d+\.\d+$/);
    // The whole file, so that no other key can exempt a file quietly.
    expect(config).toEqual({
      root: true,
      files: {
        includes: [
          'packages/**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}',
          'scripts/**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}',
          'tests/**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}',
          '!!**/dist',
          '!!packages/line-client/assets',
          '!!**/.claude/worktrees',
          '!!**/.worktrees',
        ],
      },
      formatter: { enabled: false },
      assist: { enabled: false },
      linter: {
        rules: {
          preset: 'none',
          complexity: { [RULE]: { level: 'error', options: { maxAllowedComplexity: 15 } } },
        },
      },
    });
    for (const entry of overrides ?? []) {
      expect(entry.includes).toHaveLength(1);
      expect(entry.includes[0]).not.toMatch(/[*?{}!]/);
      const limit = entry.linter.rules.complexity[RULE].options.maxAllowedComplexity;
      expect(entry).toEqual(override(entry.includes[0], limit));
    }
  });
});
