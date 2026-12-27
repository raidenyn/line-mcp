import { RegexExecutionError, type RegexExecutorPort } from '../regex-executor';
import { filterByTime, templateRevision, type TemplateSet, type TemplateStore } from '../template-store';
import { matchTemplate } from '../transaction-parser';
import { compareMessages, type RecordedMessage } from './compare';
import { readFacts } from './facts';
import type { FoundMessages, IngestOutcome, LedgerSource, LedgerStore } from './ledger-store';
import { FAILURE_LIMIT, checkWrite, type TemplateEffect, type WriteSnapshot } from './template-check';
import { askRates, type RateAnswer, type RateKey, type RateLookup } from './rates';
import { isLineSource, type RangeResult, type SourceError, type SourcePort } from './source-port';
import { normalizeTimezone } from './validation';
import { needsRate } from './valuation';

/** Recorded failures tried again per source and refresh. */
export const RETRY_LIMIT = 5;

export { FAILURE_LIMIT };

/** The longest time one tool call waits for LINE, over all its sources. */
export const FETCH_WAIT_MS = 15_000;
/**
 * How long a fetch holds back the next one of its owner. A token refresh, the
 * first thing a fetch may do, is over or still shared by then.
 */
export const FETCH_STAGGER_MS = 5_000;
/** The longest time one fetch may take, so a hung connection ends. */
export const FETCH_LIMIT_MS = 10 * 60_000;
/** How long the result of a re-request waits for the call that asks for it again. */
export const ANSWER_KEEP_MS = 10 * 60_000;
const STOPPING_MESSAGE = 'The server is stopping';
const LATE_MESSAGE = 'LINE did not answer in time; ask again later';

const DEFAULT_INTERVAL_MS = 3_600_000;
const MIN_INTERVAL_MS = 60_000;
const MAX_INTERVAL_MS = 86_400_000;

/** The timer's interval: the default for no number, else held between one minute and one day. */
export function normalizeRefreshIntervalMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_INTERVAL_MS;
  return Math.min(Math.max(Math.floor(value), MIN_INTERVAL_MS), MAX_INTERVAL_MS);
}

export interface RefresherOptions {
  store: LedgerStore;
  /** The source port of one owner; the timer has no request, so the owner is all it gets. */
  openPort: (owner: string) => SourcePort;
  templates: Pick<TemplateStore, 'load'>;
  regex: RegexExecutorPort;
  /** Asked for the rates that the transactions of a refresh need. */
  rates: RateLookup;
  /** One line per problem, without chat ids, message text or templates. */
  log?: (line: string) => void;
}

export interface SourceRefresh {
  provider: 'line';
  source_id: string;
  /** The last successful catch-up, epoch milliseconds. */
  last_caught_up_at: number | null;
  error: SourceError | null;
  /** Messages on which a template failed to run in this refresh. */
  failed_reads: number;
}

/** A time range, both ends included, in epoch milliseconds. */
export interface TimeRange {
  sinceMs: number;
  untilMs: number;
}

export type RangeRequestResult =
  | {
      ok: true;
      /** Text and flex messages the source served from the range. */
      messagesFound: number;
      /** Transactions these messages have added since the re-request started. */
      transactionsAdded: number;
      reachedStart: boolean;
    }
  | { ok: false; error: SourceError };

const logToStderr = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

/** What a refresh knows about the fetch of one source when it stops waiting. */
interface FetchState {
  key: string;
  /** Later news of a source has a higher number; older news never replaces it. */
  order: number;
  result: { ok: true; caughtUpAt: number } | { ok: false; error: SourceError };
  /** `false` when the server stopped the fetch, which says nothing about the source. */
  keep: boolean;
}

interface RunningFetch {
  key: string;
  order: number;
  /** Refreshes that will publish the result themselves. */
  waiting: number;
  done: Promise<FetchState>;
}

/** A re-request that runs, or whose result no call has taken yet. */
interface RangeRequest {
  waiting: number;
  done: Promise<RangeRequestResult>;
}

