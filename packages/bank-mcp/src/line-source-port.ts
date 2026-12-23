import {
  fetchMessageRange,
  type LineReadClient,
  type Message,
  type MessageCache,
} from '@raidenyn/line-client';
import type { SourceMessage, SourcePort } from './ledger/source-port';

/** A catch-up starts this long before the last one, so late messages are not missed. */
const OVERLAP_MS = 10 * 60_000;
/** Prefix the export parser gives the ids of imported messages. */
const IMPORTED_ID_PREFIX = 'export-';
const TEXT_CONTENT_TYPE = 0;

export interface LineSourcePortOptions {
  /** The LINE account that owns the cached messages. */
  ownerMid: string;
  cache: Pick<MessageCache, 'getMessages' | 'upsertMessages'>;
  /** Called only by `catchUp`; `null` means the owner has no LINE credentials. */
  openClient: () => Promise<Pick<LineReadClient, 'getMessagesBetween'> | null>;
  now?: () => number;
}

function toSourceMessages(messages: readonly Message[]): SourceMessage[] {
  return messages.flatMap((message) =>
    message.contentType === TEXT_CONTENT_TYPE && message.text
      ? [{
          id: message.id,
          createdAtMs: Number(message.createdTime),
          text: message.text,
          imported: message.id.startsWith(IMPORTED_ID_PREFIX),
        }]
      : []);
}

/** The LINE adapter of the ledger's source port, bound to one owner. */
export function createLineSourcePort(options: LineSourcePortOptions): SourcePort {
  const { ownerMid, cache, openClient, now = Date.now } = options;
  return {
    async catchUp(source, deadlineMs, stop) {
      // Taken before the fetch, so a message that arrives during it is fetched next time.
      const untilMs = now();
      const last = source.last_caught_up_at;
      const sinceMs = last !== null && last <= untilMs ? Math.max(0, last - OVERLAP_MS) : 0;
      const signals = [...(stop ? [stop] : []), ...(deadlineMs === null ? [] : [AbortSignal.timeout(deadlineMs)])];
      const signal = signals.length > 0 ? AbortSignal.any(signals) : undefined;

      let client: Awaited<ReturnType<typeof openClient>>;
      try {
        client = await openClient();
      } catch {
        return { ok: false, error: { code: 'unavailable', message: 'LINE unavailable: no client' } };
      }
      if (!client) {
        return { ok: false, error: { code: 'session_expired', message: 'LINE session expired: sign in again' } };
      }

      const result = await fetchMessageRange(client, cache, ownerMid, source.source_id, {
        sinceMs, untilMs, signal, rejectTruncated: true,
      });
      return result.ok
        ? { ok: true, messages: toSourceMessages(result.value.messages), caughtUpAt: untilMs }
        : { ok: false, error: { code: result.error.kind, message: result.error.message } };
    },

    read(source, { sinceMs, untilMs }) {
      return toSourceMessages(cache.getMessages(ownerMid, source.source_id, sinceMs, untilMs));
    },
  };
}
