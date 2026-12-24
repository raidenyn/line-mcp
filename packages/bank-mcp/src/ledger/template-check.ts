import { createHash } from 'crypto';
import { RegexExecutionError, type RegexErrorCode, type RegexExecutorPort } from '../regex-executor';
import { filterByTime, templateRevision, type NamedTemplate, type TemplateSet } from '../template-store';
import { matchTemplate, type TemplateMatch } from '../transaction-parser';
import { readFacts, type MessageRead } from './facts';
import type { CheckedRecord, LedgerSource, LedgerStore, LoggedValues } from './ledger-store';
import type { MerchantRules } from './merchants';
import { canonicalJson } from './request-hash';
import type { SourceMessage } from './source-port';
import { normalizeTimezone } from './validation';

/** Failures after which a template is not run any more, in a refresh and in a check. */
export const FAILURE_LIMIT = 5;
const EXAMPLES_PER_TEMPLATE = 3;
const EXAMPLES = 15;
/** These say nothing about the template, so they end the call. */
const NOT_THE_TEMPLATES_FAULT: readonly RegexErrorCode[] = ['closed', 'busy', 'worker_failure'];

/** A write to a chat's templates that is not saved yet. */
export interface TemplateWrite {
  action: string;
  before: TemplateSet;
  after: TemplateSet;
  /** Templates this write saves or turns on, and that are active in `after`. */
  written: readonly string[];
}

/** What a write is checked against, taken in one synchronous step. */
export interface WriteSnapshot {
  token: string;
  write: TemplateWrite;
  source: LedgerSource | null;
  base: string | null;
  records: CheckedRecord[];
  /** The owner's merchants, which give the state of what is read. */
  rules: MerchantRules;
}

export interface TemplateEffect {
  /** Messages on which a template that had to run failed or was stopped. */
  notChecked: number;
  overlaps: {
    messages: number;
    pairs: Array<{ template: string; other: string; messages: number; example: SourceMessage }>;
  };
  failing: Array<{ template: string; messages: number; stopped: boolean }>;
  newlyRead: { count: number; examples: Array<{ template: string; message: SourceMessage; values: LoggedValues }> };
  /** All of them, by `seq`: open ones that take the new values, and checked ones that get them as a proposed correction. */
  changed: Array<{ seq: number; id: string; kind: 'revised' | 'correction_proposed'; before: LoggedValues; after: LoggedValues }>;
  noLongerRead: number;
}

const sha256 = (value: unknown): string => createHash('sha256').update(canonicalJson(value)).digest('hex');

export function snapshotWrite(
  store: LedgerStore, owner: string, chatMid: string, write: TemplateWrite,
): WriteSnapshot {
  const source = store.findOwnSource(owner, chatMid) ?? null;
  const base = store.owners().includes(owner) ? store.getSettings(owner).base_currency : null;
  const records = source ? store.checkedRecords(owner, source) : [];
  const rules = store.merchantRules(owner);
  const recorded = source && sha256([
    source.timezone,
    base,
    rules.merchants.map(({ id, name, patterns, categories }) => [id, name, patterns, categories.map((category) => category.id)]),
    records.map((r) => [
      r.id, r.createdAtMs, r.text, r.unreadable,
      r.transaction && [r.transaction.id, r.transaction.values, r.transaction.corrections],
    ]),
  ]);
  const token = sha256([
    owner, chatMid, write.action, write.written,
    templateRevision(write.before), templateRevision(write.after), recorded,
  ]);
  return { token, write, source, base, records, rules };
}

interface Tally {
  failures: number;
  stopped: boolean;
  /** Messages on which it failed or did not run because it was stopped. */
  messages: number;
}

function hasValidTimezone({ timezone }: NamedTemplate): boolean {
  if (timezone === undefined) return true;
  try {
    normalizeTimezone(timezone, 'timezone');
    return true;
  } catch {
    return false;
  }
}

/** What the active templates make of one message. */
interface MessageReading {
  reads: Array<TemplateMatch<NamedTemplate>>;
  /** A template that had to run failed or was stopped. */
  unchecked: boolean;
  /** That happened before any template read the message, so what the ledger would take is not known. */
  unknown: boolean;
}

/** Runs one template on one message. Answers `failed` when it fails, and without a run once it is stopped. */
async function runTemplate(
  regex: RegexExecutorPort, template: NamedTemplate, tally: Tally, text: string,
): Promise<TemplateMatch<NamedTemplate> | null | 'failed'> {
  if (!tally.stopped) {
    try {
      return await matchTemplate(regex, text, [template]);
    } catch (error) {
      if (!(error instanceof RegexExecutionError) || NOT_THE_TEMPLATES_FAULT.includes(error.code)) throw error;
      tally.failures += 1;
      tally.stopped = tally.failures >= FAILURE_LIMIT;
    }
  }
  tally.messages += 1;
  return 'failed';
}

async function readMessage(
  regex: RegexExecutorPort, templates: readonly NamedTemplate[], tallies: ReadonlyMap<NamedTemplate, Tally>,
  text: string, firstReadOnly: boolean,
): Promise<MessageReading> {
  const reading: MessageReading = { reads: [], unchecked: false, unknown: false };
  for (const template of templates) {
    const match = await runTemplate(regex, template, tallies.get(template)!, text);
    if (match === 'failed') {
      reading.unchecked = true;
      if (reading.reads.length === 0) reading.unknown = true;
    } else if (match) {
      reading.reads.push(match);
      if (firstReadOnly) break;
    }
  }
  return reading;
}

