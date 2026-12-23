Planning: detailed

# Report a Failed Catch-up and Refresh Hourly Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, inside the schema's apply step (`Execution: direct`). Every task follows superpowers:test-driven-development. Tick the checkbox of `tasks.md` when a task's Verify command passes.

**Goal:** The bank tools answer within 15 seconds from the stored ledger when LINE cannot be read and say so, and the ledger refreshes itself every hour.

**Architecture:** One `LedgerRefresher` per server owns the running fetches, the timer and the stop. Tools call its `refresh`; a fetch outlives the call that started it and stores its own late result. The store writes `last_error` in the refresh's one transaction.

**Tech Stack:** TypeScript (CommonJS, `tsc -b`), better-sqlite3, vitest. No new dependency.

**Spec:** `specs/expense-ledger/spec.md` (behaviour), `design.md` (contracts and rules), `brainstorm.md` (decisions and constraints), all in this folder.

## Global Constraints

- Nothing reachable from `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`. `packages/line-client` and `packages/line-mcp` are not changed.
- No schema step, no new dependency.
- 15,000 ms for a tool call over all its sources; 600,000 ms for one fetch; timer 3,600,000 ms, held between 60,000 and 86,400,000.
- Logs hold no chat id, message text, template, credential or error message of an unexpected error.
- Assertions of existing tests stay as they are. Only the wiring of the fixtures changes, and additions are made.
- `pnpm run lint` passes. Commit messages are Conventional Commits, lines of at most 100 characters, and end with the attribution line of the session.

## Review Focus

Each has a test in the task named:

1. A first catch-up takes longer than the deadline: it still completes, once, and the next call shows its rows — 1.2, "answers at the deadline, shares the running fetch, and stores its late result".
2. A slow compare writes its old deadline error after LINE has answered: the error must not come back — 1.2, "lets no older failure replace newer news".
3. The server stops during a timed refresh: the stop is not stored as an error of LINE — 1.2, "ends the running fetch, waits for its refresh, and stores no error".
4. One of several sources is slow: the others are not reported as failed — 1.2, "holds one deadline over all sources, which are fetched one after another".
5. The cache cannot be written when a late fetch ends: it must not look like a slow LINE for ever — 1.2, "logs and stores a fetch that throws after every caller has left".
6. `BANK_REFRESH_INTERVAL_MS=0` or a huge number must not make a tight loop — 1.2, "takes %s as %s ms".

## Order and intermediate states

1.1 → 1.2 → 1.3 → 2.1 → 2.2 → 3.1 → 3.2. 1.2 needs the store's fourth argument and the port's signal of 1.1; 1.3 and 2.1 need the refresher; 2.2 needs `incomplete` of 1.3.

- After 1.1 nothing changes for a caller.
- After 1.2 calls have the deadline and `last_error` is stored; `server.ts` builds the refresher and closes it on stop, because `BankToolDeps` requires it. The timer does not run yet.
- After 1.3 the list reports. After 2.1 the timer runs.
- Every task leaves the build, the lint and all suites passing.

The code below ran in a throwaway copy at `7f74d8f`: lint, the suites of `bank-mcp` and `server` and the seeded smoke passed, and removing the order check, the late ingest, the sharing, the queue or the stop rule each made a test fail.

---

## Task 1.1: Last error in the store, stop signal in the port

**Files:** modify `packages/bank-mcp/src/ledger/errors.ts`, `ledger/ledger-store.ts`, `ledger/source-port.ts`, `line-source-port.ts`; tests `ledger/ledger-store.test.ts`, `line-source-port.test.ts`.

**Interfaces, produced:**

```ts
// errors.ts — imports the type SourceError from './source-port'
export function fetchError(error: SourceError): { code: 'line_session_expired' | 'unavailable'; message: string };
// ledger-store.ts
owners(): string[];   // distinct owners of ledger_sources, sorted
publishRefresh(owner, caughtUp, outcomes, errors: ReadonlyArray<{ source: SourceRef; error: SourceError | null }> = []): void; // null clears
// source-port.ts, SourcePort
catchUp(source, deadlineMs: number | null, signal?: AbortSignal): Promise<CatchUpResult>;
```

- [ ] **Step 1: Write the failing tests.** In `line-source-port.test.ts`:

