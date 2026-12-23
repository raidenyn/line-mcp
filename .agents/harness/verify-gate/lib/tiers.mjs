// Generated from modules/verify-gate/src/verify-gate/lib/tiers.mts by scripts/build.mts. Do not edit.
// One tiered level under the gate lock: capture the inputs, run what is pending, capture again and
// publish only what the same content proved. The CLI and the hooks share it, and both proofs read
// what it published.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readHarnessConfig } from './config.mjs';
import { begin, evidence, finish, InputError } from './baselines.mjs';
import { CONTENDED, PROOF_WAIT_MS, waitLock } from './gate.mjs';
import { closeBaseline, contentOf, judge, loadGuard, recordFailure, scopeOf } from './guard.mjs';
import { isTiered, parseLevels, select } from './levels.mjs';
import { RUN_DIR, schedule } from './schedule.mjs';
import { boundedSpawn, capture, isClean, sameInputs } from './snapshots.mjs';
import { gitRunner } from './tree.mjs';

const TOOL = 'verify-gate';
export const RUN_CLI = 'node .agents/harness/verify-gate/cli.mjs run';
export const DIRTY = `PR proof requires a clean checkout. Commit and rerun ${RUN_CLI} task-end.`;
export const TIER_PROOFS = Object.freeze({
  'turn-end': 'verify-pass',
  'task-end': 'verify-task-end-pass',
});
export const NEEDS_TIERS = `${TIER_PROOFS['task-end']}: tiered mode required`;
const PROOF_MARGIN_MS = 500;

const errText = (err) => (err instanceof Error ? err.message : String(err));

/** Ends a run that must certify nothing. */
class Incomplete extends Error {
  constructor(why, message = '') {
    super(message);
    this.why = why;
  }
}

// ---- outcomes as text ---------------------------------------------------------------------------

export function failureDetail({ failure, tail }) {
  switch (failure?.exitKind) {
    case 'spawn-error':
      return tail;
    case 'signal':
      return `killed by ${failure.signal}`;
    case 'exit':
      return `exit code ${failure.code}`;
    default:
      return String(failure?.exitKind);
  }
}

const took = ({ startedAt, endedAt }) => `${Math.round(endedAt - startedAt)} ms`;

function outcomeLine(o) {
  switch (o.state) {
    case 'cached':
      return `${o.id}: no change since its last pass`;
    case 'blocked':
      return `${o.id}: not run (${o.reason})`;
    case 'passed':
      return `${o.id}: passed in ${took(o)}`;
    default:
      return `${o.id}: failed (${failureDetail(o)}) in ${took(o)}`;
  }
}

/** One line per command, in declaration order. */
export const outcomeLines = (outcomes) => outcomes.map(outcomeLine);

/** The output of every failed command, in declaration order. */
export const failureTails = (outcomes) =>
  outcomes
    .filter((o) => o.state === 'failed' && o.tail && o.failure?.exitKind !== 'spawn-error')
    .map((o) => `${o.id} output:\n${o.tail}`);

function diagnose(why, level, policy, message) {
  switch (why) {
    case 'aborted':
      return 'Verification was cancelled; nothing was recorded.';
    case 'contended':
      return CONTENDED;
    case 'unstable':
      return 'The content, HEAD, branch, base or config changed during verification; nothing was recorded. Run it again.';
    case 'deadline':
      return level === 'turn-end'
        ? `Verification timed out. Run ${RUN_CLI} task-end to retry with the longer budget.`
        : `Verification timed out after ${policy.gates[level].timeoutSeconds} s. Raise verify-gate.gates.task-end.timeoutSeconds or move the slowest check to CI.`;
    default:
      return `Verification could not start from this checkout: ${message}`;
  }
}

// ---- one run ------------------------------------------------------------------------------------

const readSection = (ctx) => (ctx.readSection ? ctx.readSection() : readHarnessConfig(ctx.repoRoot)[TOOL]);

