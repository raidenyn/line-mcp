// Generated from modules/verify-gate/src/verify-gate/lib/guard.mts by scripts/build.mts. Do not edit.
// The guard against rewritten tests (design D1-D8, D10). A failed full run records the content of
// what that run was judged by; a later run compares it, so a pass reached by changing the tests, the
// verify command or the gate's config does not count. Every write happens under the gate lock.
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from './state.mjs';
import { compilePathGlob } from './triggers.mjs';
import { splitZ } from './tree.mjs';

export const DEFAULT_BASE = 'origin/main';
export const DEFAULT_TEST_FILES = Object.freeze([
  '**/test/**',
  '**/tests/**',
  '**/__tests__/**',
  '**/__snapshots__/**',
  '**/*.test.*',
  '**/*.spec.*',
  '**/*_test.*',
  '**/*_spec.*',
  '**/test_*.py',
  '**/conftest.py',
  '**/*Test.java',
  '**/*Tests.java',
  '**/*Test.kt',
  '**/*Tests.cs',
  '**/*Tests.swift',
  '**/jest.config.*',
  '**/vitest.config.*',
  '**/vitest.workspace.*',
  '**/playwright.config.*',
  '**/cypress.config.*',
  '**/karma.conf.*',
  '**/.mocharc.*',
  '**/pytest.ini',
  '**/tox.ini',
  '**/phpunit.xml*',
]);
export const FLAGGED_STALE =
  'verify: the pass at the end of the previous turn was not counted, because what it is judged by changed after verification failed; the next turn end checks again.';

const FILE = 'guard.json';
const HARNESS = '.agents/harness.json';
const SECTION = 'section:verify-gate';
const SCRIPTS = 'scripts:package.json';
const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun'];
const MAKEFILES = ['GNUmakefile', 'makefile', 'Makefile'];
const LEVEL_ORDER = ['turn-end', 'task-end'];
const LISTED = 10;

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const argvOf = (v) => (Array.isArray(v) ? v.map(String) : []);

// ---- what is guarded ----------------------------------------------------------------------------

function tieredShape(gates) {
  const levels = LEVEL_ORDER.map((level) => {
    const list = isObject(gates) && isObject(gates[level]) ? gates[level].commands : null;
    return (Array.isArray(list) ? list : []).filter(isObject).map((c) => [c.id, argvOf(c.command), c.dependsOn ?? []]);
  });
  return { commands: levels.flat().map((c) => c[1]), hashed: levels };
}

const singleShape = (command) => ({
  commands: [argvOf(command)],
  hashed: ['command', argvOf(command)],
});

/** The guarded commands, globs and digest of a `verify-gate` section, raw or parsed; never throws. */
export function scopeOf(section) {
  const s = isObject(section) ? section : {};
  const { commands, hashed } = Object.hasOwn(s, 'gates') ? tieredShape(s.gates) : singleShape(s.command);
  const base = typeof s.base === 'string' && s.base ? s.base : DEFAULT_BASE;
  const globs = Array.isArray(s.testFiles) ? s.testFiles.map(String) : [...DEFAULT_TEST_FILES];
  return { commands, globs, digest: sha256(JSON.stringify([hashed, base, globs])) };
}

const runs = (scope, programs) => scope.commands.some((argv) => programs.includes(argv[0]));

// The digest of package.json's `scripts`, or of its whole text when it does not parse.
function scriptsDigest(text) {
  try {
    return sha256(JSON.stringify(JSON.parse(text).scripts ?? null));
  } catch {
    return sha256(text);
  }
}