/** One try to fetch a range; a catch-up of the source stops it. */
interface RangeAttempt {
  pause: AbortController;
  ended: Promise<void>;
}

const noop = (): void => {};

/**
 * The refresh entry point, one per server: fetches sources, reads the messages
 * that are new or changed since the ledger recorded them, and publishes
 * everything in one database transaction. Tools call this and never the source port.
 *
 * A fetch outlives the call that started it. Later calls share it, and when
 * every caller has left it stores its own result. Templates run in worker
 * threads and rates come from a service, so all reading and asking happens
 * before the write. One compare runs per owner at a time: an overlapping one
 * waits and then compares with what the first one wrote. No compare waits for
 * LINE.
 */
export class LedgerRefresher {
  private readonly fetches = new Map<string, RunningFetch>();
  /** Per owner, when the fetch after the last one may start. */
  private readonly queues = new Map<string, Promise<void>>();
  /** Re-requests by owner, source and range. */
  private readonly requests = new Map<string, RangeRequest>();
  /** Per owner, when the re-request after the last one may fetch. */
  private readonly rangeQueues = new Map<string, Promise<void>>();
  /** Running range fetches by owner and source. */
  private readonly attempts = new Map<string, RangeAttempt>();
  /** The order number of the last news stored per source. */
  private readonly published = new Map<string, number>();
  /** Everything that may still use the stores. */
  private readonly active = new Set<Promise<unknown>>();
  private readonly stopping = new AbortController();
  private readonly log: (line: string) => void;
  /** The last effect of each owner, so that a confirmation and a page do not check again. */
  private readonly effects = new Map<string, { token: string; effect: TemplateEffect }>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private timedRun: Promise<void> | undefined;
  private lastOrder = 0;

  constructor(private readonly options: RefresherOptions) {
    this.log = options.log ?? logToStderr;
  }

  /** `waitMs` is the longest wait for all fetches together; `null` means no limit. */
  refresh(
    owner: string,
    sources: readonly LedgerSource[],
    waitMs: number | null = FETCH_WAIT_MS,
  ): Promise<SourceRefresh[]> {
    return this.track((async () => {
      const port = this.options.openPort(owner);
      // A source without a chat is never fetched, only valued late.
      const lines = sources.filter(isLineSource);
      const valued = sources.filter((source) => !isLineSource(source));
      const states = await this.wait(lines.map((source) => this.fetch(owner, source, port)), waitMs);
      return (await this.ingest(owner, port, lines, states, { valued })).refreshed;
    })());
  }

  /**
   * Fetches one range of a source again, then compares and publishes. It never
   * touches the times and errors of the catch-up. `null` means that the wait is
   * over and the re-request goes on; the same call later takes its result, once.
   */
  requestRange(
    owner: string,
    source: LineLedgerSource,
    range: TimeRange,
    waitMs: number = FETCH_WAIT_MS,
  ): Promise<RangeRequestResult | null> {
    return this.track((async () => {
      const id = JSON.stringify([owner, source.provider, source.source_id, range.sinceMs, range.untilMs]);
      const request = this.requests.get(id) ?? this.startRequest(id, owner, source, range);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
      let taken = true;
      request.waiting += 1;
      try {
        const result = await Promise.race([request.done, deadline]);
        taken = result !== null;
        return result;
      } finally {
        clearTimeout(timer);
        request.waiting -= 1;
        if (taken) this.forgetRequest(id, request);
      }
    })());
  }

  /**
   * Checks a template write against the recorded messages. `retryFailed` works
   * out a kept effect with failing templates again: a timeout can come from a busy machine.
   */
  templateEffect(owner: string, snapshot: WriteSnapshot, { retryFailed = false } = {}): Promise<TemplateEffect> {
    const kept = this.effects.get(owner);
    if (kept?.token === snapshot.token && !(retryFailed && kept.effect.failing.length > 0)) {
      return Promise.resolve(kept.effect);
    }
    return this.track((async () => {
      const effect = await checkWrite(this.options.store, this.options.regex, owner, snapshot);
      this.effects.set(owner, { token: snapshot.token, effect });
      return effect;
    })());
  }

