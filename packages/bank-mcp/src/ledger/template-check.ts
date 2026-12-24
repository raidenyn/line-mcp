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

/**
 * Reads every recorded message with the templates the write would leave, in the
 * bounded executor, and compares the result with what the ledger holds. Writes nothing.
 */
export async function checkWrite(
  store: LedgerStore, regex: RegexExecutorPort, owner: string, snapshot: WriteSnapshot,
): Promise<TemplateEffect> {
  const { write: { after, written }, source, base, records, rules } = snapshot;
  const tallies = new Map<NamedTemplate, Tally>(
    after.templates
      .filter((t) => t.active !== false)
      .map((t) => [t, { failures: 0, stopped: !hasValidTimezone(t), messages: 0 }]),
  );
  const writtenNames = new Set(written);
  const pairs = new Map<string, TemplateEffect['overlaps']['pairs'][number]>();
  const newly = new Map<NamedTemplate, Array<{ message: SourceMessage; values: LoggedValues }>>();
  const changed: TemplateEffect['changed'] = [];
  let notChecked = 0;
  let overlapping = 0;
  let newlyCount = 0;
  let noLongerRead = 0;

  for (const record of records) {
    const { id, createdAtMs, text, imported, transaction } = record;
    const message: SourceMessage = { id, createdAtMs, text, imported };
    const reads: Array<TemplateMatch<NamedTemplate>> = [];
    let unchecked = false;
    let unknown = false;
    for (const template of filterByTime(after.templates, createdAtMs)) {
      const tally = tallies.get(template)!;
      let match: TemplateMatch<NamedTemplate> | null = null;
      let failed = tally.stopped;
      if (!failed) {
        try {
          match = await matchTemplate(regex, text, [template]);
        } catch (error) {
          if (!(error instanceof RegexExecutionError) || NOT_THE_TEMPLATES_FAULT.includes(error.code)) throw error;
          failed = true;
          tally.failures += 1;
          tally.stopped = tally.failures >= FAILURE_LIMIT;
        }
      }
      if (failed) {
        tally.messages += 1;
        unchecked = true;
        if (reads.length === 0) unknown = true;
        continue;
      }
      if (match) {
        reads.push(match);
        // Without a written template no overlap is possible, so the first read settles the message.
        if (writtenNames.size === 0) break;
      }
    }
    if (unchecked) notChecked += 1;

    let overlapped = false;
    const seen = new Set<string>();
    for (const { template } of reads) {
      if (!writtenNames.has(template.name)) continue;
      for (const { template: other } of reads) {
        const key = JSON.stringify([template.name, other.name].sort());
        if (other === template || seen.has(key)) continue;
        seen.add(key);
        overlapped = true;
        const pair = pairs.get(key) ?? { template: template.name, other: other.name, messages: 0, example: message };
        pair.messages += 1;
        pair.example = message;
        pairs.set(key, pair);
      }
    }
    if (overlapped) overlapping += 1;

    if (unknown || !source || base === null) continue;
    const [first] = reads;
    const read: MessageRead | null = first
      ? readFacts(first, after.currency_aliases, createdAtMs, source.timezone)
      : null;
    if (!transaction) {
      if (!read) continue;
      newlyCount += 1;
      const examples = newly.get(first.template) ?? [];
      // Records come oldest first, so the newest are at the front.
      examples.unshift({ message, values: store.newValues(owner, read, base, rules) });
      newly.set(first.template, examples.slice(0, EXAMPLES_PER_TEMPLATE));
    } else if (transaction.values.state === 'checked') {
      const { id: transactionId, seq, values, corrections } = transaction;
      const { proposed } = store.correctionOf(owner, values, read, base, corrections);
      if (proposed) changed.push({ seq, id: transactionId, kind: 'correction_proposed', before: values, after: proposed.values });
    } else if (!read) {
      if (!record.unreadable) noLongerRead += 1;
    } else {
      const values = store.rereadValues(owner, transaction.values, read, base, rules);
      if (values) changed.push({ seq: transaction.seq, id: transaction.id, kind: 'revised', before: transaction.values, after: values });
    }
  }

  return {
    notChecked,
    overlaps: { messages: overlapping, pairs: [...pairs.values()].sort((a, b) => b.messages - a.messages) },
    failing: [...tallies]
      .filter(([, tally]) => tally.stopped || tally.messages > 0)
      .map(([t, { stopped, messages }]) => ({ template: t.name, messages, stopped })),
    newlyRead: {
      count: newlyCount,
      examples: after.templates
        .flatMap((t) => (newly.get(t) ?? []).map((example) => ({ template: t.name, ...example })))
        .slice(0, EXAMPLES),
    },
    changed: changed.sort((a, b) => a.seq - b.seq),
    noLongerRead,
  };
}
