// Generated from modules/verify-gate/src/verify-gate/cli.mts by scripts/build.mts. Do not edit.
// verify-gate CLI (design D6 install/update/check, spec "Manual run").
//   node <skill>/assets/verify-gate/cli.mjs install [--repo DIR]
//   node <skill>/assets/verify-gate/cli.mjs update [--repo DIR]
//   node .agents/harness/verify-gate/cli.mjs check [--repo DIR]
//   node .agents/harness/verify-gate/cli.mjs run [--repo DIR]     a plain full run, or the turn-end level
//   node .agents/harness/verify-gate/cli.mjs run turn-end|task-end [--repo DIR]     one level of `gates`
//   node .agents/harness/verify-gate/cli.mjs accept --reason TEXT [--repo DIR]     accept flagged changes
import { realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readHarnessConfig } from './lib/config.mjs';
import { configErrors, CONTENDED, localLock, localSpawn, normalizeConfig, runGate, waitLock } from './lib/gate.mjs';
import { acceptFlagged, contentOf, flaggedText, itemList, judge, loadGuard, scopeOf, whereOf } from './lib/guard.mjs';
import { isLevel, isTiered, levelErrors, parseLevels } from './lib/levels.mjs';
import { DIRTY, failureTails, outcomeLines, runTier } from './lib/tiers.mjs';
import { contentKey, gitRunner } from './lib/tree.mjs';
import { checkTool, ensureSection, installTool, readLock, requireNode24 } from './lib/install.mjs';
import { isWorkTree, showToplevel, toolStateDir } from './lib/state.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TOOL = 'verify-gate';
const USAGE = 'usage: node cli.mjs install|update|check|run [turn-end|task-end]|accept --reason TEXT [--repo DIR]\n';
const ACCEPT_WAIT_MS = 10000;
const CLEANUP_MS = 5000;
const errText = (err) => (err instanceof Error ? err.message : String(err));

function defaultRepo() {
  const harness = resolve(HERE, '..');
  if (basename(harness) === 'harness' && basename(resolve(harness, '..')) === '.agents')
    return resolve(harness, '..', '..');
  return showToplevel(process.cwd()) ?? process.cwd();
}

const sectionErrors = (section) => (isTiered(section) ? levelErrors(section) : configErrors(section));

const hasRuntime = (repoRoot) => Boolean(readLock(repoRoot).tools['hook-runtime']);
const NO_RUNTIME =
  'hook-runtime is not installed in this repo (no entry in .agents/harness/lock.json); install hook-runtime first, with the harness-setup skill.';

function install(repoRoot, mode, io) {
  const node = requireNode24();
  if (node) return io.fail([node]);
  if (!isWorkTree(repoRoot)) return io.fail([`${repoRoot} is not a git work tree`]);
  let config;
  try {
    if (!hasRuntime(repoRoot)) return io.fail([NO_RUNTIME]);
    config = readHarnessConfig(repoRoot);
  } catch (err) {
    return io.fail([errText(err)]);
  }
  // Only key and type errors of an existing section refuse; an unset command is check's job.
  if (config[TOOL] !== undefined) {
    const errors = sectionErrors(config[TOOL]).filter((e) => !e.startsWith('set verify-gate.command'));
    if (errors.length) return io.fail(errors.map((e) => `.agents/harness.json: ${e}`));
  }
  const res = installTool({ sourceDir: HERE, repoRoot, mode });
  if (res.code !== 0) return io.fail(res.messages);
  const messages = [...res.messages];
  if (ensureSection(repoRoot, TOOL, { command: [] })) {
    messages.push(
      `added "${TOOL}": {"command": []} to .agents/harness.json; set verify-gate.command to the repo's verify argv, or replace the key with verify-gate.gates for two levels.`,
    );
  }
  return io.ok(messages);
}

function check(repoRoot, io) {
  const issues = [];
  try {
    issues.push(...checkTool({ toolDir: HERE, repoRoot }));
    if (!hasRuntime(repoRoot)) issues.push(NO_RUNTIME);
  } catch (err) {
    issues.push(errText(err));
  }
  try {
    issues.push(...sectionErrors(readHarnessConfig(repoRoot)[TOOL]).map((e) => `.agents/harness.json: ${e}`));
  } catch (err) {
    issues.push(errText(err));
  }
  if (issues.length) return io.fail(issues.map((i) => `${TOOL}: ${i}`));
  return io.ok([`${TOOL}: ok`]);
}

async function runLegacy(repoRoot, section, signal, io) {
  const start = Date.now();
  const deadline = start + normalizeConfig(section).timeoutSeconds * 1000 + 10000;
  const r = await runGate({
    repoRoot,
    trigger: 'turn-end',
    config: section,
    stateDir: toolStateDir(repoRoot, TOOL),
    signal,
    deadline,
    cleanupDeadline: deadline + CLEANUP_MS,
  });
  switch (r.status) {
    case 'skipped':
      return io.ok(['verify: no change since the last full pass.']);
    case 'passed':
      return io.ok([`verify: passed in ${Date.now() - start} ms.`]);
    case 'contended':
      return io.fail([r.text]);
    case 'flagged':
      io.out(`${flaggedText(normalizeConfig(section).command.join(' '), r.flagged)}\n`);
      return 1;
    default:
      io.out(`${r.text}\n`);
      return 1;
  }
}

