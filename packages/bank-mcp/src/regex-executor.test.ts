import { afterEach, describe, expect, it, vi } from 'vitest';
import { Worker } from 'node:worker_threads';
import {
  RegexExecutor,
  normalizeRegexTimeoutMs,
} from './regex-executor';
import type { WorkerFactory } from './regex-executor';
import { REGEX_WORKER_SOURCE } from './regex-worker-source';

/** Blocks the thread that runs it. */
const SPIN = 'const spin = (ms) => { const end = performance.now() + ms; while (performance.now() < end); };';

const executors: RegexExecutor[] = [];
function createExecutor(timeoutMs = 1000, workerFactory?: WorkerFactory): RegexExecutor {
  const executor = new RegexExecutor({ timeoutMs, workerFactory });
  executors.push(executor);
  return executor;
}

afterEach(async () => {
  // close() reports degraded executors; individual tests assert that explicitly.
  await Promise.allSettled(executors.splice(0).map((executor) => executor.close()));
});

describe('normalizeRegexTimeoutMs', () => {
  it.each([
    [undefined, 100], [Number.NaN, 100], [0, 10], [9, 10],
    [10, 10], [250, 250], [1000, 1000], [1001, 1000],
  ])('normalizes %s to %s', (input, expected) => {
    expect(normalizeRegexTimeoutMs(input)).toBe(expected);
  });
});

