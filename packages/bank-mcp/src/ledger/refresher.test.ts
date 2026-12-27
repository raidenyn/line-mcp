import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegexExecutorPort } from '../regex-executor';
import { parseFilter } from './filter';
import { LedgerStore, type LedgerSource } from './ledger-store';
import { FINISHED_SCHEMA } from './schema-test-support';
import { ANSWER_KEEP_MS, FETCH_LIMIT_MS, FETCH_STAGGER_MS, FETCH_WAIT_MS, LedgerRefresher, normalizeRefreshIntervalMs, type RangeRequestResult, type SourceRefresh } from './refresh';
import type { CatchUpResult, RangeResult, SourceMessage } from './source-port';

const START = Date.parse('2026-06-01T03:00:00Z');
const OWNER = 'u-owner';

interface RangeCall { source: string; since: number; until: number; deadlineMs: number | null; signal: AbortSignal; end(result?: RangeResult): void; fail(error: Error): void }
interface Call { source: string; signal?: AbortSignal; end(result?: CatchUpResult): void; fail(error: Error): void }

let store: LedgerStore;
let refresher: LedgerRefresher;
let calls: Call[];
let ranges: RangeCall[];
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
    fetchRange: (source: { source_id: string }, since: number, until: number, deadlineMs: number | null, signal?: AbortSignal) =>
      new Promise<RangeResult>((resolve, reject) => {
        signal!.addEventListener('abort', () => resolve({ ok: false, error: { code: 'unavailable', message: 'aborted' } }));
        ranges.push({
          source: source.source_id, since, until, deadlineMs, signal: signal!,
          end: (result = { ok: true, messages: stored, reachedStart: true }) => resolve(result),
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
const recorded = (): number => store.recordedMessages(OWNER, sources()[0]).length;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  store = new LedgerStore(':memory:', { steps: FINISHED_SCHEMA });
  calls = [];
  ranges = [];
  logged = [];
  exec.mockReset().mockResolvedValue(null);
  stored = [{ id: 'm1', createdAtMs: START - 1000, text: 'hello', imported: false }];
  refresher = new LedgerRefresher({
    store,
    openPort,
    templates: { load: () => ({ templates: [{ name: 'pay', pattern: 'PAY' }], currency_aliases: {} }) },
    regex: { exec, test: () => Promise.resolve(false), validate: () => Promise.resolve() },
    rates: () => Promise.resolve(null),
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
    // The late result waits for its turn behind the compare that passed the deadline.
    expect(sources()[0]).toMatchObject({ last_caught_up_at: null, last_error: null });

    finish();
    expect((await early)[0].error).toMatchObject({ code: 'unavailable' });
    await tick(10);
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

  it('does not report a source as failed because another chat of the owner is slow', async () => {
    addSource('c-2');
    const slow = refresh();
    await tick(FETCH_STAGGER_MS - 1);
    expect(calls.map((call) => call.source)).toEqual(['c-1']);
    await tick(1);
    expect(calls.map((call) => call.source)).toEqual(['c-1', 'c-2']);
    calls[1].end();
    await tick(FETCH_WAIT_MS);
    expect((await slow).map((entry) => entry.error?.code ?? null)).toEqual(['unavailable', null]);
    expect(sources()[1].last_error).toBeNull();

    // The slow chat is still being fetched; the other one is asked for again.
    const again = refresher.refresh(OWNER, [sources()[1]]);
    await tick();
    expect(calls.map((call) => call.source)).toEqual(['c-1', 'c-2', 'c-2']);
    calls[2].end();
    expect((await again)[0].error).toBeNull();
  });

  it('reads a late result with the source as it is when the fetch ends', async () => {
    stored = [];
    exec.mockResolvedValue({ match: 'PAY', groups: { original_amount: '1.00', original_currency: 'THB' } });
    void refresh();
    await tick(FETCH_WAIT_MS);
    store.updateSource(OWNER, 'line', 'c-1', { timezone: 'Asia/Bangkok' }, {});
    // 20:00 UTC is the next day in Bangkok.
    stored = [{ id: 'm1', createdAtMs: Date.parse('2026-05-31T20:00:00Z'), text: 'PAY', imported: false }];
    calls[0].end();
    await tick();
    const { rows } = store.listTransactions(OWNER, {
      resolved: store.resolveFilter(OWNER, parseFilter(undefined)), order: 'ingest', limit: 10, text: false,
    });
    expect(rows.map((row) => row.date)).toEqual(['2026-06-01']);
  });

  it('holds one deadline over all sources, which are fetched one after another', async () => {
    addSource('c-2');
    const result = refresh();
    await tick(FETCH_STAGGER_MS - 1);
    expect(calls.map((call) => call.source)).toEqual(['c-1']);
    await tick(FETCH_WAIT_MS - FETCH_STAGGER_MS - 999);
    expect(calls.map((call) => call.source)).toEqual(['c-1', 'c-2']);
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

describe('refresh: one compare per owner', () => {
  it('lets a tool call compare only after the timed refresh has written', async () => {
    stored = [{ id: 'export-1', createdAtMs: START, text: 'PAY', imported: true }];
    let finish!: () => void;
    exec.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(null); }));
    refresher.start(60_000);
    await tick(60_000);
    calls[0].end();
    await tick();
    // LINE's copy replaces the imported message while the timed refresh reads it.
    stored = [{ id: 'm1', createdAtMs: START, text: 'PAY', imported: false }];
    const asked = refresh();
    await tick();
    calls[1].end();
    // Long enough for the call to compare and write, if nothing held it back.
    await tick(10);
    finish();
    await asked;
    await tick(10);
    expect(store.recordedMessages(OWNER, sources()[0])).toMatchObject([{ id: 'm1' }]);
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

describe('requestRange', () => {
  const RANGE = { sinceMs: 1000, untilMs: 2000 };
  const DONE = { ok: true, messagesFound: 1, transactionsAdded: 0, reachedStart: true };
  const request = (range = RANGE, source = 0): Promise<RangeRequestResult | null> =>
    refresher.requestRange(OWNER, sources()[source], range);

  it('fetches exactly the range and leaves the times and errors of the source alone', async () => {
    const [before] = sources();
    const asked = request();
    await tick();
    expect(ranges).toMatchObject([{ source: 'c-1', since: 1000, until: 2000, deadlineMs: FETCH_LIMIT_MS }]);
    expect(calls).toEqual([]);
    ranges[0].end();
    expect(await asked).toEqual(DONE);
    expect(recorded()).toBe(1);

    const failing = request();
    await tick();
    stored = [...stored, { id: 'export-1', createdAtMs: START, text: 'imported', imported: true }];
    ranges[1].end({ ok: false, error: { code: 'session_expired', message: 'sign in' } });
    expect(await failing).toEqual({ ok: false, error: { code: 'session_expired', message: 'sign in' } });
    expect(sources()).toEqual([before]);
    expect(recorded()).toBe(2);
    expect(logged).toEqual(['ledger source 1: re-request failed (session_expired)']);
  });

  it('goes on after the wait and gives its result to the next same call, once', async () => {
    const first = request();
    await tick(FETCH_WAIT_MS);
    expect(await first).toBeNull();
    const second = request();
    await tick(FETCH_WAIT_MS);
    expect(await second).toBeNull();
    expect(ranges).toHaveLength(1);

    ranges[0].end();
    await tick();
    expect(recorded()).toBe(1);
    expect(await request()).toEqual(DONE);

    void request();
    await tick();
    expect(ranges).toHaveLength(2);
  });

  it('gives a late failure to the next same call only', async () => {
    void request();
    await tick(FETCH_WAIT_MS);
    ranges[0].end({ ok: false, error: { code: 'unavailable', message: 'down' } });
    await tick();
    expect(await request()).toEqual({ ok: false, error: { code: 'unavailable', message: 'down' } });
    expect(sources()[0].last_error).toBeNull();
    void request();
    await tick();
    expect(ranges).toHaveLength(2);
  });

  it('drops a result that nobody takes', async () => {
    void request();
    await tick(FETCH_WAIT_MS);
    ranges[0].end();
    await tick(ANSWER_KEEP_MS);
    void request();
    await tick();
    expect(ranges).toHaveLength(2);
  });

  it('lets a catch-up of the source go first, then starts again', async () => {
    const asked = request();
    await tick(1000);
    const caughtUp = refresh();
    await tick();
    expect(ranges[0].signal.aborted).toBe(true);
    expect(calls).toHaveLength(1);
    expect(ranges).toHaveLength(1);
    calls[0].end();
    expect(await caughtUp).toMatchObject([{ error: null }]);
    await tick();
    expect(ranges).toHaveLength(2);
    expect(ranges[1]).toMatchObject({ since: 1000, until: 2000, deadlineMs: FETCH_LIMIT_MS - 1000 });
    ranges[1].end();
    expect(await asked).toEqual(DONE);
  });

  it('waits for a running catch-up of the source', async () => {
    void refresh();
    await tick();
    const asked = request();
    await tick(FETCH_STAGGER_MS);
    expect(ranges).toEqual([]);
    calls[0].end();
    await tick();
    expect(ranges).toMatchObject([{ deadlineMs: FETCH_LIMIT_MS }]);
    ranges[0].end();
    expect(await asked).toEqual(DONE);
  });

  it('gives way also before its fetch has started', async () => {
    addSource('c-2');
    void refresher.refresh(OWNER, [sources()[1]]);
    await tick();
    const asked = request();
    await tick();
    const caughtUp = refresher.refresh(OWNER, [sources()[0]]);
    await tick(FETCH_STAGGER_MS);
    expect(ranges).toEqual([]);
    expect(calls.map((call) => call.source)).toEqual(['c-2', 'c-1']);
    calls[1].end();
    await caughtUp;
    await tick();
    ranges[0].end();
    expect(await asked).toEqual(DONE);
  });

  it('fetches one range of an owner at a time', async () => {
    addSource('c-2');
    void request();
    void request({ sinceMs: 5, untilMs: 6 }, 1);
    await tick(FETCH_WAIT_MS);
    expect(ranges.map((range) => range.source)).toEqual(['c-1']);
    ranges[0].end();
    await tick();
    expect(ranges.map((range) => range.source)).toEqual(['c-1', 'c-2']);
  });

  it('counts and marks what another refresh stored during the re-request', async () => {
    exec.mockResolvedValue({ match: 'PAY', groups: { original_amount: '1.00', original_currency: 'THB' } });
    stored = [];
    const asked = request();
    await tick();
    const caughtUp = refresh();
    await tick();
    // An old message, older than the review start, reaches the ledger through the other refresh.
    stored = [{ id: 'm1', createdAtMs: START - 200 * 86_400_000, text: 'PAY', imported: false }];
    calls[0].end();
    await caughtUp;
    expect(store.transactionCounts(OWNER, sources()[0])).toEqual({ open: 1, needs_review: 0, proposed_corrections: 0 });
    await tick();
    ranges[1].end();
    expect(await asked).toEqual({ ...DONE, transactionsAdded: 1 });
    expect(store.transactionCounts(OWNER, sources()[0])).toEqual({ open: 1, needs_review: 1, proposed_corrections: 0 });
  });

  it('rejects when the port throws, and logs it when nobody waits', async () => {
    const broken = request().catch((error: Error) => error.message);
    await tick();
    ranges[0].fail(new Error('disk'));
    expect(await broken).toBe('disk');
    expect(logged).toEqual([]);

    void request();
    await tick(FETCH_WAIT_MS);
    ranges[1].fail(new TypeError('private text'));
    await tick();
    expect(logged).toEqual(['ledger refresh in the background failed (TypeError)']);
    await expect(request()).rejects.toThrow('private text');
  });

  it('ends with the refresher', async () => {
    const asked = request();
    await tick();
    await refresher.close();
    expect(await asked).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(await request()).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(ranges).toHaveLength(1);
  });
});