  /** Refreshes every source of every owner each `intervalMs`, the first time after one interval. */
  start(intervalMs: number): void {
    if (this.timer || this.stopping.signal.aborted) return;
    this.timer = setInterval(() => {
      this.timedRun ??= this.refreshAll().finally(() => { this.timedRun = undefined; });
    }, intervalMs);
  }

  /** Ends the timer and the running fetches, then waits until nothing uses the stores. */
  async close(): Promise<void> {
    clearInterval(this.timer);
    this.stopping.abort();
    while (this.active.size > 0) await Promise.allSettled(this.active);
  }

  private async refreshAll(): Promise<void> {
    try {
      await Promise.all(this.options.store.owners().map(async (owner) => {
        try {
          await this.refresh(owner, this.options.store.listSources(owner).sources, null);
        } catch (error) {
          this.logFailure(error);
        }
      }));
    } catch (error) {
      this.logFailure(error);
    }
  }

  private startRequest(id: string, owner: string, source: LineLedgerSource, range: TimeRange): RangeRequest {
    const run = async (): Promise<RangeRequestResult> => {
      const { store } = this.options;
      const port = this.options.openPort(owner);
      const afterSeq = store.lastSeq(owner);
      const result = await this.fetchRange(owner, source, range, port);
      if (!result.ok) {
        this.log(`ledger source ${store.sourceNumber(owner, source)}: re-request failed (${result.error.code})`);
        await this.ingest(owner, port, [source], []);
        return result;
      }
      const ids = result.messages.map((message) => message.id);
      const { added } = await this.ingest(owner, port, [source], [], { found: { source, ids, afterSeq } });
      return { ok: true, messagesFound: ids.length, transactionsAdded: added, reachedStart: result.reachedStart };
    };
    const request: RangeRequest = { waiting: 0, done: this.track(run()) };
    this.requests.set(id, request);
    request.done.catch((error: unknown) => {
      if (request.waiting === 0) this.logFailure(error);
    }).finally(() => {
      setTimeout(() => this.forgetRequest(id, request), ANSWER_KEEP_MS).unref();
    });
    return request;
  }

  private forgetRequest(id: string, request: RangeRequest): void {
    if (this.requests.get(id) === request) this.requests.delete(id);
  }

  /**
   * Fetches a range when no other range of the owner and no catch-up of the
   * source is being fetched. A catch-up that comes meanwhile goes first: it
   * stops this fetch, which then starts again within the same time limit.
   */
  private async fetchRange(owner: string, source: LineLedgerSource, range: TimeRange, port: SourcePort): Promise<RangeResult> {
    const key = fetchKey(owner, source);
    const before = this.rangeQueues.get(owner) ?? Promise.resolve();
    let letNextStart!: () => void;
    this.rangeQueues.set(owner, new Promise<void>((resolve) => { letNextStart = resolve; }));
    await before;
    let endAt: number | undefined;
    try {
      for (;;) {
        for (let running = this.fetches.get(key); running; running = this.fetches.get(key)) {
          await running.done.then(noop, noop);
        }
        endAt ??= Date.now() + FETCH_LIMIT_MS;
        const limit = endAt;
        const pause = new AbortController();
        const signal = AbortSignal.any([this.stopping.signal, pause.signal]);
        const fetched = this.inTurn(owner, async (): Promise<RangeResult> => signal.aborted
          ? { ok: false, error: { code: 'unavailable', message: this.stopping.signal.aborted ? STOPPING_MESSAGE : 'The range could not be fetched in time' } }
          : port.fetchRange(source, range.sinceMs, range.untilMs, Math.max(0, limit - Date.now()), signal));
        this.attempts.set(key, { pause, ended: fetched.then(noop, noop) });
        let result: RangeResult;
        try {
          result = await fetched;
        } finally {
          this.attempts.delete(key);
        }
        const paused = pause.signal.aborted && !this.stopping.signal.aborted && Date.now() < limit;
        if (result.ok || !paused) return result;
      }
    } finally {
      letNextStart();
    }
  }

