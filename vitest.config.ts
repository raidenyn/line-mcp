import { globSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const TESTS = ['tests/**/*.test.ts', 'src/**/*.test.ts', 'packages/**/*.test.ts'];

/**
 * Loading the modules again for every test file takes as much time as the tests themselves, so
 * `scripts/verify-changed.mjs` asks for one load per worker. A module that a test file replaces
 * would stay replaced or be loaded already, so such a file still gets a process of its own.
 * `left` are the files to leave out: Vitest does not apply `--exclude` to projects.
 * Every other run, CI included, isolates all files and so finds one that leans on another.
 */
export function sharedModules(left: string[]) {
  const own = globSync(TESTS, { exclude: ['**/node_modules/**', '**/dist/**'] })
    .filter((file) => /\bvi\.(?:mock|doMock|resetModules)\(/.test(readFileSync(file, 'utf8')));
  return [
    { extends: true as const, test: { name: 'shared', isolate: false, include: TESTS, exclude: ['**/node_modules/**', ...left, ...own] } },
    { extends: true as const, test: { name: 'own', include: own, exclude: ['**/node_modules/**', ...left] } },
  ];
}

// Set by scripts/verify-changed.mjs to a JSON list of the files to leave out.
const shared = process.env.VITEST_SHARE_MODULES;

export default defineConfig({
  test: {
    environment: 'node',
    pool: 'forks',
    testTimeout: 60_000,
    hookTimeout: 30_000,
    reporters: ['verbose'],
    // Vitest's default has every package.json, but only a changed dependency can affect all tests.
    forceRerunTriggers: ['**/pnpm-lock.yaml', '**/vitest.config.*'],
    // A project adds to the lists it extends, so `include` stands here only without projects.
    ...(shared ? { projects: sharedModules(JSON.parse(shared) as string[]) } : { include: TESTS }),
  },
});