type OverlapPairs = Map<string, TemplateEffect['overlaps']['pairs'][number]>;

/** Adds the pairs of templates that both read the message, one of them written. Answers whether there is any. */
function addOverlaps(
  pairs: OverlapPairs, written: ReadonlySet<string>, message: SourceMessage, reads: MessageReading['reads'],
): boolean {
  const seen = new Set<string>();
  for (const { template } of reads) {
    if (!written.has(template.name)) continue;
    for (const { template: other } of reads) {
      const key = JSON.stringify([template.name, other.name].sort());
      if (other === template || seen.has(key)) continue;
      seen.add(key);
      const pair = pairs.get(key) ?? { template: template.name, other: other.name, messages: 0, example: message };
      pair.messages += 1;
      pair.example = message;
      pairs.set(key, pair);
    }
  }
  return seen.size > 0;
}

/** The ledger that the readings are compared with. */
interface LedgerView {
  store: LedgerStore;
  owner: string;
  base: string;
  rules: MerchantRules;
}

/** What the write would change in the ledger. */
interface LedgerChanges {
  newlyCount: number;
  newly: Map<NamedTemplate, Array<{ message: SourceMessage; values: LoggedValues }>>;
  changed: TemplateEffect['changed'];
  noLongerRead: number;
}

function addNewlyRead(
  changes: LedgerChanges, { store, owner, base, rules }: LedgerView,
  template: NamedTemplate, message: SourceMessage, read: MessageRead,
): void {
  changes.newlyCount += 1;
  const examples = changes.newly.get(template) ?? [];
  // Records come oldest first, so the newest are at the front.
  examples.unshift({ message, values: store.newValues(owner, read, base, rules) });
  changes.newly.set(template, examples.slice(0, EXAMPLES_PER_TEMPLATE));
}

/** Compares a stored transaction with what the templates read now, `null` when none reads its message. */
function addTransactionChange(
  changes: LedgerChanges, { store, owner, base, rules }: LedgerView,
  transaction: NonNullable<CheckedRecord['transaction']>, unreadable: CheckedRecord['unreadable'], read: MessageRead | null,
): void {
  const { id, seq, values: before, corrections } = transaction;
  if (before.state === 'checked') {
    const { proposed } = store.correctionOf(owner, before, read, base, corrections);
    if (proposed) changes.changed.push({ seq, id, kind: 'correction_proposed', before, after: proposed.values });
  } else if (!read) {
    if (!unreadable) changes.noLongerRead += 1;
  } else {
    const after = store.rereadValues(owner, before, read, base, rules);
    if (after) changes.changed.push({ seq, id, kind: 'revised', before, after });
  }
}

function newTallies(templates: readonly NamedTemplate[]): Map<NamedTemplate, Tally> {
  return new Map(
    templates
      .filter((t) => t.active !== false)
      .map((t) => [t, { failures: 0, stopped: !hasValidTimezone(t), messages: 0 }]),
  );
}

/**
 * Reads every recorded message with the templates the write would leave, in the
 * bounded executor, and compares the result with what the ledger holds. Writes nothing.
 */
export async function checkWrite(
  store: LedgerStore, regex: RegexExecutorPort, owner: string, snapshot: WriteSnapshot,
): Promise<TemplateEffect> {
  const { write: { after, written }, source, base, records, rules } = snapshot;
  const tallies = newTallies(after.templates);
  const writtenNames = new Set(written);
  // Without a written template no overlap is possible, so the first read settles the message.
  const firstReadOnly = writtenNames.size === 0;
  const pairs: OverlapPairs = new Map();
  const changes: LedgerChanges = { newlyCount: 0, newly: new Map(), changed: [], noLongerRead: 0 };
  let notChecked = 0;
  let overlapping = 0;

  for (const { id, createdAtMs, text, imported, unreadable, transaction } of records) {
    const message: SourceMessage = { id, createdAtMs, text, imported };
    const templates = filterByTime(after.templates, createdAtMs);
    const { reads, unchecked, unknown } = await readMessage(regex, templates, tallies, text, firstReadOnly);
    if (unchecked) notChecked += 1;
    if (addOverlaps(pairs, writtenNames, message, reads)) overlapping += 1;

    if (unknown || !source || base === null) continue;
    const ledger: LedgerView = { store, owner, base, rules };
    const [first] = reads;
    const read = first ? readFacts(first, after.currency_aliases, createdAtMs, source.timezone) : null;
    if (transaction) addTransactionChange(changes, ledger, transaction, unreadable, read);
    else if (read) addNewlyRead(changes, ledger, first.template, message, read);
  }

  return {
    notChecked,
    overlaps: { messages: overlapping, pairs: [...pairs.values()].sort((a, b) => b.messages - a.messages) },
    failing: [...tallies]
      .filter(([, tally]) => tally.stopped || tally.messages > 0)
      .map(([t, { stopped, messages }]) => ({ template: t.name, messages, stopped })),
    newlyRead: {
      count: changes.newlyCount,
      examples: after.templates
        .flatMap((t) => (changes.newly.get(t) ?? []).map((example) => ({ template: t.name, ...example })))
        .slice(0, EXAMPLES),
    },
    changed: changes.changed.sort((a, b) => a.seq - b.seq),
    noLongerRead: changes.noLongerRead,
  };
}
