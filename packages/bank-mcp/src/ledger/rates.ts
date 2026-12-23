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

/** One lookup, cut off after the time limit also when it ignores its signal. */
async function askOne(lookup: RateLookup, base: string, { date, currency }: RateKey): Promise<number | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, LOOKUP_TIMEOUT_MS);
  });
  // Handled here, so a rejection after the time limit is no unhandled one.
  const asked = (async () => lookup(date, currency, base, controller.signal))().catch(() => null);
  try {
    const rate = await Promise.race([asked, timeout]);
    return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : null;
  } finally {
    clearTimeout(timer);
  }
}

/** Asks for the keys in order, a few at a time, and returns an answer for every lookup it started. */
export async function askRates(lookup: RateLookup, base: string, keys: readonly RateKey[]): Promise<RateAnswer[]> {
  const started = Date.now();
  const answers: RateAnswer[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < keys.length && Date.now() - started < LOOKUP_START_MS) {
      const index = next++;
      answers[index] = { ...keys[index], rate: await askOne(lookup, base, keys[index]) };
    }
  };
  await Promise.all(Array.from({ length: LOOKUPS_AT_ONCE }, worker));
  return answers.filter(Boolean);
}