  /** Runs a fetch when the owner's fetch before it has ended or has run for the stagger. */
  private async inTurn<T>(owner: string, work: () => Promise<T>): Promise<T> {
    const before = this.queues.get(owner) ?? Promise.resolve();
    let letNextStart!: () => void;
    this.queues.set(owner, new Promise<void>((resolve) => { letNextStart = resolve; }));
    await before;
    const stagger = setTimeout(letNextStart, FETCH_STAGGER_MS);
    try {
      return await work();
    } finally {
      clearTimeout(stagger);
      letNextStart();
    }
  }

  /**
   * The running fetch of the source, or a new one. It starts when the owner's
   * fetch before it has ended or has run for the stagger, so one slow chat does
   * not keep the others from being fetched.
   */
  private fetch(owner: string, source: LineLedgerSource, port: SourcePort): RunningFetch {
    const key = fetchKey(owner, source);
    const running = this.fetches.get(key);
    if (running) return running;

    this.lastOrder += 2;
    const order = this.lastOrder;
    const attempt = this.attempts.get(key);
    attempt?.pause.abort();
    const fetch: RunningFetch = {
      key,
      order,
      waiting: 0,
      done: this.track(this.inTurn(owner, async () => {
        try {
          await attempt?.ended;
          let state: FetchState;
          try {
            state = await this.callPort(key, order + 1, source, port);
          } catch (error) {
            if (fetch.waiting > 0) throw error;
            this.logFailure(error);
            state = {
              key,
              order: order + 1,
              result: { ok: false, error: { code: 'unavailable', message: 'The fetched messages could not be stored' } },
              keep: true,
            };
          }
          // Every call that wanted this result has answered without it.
          if (fetch.waiting === 0 && state.keep) {
            this.track(this.ingest(owner, port, [source], [state])).catch((error: unknown) => this.logFailure(error));
          }
          return state;
        } finally {
          this.fetches.delete(key);
        }
      })),
    };
    this.fetches.set(key, fetch);
    return fetch;
  }

  private async callPort(key: string, order: number, source: LineLedgerSource, port: SourcePort): Promise<FetchState> {
    const { signal } = this.stopping;
    const result: FetchState['result'] = signal.aborted
      ? { ok: false, error: { code: 'unavailable', message: STOPPING_MESSAGE } }
      : await port.catchUp(source, FETCH_LIMIT_MS, signal);
    return { key, order, result, keep: result.ok || !signal.aborted };
  }

  private async wait(fetches: readonly RunningFetch[], waitMs: number | null): Promise<FetchState[]> {
    let waiting = true;
    // Runs in the timer itself, so a fetch that ends later always sees who left.
    const leave = (): void => {
      if (!waiting) return;
      waiting = false;
      for (const fetch of fetches) fetch.waiting -= 1;
    };
    for (const fetch of fetches) fetch.waiting += 1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<undefined>((resolve) => {
      if (waitMs !== null) timer = setTimeout(() => { leave(); resolve(undefined); }, waitMs);
    });
    try {
      return await Promise.all(fetches.map(async ({ key, order, done }): Promise<FetchState> =>
        await Promise.race([done, deadline]) ?? {
          key,
          order,
          result: { ok: false, error: { code: 'unavailable', message: LATE_MESSAGE } },
          keep: true,
        }));
    } finally {
      clearTimeout(timer);
      leave();
    }
  }