```ts
describe('LINE source port, stop', () => {
  it.each([null, 5000])('ends the fetch and stores nothing when stopped, with a deadline of %s', async (deadlineMs) => {
    const { port, cache, getMessagesBetween } = setup({
      ok: true, value: { messages: [message('m1')], coverage: 'complete', oldestReachedMs: 1 },
    });
    const stop = new AbortController();
    const running = port.catchUp({ ...SOURCE, last_caught_up_at: null }, deadlineMs, stop.signal);
    stop.abort();
    expect(await running).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(getMessagesBetween).toHaveBeenCalledTimes(1);
    expect(cache.upsertMessages).not.toHaveBeenCalled();
  });
});
```

In `ledger-store.test.ts`, with that file's own store and clock helpers, "keeps the latest fetch error with its time, without a new revision":
  - `publishRefresh(owner, [], [], [{ source, error: { code: 'session_expired', message: 'sign in' } }])` → the source equals the one before plus `last_error: { code: 'line_session_expired', message: 'sign in', at: <clock> }`;
  - the same with `unavailable` keeps that code;
  - `publishRefresh(owner, [{ source, at }], [])` sets the time and leaves the error; `publishRefresh(owner, [], [], [{ source, error: null }])` clears it;
  - `owners()` returns each of two owners once, one of them with two sources.

- [ ] **Step 2: Run** `pnpm exec vitest run packages/bank-mcp/src/ledger/ledger-store.test.ts packages/bank-mcp/src/line-source-port.test.ts`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** The store sets `last_error` in the same `publish` transaction, with its `now`; the guarded `last_caught_up_at` update stays as it is. In the adapter combine the signals; without either the signal stays `undefined`, which an existing test checks:

```ts
      const signals = [...(stop ? [stop] : []), ...(deadlineMs === null ? [] : [AbortSignal.timeout(deadlineMs)])];
      const signal = signals.length > 0 ? AbortSignal.any(signals) : undefined;
```

Correct the comment above `LedgerErrorCode`: `line_session_expired` is never thrown, it names a failed fetch in `last_error` and `incomplete`.
- [ ] **Step 4: Run** the task's Verify command. Expected: pass.
- [ ] **Step 5: Commit** `feat(bank-mcp): store the last fetch error of a source`.

## Task 1.2: The refresher

**Files:** modify `ledger/refresh.ts`, `index.ts`, `tools/deps.ts`, `tools/ledger-status.ts`, `tools/list-transactions.ts` in `packages/bank-mcp/src`; `packages/server/src/server.ts`, `test-support.ts`; fixtures in `ledger/refresh.test.ts`, `register-tools.test.ts`, `tools/ledger-tools.test.ts`, `tools/list-transactions.test.ts`; create `ledger/refresher.test.ts`.

**Interfaces.** Consumes 1.1. Produces, exported from `index.ts` too:

```ts
export const FETCH_WAIT_MS = 15_000;            // refresh.ts only
export const FETCH_LIMIT_MS = 10 * 60_000;      // refresh.ts only
export function normalizeRefreshIntervalMs(value: number | undefined): number;
export interface RefresherOptions {
  store: LedgerStore; openPort: (owner: string) => SourcePort;
  templates: Pick<TemplateStore, 'load'>; regex: RegexExecutorPort; log?: (line: string) => void;
}
export class LedgerRefresher {
  constructor(options: RefresherOptions);
  refresh(owner: string, sources: readonly LedgerSource[], waitMs?: number | null): Promise<SourceRefresh[]>;
  start(intervalMs: number): void;
  close(): Promise<void>;
}
// deps.ts: BankToolDeps loses createSourcePort and gains
refresher: LedgerRefresher;
```

`refreshSources` and `RefreshDeps` go. `SourceRefresh` stays as it is; its `error` keeps the port's code.

