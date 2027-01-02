import { addAbortListener } from 'node:events';
import type { LineContacts } from './contacts';
import { abortedReadResult, classifyLineReadError, isTransientStatus } from './errors';
import type { LineSession } from './session';
import type { Operation } from './transport';
import type { LineReadResult, Message, MessageRange, MessageRangeOptions, RawMessage } from './types';

const MAX_ITERATIONS = 1000;

type PageStop = 'history_end' | 'truncated';
type WalkStop = 'reached_since' | PageStop;

function oldestOf(page: RawMessage[]): RawMessage {
  return page.reduce((a, b) =>
    parseInt(a.createdTime, 10) < parseInt(b.createdTime, 10) ? a : b,
  );
}

// Progress guard (issue #37): the oldest timestamp of the fresh messages must
// move strictly backwards relative to `oldest`, the boundary of the request. If
// the API re-uses the boundary (fresh is empty) or returns a full page pinned to
// the same millisecond (clock tie), there is no forward progress and the walk
// stops, to avoid a non-terminating loop. An empty page or one holding only the
// boundary is the end of served history; any other replay is a safety stop.
// Returns null when the walk goes on.
function stopAfterPage(page: RawMessage[], fresh: RawMessage[], oldest: RawMessage): PageStop | null {
  if (fresh.length === 0) {
    return page.length === 0 || (page.length === 1 && page[0].id === oldest.id)
      ? 'history_end'
      : 'truncated';
  }
  const freshOldestTime = fresh.reduce((min, m) => {
    const t = parseInt(m.createdTime, 10);
    return t < min ? t : min;
  }, Infinity);
  return freshOldestTime >= parseInt(oldest.createdTime, 10) ? 'truncated' : null;
}

// Why the walk as a whole ended. `pageStop` is the reason of its last previous page, if that page ended it.
function stopOfWalk(raw: RawMessage[], sinceMs: number, pageStop: PageStop | null, lastPageShort: boolean): WalkStop {
  if (raw.some(m => parseInt(m.createdTime, 10) < sinceMs)) return 'reached_since';
  if (pageStop) return pageStop;
  // The loop condition ended the walk: a short page is the end of history;
  // a full, advancing page at the iteration cap needed another request.
  return lastPageShort ? 'history_end' : 'truncated';
}

/** The messages of a chat: the newest ones, or those of a period. */
export class LineHistory {
  // Page size of the getMessagesBetween walk; must be >= 2 because LINE's
  // previous page includes its boundary message. Tests override it.
  private rangePageSize = 200;

  constructor(private readonly session: LineSession, private readonly contacts: LineContacts) {}

  private async fetchRawPage(chatMid: string, count: number, operation: Operation): Promise<RawMessage[]> {
    return this.session.request<RawMessage[]>(
      '/api/talk/thrift/Talk/TalkService/getRecentMessagesV2',
      [chatMid, count],
      { operation },
    );
  }

  private async fetchPreviousRawPage(
    chatMid: string,
    endMessageId: { messageId: string; deliveredTime: string },
    count: number,
    operation: Operation,
  ): Promise<RawMessage[]> {
    return this.session.request<RawMessage[]>(
      '/api/talk/thrift/Talk/TalkService/getPreviousMessagesV2WithRequest',
      [{ messageBoxId: chatMid, endMessageId, messagesCount: count }, 1],
      { operation },
    );
  }

  private mapRawMessages(raw: RawMessage[]): Message[] {
    return (raw ?? []).map((m) => ({
      id: m.id,
      from: m.from,
      senderName: this.contacts.nameOf(m.from),
      to: m.to,
      toType: m.toType,
      createdTime: m.createdTime,
      contentType: m.contentType,
      text: m.text,
      hasContent: m.hasContent,
      contentMetadata: m.contentMetadata,
      previewUrl: m.contentType === 1 ? m.contentMetadata?.['PREVIEW_URL'] : undefined,
      downloadUrl: m.contentType === 1 ? m.contentMetadata?.['DOWNLOAD_URL'] : undefined,
    }));
  }

  async getMessages(chatMid: string, count: number, resolveNames: boolean): Promise<Message[]> {
    const operation = await this.session.ensureAuthenticated();
    const raw = await this.fetchRawPage(chatMid, count, operation);
    if (resolveNames) {
      await this.contacts.resolveContactNames((raw ?? []).map(m => m.from), operation);
    }
    return this.mapRawMessages(raw);
  }

  async getMessagesInRange(
    chatMid: string,
    sinceMs: number,
    resolveNames: boolean,
    pageSize: number,
  ): Promise<Message[]> {
    const operation = await this.session.ensureAuthenticated();

    const { raw: allRaw } = await this.walkHistory(chatMid, sinceMs, pageSize, { operation, keepNonAdvancing: false });

    const filtered = allRaw.filter(m => parseInt(m.createdTime, 10) >= sinceMs);

    if (resolveNames) {
      await this.contacts.resolveContactNames(filtered.map(m => m.from), operation);
    }

    return this.mapRawMessages(filtered);
  }