// The policy the repository has now; one that no longer parses is a changed input.
function currentPolicy(ctx) {
  try {
    const section = readSection(ctx);
    if (isTiered(section)) return parseLevels(section);
  } catch {}
  throw new Incomplete('unstable');
}

function assertInTime(ctx) {
  if (ctx.signal.aborted) throw new Incomplete('aborted');
  if (ctx.clock.now() >= ctx.deadline) throw new Incomplete('deadline');
}

const inputsOf = (policy, ctx) =>
  capture(ctx.repoRoot, ctx.stateDir, policy, ctx.spawn, ctx.signal, ctx.clock, ctx.deadline);

const cleanCheckout = (inputs, ctx) =>
  isClean(ctx.repoRoot, ctx.stateDir, inputs, boundedSpawn(ctx.spawn, ctx.signal, ctx.clock, ctx.deadline));

// A crashed run's private folders; its lock is free, so nothing reads them.
function sweep(stateDir) {
  for (const name of readdirSync(stateDir))
    if (name.startsWith(RUN_DIR)) rmSync(join(stateDir, name), { recursive: true, force: true });
}

function elapsedMs(outcomes) {
  const ran = outcomes.filter((o) => o.startedAt !== undefined);
  if (!ran.length) return undefined;
  return Math.round(Math.max(...ran.map((o) => o.endedAt)) - Math.min(...ran.map((o) => o.startedAt)));
}

function statusOf(outcomes) {
  if (outcomes.some((o) => o.state === 'failed')) return 'failed';
  return outcomes.some((o) => o.state === 'passed') ? 'passed' : 'skipped';
}

// ---- the guard ----------------------------------------------------------------------------------

// The guard and what this run is judged by, once its inputs are read.

async function watchRun(policy, inputs, ctx) {
  const spawn = boundedSpawn(ctx.spawn, ctx.signal, ctx.clock, ctx.deadline);
  const git = gitRunner({ repoRoot: ctx.repoRoot, stateDir: ctx.stateDir, spawn, signal: ctx.signal });
  const { branch, head, base } = inputs;
  const where = async () => ({ branch, head, base, ref: policy.base });
  const guard = await loadGuard({ repoRoot: ctx.repoRoot, dir: ctx.stateDir, git, where });
  return { guard, start: contentOf(ctx.repoRoot, scopeOf(policy), inputs.blobs) };
}

// Publishes what the run proved, unless what it is judged by changed after a failure.
async function publish(level, ctx, attempt, outcomes, { guard, start }, now, clean) {
  const flagged = await judge(guard, contentOf(ctx.repoRoot, start.scope, now.blobs));
  assertInTime(ctx);
  if (flagged) return flagged;
  if (statusOf(outcomes) !== 'failed') closeBaseline(guard, level);
  const passed = outcomes.filter((o) => o.state === 'passed').map((o) => o.id);
  finish(attempt, passed, level, clean);
  return null;
}

// Records a failure and tells the caller how the run ended.
async function ending(level, ctx, outcomes, { guard, start }, flagged) {
  const status = statusOf(outcomes);
  if (status === 'failed') {
    await recordFailure(guard, start, level);
    await ctx.onStableFailure?.(outcomes);
    return status;
  }
  if (!flagged) return status;
  await ctx.onFlagged?.(flagged);
  return 'flagged';
}

// Fills `outcomes` as soon as the commands are over, so an incomplete run still tells what started.
async function complete(policy, level, ctx, outcomes, watched) {
  sweep(ctx.stateDir);
  const inputs = await inputsOf(policy, ctx);
  const watch = await watchRun(policy, inputs, ctx);
  watched.run = watch;
  const attempt = begin(ctx.stateDir, inputs, select(policy, 'task-end'), select(policy, level));
  outcomes.push(...(await schedule(select(policy, level), attempt, ctx)));
  if (outcomes.some((o) => o.exitKind === 'aborted')) throw new Incomplete('aborted');
  if (outcomes.some((o) => o.exitKind === 'timeout')) throw new Incomplete(ctx.signal.aborted ? 'aborted' : 'deadline');
  assertInTime(ctx);
  const now = attempt.pending.size ? await inputsOf(currentPolicy(ctx), ctx) : inputs;
  if (!sameInputs(inputs, now)) throw new Incomplete('unstable');
  const clean = level === 'task-end' && (await cleanCheckout(inputs, ctx));
  assertInTime(ctx);
  const flagged = await publish(level, ctx, attempt, outcomes, watch, now, clean);
  const status = await ending(level, ctx, outcomes, watch, flagged);
  const dirty = level === 'task-end' && !clean && (status === 'passed' || status === 'skipped');
  return { level, status, outcomes, diagnostic: '', dirty, ...(flagged ? { flagged } : {}) };
}