function reportTier(r, totalMs, io) {
  const lines = r.status === 'skipped' ? [] : outcomeLines(r.outcomes);
  lines.push(...failureTails(r.outcomes).map((t) => `\n${t}`));
  switch (r.status) {
    case 'incomplete':
      if (lines.length) io.ok(lines);
      return io.fail([r.diagnostic]);
    case 'failed':
      if (r.flagged)
        lines.push(
          `verify: nothing was recorded, because what it is judged by changed after verification failed: ${itemList(r.flagged)}.`,
        );
      io.ok([...lines, `verify: ${r.level} failed.`]);
      return 1;
    case 'flagged':
      io.ok([...lines, flaggedText(r.level, r.flagged)]);
      return 1;
    case 'skipped':
      lines.push(`verify: no change since the last ${r.level} pass.`);
      break;
    default:
      lines.push(`verify: ${r.level} passed in ${totalMs} ms.`);
  }
  return io.ok(r.dirty ? [...lines, DIRTY] : lines);
}

async function runLevel(repoRoot, section, level, signal, io) {
  const policy = parseLevels(section);
  const start = Date.now();
  const deadline = start + policy.gates[level].timeoutSeconds * 1000;
  const result = await runTier(policy, level, {
    repoRoot,
    stateDir: toolStateDir(repoRoot, TOOL),
    trigger: 'turn-end',
    hook: false,
    spawn: localSpawn,
    lock: localLock,
    clock: { now: Date.now, setTimer: setTimeout, clearTimer: clearTimeout },
    signal,
    deadline,
    cleanupDeadline: deadline + CLEANUP_MS,
  });
  return reportTier(result, Date.now() - start, io);
}

async function run(repoRoot, level, io) {
  const read = readSection(repoRoot);
  if (read.errors) return io.fail(read.errors);
  const { section } = read;
  const tiered = isTiered(section);
  if (level && !tiered)
    return io.fail([
      `"${level}" needs the tiered form (verify-gate.gates in .agents/harness.json); this repository sets verify-gate.command, so use run without a level.`,
    ]);
  const controller = new AbortController();
  const stop = () => controller.abort(new Error('interrupted'));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    return tiered
      ? await runLevel(repoRoot, section, level ?? 'turn-end', controller.signal, io)
      : await runLegacy(repoRoot, section, controller.signal, io);
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

// The usable `verify-gate` section, or what is wrong with it.
function readSection(repoRoot) {
  let section;
  try {
    section = readHarnessConfig(repoRoot)[TOOL];
  } catch (err) {
    return { errors: [errText(err)] };
  }
  const errors = sectionErrors(section);
  return errors.length ? { errors: errors.map((e) => `.agents/harness.json: ${e}`) } : { section };
}

// Judges the current content against the open baseline and accepts what is flagged.
async function acceptNow(repoRoot, section, reason, io) {
  const stateDir = toolStateDir(repoRoot, TOOL);
  const input = { repoRoot, stateDir, spawn: localSpawn };
  const key = await contentKey(input);
  const git = gitRunner(input);
  const { base } = normalizeConfig(section);
  const guard = await loadGuard({ repoRoot, dir: stateDir, git, where: () => whereOf(git, base) });
  const flagged = await judge(guard, contentOf(repoRoot, scopeOf(section), key.blobs));
  if (!flagged) return io.fail(['verify: nothing to accept.']);
  acceptFlagged(guard, flagged);
  return io.ok([
    `verify: accepted ${itemList(flagged)}. Reason: ${reason}`,
    'Run node .agents/harness/verify-gate/cli.mjs run again to record the pass, and name the change and the reason in the pull request.',
  ]);
}

async function accept(repoRoot, reason, io) {
  if (!reason) return io.fail(['accept needs --reason "<why the change is right>".', USAGE.trim()]);
  const read = readSection(repoRoot);
  if (read.errors) return io.fail(read.errors);
  const held = await waitLock(localLock, toolStateDir(repoRoot, TOOL), Date.now() + ACCEPT_WAIT_MS);
  if (!held) return io.fail([CONTENDED]);
  try {
    return await acceptNow(repoRoot, read.section, reason, io);
  } finally {
    await held.release();
  }
}

function parseArgs(command, rest) {
  const args = { reason: '' };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const value = rest[i + 1];
    if (arg === '--repo' && value !== undefined) args.repo = resolve(rest[++i]);
    else if (command === 'accept' && arg === '--reason') args.reason = (rest[++i] ?? '').trim();
    else if (command === 'run' && !args.level && isLevel(arg)) args.level = arg;
    else return { ...args, bad: arg };
  }
  return args;
}

// main(argv, {out, err}) -> exit code
export async function main(argv, { out = (s) => process.stdout.write(s), err = (s) => process.stderr.write(s) } = {}) {
  const io = {
    out,
    ok: (lines) => {
      for (const l of lines) out(`${l}\n`);
      return 0;
    },
    fail: (lines) => {
      for (const l of lines) err(`${l}\n`);
      return 1;
    },
  };
  const [command, ...rest] = argv;
  const { repo, level, reason, bad } = parseArgs(command, rest);
  if (bad !== undefined) return io.fail([`unknown argument ${bad}`, USAGE.trim()]);
  const repoRoot = repo ?? defaultRepo();
  switch (command) {
    case 'install':
    case 'update':
      return install(repoRoot, command, io);
    case 'check':
      return check(repoRoot, io);
    case 'run':
      return run(repoRoot, level, io);
    case 'accept':
      return accept(repoRoot, reason, io);
    default:
      err(USAGE);
      return 2;
  }
}

const isScript = (() => {
  try {
    return process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();

if (isScript) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      process.stderr.write(`${TOOL}: ${errText(e)}\n`);
      process.exitCode = 1;
    },
  );
}