- [ ] **Step 1: Write the failing tests.** Create `ledger/refresher.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegexExecutorPort } from '../regex-executor';
import { LedgerStore, type LedgerSource } from './ledger-store';
import { FETCH_WAIT_MS, LedgerRefresher, normalizeRefreshIntervalMs, type SourceRefresh } from './refresh';
import type { CatchUpResult, SourceMessage } from './source-port';

const START = Date.parse('2026-06-01T03:00:00Z');
const OWNER = 'u-owner';

interface Call { source: string; signal?: AbortSignal; end(result?: CatchUpResult): void; fail(error: Error): void }

let store: LedgerStore;
let refresher: LedgerRefresher;
let calls: Call[];
let stored: SourceMessage[];
let logged: string[];
const exec = vi.fn<RegexExecutorPort['exec']>();

/** Each fetch runs until the test ends it, or the refresher aborts it. */
function openPort() {
  return {
    catchUp: (source: { source_id: string }, _deadlineMs: number | null, signal?: AbortSignal) =>
      new Promise<CatchUpResult>((resolve, reject) => {
        const startedAt = Date.now();
        signal?.addEventListener('abort', () => resolve({ ok: false, error: { code: 'unavailable', message: 'aborted' } }));
        calls.push({
          source: source.source_id,
          signal,
          end: (result = { ok: true, messages: [], caughtUpAt: startedAt }) => resolve(result),
          fail: reject,
        });
      }),
    read: () => stored,
  };
}

function addSource(sourceId: string, owner = OWNER): void {
  store.addSource(owner, { provider: 'line', source_id: sourceId, base_currency: 'THB', owner_timezone: 'UTC' }, {});
}
const sources = (owner = OWNER): LedgerSource[] => store.listSources(owner).sources;
const refresh = (waitMs?: number | null): Promise<SourceRefresh[]> => refresher.refresh(OWNER, sources(), waitMs);
const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const recorded = (): number => store.recordedMessageIds(OWNER, sources()[0]).size;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  store = new LedgerStore(':memory:');
  calls = [];
  logged = [];
  exec.mockReset().mockResolvedValue(null);
  stored = [{ id: 'm1', createdAtMs: START - 1000, text: 'hello', imported: false }];
  refresher = new LedgerRefresher({
    store,
    openPort,
    templates: { load: () => ({ templates: [{ name: 'pay', pattern: 'PAY' }], currency_aliases: {} }) },
    regex: { exec, test: () => Promise.resolve(false), validate: () => Promise.resolve() },
    log: (line) => logged.push(line),
  });
  addSource('c-1');
});

afterEach(async () => {
  await refresher.close();
  store.close();
  vi.useRealTimers();
});

describe('refresh: last error', () => {
  it('keeps a failure with its time until the next successful fetch', async () => {
    const [before] = sources();
    const failing = refresh();
    await tick(100);
    calls[0].end({ ok: false, error: { code: 'session_expired', message: 'sign in' } });
    await failing;
    expect(sources()[0]).toEqual({ ...before, last_error: { code: 'line_session_expired', message: 'sign in', at: START + 100 } });

    const working = refresh();
    await tick(100);
    calls[1].end();
    await working;
    expect(sources()[0]).toEqual({ ...before, last_caught_up_at: START + 100, last_error: null });
  });

  it('lets no older failure replace newer news', async () => {
    stored = [];
    const early = refresh();
    // The source holds a message whose template is still running at the deadline.
    stored = [{ id: 'm1', createdAtMs: START, text: 'slow', imported: false }];
    let finish!: () => void;
    exec.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(null); }));
    await tick(FETCH_WAIT_MS);
    calls[0].end();
    await tick();
    expect(sources()[0]).toMatchObject({ last_caught_up_at: START, last_error: null });

    finish();
    expect((await early)[0].error).toMatchObject({ code: 'unavailable' });
    expect(sources()[0]).toMatchObject({ last_caught_up_at: START, last_error: null });
  });
});

describe('refresh: late success', () => {
  it('keeps the time of a success that is stored after newer news of the source', async () => {
    addSource('c-2');
    const patient = refresh(null);
    await tick();
    calls[0].end();
    await tick();
    // c-1 is wanted again; its next fetch waits behind c-2 and passes the deadline of this call.
    const hurried = refresher.refresh(OWNER, [sources()[0]]);
    await tick(FETCH_WAIT_MS);
    await hurried;
    calls[1].end();
    await patient;
    expect(sources()[0]).toMatchObject({ last_caught_up_at: START, last_error: { code: 'unavailable' } });
  });
});

describe('refresh: deadline', () => {
  it('answers at the deadline, shares the running fetch, and stores its late result', async () => {
    let first: SourceRefresh[] | undefined;
    void refresh().then((result) => { first = result; });
    await tick(FETCH_WAIT_MS - 1);
    expect(first).toBeUndefined();
    await tick(1);
    expect(first).toMatchObject([{ last_caught_up_at: null, error: { code: 'unavailable' } }]);
    expect(recorded()).toBe(1);
    expect(sources()[0].last_error).toMatchObject({ code: 'unavailable', at: START + FETCH_WAIT_MS });

    const second = refresh();
    await tick(FETCH_WAIT_MS);
    expect((await second)[0].error).not.toBeNull();
    expect(calls).toHaveLength(1);

    stored = [...stored, { id: 'm2', createdAtMs: START, text: 'late', imported: false }];
    calls[0].end();
    await tick();
    expect(sources()[0]).toMatchObject({ last_caught_up_at: START, last_error: null });
    expect(recorded()).toBe(2);

    void refresh();
    await tick();
    expect(calls).toHaveLength(2);
  });

  it('holds one deadline over all sources, which are fetched one after another', async () => {
    addSource('c-2');
    const result = refresh();
    await tick(FETCH_WAIT_MS - 1000);
    expect(calls.map((call) => call.source)).toEqual(['c-1']);
    calls[0].end();
    await tick(1000);
    expect((await result).map((entry) => entry.error?.code ?? null)).toEqual([null, 'unavailable']);
    calls[1].end();
    await tick();
    expect(sources().map((source) => source.last_error)).toEqual([null, null]);
  });

  it('logs and stores a fetch that throws after every caller has left', async () => {
    void refresh();
    await tick(FETCH_WAIT_MS);
    calls[0].fail(new TypeError('private text'));
    await tick();
    expect(logged).toContain('ledger refresh in the background failed (TypeError)');
    expect(logged.join()).not.toContain('private');
    expect(sources()[0].last_error).toMatchObject({ code: 'unavailable', message: expect.stringContaining('could not be stored') as string });
  });

  it('rejects when the port throws, and goes on with the next fetch', async () => {
    const broken = refresh().catch((error: Error) => error.message);
    await tick();
    calls[0].fail(new Error('disk'));
    expect(await broken).toBe('disk');
    void refresh();
    await tick();
    expect(calls).toHaveLength(2);
  });
});

describe('refresh: timer', () => {
  it('refreshes every source of every owner after each interval, one run at a time', async () => {
    addSource('c-9', 'u-other');
    const runs = vi.spyOn(store, 'owners');
    refresher.start(60_000);
    await tick(59_999);
    expect(calls).toEqual([]);
    await tick(1);
    expect(calls.map((call) => call.source).sort()).toEqual(['c-1', 'c-9']);
    // Longer than a tool call would wait, and past the next interval.
    await tick(60_000);
    expect(runs).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
    expect(sources()[0].last_error).toBeNull();
    for (const call of calls) call.end();
    await tick();
    expect(sources()[0].last_caught_up_at).toBe(START + 60_000);
    await tick(60_000);
    expect(calls).toHaveLength(4);
  });

  it('goes on for the other owners when one fails, and logs only the kind of the error', async () => {
    addSource('c-9', 'u-other');
    refresher.start(60_000);
    await tick(60_000);
    calls.find((call) => call.source === 'c-1')!.fail(new TypeError('private text'));
    calls.find((call) => call.source === 'c-9')!.end();
    await tick();
    expect(logged).toEqual(['ledger refresh in the background failed (TypeError)']);
    expect(sources('u-other')[0].last_caught_up_at).toBe(START + 60_000);
  });

  it.each([
    [undefined, 3_600_000], [Number.NaN, 3_600_000], [0, 60_000], [120_000.9, 120_000], [1e12, 86_400_000],
  ])('takes %s as %s ms', (value, expected) => {
    expect(normalizeRefreshIntervalMs(value)).toBe(expected);
  });
});

describe('refresh: close', () => {
  it('ends the running fetch, waits for its refresh, and stores no error', async () => {
    refresher.start(60_000);
    await tick(60_000);
    await refresher.close();
    expect(calls[0].signal?.aborted).toBe(true);
    expect(recorded()).toBe(1);
    expect(sources()[0]).toMatchObject({ last_caught_up_at: null, last_error: null });
    await tick(120_000);
    expect((await refresh())[0].error).toMatchObject({ code: 'unavailable' });
    expect(calls).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Rewire the fixtures.** `refresh.test.ts` builds one `LedgerRefresher` in `beforeEach` with `openPort: () => port`, and its `refresh()` helper calls it; its `describe` titles say `refresh:`. The three tool fixtures and `test-support.ts` move their `createSourcePort` body into `openPort` of a `refresher` over the same store, templates and regex executor; `principal.subject` and `principal.mid` become `owner`.
- [ ] **Step 3: Run** `pnpm exec vitest run packages/bank-mcp/src/ledger/refresher.test.ts`. Expected: fails, `LedgerRefresher` does not exist.
- [ ] **Step 4: Implement the class** in `refresh.ts`. The steps of a refresh (reading, sorting, logging per source, the returned list) move over unchanged from `refreshSources` into `ingest`; `readSource` takes the port as its own argument. The new parts, whose order matters:

```ts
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
```

Fields: `fetches: Map<string, RunningFetch>`, `queues: Map<string, Promise<unknown>>` (last fetch per owner), `published: Map<string, number>`, `active: Set<Promise<unknown>>`, `stopping: AbortController`, `timer`, `timedRun: Promise<void> | undefined`, `lastOrder = 0`. `LATE_MESSAGE` is the text in design § A refresh. `refresh`:

```ts
    return this.track((async () => {
      const port = this.options.openPort(owner);
      const states = await this.wait(sources.map((source) => this.fetch(owner, source, port)), waitMs);
      return this.ingest(owner, port, sources, states);
    })());
  }