describe('RegexExecutor', () => {
  it('executes named groups, lookarounds, and backreferences with native JS semantics', async () => {
    const executor = createExecutor();
    await expect(executor.exec(
      '(?<word>[A-Z]+):(?=\\k<word>)\\k<word>',
      'u',
      'USD:USD',
      'compatibility pattern',
      ['word'],
    )).resolves.toMatchObject({ groups: { word: 'USD' } });
  });

  it('returns only capture groups the caller requests', async () => {
    const executor = createExecutor();
    const match = await executor.exec(
      '(?<amount>\\d+)-(?<merchant>[A-Za-z]+)',
      's',
      '12-Shop',
      'capture selection',
      ['amount'],
    );
    expect(match).toEqual({ match: '12-Shop', groups: { amount: '12' } });
    expect(match?.groups).not.toHaveProperty('merchant');
  });

  it('bounds replies from adversarial capture amplification', async () => {
    const executor = createExecutor(1000);
    const names = Array.from({ length: 500 }, (_, index) => `capture${index}`);
    const pattern = names.map((name) => `(?<${name}>`).join('') + '.*' + ')'.repeat(names.length);
    const subject = 'x'.repeat(65_536);

    const match = await executor.exec(pattern, 's', subject, 'amplification', ['amount']);

    expect(match?.groups).toEqual({ amount: undefined });
    expect(JSON.stringify(match).length).toBeLessThan(200_000);
  });

  it('rejects match output over the reply budget', async () => {
    const executor = createExecutor(1000);
    await expect(executor.exec(
      '(?=(?<a>.*))(?=(?<b>.*))(?=(?<c>.*))',
      's',
      'x'.repeat(65_536),
      'reply budget',
      ['a', 'b', 'c'],
    )).rejects.toMatchObject({ code: 'output_too_large' });
  });

  it('rejects invalid syntax with pattern context', async () => {
    const executor = createExecutor();
    await expect(executor.validate('([invalid', 's', 'template "bad"')).rejects.toMatchObject({
      name: 'RegexExecutionError',
      code: 'invalid',
      context: 'template "bad"',
    });
  });

  it('rejects oversized patterns and subjects before worker dispatch', async () => {
    const executor = createExecutor();
    await expect(executor.validate('a'.repeat(16_385), 's', 'large pattern'))
      .rejects.toMatchObject({ code: 'pattern_too_large' });
    await expect(executor.test('a', 's', 'a'.repeat(65_537), 'large subject'))
      .rejects.toMatchObject({ code: 'subject_too_large' });
  });

  it.each(['(a|aa)+$', '(a+){10}$'])(
    'times out catastrophic pattern %s',
    async (pattern) => {
      const executor = createExecutor(10);
      await expect(executor.test(pattern, 's', `${'a'.repeat(40)}!`, `pattern ${pattern}`))
        .rejects.toMatchObject({ code: 'timeout' });
    },
  );

  it('keeps the main event loop responsive during catastrophic matching', async () => {
    const executor = createExecutor(1000);
    await executor.validate('safe', 's', 'warm worker');
    let timerFired = false;
    const match = executor.test('(a|aa)+$', 's', `${'a'.repeat(40)}!`, 'responsive test');
    setTimeout(() => { timerFired = true; }, 0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(timerFired).toBe(true);
    await expect(match).rejects.toMatchObject({ code: 'timeout' });
  });

  it('replaces a timed-out worker and runs the next normal job', async () => {
    const executor = createExecutor(1000);
    await expect(executor.test('(a|aa)+$', 's', `${'a'.repeat(40)}!`, 'bad'))
      .rejects.toMatchObject({ code: 'timeout' });
    await expect(executor.test('safe', 's', 'safe', 'good')).resolves.toBe(true);
  });

  it('caps the pending queue at 100 jobs', async () => {
    const executor = createExecutor(1000);
    await executor.validate('safe', 's', 'warm workers');
    const jobs = Array.from({ length: 102 }, () =>
      executor.test('(a|aa)+$', 's', `${'a'.repeat(40)}!`, 'queued').catch((error) => error),
    );
    await expect(executor.test('safe', 's', 'safe', 'overflow'))
      .rejects.toMatchObject({ code: 'busy' });
    await executor.close();
    await Promise.all(jobs);
  });

  it('does not count the start of a worker against the limit', async () => {
    const executor = new RegexExecutor({ timeoutMs: 1000, workerSource: `${SPIN} spin(1500);\n${REGEX_WORKER_SOURCE}` });
    executors.push(executor);
    await expect(executor.test('safe', 's', 'safe', 'slow start')).resolves.toBe(true);
  });

  it('uses a reply that arrived while the main thread was blocked', async () => {
    const executor = createExecutor(1000);
    await executor.validate('safe', 's', 'warm worker');
    // From here the timer runs before the waiting reply is read.
    await new Promise((resolve) => setImmediate(resolve));
    const match = executor.test('safe', 's', 'safe', 'blocked');
    const end = performance.now() + 1500;
    while (performance.now() < end);
    await expect(match).resolves.toBe(true);
  });

  it('rejects a waiting job when a worker fails before it is ready', async () => {
    const executor = new RegexExecutor({ timeoutMs: 1000, workerSource: "throw new Error('start failed');" });
    executors.push(executor);
    await expect(executor.test('safe', 's', 'safe', 'failed start')).rejects.toMatchObject({ code: 'worker_failure' });
  });

  it('reports a worker crash', async () => {
    const crashSource = `
      const { parentPort } = require('node:worker_threads');
      parentPort.once('message', () => process.exit(9));
      parentPort.postMessage({ ready: true });
    `;
    const executor = new RegexExecutor({ timeoutMs: 1000, workerSource: crashSource });
    executors.push(executor);
    await expect(executor.test('a', 's', 'a', 'crash'))
      .rejects.toMatchObject({ code: 'worker_failure' });
  });

  it('closes idempotently and rejects queued work', async () => {
    const executor = createExecutor(1000);
    const active = executor.test('(a|aa)+$', 's', `${'a'.repeat(40)}!`, 'active')
      .catch((error) => error);
    const queued = executor.test('safe', 's', 'safe', 'queued')
      .catch((error) => error);
    await executor.close();
    await expect(active).resolves.toMatchObject({ code: 'closed' });
    await expect(queued).resolves.toMatchObject({ code: 'closed' });
    await expect(executor.close()).resolves.toBeUndefined();
  });

  it('concurrent close calls share one shutdown promise', async () => {
    const executor = createExecutor(1000);
    const active = executor.test('(a|aa)+$', 's', `${'a'.repeat(40)}!`, 'active')
      .catch((error) => error);
    const closeA = executor.close();
    const closeB = executor.close();
    expect(closeA).toBe(closeB);
    await closeA;
    await expect(active).resolves.toMatchObject({ code: 'closed' });
  });

  it('does not spawn a replacement worker before termination settles', async () => {
    const deferreds: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
    const factory: WorkerFactory = (source, options) => {
      const worker = new Worker(source, options);
      const origTerminate = worker.terminate.bind(worker);
      let terminated = false;
      worker.terminate = () => {
        if (terminated) return origTerminate();
        terminated = true;
        const deferred = Promise.withResolvers<void>();
        deferreds.push({
          resolve: () => {
            origTerminate().then(
              () => deferred.resolve(),
              (e) => deferred.reject(e),
            );
          },
          reject: deferred.reject,
        });
        return deferred.promise.then(() => 0, () => 0);
      };
      return worker;
    };
    const executor = createExecutor(1000, factory) as unknown as {
      test(pattern: string, flags: string, subject: string, context: string): Promise<boolean>;
      validate(pattern: string, flags: string, context: string): Promise<void>;
      close(): Promise<void>;
      slots: Array<{ worker: { threadId: number }; replacing: boolean }>;
    };
    await executor.validate('warm1', 's', 'warm1');
    await executor.validate('warm2', 's', 'warm2');
    const initialThreadIds = new Set(executor.slots.map((s) => s.worker.threadId));
    expect(initialThreadIds.size).toBe(2);

    const timeoutJob = executor.test('(a|aa)+$', 's', `${'a'.repeat(40)}!`, 'bad');
    await expect(timeoutJob).rejects.toMatchObject({ code: 'timeout' });

    const replacingSlots = executor.slots.filter((s) => s.replacing);
    expect(replacingSlots.length).toBe(1);

    const currentThreadIds = new Set(executor.slots.map((s) => s.worker.threadId));
    const newWorkers = [...currentThreadIds].filter((id) => !initialThreadIds.has(id));
    expect(newWorkers).toHaveLength(0);

    deferreds[0].resolve();
    await vi.waitFor(() => {
      const threadIds = executor.slots.map((s) => s.worker.threadId);
      expect(threadIds.some((id) => !initialThreadIds.has(id))).toBe(true);
    }, { timeout: 10_000 });
    await expect(executor.test('safe', 's', 'safe', 'good')).resolves.toBe(true);

    for (const d of deferreds) d.resolve();
    const closePromise = executor.close();
    for (const d of deferreds) d.resolve();
    await closePromise;
  });

  it('does not admit jobs beyond the queue cap while a slot is replacing', async () => {
    const deferreds: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
    const factory: WorkerFactory = (source, options) => {
      const worker = new Worker(source, options);
      const origTerminate = worker.terminate.bind(worker);
      let terminated = false;
      worker.terminate = () => {
        if (terminated) return origTerminate();
        terminated = true;
        const deferred = Promise.withResolvers<void>();
        deferreds.push({
          resolve: () => {
            origTerminate().then(
              () => deferred.resolve(),
              (e) => deferred.reject(e),
            );
          },
          reject: deferred.reject,
        });
        return deferred.promise.then(() => 0, () => 0);
      };
      return worker;
    };
    const executor = createExecutor(1000, factory) as unknown as {
      test(pattern: string, flags: string, subject: string, context: string): Promise<boolean>;
      validate(pattern: string, flags: string, context: string): Promise<void>;
      close(): Promise<void>;
      slots: Array<{ replacing: boolean }>;
      queue: unknown[];
    };
    await executor.validate('warm1', 's', 'warm1');
    await executor.validate('warm2', 's', 'warm2');

    const t1 = executor.test('(a|aa)+$', 's', `${'a'.repeat(40)}!`, 'bad1').catch((e) => e);
    const t2 = executor.test('(a|aa)+$', 's', `${'a'.repeat(40)}!`, 'bad2').catch((e) => e);
    await Promise.all([t1, t2]);

    expect(executor.slots.every((s) => s.replacing)).toBe(true);

    const jobs: Promise<boolean>[] = [];
    for (let i = 0; i < 100; i++) {
      const p = executor.test('safe', 's', 'safe', `queued ${i}`);
      p.catch(() => {});
      jobs.push(p);
    }
    expect(executor.queue).toHaveLength(100);

    await expect(executor.test('safe', 's', 'safe', 'overflow'))
      .rejects.toMatchObject({ code: 'busy' });
    expect(executor.queue).toHaveLength(100);

    for (const d of deferreds) d.resolve();
    const closePromise = executor.close();
    for (const d of deferreds) d.resolve();
    await closePromise;
    await Promise.allSettled(jobs);
  });

  it('degrades on sync workerFactory error, terminating started workers', async () => {
    const terminated: Worker[] = [];
    let factoryCalls = 0;
    const factory: WorkerFactory = (source, options) => {
      factoryCalls++;
      if (factoryCalls === 2) throw new Error('simulated construction failure');
      const worker = new Worker(source, options);
      const origTerminate = worker.terminate.bind(worker);
      worker.terminate = () => {
        terminated.push(worker);
        return origTerminate();
      };
      return worker;
    };
    const executor = createExecutor(1000, factory) as unknown as {
      test(pattern: string, flags: string, subject: string, context: string): Promise<boolean>;
      validate(pattern: string, flags: string, context: string): Promise<void>;
      close(): Promise<void>;
    };

    const warm = executor.validate('warm1', 's', 'warm1').catch((error) => error);

    await expect(executor.test('safe', 's', 'safe', 'future'))
      .rejects.toMatchObject({ code: 'worker_failure' });

    expect(factoryCalls).toBe(2);
    expect(terminated).toHaveLength(1);

    const closeA = executor.close();
    const closeB = executor.close();
    expect(closeA).toBe(closeB);
    await expect(closeA).rejects.toThrow('simulated construction failure');
    await warm;
  });

  it('degrades and terminates surviving workers when replacement construction fails', async () => {
    const terminated: Worker[] = [];
    let factoryCalls = 0;
    const factory: WorkerFactory = (source, options) => {
      factoryCalls++;
      if (factoryCalls > 2) throw new Error('replacement construction failed');
      const worker = new Worker(source, options);
      const origTerminate = worker.terminate.bind(worker);
      worker.terminate = () => {
        terminated.push(worker);
        return origTerminate();
      };
      return worker;
    };
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => { rejections.push(reason); };
    process.on('unhandledRejection', onRejection);
    try {
      const executor = createExecutor(1000, factory) as unknown as {
        test(pattern: string, flags: string, subject: string, context: string): Promise<boolean>;
        validate(pattern: string, flags: string, context: string): Promise<void>;
        close(): Promise<void>;
        degraded: boolean;
        slots: Array<{ worker: Worker; ready: boolean; active?: unknown }>;
        replace(index: number, worker: Worker): void;
      };

      await executor.validate('warm1', 's', 'warm1');
      await executor.validate('warm2', 's', 'warm2');
      await vi.waitFor(() => {
        expect(executor.slots.every((slot) => slot.ready)).toBe(true);
      }, { timeout: 10_000 });
      expect(factoryCalls).toBe(2);
      const workers = executor.slots.map((slot) => slot.worker);

      // Put the long-running match on one slot and replace the other, so the
      // worker that survives the failed replacement is the busy one.
      const blocked = executor.test('(a+)+$', 's', `${'a'.repeat(40)}!`, 'blocked');
      const busyIndex = executor.slots.findIndex((slot) => slot.active !== undefined);
      expect(busyIndex).toBeGreaterThanOrEqual(0);
      const otherIndex = busyIndex === 0 ? 1 : 0;
      executor.replace(otherIndex, workers[otherIndex]);

      await expect(blocked).rejects.toMatchObject({ code: 'worker_failure' });
      expect(executor.degraded).toBe(true);
      expect(terminated).toEqual(expect.arrayContaining([workers[busyIndex], workers[otherIndex]]));
      await expect(executor.test('safe', 's', 'safe', 'after'))
        .rejects.toMatchObject({ code: 'worker_failure' });
      await expect(executor.close()).rejects.toThrow('replacement construction failed');

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(rejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  it('keeps an error listener while retiring workers during degradation', async () => {
    const pending: Array<() => void> = [];
    let factoryCalls = 0;
    const factory: WorkerFactory = (source, options) => {
      factoryCalls++;
      if (factoryCalls > 2) throw new Error('replacement construction failed');
      const worker = new Worker(source, options);
      const origTerminate = worker.terminate.bind(worker);
      worker.terminate = () => {
        const deferred = Promise.withResolvers<number>();
        pending.push(() => { void origTerminate().then(deferred.resolve, deferred.reject); });
        return deferred.promise;
      };
      return worker;
    };
    const executor = createExecutor(1000, factory) as unknown as {
      test(pattern: string, flags: string, subject: string, context: string): Promise<boolean>;
      validate(pattern: string, flags: string, context: string): Promise<void>;
      close(): Promise<void>;
      degraded: boolean;
      slots: Array<{ worker: Worker }>;
      replace(index: number, worker: Worker): void;
    };

    await executor.validate('warm1', 's', 'warm1');
    await executor.validate('warm2', 's', 'warm2');
    expect(factoryCalls).toBe(2);
    const workers = executor.slots.map((slot) => slot.worker);

    try {
      executor.replace(0, workers[0]);
      await vi.waitFor(() => expect(pending).toHaveLength(1), { timeout: 10_000 });
      pending[0]();
      await vi.waitFor(() => expect(executor.degraded).toBe(true), { timeout: 10_000 });
      await vi.waitFor(() => expect(pending).toHaveLength(2), { timeout: 10_000 });

      // A worker can deliver a queued error (for example on heap exhaustion)
      // before its termination settles. Without a listener Node rethrows it as
      // an uncaught exception and the process exits.
      expect(workers[1].listenerCount('error')).toBe(1);
      expect(() => workers[1].emit('error', new Error('late worker error'))).not.toThrow();
    } finally {
      for (const release of pending.splice(0)) release();
    }
    await expect(executor.close()).rejects.toThrow('replacement construction failed');
  });

  it('keeps an error listener while retiring workers during close', async () => {
    const pending: Array<() => void> = [];
    const factory: WorkerFactory = (source, options) => {
      const worker = new Worker(source, options);
      const origTerminate = worker.terminate.bind(worker);
      worker.terminate = () => {
        const deferred = Promise.withResolvers<number>();
        pending.push(() => { void origTerminate().then(deferred.resolve, deferred.reject); });
        return deferred.promise;
      };
      return worker;
    };
    const executor = createExecutor(1000, factory);
    await executor.validate('warm', 's', 'warm');
    const worker = (executor as unknown as { slots: Array<{ worker: Worker }> }).slots[0].worker;

    const closing = executor.close();
    try {
      await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0), { timeout: 10_000 });
      expect(worker.listenerCount('error')).toBe(1);
      expect(() => worker.emit('error', new Error('late worker error'))).not.toThrow();
    } finally {
      for (const release of pending.splice(0)) release();
    }
    await closing;
  });
});