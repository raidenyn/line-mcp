import { minuteAndText } from '../flex-message';
import type { SourceMessage } from './source-port';

/** A message as the ledger recorded it. */
export interface RecordedMessage extends SourceMessage {
  /** The ledger's own number of the record; it stays when the message gets another id. */
  record: number;
  /** A template change that did not reach the message yet. */
  due: boolean;
}

/** A stored message that has to be read, and what the record knows about it. */
export interface PlannedRead {
  message: SourceMessage;
  /** The record the message belongs to, `null` for a message to record as new. */
  record: number | null;
  /** Records of the same text and minute, given when one of them is gone and none is carried over. */
  possibleDuplicates: number[];
}

/** Equal for messages with the same text in the same minute; the merchant line of a flex message does not count. */
const twinKey = ({ createdAtMs, text }: SourceMessage): string => minuteAndText(createdAtMs, text);

/**
 * Compares the stored messages of one source with the ledger's record and
 * returns those to read, in the order given: the ones that are new and the
 * ones whose text or time changed. A recorded message that is gone needs no
 * read; it only matters for a new one with the same text and minute.
 */
export function compareMessages(
  recorded: readonly RecordedMessage[],
  stored: readonly SourceMessage[],
): PlannedRead[] {
  const recordOf = new Map(recorded.map((message) => [message.id, message]));
  const twins = new Map<string, { gone: RecordedMessage[]; held: SourceMessage[] }>();
  for (const message of stored) {
    if (!recordOf.has(message.id)) twins.set(twinKey(message), { gone: [], held: [] });
  }
  if (twins.size > 0) {
    const held = new Set(stored.map((message) => message.id));
    for (const message of stored) twins.get(twinKey(message))?.held.push(message);
    for (const message of recorded) {
      if (!held.has(message.id)) twins.get(twinKey(message))?.gone.push(message);
    }
  }

  return stored.flatMap((message): PlannedRead[] => {
    const known = recordOf.get(message.id);
    if (known) {
      const same = known.text === message.text && known.createdAtMs === message.createdAtMs;
      return same ? [] : [{ message, record: known.record, possibleDuplicates: [] }];
    }
    const { gone, held } = twins.get(twinKey(message))!;
    // The id-change rule: the cache replaced one imported message by its fetched copy.
    if (gone.length === 1 && gone[0].imported && !message.imported && held.length === 1) {
      return [{ message, record: gone[0].record, possibleDuplicates: [] }];
    }
    const others = gone.length === 0 ? [] : [...gone, ...held.flatMap(({ id }) => recordOf.get(id) ?? [])];
    return [{ message, record: null, possibleDuplicates: others.map(({ record }) => record) }];
  });
}