// Cancellation and the deadline explain whatever else went wrong after them.
function causeOf(err, ctx) {
  if (ctx.signal.aborted) return new Incomplete('aborted');
  if (ctx.clock.now() >= ctx.deadline) return new Incomplete('deadline');
  if (err instanceof Incomplete) return err;
  if (err instanceof InputError) return new Incomplete(err.input, err.message);
  return new Incomplete('state', errText(err));
}

function chargeKey(why, level) {
  if (why === 'deadline') return `deadline:${level}`;
  return why === 'base' || why === 'path' || why === 'state' ? `input:${why}` : null;
}

/** Runs `level` once; the budget covers the wait for the lock too. */
export async function runTier(policy, level, context) {
  const budget = context.clock.now() + policy.gates[level].timeoutSeconds * 1000;
  const ctx = { ...context, deadline: Math.min(context.deadline, budget) };
  const { lock, signal, clock, stateDir } = ctx;
  const outcomes = [];
  const incomplete = ({ why, message }) => ({
    level,
    status: 'incomplete',
    outcomes,
    cause: why,
    diagnostic: diagnose(why, level, policy, message),
  });
  mkdirSync(stateDir, { recursive: true });
  const held = await waitLock(lock, stateDir, ctx.deadline, { signal, clock });
  if (!held) return incomplete(new Incomplete(signal.aborted ? 'aborted' : 'contended'));
  const watched = {};
  try {
    const result = await complete(policy, level, ctx, outcomes, watched);
    return { ...result, elapsedMs: elapsedMs(outcomes) };
  } catch (err) {
    const cause = causeOf(err, ctx);
    if (cause.why === 'deadline' && watched.run) await recordFailure(watched.run.guard, watched.run.start, level);
    const key = chargeKey(cause.why, level);
    if (key) await ctx.onIncomplete?.(key);
    return { ...incomplete(cause), elapsedMs: elapsedMs(outcomes) };
  } finally {
    await held.release();
  }
}

// ---- the proofs ---------------------------------------------------------------------------------

const GAPS = {
  'turn-end': { none: 'no fast pass', head: 'HEAD changed', inputs: 'verification inputs changed' },
  'task-end': { none: 'no task-end pass', head: 'HEAD changed', inputs: 'verification inputs changed' },
};

async function gapOf(policy, level, ctx) {
  const inputs = await inputsOf(policy, ctx);
  if (level === 'task-end' && !(await cleanCheckout(inputs, ctx))) return 'dirty checkout';
  const gap = evidence(ctx.stateDir, inputs, select(policy, level), level);
  return gap && GAPS[level][gap];
}

/** null when `level` is proved for the current checkout, else the first reason; starts no command. */
export async function tierProof(section, level, ctx) {
  const say = (reason) => `${TIER_PROOFS[level]}: ${reason}`;
  const until = Math.min(ctx.clock.now() + PROOF_WAIT_MS, ctx.deadline - PROOF_MARGIN_MS);
  const held = await waitLock(ctx.lock, ctx.stateDir, until, { signal: ctx.signal, clock: ctx.clock });
  if (!held) return say('verification is running');
  try {
    const gap = await gapOf(parseLevels(section), level, ctx);
    return gap && say(gap);
  } catch (err) {
    return say(`inputs unavailable: ${errText(err)}`);
  } finally {
    await held.release();
  }
}