```

```ts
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

  /** The running fetch of the source, or a new one behind the owner's other fetches. */
  private fetch(owner: string, source: LedgerSource, port: SourcePort): RunningFetch {
    const key = JSON.stringify([owner, source.provider, source.source_id]);
    const running = this.fetches.get(key);
    if (running) return running;

    this.lastOrder += 2;
    const order = this.lastOrder;
    const before = this.queues.get(owner) ?? Promise.resolve();
    const fetch: RunningFetch = {
      key,
      order,
      waiting: 0,
      done: this.track(before.then(async () => {
        try {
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
    this.queues.set(owner, fetch.done.catch(() => undefined));
    return fetch;
  }

  private async callPort(key: string, order: number, source: LedgerSource, port: SourcePort): Promise<FetchState> {
    const { signal } = this.stopping;
    const result: FetchState['result'] = signal.aborted
      ? { ok: false, error: { code: 'unavailable', message: 'The server is stopping' } }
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
```

In `ingest(owner, port, sources, states)`, the write:

```ts
    // Every success counts for the time, which the store never sets back; the
    // error shows only the latest news.
    const caughtUp = states.flatMap(({ result }, index) =>
      result.ok ? [{ source: sources[index], at: result.caughtUpAt }] : []);
    const news = states.map((state, index) => ({ ...state, source: sources[index] }))
      .filter(({ key, order, keep }) => keep && order >= (this.published.get(key) ?? 0));
    store.publishRefresh(owner, caughtUp, outcomes, news.map(({ source, result }) =>
      ({ source, error: result.ok ? null : result.error })));
    for (const { key, order } of news) this.published.set(key, order);
```

```ts
  private track<T>(work: Promise<T>): Promise<T> {
    this.active.add(work);
    const forget = (): void => { this.active.delete(work); };
    work.then(forget, forget);
    return work;
  }
```

`logFailure(error)` writes `ledger refresh in the background failed (<error.name>)`, never the message.
- [ ] **Step 5: Use it.** Both tools call `deps.refresher.refresh(owner, …)`. `server.ts` builds one refresher; `openPort` makes the principal `{ provider: 'line', subject: owner, mid: owner, scopes: [] }` and the same LINE adapter as today. `stop()` awaits `refresher.close()` before everything else. Update the comment of `BankToolDeps`.
- [ ] **Step 6: Run** the task's Verify command. Expected: pass.
- [ ] **Step 7: Commit** `feat(bank-mcp): bound the wait for LINE and share a running fetch`.

## Task 1.3: The incomplete entry

**Files:** modify `tools/list-transactions.ts`; tests `tools/list-transactions.test.ts`, `tools/ledger-tools.test.ts`.

**Interfaces.** Consumes `fetchError` (1.1), `SourceRefresh.error` (1.2). Produces the answer field `incomplete` of design § Answers.

- [ ] **Step 1: Write the failing tests.** Add `incomplete?: Array<Record<string, unknown>>` to `Body`. At the end of "answers from the stored ledger when LINE cannot be read" in `list-transactions.test.ts`:

```ts
    expect(body.incomplete).toEqual([CARD, BANK].map((id) => ({
      provider: 'line', source_id: id, last_caught_up_at: NOW, error: { code: 'unavailable', message: 'offline' },
      message: expect.stringContaining('may not be full') as string,
    })));
    expect((await list({ filter: { sources: [CARD] } })).incomplete).toHaveLength(1);
    store.addSource(owner, { provider: 'line', source_id: 'c-new' }, {});
    expect((await list({ filter: { sources: ['c-new'] } })).incomplete).toEqual([expect.objectContaining({
      last_caught_up_at: null, message: expect.stringContaining('never been read to the end') as string,
    })]);

    offline = false;
    expect(await list()).not.toHaveProperty('incomplete');
```

In `ledger-tools.test.ts`, at the end of the test with the same name:

```ts
    expect(body(status).sources?.[0].last_error).toEqual({ code: 'line_session_expired', message: 'expired', at: currentNow });
    const list = (await call({}, 'list_transactions')).structuredContent;
    expect(list).toMatchObject({ incomplete: [{ error: { code: 'line_session_expired' }, last_caught_up_at: caughtUpAt }] });
    expect(status.structuredContent).not.toHaveProperty('incomplete');
```

- [ ] **Step 2: Run** the task's Verify command. Expected: both fail on `incomplete`.
- [ ] **Step 3: Implement.** One entry per refreshed source with an `error`; the field only when there is one. Text: `The transaction list may not be full: LINE could not be read, so messages after last_caught_up_at may be missing. Tell the owner.`; when `last_caught_up_at` is `null`: `… so any message may be missing: this source has never been read to the end. Tell the owner.`
- [ ] **Step 4: Run** it again. Expected: pass, also the older test that compares a whole answer without a failure.
- [ ] **Step 5: Commit** `feat(bank-mcp): say when a transaction list may be incomplete`.

## Task 2.1: Timer and stop in the server

**Files:** modify `packages/server/src/server.ts`, `cli.ts`; tests `startup.test.ts`, `cli.test.ts`.

**Interfaces.** Consumes `start`, `close`, `normalizeRefreshIntervalMs`. Produces `ServerOptions.bankRefreshIntervalMs?: number`; `parseMilliseconds(raw: string | undefined): number | undefined`, exported from `cli.ts`: `undefined` for unset or blank, else `Number(raw)`. `resolveRegexTimeoutMs` calls it.

- [ ] **Step 1: Write the failing tests.** In `startup.test.ts`, with `import type { SourcePort } from '@raidenyn/bank-mcp'`:

```ts
// ─── The ledger's own timer ──────────────────────────────────────────────────
describe('composed server — hourly ledger refresh', () => {
  const HOUR = 3_600_000;
  let dataRoot: string;
  let server: ComposedServer;
  let ledger: InstanceType<typeof bankMcpModule.LedgerStore>;

  /** Starts a server whose owner has one source and whose LINE is `catchUp`. */
  async function startWith(catchUp: SourcePort['catchUp'], options: { bankRefreshIntervalMs?: number } = {}): Promise<void> {
    vi.spyOn(bankMcpModule, 'createLineSourcePort').mockImplementation(() => ({ catchUp, read: () => [] }));
    server = createServer({ dataRoot, port: 0, ...options });
    const { active } = await server.start();
    ledger = new bankMcpModule.LedgerStore(active.bankDbPath);
    ledger.addSource('u-owner', { provider: 'line', source_id: 'c-1', base_currency: 'THB', owner_timezone: 'UTC' }, {});
  }
  const caughtUpAt = (): number | null => ledger.listSources('u-owner').sources[0].last_caught_up_at;

  beforeEach(() => {
    dataRoot = mkdtemp('server-ledger-timer-');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await server.stop();
    ledger.close();
    vi.restoreAllMocks();
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });

  it.each([[undefined, HOUR], [120_000, 120_000]])('with an interval of %s refreshes after %i ms, without a tool call', async (bankRefreshIntervalMs, interval) => {
    const catchUp = vi.fn<SourcePort['catchUp']>(() => Promise.resolve({ ok: true, messages: [], caughtUpAt: 1000 }));
    await startWith(catchUp, { bankRefreshIntervalMs });
    await vi.advanceTimersByTimeAsync(interval - 1);
    expect(catchUp).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect.poll(caughtUpAt).toBe(1000);
    expect(catchUp).toHaveBeenCalledTimes(1);
  });

  it('closes the databases only after a running refresh has settled', async () => {
    const events: string[] = [];
    await startWith((_source, _deadlineMs, signal) => new Promise((resolve) => {
      events.push('fetch');
      signal!.addEventListener('abort', () => setTimeout(() => {
        events.push('fetch ended');
        resolve({ ok: false, error: { code: 'unavailable', message: 'aborted' } });
      }, 50));
    }));
    for (const [name, store] of [
      ['ledger', bankMcpModule.LedgerStore], ['categories', bankMcpModule.CategoryStore], ['cache', lineClientSqliteModule.SqliteMessageCache],
    ] as const) {
      const close = store.prototype.close;
      vi.spyOn(store.prototype, 'close').mockImplementation(function (this: never) { events.push(`${name} closed`); close.call(this); });
    }
    const publish = bankMcpModule.LedgerStore.prototype.publishRefresh;
    vi.spyOn(bankMcpModule.LedgerStore.prototype, 'publishRefresh').mockImplementation(function (this: never, ...args) {
      events.push('published');
      publish.apply(this, args);
    });

    await vi.advanceTimersByTimeAsync(HOUR);
    await server.stop();
    expect(events).toEqual(['fetch', 'fetch ended', 'published', 'ledger closed', 'categories closed', 'cache closed']);
    expect(ledger.listSources('u-owner').sources[0].last_error).toBeNull();
  });
});
```

In `cli.test.ts` run the existing table for `parseMilliseconds` too.
- [ ] **Step 2: Run** `pnpm run build && pnpm exec vitest run packages/server/src/startup.test.ts`. Expected: the two interval tests and the closing test fail, because no timer runs.
- [ ] **Step 3: Implement.** After `startSyncLoop`: `refresher.start(normalizeRefreshIntervalMs(options.bankRefreshIntervalMs))`. `cli.ts` passes `parseMilliseconds(process.env.BANK_REFRESH_INTERVAL_MS)` and names the variable in its header comment.
- [ ] **Step 4: Run** the task's Verify command. Expected: pass.
- [ ] **Step 5: Check the order test.** Move `refresher.close()` behind the store closes, build, see the closing test fail, move it back.
- [ ] **Step 6: Commit** `feat(server): refresh the ledger every hour`.

## Task 2.2: Outage smoke

**Files:** modify `tests/smoke/mock-line-smoke.test.ts`.

- [ ] **Step 1: Add the gate** above the `describe`, with `import * as net from 'net'`:

```ts
// The outage scenario: one catch-up before the outage and one after it. The
// calls during the outage never reach the mock.
const OUTAGE_ROUTE_COUNTS = {
  refresh: 1,
  contacts: 1,
  recent: 2,
} as const;

/** Forwards to the mock until `down()`, then resets every connection until `up()`. */
async function startLineGate(origin: string): Promise<{ origin: string; down(): void; up(): void; close(): Promise<void> }> {
  const target = new URL(origin);
  const open = new Set<net.Socket>();
  let online = true;
  const gate = net.createServer((client) => {
    if (!online) {
      client.resetAndDestroy();
      return;
    }
    const upstream = net.connect(Number(target.port), target.hostname);
    for (const socket of [client, upstream]) {
      open.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => { open.delete(socket); client.destroy(); upstream.destroy(); });
    }
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve) => gate.listen(0, '127.0.0.1', resolve));
  const cut = (): void => { for (const socket of open) socket.destroy(); };
  return {
    origin: `http://127.0.0.1:${(gate.address() as net.AddressInfo).port}`,
    down: () => { online = false; cut(); },
    up: () => { online = true; },
    close: () => new Promise((resolve) => { gate.close(() => resolve()); cut(); }),
  };
}
```

- [ ] **Step 2: Add the scenario** "reports an outage, ingests an export during it, and recovers" after "ledger_status stores each bank message once", with that test's frame (free port, data root, `mock.reset`, `configure` with `scenarioId: 'ledger-outage'` and `OUTAGE_ROUTE_COUNTS`, final report, cleanup). Start the app with `lineApiBaseUrl: line.origin` for `const line = await startLineGate(mock.origin)`, and close the gate last. `call(name, args)` asserts no `isError` and returns `structuredContent`. Set up the source and the template as that test does, then:

```ts
      const list = async (): Promise<{
        transactions: Array<{ merchant_code: string }>;
        sources: Array<{ last_caught_up_at: number }>;
        incomplete?: unknown[];
      }> => await call('list_transactions', {}) as Awaited<ReturnType<typeof list>>;
      const lastError = async (): Promise<unknown> =>
        ((await call('ledger_status', {})).sources as Array<{ last_error: unknown }>)[0].last_error;

      await call('manage_accounts', {
        action: 'add_source', provider: 'line', source_id: MOCK_LEDGER_MID, base_currency: 'THB', owner_timezone: 'Asia/Bangkok',
      });
      await call('manage_templates', {
        chatMid: MOCK_LEDGER_MID, action: 'upsert',
        template: {
          name: 'ledger-tx',
          pattern: 'LEDGER TX (?<original_amount>[\\d,.]+) (?<original_currency>[A-Z]+) at (?<merchant>.+)',
          amount_sign: 'debit',
        },
      });
      const before = await list();
      expect(before.transactions).toHaveLength(3);
      expect(before).not.toHaveProperty('incomplete');

      line.down();
      const during = await list();
      expect(during.transactions).toEqual(before.transactions);
      const caughtUpAt = before.sources[0].last_caught_up_at;
      expect(during.incomplete).toEqual([{
        provider: 'line', source_id: MOCK_LEDGER_MID, last_caught_up_at: caughtUpAt,
        error: { code: 'unavailable', message: 'LINE unavailable: network error' },
        message: expect.stringContaining('may not be full') as string,
      }]);

      const { upload_url: uploadUrl } = JSON.parse(extractText(
        await client.callTool({ name: 'initiate_import', arguments: {} }),
      )) as { upload_url: string };
      const upload = await fetch(uploadUrl.replace(/^http:\/\/(?:127\.0\.0\.1|localhost):\d+/, app.origin), {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: ['Chat history with Ledger Bank', '', 'Thu, 7/16/2026', '09:00\tBank\tLEDGER TX 55.00 THB at EXPORTED'].join('\n'),
      });
      const { file_ref_id: fileRef } = await upload.json() as { file_ref_id: string };
      await client.callTool({
        name: 'complete_import', arguments: { file_ref_id: fileRef, timezone: 'Asia/Bangkok', chat_mid: MOCK_LEDGER_MID },
      });
      expect(await lastError()).toEqual({
        code: 'unavailable', message: 'LINE unavailable: network error', at: expect.any(Number) as number,
      });
      expect((await list()).transactions.map((row) => row.merchant_code)).toContain('EXPORTED');

      line.up();
      const after = await list();
      expect(after).not.toHaveProperty('incomplete');
      expect(after.transactions).toHaveLength(4);
      expect(after.sources[0].last_caught_up_at).toBeGreaterThan(caughtUpAt);
```

- [ ] **Step 3: Run** the task's Verify command. Expected: pass; the pinned counts prove that no call reached LINE during the outage.
- [ ] **Step 4: Check that it can fail.** Leave out `line.down()`: the scenario fails on `incomplete`. Put it back.
- [ ] **Step 5: Commit** `test(bank-mcp): prove the ledger through a LINE outage`.

## Task 3.1: Documentation

**Files:** `packages/bank-mcp/docs/guide/tools/{ledger_status,list_transactions,manage_accounts}.md`, `packages/bank-mcp/docs/guide/overview.md`, `packages/server/docs/guide/overview.md`, `README.md`, `docs/ARCHITECTURE.md`, the descriptions in `tools/ledger-status.ts` and `tools/list-transactions.ts`.

- [ ] **Step 1: `ledger_status` guide and description:** `last_error` is `null` or `{ code, message, at }`; the codes `line_session_expired` (the owner signs in to LINE again) and `unavailable` (try later); a call waits at most 15 seconds, a longer first catch-up goes on, call again.
- [ ] **Step 2: `list_transactions` guide and description:** the `incomplete` entry with an example, that it is absent when nothing failed, that the agent must tell the owner, and that a call without it is complete up to `last_caught_up_at`. Replace the sentences that tell the reader to judge by an old `last_caught_up_at`.
- [ ] **Step 3: `manage_accounts` guide:** `last_error` as above in place of "always `null` for now"; the time is also set by the hourly refresh. Both overviews: one line on the hourly refresh and on `incomplete`.
- [ ] **Step 4: `README.md`:** a row `BANK_REFRESH_INTERVAL_MS`, default `3600000`, composed target only, held between one minute and one day, next to `BANK_REGEX_TIMEOUT_MS`; a sentence beside the ledger tools that the ledger refreshes hourly and that imports made while LINE is down are ingested.
- [ ] **Step 5: `docs/ARCHITECTURE.md`:** the Ingest entry (`LedgerRefresher`: shared fetches, the deadline, late results, order of news, timer), the LINE adapter's binding by `openPort(owner)`, `cli.ts` as the only reader of the setting, `server.ts` with the new option and the refresher first in the stop order, the new smoke scenario where the suites are listed.
- [ ] **Step 6: Run** the task's Verify command. Expected: pass.
- [ ] **Step 7: Commit** `docs(bank-mcp): describe failed catch-ups and the hourly refresh`.

## Task 3.2: Gate

- [ ] **Step 1:** Commit everything, run `./verify task-end` with a shell timeout of at least 320 s. Expected: pass.
- [ ] **Step 2:** Write `handoff.md` from `openspec/templates/handoff.md` with the result and `git diff --shortstat origin/main...HEAD`, and commit it.
