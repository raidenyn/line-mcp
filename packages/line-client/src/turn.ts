import { addAbortListener } from 'node:events';
import { LineTimeoutError } from './errors';

export interface TurnOptions {
  limitMs: number;
  /** The caller gives up when it aborts. */
  signal?: AbortSignal;
}

/**
 * The right to work for one caller until the work is done, the time limit passes or the caller gives up. Work that
 * goes on after that does nothing: every step that sends, changes the session or writes calls check() first.
 */
export class Turn {
  /** When set, the caller gets this failure, and not the one of the time limit, if the limit ends the turn. */
  failure: { reason: unknown } | null = null;
  private readonly controller = new AbortController();
  private over: { reason: unknown } | null = null;
  // Why the turn must end, while a renewal or a write still holds it.
  private late: { reason: unknown } | null = null;
  private left: { reason: unknown } | null = null;
  private renewing = false;
  private writing = false;

  /** Aborted when the turn is over. */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Throws when the turn is over. */
  check(): void {
    if (this.over) throw this.over.reason;
  }

  /** Runs a renewal. It is finished for the others also when the caller gives up; the time limit still ends it. */
  async renewal<T>(work: () => Promise<T>): Promise<T> {
    this.check();
    this.renewing = true;
    try {
      return await work();
    } finally {
      this.renewing = false;
      this.endIfDue();
    }
  }

  /** Runs a change of the login with its write to disk. Once begun it is finished, whatever happens. */
  async write<T>(work: () => Promise<T>): Promise<T> {
    this.check();
    this.writing = true;
    try {
      return await work();
    } finally {
      this.writing = false;
      this.endIfDue();
    }
  }

  /** The time limit has passed. Returns whether the turn is over now. */
  expire(reason: unknown): boolean {
    this.late ??= { reason };
    return this.endIfDue();
  }

  /** The caller gave up. Returns whether the turn is over now. */
  leave(reason: unknown): boolean {
    this.left ??= { reason };
    return this.endIfDue();
  }

  /** The work is done. Nothing it left behind may act any more. */
  close(): void {
    this.end({ reason: new Error('The turn is over') });
  }

  private endIfDue(): boolean {
    if (!this.writing) {
      if (this.late) this.end(this.late);
      else if (this.left && !this.renewing) this.end(this.left);
    }
    return this.over !== null;
  }

  private end(why: { reason: unknown }): void {
    if (this.over) return;
    this.over = why;
    this.controller.abort(why.reason);
  }
}

/**
 * Runs `work` as a turn. `answer` is for the caller and settles at once when the caller gives up. `ended` resolves when
 * the turn is over, which is later when a renewal or a write must be finished first.
 */
export function startTurn<T>(
  work: (turn: Turn) => Promise<T>,
  { limitMs, signal }: TurnOptions,
): { answer: Promise<T>; ended: Promise<void> } {
  const turn = new Turn();
  let end!: () => void;
  const ended = new Promise<void>(resolve => { end = resolve; });
  const answer = new Promise<T>((resolve, reject) => {
    const release = (): void => {
      clearTimeout(timer);
      listener?.[Symbol.dispose]();
      end();
    };
    const timer = setTimeout(() => {
      const late = new LineTimeoutError(limitMs);
      if (!turn.expire(late)) return;
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the reason that the work recorded
      reject(turn.failure ? turn.failure.reason : late);
      release();
    }, limitMs);
    const listener = signal && addAbortListener(signal, () => {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the caller's own reason
      reject(signal.reason);
      if (turn.leave(signal.reason)) release();
    });
    work(turn).then(resolve, reject).finally(() => {
      turn.close();
      release();
    });
  });
  return { answer, ended };
}

/** Runs turns one after the other, in the order they came. */
export class TurnQueue {
  private readonly waiting: Array<() => Promise<void>> = [];
  private busy = false;

  /** Waits for its place, then runs `work` as a turn. The time limit starts with the turn. */
  run<T>(work: (turn: Turn) => Promise<T>, options: TurnOptions): Promise<T> {
    const { signal } = options;
    return new Promise<T>((resolve, reject) => {
      signal?.throwIfAborted();
      const start = (): Promise<void> => {
        listener?.[Symbol.dispose]();
        const { answer, ended } = startTurn(work, options);
        answer.then(resolve, reject);
        return ended;
      };
      const listener = signal && addAbortListener(signal, () => {
        this.waiting.splice(this.waiting.indexOf(start), 1);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the caller's own reason
        reject(signal.reason);
      });
      this.waiting.push(start);
      if (!this.busy) void this.runWaiting();
    });
  }

  private async runWaiting(): Promise<void> {
    this.busy = true;
    for (let start = this.waiting.shift(); start; start = this.waiting.shift()) await start();
    this.busy = false;
  }
}
