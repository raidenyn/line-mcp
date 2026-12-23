import {
  fetchMessageRange,
  type LineReadClient,
  type LineReadResult,
  type Message,
  type MessageCache,
} from '@raidenyn/line-client';
import type { SourceError, SourceMessage, SourcePort, SourceRef } from './ledger/source-port';

/** A catch-up starts this long before the last one, so late messages are not missed. */
const OVERLAP_MS = 10 * 60_000;
/** Prefix the export parser gives the ids of imported messages. */
const IMPORTED_ID_PREFIX = 'export-';
const TEXT_CONTENT_TYPE = 0;

export interface LineSourcePortOptions {
  /** The LINE account that owns the cached messages. */
  ownerMid: string;
  cache: Pick<MessageCache, 'getMessages' | 'upsertMessages'>;
  /** Called only by the two fetches; `null` means the owner has no LINE credentials. */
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

  async function fetchFrom(
    source: SourceRef,
    range: { sinceMs: number; untilMs: number },
    deadlineMs: number | null,
    stop: AbortSignal | undefined,
  ): Promise<Extract<LineReadResult, { ok: true }> | { ok: false; error: SourceError }> {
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
      ...range, signal, rejectTruncated: true,
    });
    return result.ok ? result : { ok: false, error: { code: result.error.kind, message: result.error.message } };
  }

  return {
    async catchUp(source, deadlineMs, stop) {
      // Taken before the fetch, so a message that arrives during it is fetched next time.
      const untilMs = now();
      const last = source.last_caught_up_at;
      const sinceMs = last !== null && last <= untilMs ? Math.max(0, last - OVERLAP_MS) : 0;
      const result = await fetchFrom(source, { sinceMs, untilMs }, deadlineMs, stop);
      return result.ok
        ? { ok: true, messages: toSourceMessages(result.value.messages), caughtUpAt: untilMs }
        : result;
    },

    async fetchRange(source, sinceMs, untilMs, deadlineMs, stop) {
      const result = await fetchFrom(source, { sinceMs, untilMs }, deadlineMs, stop);
      return result.ok
        ? {
            ok: true,
            messages: toSourceMessages(result.value.messages),
            reachedStart: result.value.coverage === 'complete',
          }
        : result;
    },

    read(source, { sinceMs, untilMs }) {
      return toSourceMessages(cache.getMessages(ownerMid, source.source_id, sinceMs, untilMs));
    },
  };
}