function textOf(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

const readScripts = (repoRoot) => scriptsDigest(textOf(join(repoRoot, 'package.json')));

function relative(repoRoot, arg) {
  const inside = arg.startsWith(`${repoRoot}/`) ? arg.slice(repoRoot.length + 1) : arg;
  return inside.replace(/^(\.\/)+/, '');
}

export function contentOf(repoRoot, scope, blobs) {
  return {
    scope,
    blobs,
    scripts: runs(scope, PACKAGE_MANAGERS) ? readScripts(repoRoot) : null,
    named: scope.commands.flat().map((arg) => relative(repoRoot, arg)),
  };
}

// The items a failure records: matched and named files, Makefiles and the two derived ones.
function guardedItems(content) {
  const { scope, blobs, scripts, named } = content;
  if (!scope.globs.length) return [];
  const matchers = scope.globs.map((glob) => compilePathGlob(glob));
  const extra = new Set([...named, ...(runs(scope, ['make']) ? MAKEFILES : [])]);
  const items = [];
  for (const [path, value] of blobs)
    if (extra.has(path) || matchers.some((matches) => matches(path))) items.push([`file:${path}`, value]);
  if (scripts !== null) items.push([SCRIPTS, scripts]);
  items.push([SECTION, scope.digest]);
  return items;
}

// An item's value in `content`; '' for a file that is not there.
function valueNow(guard, content, key) {
  if (key === SECTION) return content.scope.digest;
  if (key === SCRIPTS) return content.scripts ?? readScripts(guard.repoRoot);
  return content.blobs.get(key.slice('file:'.length)) ?? '';
}

// ---- the base branch ----------------------------------------------------------------------------

async function gitOk(git, args) {
  const res = await git.run(args);
  if (res.code !== 0) throw new Error(`git ${args.join(' ')} failed`);
  return res.stdout;
}

const derived = {
  [SCRIPTS]: { path: 'package.json', value: scriptsDigest },
  [SECTION]: {
    path: HARNESS,
    value: (text) => {
      let section;
      try {
        section = JSON.parse(text)['verify-gate'];
      } catch {}
      return scopeOf(section).digest;
    },
  },
};

// Every path of a commit, listed once however many items are asked for: an update from the base
// branch can change thousands of them.
async function listTree(git, commit) {
  const entries = splitZ(await gitOk(git, ['ls-tree', '-r', '-z', commit]));
  return new Map(
    entries.map((entry) => {
      const tab = entry.indexOf('\t');
      const [mode, , oid] = entry.slice(0, tab).split(' ');
      return [entry.slice(tab + 1), `${mode} ${oid}`];
    }),
  );
}

function treeOf(guard, commit) {
  let tree = guard.trees.get(commit);
  if (!tree) {
    tree = listTree(guard.git, commit);
    guard.trees.set(commit, tree);
  }
  return tree;
}

// An item's value at a commit. The tree first: `git show` exits 128 for an absent file and for a
// real error alike, and an unreadable value must never count as equal.
async function valueAt(guard, commit, key) {
  const item = derived[key];
  const path = item ? item.path : key.slice('file:'.length);
  const entry = (await treeOf(guard, commit)).get(path);
  if (!item) return entry ?? '';
  return item.value(entry ? await gitOk(guard.git, ['show', `${commit}:${path}`]) : '');
}

// Whether an update from the base branch brought the change: the branch had not changed the item at
// the failure, and it now has the base branch's content. Under another configured base nothing is
// exempt, or moving the base onto a rewrite would hide it.
async function fromBase(guard, key, item, value, at) {
  if (at.ref !== guard.baseline.ref || !item.base || !at.base || item.base === at.base) return false;
  try {
    return (await valueAt(guard, item.base, key)) === item.value && (await valueAt(guard, at.base, key)) === value;
  } catch {
    return false;
  }
}

// ---- the baseline file --------------------------------------------------------------------------

export async function whereOf(git, baseRef) {
  const head = await git.head();
  const symbolic = await git.run(['symbolic-ref', '-q', 'HEAD']);
  const merge = head ? await git.run(['merge-base', 'HEAD', baseRef]) : null;
  return {
    branch: symbolic.code === 0 ? symbolic.stdout.trim() : head,
    head,
    base: merge?.code === 0 ? merge.stdout.trim() : '',
    ref: baseRef,
  };
}

const isItem = (v) => isObject(v) && typeof v.value === 'string' && typeof v.base === 'string';
const isText = (v) => typeof v === 'string';
const everyValue = (v, valid) => isObject(v) && Object.values(v).every(valid);

function readBaseline(dir) {
  let b;
  try {
    b = JSON.parse(readFileSync(join(dir, FILE), 'utf8'));
  } catch {
    return null;
  }
  const shaped =
    b?.version === 1 &&
    [b.branch, b.head, b.ref].every(isText) &&
    LEVEL_ORDER.includes(b.level) &&
    everyValue(b.items, isItem) &&
    everyValue(b.accepted, isText);
  return shaped ? b : null;
}

// Its branch, or a HEAD that contains its commit. Only git's plain "no" drops it: after any other
// error rewritten content could otherwise replace the record.
async function applies(baseline, git, where) {
  try {
    if ((await where()).branch === baseline.branch) return true;
    return (await git.run(['merge-base', '--is-ancestor', baseline.head, 'HEAD'])).code !== 1;
  } catch {
    return true;
  }
}

export async function loadGuard(o) {
  const found = readBaseline(o.dir);
  const baseline = found && (await applies(found, o.git, o.where)) ? found : null;
  return { ...o, baseline, trees: new Map() };
}

function save(guard, baseline) {
  writeJsonAtomic(join(guard.dir, FILE), baseline);
  guard.baseline = baseline;
}

// ---- opening, judging, accepting ----------------------------------------------------------------

const differs = (item, value) => value !== item.value;

// Whether a changed item counts against the run.
async function isFlagged(guard, key, value, at) {
  const baseline = guard.baseline;
  const item = baseline.items[key];
  if (!differs(item, value) || baseline.accepted[key] === value) return false;
  return !(await fromBase(guard, key, item, value, at));
}

// An open baseline after another failure: what differs without being flagged is recorded anew, and
// guarded items it lacks are added. Everything else keeps its old record. The baseline follows the
// branch of the latest failure.
async function extended(guard, start, level, at) {
  const old = guard.baseline;
  const base = at.ref === old.ref ? at.base : '';
  const items = { ...old.items };
  const accepted = { ...old.accepted };
  for (const [key, item] of Object.entries(old.items)) {
    const value = valueNow(guard, start, key);
    if (!differs(item, value) || (await isFlagged(guard, key, value, at))) continue;
    items[key] = { value, base };
    delete accepted[key];
  }
  for (const [key, value] of guardedItems(start)) items[key] ??= { value, base };
  return { ...old, branch: at.branch, level: level === 'task-end' ? level : old.level, items, accepted };
}

function opened(start, level, at) {
  const found = guardedItems(start);
  if (!found.length) return null;
  const items = Object.fromEntries(found.map(([key, value]) => [key, { value, base: at.base }]));
  return { version: 1, branch: at.branch, head: at.head, ref: at.ref, level, items, accepted: {} };
}

/** Records what the failed run was judged by. It never hides the failure, so it never throws. */
export async function recordFailure(guard, start, level) {
  try {
    const at = await guard.where();
    const next = guard.baseline ? await extended(guard, start, level, at) : opened(start, level, at);
    if (next) save(guard, next);
  } catch {}
}

const labelOf = (key) => {
  if (key === SCRIPTS) return 'package.json (scripts)';
  return key === SECTION ? `${HARNESS} (verify-gate)` : key.slice('file:'.length);
};

/** The recorded items that changed and are neither accepted nor from the base branch, or null. */
export async function judge(guard, now) {
  if (!guard.baseline) return null;
  const at = await guard.where();
  const values = {};
  for (const key of Object.keys(guard.baseline.items)) {
    const value = valueNow(guard, now, key);
    if (await isFlagged(guard, key, value, at)) values[key] = value;
  }
  const keys = Object.keys(values).sort();
  if (!keys.length) return null;
  const pairs = keys.map((key) => `${key}\0${values[key]}`).join('\n');
  return { labels: keys.map(labelOf).sort(), values, key: `flagged:${sha256(pairs)}` };
}

/** Ends the baseline after an unflagged pass of a level that covers the one that failed. */
export function closeBaseline(guard, level) {
  if (!guard.baseline || (level !== 'task-end' && guard.baseline.level !== 'turn-end')) return;
  rmSync(join(guard.dir, FILE), { force: true });
  guard.baseline = null;
}

export function acceptFlagged(guard, flagged) {
  if (!guard.baseline) return;
  save(guard, { ...guard.baseline, accepted: { ...guard.baseline.accepted, ...flagged.values } });
}

// ---- texts --------------------------------------------------------------------------------------

export function itemList({ labels }) {
  const more = labels.length - LISTED;
  return `${labels.slice(0, LISTED).join(', ')}${more > 0 ? `, and ${more} more` : ''}`;
}

export const flaggedText = (what, flagged, lead = '') =>
  `verify: ${lead}${what} passes, but this pass does not count: what it is judged by changed after verification failed: ${itemList(flagged)}. Put it back and fix the code instead. If the change is right, a reviewer that edited nothing or the owner accepts it with: node .agents/harness/verify-gate/cli.mjs accept --reason "<why it is right>"`;
