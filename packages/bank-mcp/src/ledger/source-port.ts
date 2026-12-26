/** `line` is a chat that is read; `standalone` is an account without one, which nothing is fetched for. */
export type SourceProvider = 'line' | 'standalone';

/** The immutable identity of a source. */
export interface SourceRef {
  provider: SourceProvider;
  native_id: string;
  source_id: string;
}

/** A source that has messages; only such a one goes to the port. */
export type LineSourceRef = SourceRef & { provider: 'line' };

export function isLineSource<T extends SourceRef>(source: T): source is T & { provider: 'line' } {
  return source.provider === 'line';
}

/** One stored text message of a source. */
export interface SourceMessage {
  id: string;
  createdAtMs: number;
  text: string;
  /** From an imported chat export, not fetched. */
  imported: boolean;
}

export interface SourceError {
  code: 'session_expired' | 'unavailable';
  message: string;
}

export type CatchUpResult =
  /** `caughtUpAt` is the end of the fetched range, in epoch milliseconds. */
  | { ok: true; messages: SourceMessage[]; caughtUpAt: number }
  | { ok: false; error: SourceError };

export type RangeResult =
  /** `reachedStart` is `false` when the source serves nothing as old as the start of the range. */
  | { ok: true; messages: SourceMessage[]; reachedStart: boolean }
  | { ok: false; error: SourceError };

/**
 * The ledger's only way to a message source. Only the refresh calls it; tools
 * never do. The LINE adapter lives outside `ledger/`.
 */
export interface SourcePort {
  /**
   * Fetches from the source's last successful catch-up to now and stores the
   * result where `read` finds it. `deadlineMs` is the longest time the fetch
   * may take; `null` means no limit. An aborted `signal` ends it early.
   */
  catchUp(
    source: LineSourceRef & { last_caught_up_at: number | null },
    deadlineMs: number | null,
    signal?: AbortSignal,
  ): Promise<CatchUpResult>;
  /**
   * Fetches the messages created from `sinceMs` to `untilMs`, both included,
   * and stores them like `catchUp`, whose times it neither reads nor changes.
   */
  fetchRange(
    source: LineSourceRef,
    sinceMs: number,
    untilMs: number,
    deadlineMs: number | null,
    signal?: AbortSignal,
  ): Promise<RangeResult>;
  /** Stored messages, oldest first, without any network call. */
  read(source: LineSourceRef, range: { sinceMs?: number; untilMs?: number }): SourceMessage[];
}