  // Walks the history backwards from the newest message until it passes
  // sinceMs, LINE serves nothing older, or a safety stop (progress guard,
  // replay, iteration cap) ends it. Each page is a request of its own, so others get their turn in between.
  private async walkHistory(
    chatMid: string,
    sinceMs: number,
    pageSize: number,
    opts: { operation: Operation; keepNonAdvancing: boolean },
  ): Promise<{ raw: RawMessage[]; stop: WalkStop }> {
    const signal = opts.operation.signal;

    signal?.throwIfAborted();
    const firstPage = await this.fetchRawPage(chatMid, pageSize, opts.operation);
    const page0 = firstPage ?? [];

    // Dedupe by message id. A Set is seeded from the first page so that any
    // boundary message re-included by getPreviousMessagesV2WithRequest is
    // dropped on subsequent iterations rather than accumulated.
    const seenIds = new Set<string>(page0.map(m => m.id));
    const allRaw: RawMessage[] = [...page0];

    let currentPage = page0;
    let iterations = 0;
    // Stop reason decided by the last previous page; null when the loop
    // condition (short page or iteration cap) ended the walk.
    let pageStop: PageStop | null = null;
    while (currentPage.length >= pageSize && iterations < MAX_ITERATIONS) {
      iterations++;

      const oldest = oldestOf(currentPage);
      if (parseInt(oldest.createdTime, 10) < sinceMs) break;

      signal?.throwIfAborted();
      const prevPage = await this.fetchPreviousRawPage(
        chatMid,
        { messageId: oldest.id, deliveredTime: oldest.deliveredTime ?? oldest.createdTime },
        pageSize,
        opts.operation,
      );
      const page = prevPage ?? [];

      // Keep only genuinely new messages, dropping any boundary re-includes.
      const fresh = page.filter(m => !seenIds.has(m.id));
      pageStop = stopAfterPage(page, fresh, oldest);
      if (pageStop) {
        // getMessagesInRange discards the non-advancing messages; the typed
        // read keeps what it received before stopping.
        if (opts.keepNonAdvancing) allRaw.push(...fresh);
        break;
      }

      for (const m of fresh) seenIds.add(m.id);
      allRaw.push(...fresh);

      currentPage = page;
    }

    return { raw: allRaw, stop: stopOfWalk(allRaw, sinceMs, pageStop, currentPage.length < pageSize) };
  }

  // The contract is at LineClient.getMessagesBetween.
  async getMessagesBetween(
    chatMid: string,
    sinceMs: number,
    untilMs: number,
    options: MessageRangeOptions,
  ): Promise<LineReadResult> {
    if (!Number.isFinite(sinceMs) || !Number.isFinite(untilMs) || sinceMs < 0 || sinceMs > untilMs) {
      throw new RangeError('getMessagesBetween requires finite bounds with 0 <= sinceMs <= untilMs');
    }
    const { signal } = options;
    if (signal?.aborted) return abortedReadResult();

    // Register before starting the work: the work can reach the injected
    // fetch synchronously (token refresh) and abort there. addAbortListener
    // fires even if an earlier listener stops immediate propagation.
    let resolveAborted!: () => void;
    const aborted = new Promise<null>(resolve => { resolveAborted = () => resolve(null); });
    const listener = signal ? addAbortListener(signal, () => resolveAborted()) : undefined;
    try {
      if (signal?.aborted) return abortedReadResult();

      const operation: Operation = { signal, mayRenew: true, refreshFailedStatus: null };
      const work = (async (): Promise<MessageRange> => {
        this.session.requireLogin();
        const { raw, stop } = await this.walkHistory(chatMid, sinceMs, this.rangePageSize, {
          operation,
          keepNonAdvancing: true,
        });
        const inRange = raw.filter(m => {
          const t = parseInt(m.createdTime, 10);
          return t >= sinceMs && t <= untilMs;
        });
        signal?.throwIfAborted();
        await this.contacts.resolveContactNames(inRange.map(m => m.from), operation);
        let oldestReachedMs: number | null = null;
        for (const m of raw) {
          const t = parseInt(m.createdTime, 10);
          if (Number.isFinite(t) && (oldestReachedMs === null || t < oldestReachedMs)) oldestReachedMs = t;
        }
        return {
          messages: this.mapRawMessages(inRange),
          coverage: stop === 'reached_since' ? 'complete' : stop,
          oldestReachedMs,
        };
      })();

      // The losing work finishes or fails silently: its rejection is handled
      // here and its checkpoints stop it from issuing further requests.
      const outcome = await Promise.race([
        work.then(value => ({ value }), (error: unknown) => ({ error })),
        aborted,
      ]);
      // Cancellation has precedence over whatever the work produced.
      if (signal?.aborted || outcome === null) return abortedReadResult();
      if ('error' in outcome) {
        const { refreshFailedStatus } = operation;
        const refreshFailedTransiently = refreshFailedStatus !== null && isTransientStatus(refreshFailedStatus);
        return { ok: false, error: classifyLineReadError(outcome.error, { refreshFailedTransiently }) };
      }
      return { ok: true, value: outcome.value };
    } finally {
      listener?.[Symbol.dispose]();
    }
  }
}