  /**
   * Reads what is new in the sources and publishes it with the news of their
   * catch-ups, or with what a re-request found, which has no `states`.
   */
  private async ingest(
    owner: string,
    port: SourcePort,
    asked: readonly LineLedgerSource[],
    states: readonly FetchState[],
    { found, valued = [] }: { found?: FoundMessages; valued?: readonly LedgerSource[] } = {},
  ): Promise<{ refreshed: SourceRefresh[]; added: number }> {
    const { store } = this.options;
    return store.oneAtATime(owner, async () => {
      // Read again: the owner may have changed a source while its fetch ran.
      const sources = asked.map(({ source_id }) => store.getSource(owner, 'line', source_id).source);
      states.forEach(({ result, keep }, index) => {
        if (!result.ok && keep) {
          this.log(`ledger source ${store.sourceNumber(owner, sources[index])}: catch-up failed (${result.error.code})`);
        }
      });

      const outcomes: IngestOutcome[] = [];
      const failedReads: number[] = [];
      const revisions: Array<{ source: LedgerSource; revision: string }> = [];
      const unread: Array<{ source: LedgerSource; since: number | null }> = [];
      for (const source of sources) {
        const read = await readSource(this.options, port, owner, source, this.log);
        outcomes.push(...read.outcomes);
        if (read.revision !== null) revisions.push({ source, revision: read.revision });
        unread.push({ source, since: read.unreadSince });
        const failed = read.outcomes.filter((outcome) => outcome.result === 'failed').length;
        failedReads.push(failed);
        if (failed > 0) this.log(`ledger source ${store.sourceNumber(owner, source)}: ${failed} message(s) could not be read`);
      }

      const position = new Map<unknown, number>(sources.map((source, index) => [source, index]));
      outcomes.sort((a, b) =>
        a.message.createdAtMs - b.message.createdAtMs
        || position.get(a.source)! - position.get(b.source)!
        || (a.message.id < b.message.id ? -1 : a.message.id > b.message.id ? 1 : 0));

      // Every success counts for the time, which the store never sets back; the
      // error shows only the latest news.
      const caughtUp = states.flatMap(({ result }, index) =>
        result.ok ? [{ source: sources[index], at: result.caughtUpAt }] : []);
      const news = states.map((state, index) => ({ ...state, source: sources[index] }))
        .filter(({ key, order, keep }) => keep && order >= (this.published.get(key) ?? 0));
      const rates = await this.lookUpRates(owner, [...sources, ...valued], outcomes);
      const added = store.publishRefresh(owner, caughtUp, outcomes, news.map(({ source, result }) =>
        ({ source, error: result.ok ? null : result.error })), rates, [...sources, ...valued], found, revisions, unread);
      for (const { key, order } of news) this.published.set(key, order);

      const refreshed = states.map(({ result }, index) => {
        const { provider, source_id } = sources[index];
        return {
          provider,
          source_id,
          last_caught_up_at: store.getSource(owner, provider, source_id).source.last_caught_up_at,
          error: result.ok ? null : result.error,
          failed_reads: failedReads[index],
        };
      });
      return { refreshed, added };
    });
  }

  /**
   * Asks for the rates of `keys` that are not stored and runs `write` with the answers at once. A stopping server
   * ends the lookups and waits for the write.
   */
  withRates<T>(owner: string, keys: readonly RateKey[], write: (rates: readonly RateAnswer[]) => T): Promise<T> {
    return this.track((async () => {
      const { store, rates } = this.options;
      const base = store.getSettings(owner).base_currency;
      return write(await askRates(rates, base, store.ratesToAsk(owner, [], keys), this.stopping.signal));
    })());
  }

  /** Asks for the rates that the outcomes and the unvalued transactions of the sources need. */
  private lookUpRates(owner: string, sources: readonly LedgerSource[], outcomes: readonly IngestOutcome[]) {
    const { store, rates } = this.options;
    const base = store.getSettings(owner).base_currency;
    const read = outcomes.flatMap(({ result }): RateKey[] =>
      result !== null && result !== 'failed' && needsRate(result.facts, result.account, base)
        ? [{ date: result.facts.date, currency: result.facts.currency }]
        : []);
    // A stopping server waits for this write, so the stop also ends the lookups.
    return askRates(rates, base, store.ratesToAsk(owner, sources, read), this.stopping.signal);
  }

