/** The rate from one unit of `from` into `to` on a day, `null` when there is none. */
export type RateLookup = (date: string, from: string, to: string, signal: AbortSignal) => Promise<number | null>;

/** A rate into the base currency that a transaction needs. */
export interface RateKey {
  date: string;
  currency: string;
}

export interface RateAnswer extends RateKey {
  rate: number | null;
}

export const LOOKUP_TIMEOUT_MS = 5_000;
/** No lookup starts once this long has passed since the first. */
export const LOOKUP_START_MS = 10_000;
export const LOOKUPS_AT_ONCE = 5;

/**
 * One lookup, cut off after the time limit also when it ignores its signal.
 * `undefined` when `stop` cut it off, which says nothing about the pair.
 */
async function askOne(
  lookup: RateLookup, base: string, { date, currency }: RateKey, stop: AbortSignal | undefined,
): Promise<number | null | undefined> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onStop = (): void => undefined;
  const ended = new Promise<null | undefined>((resolve) => {
    const end = (rate: null | undefined): void => {
      controller.abort();
      resolve(rate);
    };
    timer = setTimeout(() => end(null), LOOKUP_TIMEOUT_MS);
    onStop = () => end(undefined);
    stop?.addEventListener('abort', onStop);
  });
  // Handled here, so a rejection after the time limit is no unhandled one.
  const asked = (async () => lookup(date, currency, base, controller.signal))().catch(() => null);
  try {
    const rate = await Promise.race([asked, ended]);
    if (rate === undefined) return undefined;
    return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : null;
  } finally {
    clearTimeout(timer);
    stop?.removeEventListener('abort', onStop);
  }
}

/**
 * Asks for the keys in order, a few at a time, and returns an answer for every
 * lookup that ran to its end. Once `stop` is aborted nothing more is waited for.
 */
export async function askRates(
  lookup: RateLookup, base: string, keys: readonly RateKey[], stop?: AbortSignal,
): Promise<RateAnswer[]> {
  const started = Date.now();
  const answers: RateAnswer[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < keys.length && !stop?.aborted && Date.now() - started < LOOKUP_START_MS) {
      const index = next++;
      const rate = await askOne(lookup, base, keys[index], stop);
      if (rate !== undefined) answers[index] = { ...keys[index], rate };
    }
  };
  await Promise.all(Array.from({ length: LOOKUPS_AT_ONCE }, worker));
  return answers.filter(Boolean);
}
