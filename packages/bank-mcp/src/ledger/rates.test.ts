import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askRates, type RateKey, type RateLookup } from './rates';

const key = (currency: string, date = '2026-06-01'): RateKey => ({ date, currency });
const keys = (count: number): RateKey[] => Array.from({ length: count }, (_, index) => key(`C${index}`));
const never: RateLookup = () => new Promise(() => undefined);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('askRates', () => {
  it('asks for each pair and keeps the order of the keys', async () => {
    const lookup = vi.fn<RateLookup>((_date, from) => Promise.resolve(from === 'USD' ? 33.835 : 36.9));
    expect(await askRates(lookup, 'THB', [key('USD'), key('EUR', '2026-06-02')])).toEqual([
      { date: '2026-06-01', currency: 'USD', rate: 33.835 },
      { date: '2026-06-02', currency: 'EUR', rate: 36.9 },
    ]);
    expect(lookup).toHaveBeenNthCalledWith(1, '2026-06-01', 'USD', 'THB', expect.any(AbortSignal));
    expect(lookup).toHaveBeenNthCalledWith(2, '2026-06-02', 'EUR', 'THB', expect.any(AbortSignal));
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['a rejection', () => Promise.reject(new Error('down'))],
    ['zero', () => Promise.resolve(0)],
    ['a negative number', () => Promise.resolve(-1)],
    ['NaN', () => Promise.resolve(Number.NaN)],
    ['Infinity', () => Promise.resolve(Number.POSITIVE_INFINITY)],
    ['null', () => Promise.resolve(null)],
  ])('counts %s as no rate', async (_name, lookup) => {
    expect(await askRates(lookup, 'THB', [key('USD')])).toEqual([{ ...key('USD'), rate: null }]);
  });

  it('ends a lookup that ignores its signal after five seconds', async () => {
    let signal: AbortSignal | undefined;
    let result: unknown;
    void askRates((_date, _from, _to, received) => {
      signal = received;
      return new Promise(() => undefined);
    }, 'THB', [key('USD')]).then((answers) => { result = answers; });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toEqual([{ ...key('USD'), rate: null }]);
    expect(signal?.aborted).toBe(true);
  });

  it('never runs more than five at a time', async () => {
    const release: Array<(rate: number) => void> = [];
    const lookup = vi.fn<RateLookup>(() => new Promise((resolve) => { release.push(resolve); }));
    const done = askRates(lookup, 'THB', keys(7));
    await vi.advanceTimersByTimeAsync(0);
    expect(lookup).toHaveBeenCalledTimes(5);
    release[0](1);
    await vi.advanceTimersByTimeAsync(0);
    expect(lookup).toHaveBeenCalledTimes(6);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await done).toHaveLength(7);
  });

  it('starts none once ten seconds have passed', async () => {
    const lookup = vi.fn<RateLookup>(never);
    let answers: unknown[] | undefined;
    void askRates(lookup, 'THB', keys(12)).then((result) => { answers = result; });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(lookup).toHaveBeenCalledTimes(10);
    expect(answers).toHaveLength(10);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends at once when stopped, without an answer for what it cut off', async () => {
    const stop = new AbortController();
    const signals: AbortSignal[] = [];
    const lookup = vi.fn<RateLookup>((_date, from, _to, signal) => {
      signals.push(signal);
      return from === 'C0' ? Promise.resolve(2) : new Promise(() => undefined);
    });
    let answers: unknown;
    void askRates(lookup, 'THB', keys(12), stop.signal).then((result) => { answers = result; });
    await vi.advanceTimersByTimeAsync(0);
    stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(answers).toEqual([{ ...key('C0'), rate: 2 }]);
    expect(lookup).toHaveBeenCalledTimes(6);
    expect(signals.slice(1).every((signal) => signal.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asks nothing when stopped before it starts', async () => {
    const lookup = vi.fn<RateLookup>(never);
    expect(await askRates(lookup, 'THB', keys(3), AbortSignal.abort())).toEqual([]);
    expect(lookup).not.toHaveBeenCalled();
  });
});
