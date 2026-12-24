/* global console, process, structuredClone -- Node globals are not declared for this script */
// Cognitive complexity with Biome (openspec/specs/agent-verify-hooks):
//   node scripts/complexity.mjs --check     the gate: no suppression, no second config, every limit held
//   node scripts/complexity.mjs [path...]   the score of every function that scores 2 or more
// Both run in the repository root.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BIOME = createRequire(import.meta.url).resolve('@biomejs/biome/bin/biome');
const RULE = 'noExcessiveCognitiveComplexity';
const CATEGORY = `lint/complexity/${RULE}`;
const LIMIT = 15;
const FOLDERS = ['packages', 'scripts', 'tests'];
const CONFIG_NAMES = ['biome.json', 'biome.jsonc', '.biome.json', '.biome.jsonc'];
// Composed, so that this file does not contain the word it searches for.
const SUPPRESSION = ['biome', 'ignore'].join('-');

const readConfig = () => JSON.parse(readFileSync('biome.json', 'utf8'));
const ruleOf = (entry) => entry.linter.rules.complexity[RULE];

/** `biome.json` turned into a config that reports every score from 2, usable from any folder. */
export function scoresConfig(config) {
  const copy = structuredClone(config);
  delete copy.overrides;
  ruleOf(copy).options.maxAllowedComplexity = 1;
  copy.files.includes = copy.files.includes.map((pattern) =>
    pattern.replace(/^(!*)(?!!|\*\*\/)/, '$1**/'),
  );
  return copy;
}

function biomeReport(configDir, path) {
  const args = [BIOME, 'lint', `--config-path=${configDir}`, '--reporter=json', '--max-diagnostics=none', path];
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`Biome could not measure ${path}: ${result.stderr || result.error?.message}`);
  }
}

function nameAt(lines, { start, end }) {
  if (start.line !== end.line) return '(anonymous)';
  const text = lines[start.line - 1].slice(start.column - 1, end.column - 1);
  return /^[$A-Z_a-z][$\w]*$/.test(text) ? text : '(anonymous)';
}

function scoreOf(diagnostic, sources) {
  const { location, message, category } = diagnostic;
  if (category !== CATEGORY) throw new Error(`${location.path}: ${message}`);
  const path = location.path;
  if (!sources.has(path)) sources.set(path, readFileSync(path, 'utf8').split('\n'));
  return {
    path,
    line: location.start.line,
    name: nameAt(sources.get(path), location),
    score: Number(/complexity of (\d+)/.exec(message)[1]),
  };
}

function measure(configDir, path, sources) {
  const report = biomeReport(configDir, path);
  const scores = report.diagnostics.map((diagnostic) => scoreOf(diagnostic, sources));
  if (report.summary.changed + report.summary.unchanged === 0) {
    throw new Error(`${path}: no checked file there`);
  }
  return scores;
}

/** The score of every function in `paths` that scores 2 or more, highest first. */
export function readScores(paths = FOLDERS) {
  const dir = mkdtempSync(join(tmpdir(), 'complexity-config-'));
  try {
    writeFileSync(join(dir, 'biome.json'), JSON.stringify(scoresConfig(readConfig())));
    const sources = new Map();
    // One run per path: with several, Biome ignores one that matches nothing.
    const scores = paths.flatMap((path) => measure(dir, path, sources));
    return scores.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.line - b.line);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const highestPerFile = (scores) => {
  const highest = new Map();
  for (const { path, score } of scores) highest.set(path, Math.max(score, highest.get(path) ?? 0));
  return highest;
};

/** The `overrides` entries whose limit is not the highest score of their file, or not needed. */
export function looseLimits(config, scores) {
  const highest = highestPerFile(scores);
  return (config.overrides ?? []).flatMap((entry) => {
    const [path] = entry.includes;
    const limit = ruleOf(entry).options.maxAllowedComplexity;
    const found = highest.get(path) ?? 0;
    return found === limit && found > LIMIT ? [] : [{ path, limit, highest: found }];
  });
}

function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  return { status: result.status, out: result.stdout ?? '', err: result.stderr || result.error?.message };
}

// `--untracked` leaves out every ignored file, a tracked one too, so both searches are needed.
function suppressions() {
  const found = new Set();
  for (const scope of [[], ['--untracked']]) {
    const result = git(['grep', ...scope, '-n', '-a', '-F', '-e', SUPPRESSION, '--', ...FOLDERS]);
    if (result.status === 1) continue;
    if (result.status !== 0) return [`git grep failed: ${result.err}`];
    for (const line of result.out.trim().split('\n')) found.add(`suppression comment: ${line}`);
  }
  return [...found];
}

function otherConfigs() {
  const listed = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '*biome.json*']);
  if (listed.status !== 0) return [`git ls-files failed: ${listed.err}`];
  return listed.out
    .split('\0')
    .filter((path) => path !== 'biome.json' && CONFIG_NAMES.includes(basename(path)) && existsSync(path))
    .map((path) => `second Biome config: ${path}`);
}

function lintPasses() {
  const args = [BIOME, 'lint', '--config-path=biome.json', '--error-on-warnings', '--max-diagnostics=none'];
  return spawnSync(process.execPath, args, { stdio: 'inherit' }).status === 0;
}

function check() {
  const problems = [...suppressions(), ...otherConfigs()];
  for (const problem of problems) console.error(problem);
  const passes = lintPasses();
  if (passes && problems.length === 0) return 0;
  console.error('complexity: split a function that is above its limit; do not raise a limit or suppress the rule.');
  return 1;
}

const limitsByPath = (config) =>
  new Map((config.overrides ?? []).map((entry) => [entry.includes[0], ruleOf(entry).options.maxAllowedComplexity]));

function inside(file, paths) {
  return paths.some((path) => {
    const folder = relative('.', resolve(path));
    return folder === '' || file === folder || file.startsWith(`${folder}/`);
  });
}

function advice({ path, limit, highest }) {
  if (highest > limit) return `${path}: a function scores ${highest}, above its limit of ${limit}`;
  if (highest <= LIMIT) return `${path}: lower its limit: remove its entry from biome.json (limit ${limit}, highest ${highest})`;
  return `${path}: lower its limit in biome.json from ${limit} to ${highest}`;
}

function list(paths) {
  const config = readConfig();
  const limits = limitsByPath(config);
  const scores = readScores(paths.length ? paths : FOLDERS);
  console.log('score limit place name');
  for (const { score, path, line, name } of scores) {
    const limit = limits.get(path) ?? LIMIT;
    console.log(`${String(score).padStart(5)} ${String(limit).padStart(5)} ${path}:${line} ${name}`);
  }
  const measured = paths.length ? paths : FOLDERS;
  for (const loose of looseLimits(config, scores)) {
    if (inside(loose.path, measured)) console.log(advice(loose));
  }
  return 0;
}

function main(argv) {
  // pnpm passes a `--` on to the script.
  const args = argv.filter((arg) => arg !== '--');
  try {
    const unknown = args.find((arg) => arg.startsWith('-') && arg !== '--check');
    if (unknown) throw new Error(`unknown option ${unknown}`);
    return args.includes('--check') ? check() : list(args);
  } catch (error) {
    console.error(`complexity: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
