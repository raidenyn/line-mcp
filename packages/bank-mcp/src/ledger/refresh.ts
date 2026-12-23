import { RegexExecutionError, type RegexExecutorPort } from '../regex-executor';
import { filterByTime, type TemplateStore } from '../template-store';
import { matchTemplate } from '../transaction-parser';
import { compareMessages, type PlannedRead } from './compare';
import { readFacts } from './facts';
import type { IngestOutcome, LedgerSource, LedgerStore } from './ledger-store';
import { askRates, type RateKey, type RateLookup } from './rates';
import type { SourceError, SourcePort } from './source-port';
import { needsRate } from './valuation';

/** Recorded failures tried again per source and refresh. */
export const RETRY_LIMIT = 5;
/** Failed reads in a row that end the reading of a source for this refresh. */
export const FAILURE_LIMIT = 5;

export interface RefreshDeps {
  store: LedgerStore;
  port: SourcePort;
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

const logToStderr = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

/**
 * The refresh entry point: fetches the given sources, reads the messages that
 * are new or changed since the ledger recorded them, and publishes everything
 * in one database transaction. Tools call this and never the source port.
 *
 * Templates run in worker threads and rates come from a service, so all reading
 * and asking happens before the write.
 * One compare runs per owner at a time: an overlapping refresh waits and then
 * compares with what the first one wrote.
 */
export async function refreshSources(
  deps: RefreshDeps,
  owner: string,
  sources: readonly LedgerSource[],
): Promise<SourceRefresh[]> {
  const { store, port, log = logToStderr } = deps;
  const caughtUp: Array<{ source: LedgerSource; at: number }> = [];
  const errors: Array<SourceError | null> = [];
  for (const source of sources) {
    const result = await port.catchUp(source, null);
    if (result.ok) {
      caughtUp.push({ source, at: result.caughtUpAt });
      errors.push(null);
    } else {
      errors.push(result.error);
      log(`ledger source ${store.sourceNumber(owner, source)}: catch-up failed (${result.error.code})`);
    }
  }

  const failedReads: number[] = [];
  await store.oneAtATime(owner, async () => {
    const outcomes: IngestOutcome[] = [];
    for (const source of sources) {
      const read = await readSource(deps, owner, source, log);
      outcomes.push(...read);
      const failed = read.filter((outcome) => outcome.result === 'failed').length;
      failedReads.push(failed);
      if (failed > 0) log(`ledger source ${store.sourceNumber(owner, source)}: ${failed} message(s) could not be read`);
    }

    const position = new Map(sources.map((source, index) => [source, index]));
    outcomes.sort((a, b) =>
      a.message.createdAtMs - b.message.createdAtMs
      || position.get(a.source)! - position.get(b.source)!
      || (a.message.id < b.message.id ? -1 : a.message.id > b.message.id ? 1 : 0));
    const rates = await lookUpRates(deps, owner, sources, outcomes);
    store.publishRefresh(owner, caughtUp, outcomes, rates, sources);
  });

  return sources.map((source, index) => ({
    provider: source.provider,
    source_id: source.source_id,
    last_caught_up_at: store.getSource(owner, source.provider, source.source_id).source.last_caught_up_at,
    error: errors[index],
    failed_reads: failedReads[index],
  }));
}

/** Asks for the rates that the outcomes and the unvalued transactions of the sources need. */
async function lookUpRates(
  { store, rates }: RefreshDeps,
  owner: string,
  sources: readonly LedgerSource[],
  outcomes: readonly IngestOutcome[],
) {
  const base = store.getSettings(owner).base_currency;
  const read = outcomes.flatMap(({ result }): RateKey[] =>
    result !== null && result !== 'failed' && needsRate(result.facts, result.account, base)
      ? [{ date: result.facts.date, currency: result.facts.currency }]
      : []);
  return askRates(rates, base, store.ratesToAsk(owner, sources, read));
}

/** Reads what is new or changed in one source, then a few messages that failed before. */
async function readSource(
  { store, port, templates, regex }: RefreshDeps,
  owner: string,
  source: LedgerSource,
  log: (line: string) => void,
): Promise<IngestOutcome[]> {
  let saved: ReturnType<TemplateStore['load']>;
  try {
    saved = templates.load(source.source_id);
  } catch {
    // The error may quote the file, so only the fact is logged.
    log(`ledger source ${store.sourceNumber(owner, source)}: templates could not be loaded`);
    return [];
  }

  // SQLite cannot hold half of a surrogate pair, so such a text would differ from its record for ever.
  const stored = port.read(source, {}).map((message) => ({ ...message, text: Buffer.from(message.text).toString() }));
  const plan = compareMessages(store.recordedMessages(owner, source), stored);
  const compared = new Set(plan.map(({ record }) => record));
  const retries = store.failedMessages(owner, source, RETRY_LIMIT)
    .filter(({ record }) => !compared.has(record))
    .map(({ record, ...message }): PlannedRead => ({ message, record, possibleDuplicates: [] }));

  // Read again here: the source may have changed while this refresh waited for its turn.
  const { timezone } = store.getSource(owner, source.provider, source.source_id).source;
  const outcomes: IngestOutcome[] = [];
  let failuresInARow = 0;
  for (const planned of [...plan, ...retries]) {
    const { message } = planned;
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
    outcomes.push({ ...planned, source, result });
    if (failuresInARow === FAILURE_LIMIT) break;
  }
  return outcomes;
}
