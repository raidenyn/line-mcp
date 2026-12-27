/* global console, process -- Node globals are not declared for this script */
// Checks only what a change can break (openspec/specs/agent-verify-hooks):
//   node scripts/verify-changed.mjs           lint, build and the affected unit tests
//   node scripts/verify-changed.mjs --smoke   build and the affected smoke tests
// The verify gate names the files that changed since this command last passed; by hand, and on
// its first run, those are the files that differ from main. CI runs every test.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

// The in-process suites. Smoke tests start servers and run with `--smoke`;
// Docker and packaging belong to `verify:all`.
export const UNIT_PATHS = ['packages', 'tests/architecture', 'tests/release', 'tests/harness'];
// Everything `eslint .` lints, so a changed script is checked by the inner loop.
const LINTABLE = /\.(?:c|m)?[jt]s$/;

/**
 * The JS/TS files to lint. Keeping this pure lets the selection be
 * unit-tested; callers drop deleted files.
 *
 * @param {string[]} files
 * @returns {string[]}
 */
export function selectLintTargets(files) {
  return files.filter((file) => LINTABLE.test(file));
}

/**
 * Pick the changed package sources (not tests). Tests import packages through
 * compiled `dist`, so any of these makes `dist` stale until `tsc -b` runs.
 *
 * @param {string[]} files
 * @returns {string[]}
 */
export function selectPackageSources(files) {
  return files.filter(
    (file) => /^packages\/[^/]+\/src\//.test(file) && !/\.test\.[cm]?[jt]s$/.test(file),
  );
}

/**
 * The compiled entry files that a source change reaches: that of its package and
 * of every package that depends on it. Packages import each other through these,
 * so the import graph of Vitest does not lead from a source to them.
 *
 * @param {string[]} files
 * @param {Record<string, string[]>} dependencies folder of a package to the folders it depends on
 * @returns {string[]}
 */
export function selectEntries(files, dependencies) {
  const reached = new Set(selectPackageSources(files).map((file) => file.split('/')[1]));
  // A set yields what is added to it on the way, so this follows the chain.
  for (const changed of reached) {
    for (const [folder, needs] of Object.entries(dependencies)) {
      if (needs.includes(changed)) reached.add(folder);
    }
  }
  return [...reached].sort().map((folder) => `packages/${folder}/dist/index.js`);
}

