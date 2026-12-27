import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// Plain ESM without declarations: a script, not part of the TypeScript build.
import { looseLimits, readScores } from '../../scripts/complexity.mjs';

const RULE = 'noExcessiveCognitiveComplexity';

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

describe('the limits of this repository', () => {
  const listed = (rootConfig().overrides ?? []).map((entry) => entry.includes[0]);
  /** `packages/x`, or the top folder of a file outside the packages. */
  const partOf = (path: string) => /^packages\/[^/]+|^[^/]+/.exec(path)![0];

  it.each([...new Set(listed.map(partOf))])('freezes each listed file of %s at its highest score', (part) => {
    const overrides = rootConfig().overrides!.filter((entry) => partOf(entry.includes[0]) === part);
    expect(looseLimits({ overrides }, readScores([part]))).toEqual([]);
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