  private track<T>(work: Promise<T>): Promise<T> {
    this.active.add(work);
    const forget = (): void => { this.active.delete(work); };
    work.then(forget, forget);
    return work;
  }

  /** The message of an unexpected error may quote private data, so only its kind is logged. */
  private logFailure(error: unknown): void {
    this.log(`ledger refresh in the background failed (${error instanceof Error ? error.name : typeof error})`);
  }
}

/** A source that has a chat to fetch. */
type LineLedgerSource = LedgerSource & { provider: 'line' };

const fetchKey = (owner: string, { provider, source_id }: LedgerSource): string =>
  JSON.stringify([owner, provider, source_id]);

const oldestTime = (reads: ReadonlyArray<{ message: { createdAtMs: number } }>): number | null =>
  reads.length === 0 ? null : reads.reduce((oldest, { message }) => Math.min(oldest, message.createdAtMs), Infinity);

/**
 * Reads what is new or changed in one source, then what a template change makes
 * due, then a few messages that failed before. `unreadSince` is the time of the
 * oldest message it did not reach, and 0 with no revision when the templates
 * cannot be used.
 */
async function readSource(
  { store, templates, regex }: RefresherOptions,
  port: SourcePort,
  owner: string,
  source: LineLedgerSource,
  log: (line: string) => void,
): Promise<{ outcomes: IngestOutcome[]; revision: string | null; unreadSince: number | null }> {
  let saved: TemplateSet;
  try {
    saved = templates.load(source.source_id);
    // A file edited by hand may hold anything, and an unknown timezone would end the whole refresh.
    for (const { timezone } of saved.templates) if (timezone !== undefined) normalizeTimezone(timezone, 'timezone');
  } catch {
    // The error may quote the file, so only the fact is logged.
    log(`ledger source ${store.sourceNumber(owner, source)}: templates could not be loaded`);
    return { outcomes: [], revision: null, unreadSince: 0 };
  }

  // SQLite cannot hold half of a surrogate pair, so such a text would differ from its record for ever.
  const stored = port.read(source, {}).map((message) => ({ ...message, text: Buffer.from(message.text).toString() }));
  const recorded = store.recordedMessages(owner, source);
  const plan = compareMessages(recorded, stored);
  const planned = new Set(plan.map(({ record }) => record));
  const again = (messages: readonly RecordedMessage[]): void => {
    for (const { record, id, createdAtMs, text, imported } of messages) {
      if (planned.has(record)) continue;
      planned.add(record);
      plan.push({ message: { id, createdAtMs, text, imported }, record, possibleDuplicates: [] });
    }
  };
  const revision = templateRevision(saved);
  const changed = store.templateRevision(owner, source) !== revision;
  again(recorded.filter(({ due }) => changed || due));
  again(store.failedMessages(owner, source, RETRY_LIMIT));

  // Read again here: the source may have changed while this refresh waited for its turn.
  const { timezone } = store.getSource(owner, source.provider, source.source_id).source;
  const outcomes: IngestOutcome[] = [];
  let failuresInARow = 0;
  for (const read of plan) {
    const { message } = read;
    let result: IngestOutcome['result'];
    try {
      const candidates = filterByTime(saved.templates, message.createdAtMs);
      const match = await matchTemplate(regex, message.text, candidates);
      result = match && readFacts(match, saved.currency_aliases, message.createdAtMs, timezone);
      failuresInARow = 0;
    } catch (error) {
      // `closed` means the server is stopping: nothing of this refresh is kept.
      if (!(error instanceof RegexExecutionError) || error.code === 'closed') throw error;
      result = 'failed';
      failuresInARow += 1;
    }
    outcomes.push({ ...read, source, result });
    if (failuresInARow === FAILURE_LIMIT) break;
  }
  return { outcomes, revision, unreadSince: oldestTime(plan.slice(outcomes.length)) };
}