const COMPLEXITY_TEST = 'tests/release/complexity.test.ts';
const LIMITS_TEST = 'tests/release/complexity-limits.test.ts';
// Tests that read files instead of importing them, by the files they read. The import graph
// cannot find these. A file outside `packages` that no line names gets all of tests/release
// and tests/harness, as they check the files of the repository.
const READERS = [
  // Task files change at every tick.
  { reads: /^openspec\/changes\//, tests: ['tests/release/openspec-tasks.test.ts'] },
  { reads: /^packages\/[^/]+\/src\//, tests: ['tests/architecture', 'tests/release/npm-sweep.test.ts', 'tests/release/package-manager.test.ts'] },
  {
    reads: /^packages\/[^/]+\/docs\//,
    tests: [
      'packages/bank-mcp/src/register-tools.test.ts',
      'packages/line-mcp/src/standalone.test.ts',
      'packages/server/src/composition.test.ts',
      'packages/server/src/skills.test.ts',
      'tests/release/npm-sweep.test.ts',
    ],
  },
  // Assets, presets, scripts and manifests.
  { reads: /^packages\/[^/]+\/(?!src\/|docs\/)/, tests: ['packages', 'tests/architecture', 'tests/release'] },
  { reads: /^(?!packages\/|openspec\/changes\/)/, tests: ['tests/architecture', 'tests/harness', 'tests/release'] },
];
const COMPLEXITY_READS = ['biome.json', 'scripts/complexity.mjs', COMPLEXITY_TEST];

/**
 * The test files and folders that read one of `files` from disk.
 *
 * @param {string[]} files
 * @param {string[]} frozen files with a complexity limit of their own in biome.json
 * @returns {{ run: string[], skip: string[] }}
 */
export function selectReaders(files, frozen) {
  const run = new Set();
  for (const { reads, tests } of READERS) {
    if (files.some((file) => reads.test(file))) for (const test of tests) run.add(test);
  }
  if (files.some((file) => frozen.includes(file))) run.add(LIMITS_TEST);
  // It starts Biome for each case, so it runs only for what it reads.
  const complexity = files.some((file) => COMPLEXITY_READS.includes(file));
  if (complexity) run.add(COMPLEXITY_TEST);
  return { run: [...run], skip: complexity ? [] : [COMPLEXITY_TEST] };
}

/**
 * The smoke tests to run. They start the compiled servers, so anything that goes
 * into a server affects all of them; a changed smoke test affects itself.
 *
 * @param {string[]} files
 * @returns {string[]}
 */
export function selectSmoke(files) {
  const server = /^(?:packages\/(?!.*\.test\.[cm]?[jt]s$)|tests\/support\/|pnpm-lock\.yaml$|tsconfig|vitest\.config\.)/;
  if (files.some((file) => server.test(file))) return ['tests/smoke'];
  return files.filter((file) => /^tests\/smoke\/.*\.test\.ts$/.test(file));
}

/**
 * The files the verify gate names: those that changed since this command last
 * passed. `null` without a list, when only the difference from main is known.
 *
 * @param {string | undefined} listPath value of VERIFY_PENDING_FILES
 * @returns {string[] | null}
 */
export function readPending(listPath) {
  if (!listPath) return null;
  return readFileSync(listPath, 'utf8').split('\n').filter(Boolean);
}

function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.status !== 0) return null;
  return result.stdout;
}

/**
 * Find the commit the diff is measured against. `origin/main` is preferred; a
 * checkout without main history falls back to HEAD, which the caller warns
 * about because it ignores committed branch work. `runGit` is injectable for
 * the unit test.
 *
 * @param {(args: string[]) => string | null} [runGit]
 * @returns {{ base: string, ref: string, fallback: boolean } | null}
 */
export function resolveBase(runGit = git) {
  for (const ref of ['origin/main', 'main']) {
    const base = runGit(['merge-base', ref, 'HEAD']);
    if (base?.trim()) return { base: base.trim(), ref, fallback: false };
  }
  const head = runGit(['rev-parse', 'HEAD'])?.trim();
  return head ? { base: head, ref: 'HEAD', fallback: true } : null;
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  return result.status ?? 1;
}

/** Runs a command and ends the script when it fails. */
function must(command, args) {
  const status = run(command, args);
  if (status !== 0) process.exit(status);
}

function fail(message) {
  console.error(`verify:changed: ${message}`);
  process.exit(1);
}

function changedSinceMain() {
  const resolved = resolveBase();
  if (!resolved) return fail('cannot resolve a git base commit');
  if (resolved.fallback) {
    console.error(
      `verify:changed: warning: no origin/main or main ref; comparing against ${resolved.ref}`,
    );
  }
  // A renamed file counts as a deleted and a new one, as its importers may still name the old one.
  // `-z` keeps non-ASCII and unusual names intact instead of quoting them.
  const tracked = git(['diff', '--name-only', '--no-renames', '-z', resolved.base, '--']);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z', '--']);
  if (tracked === null || untracked === null) return fail('git could not list changed files');
  return [...new Set(`${tracked}\0${untracked}`.split('\0').filter(Boolean))];
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function packageDependencies() {
  const folders = readdirSync('packages').filter((folder) => existsSync(`packages/${folder}/package.json`));
  const manifests = folders.map((folder) => readJson(`packages/${folder}/package.json`));
  const folderOf = new Map(manifests.map(({ name }, index) => [name, folders[index]]));
  return Object.fromEntries(
    manifests.map(({ dependencies = {} }, index) => [
      folders[index],
      Object.keys(dependencies).flatMap((name) => folderOf.get(name) ?? []),
    ]),
  );
}

function testFilesIn(paths) {
  if (paths.length === 0) return [];
  const listed = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths]);
  if (listed === null) return fail('git could not list the test files');
  return listed.split('\0').filter((file) => /\.test\.ts$/.test(file) && existsSync(file));
}

/** Lints beside the build and the tests, which do not need its result. Gives its exit status. */
async function lint(files) {
  const targets = selectLintTargets(files).filter((file) => existsSync(file));
  if (targets.length === 0) return 0;
  console.log(`verify:changed: linting ${targets.length} changed file(s)`);
  const child = spawn('pnpm', ['exec', 'eslint', '--no-warn-ignored', ...targets], { stdio: 'inherit' });
  const [status] = await once(child, 'exit');
  return status ?? 1;
}

/** The files that name a deleted module: it is no longer in the import graph, which would lead to them. */
function importersOfDeleted(files) {
  const names = files
    .filter((file) => LINTABLE.test(file) && !existsSync(file))
    .map((file) => basename(file).replace(LINTABLE, ''));
  if (names.length === 0) return [];
  const patterns = names.flatMap((name) => ["'", '"', '.js'].flatMap((end) => ['-e', `/${name}${end}`]));
  const found = spawnSync('git', ['grep', '--untracked', '-lzF', ...patterns, '--', '*.ts', '*.mts', '*.mjs'], { encoding: 'utf8' });
  // 1 is no match.
  if (found.status !== 0 && found.status !== 1) return fail('git could not search for the importers of a deleted file');
  return found.stdout.split('\0').filter(Boolean);
}

/** Builds what the tests load from `dist` and runs the affected ones. Gives the exit status. */
function test(files) {
  // Tests load other packages from `dist`. A source that was changed back is not in `files`, while `dist`
  // still holds the change, so this always builds; it takes a second when nothing is stale.
  const built = run('pnpm', ['exec', 'tsc', '-b']);
  if (built !== 0) return built;
  const frozen = (readJson('biome.json').overrides ?? []).flatMap((entry) => entry.includes);
  const { run: readers, skip } = selectReaders(files, frozen);
  const seeds = [...files, ...importersOfDeleted(files), ...selectEntries(files, packageDependencies()), ...testFilesIn(readers)];
  const excluded = ['tests/smoke/**', 'tests/docker/**', 'tests/artifacts/**', 'tests/*.test.ts', ...skip];
  // See vitest.config.ts for what this asks for.
  process.env.VITEST_SHARE_MODULES = JSON.stringify(excluded);
  return run('pnpm', [
    'exec', 'vitest', 'related', ...new Set(seeds), '--run', '--reporter=dot', '--passWithNoTests',
  ]);
}

async function unit(files) {
  const linting = lint(files);
  const tested = test(files);
  const linted = await linting;
  if (tested !== 0 || linted !== 0) process.exit(tested || linted);
}

function smoke(files) {
  const tests = selectSmoke(files).filter((file) => existsSync(file));
  if (tests.length === 0) return console.log('verify:changed: no smoke test is affected');
  must('pnpm', ['exec', 'tsc', '-b']);
  must('pnpm', ['exec', 'vitest', 'run', '--reporter=dot', ...tests]);
}

function main(args) {
  const unknown = args.find((arg) => arg !== '--smoke');
  if (unknown) return fail(`unknown option ${unknown}`);
  const files = readPending(process.env.VERIFY_PENDING_FILES) ?? changedSinceMain();
  if (files.length === 0) return console.log('verify:changed: no changed files');
  console.log(`verify:changed: ${files.length} changed file(s)`);
  if (args.includes('--smoke')) smoke(files);
  else return unit(files);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
