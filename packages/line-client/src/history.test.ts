import { describe, it, expect, vi } from 'vitest';

// Mock signer so no WASM is loaded
vi.mock('./signer', () => ({
  getHmac: vi.fn().mockResolvedValue('fake-hmac'),
  initStorageKey: vi.fn().mockResolvedValue(undefined),
  ensureStorageKey: vi.fn().mockResolvedValue(undefined),
  signForAccount: vi.fn().mockResolvedValue('fake-hmac'),
}));

import { LineClient } from './client';
import { signForAccount } from './signer';
import type { LineReadResult } from './types';
import { makeFakeJwt, baseAuth, soonAuth, apiOk, apiErr, httpErr } from '../../../tests/support/line-client-fixtures';

describe('LineClient.getMessages', () => {
  const rawMessages = [
    {
      id: 'm1',
      from: 'u1',
      to: 'g1',
      toType: 2,
      createdTime: '1700000000000',
      contentType: 0,
      text: 'Hello',
      hasContent: false,
    },
    {
      id: 'm2',
      from: 'u2',
      to: 'g1',
      toType: 2,
      createdTime: '1700000001000',
      contentType: 1,
      hasContent: true,
      contentMetadata: {
        PREVIEW_URL: 'https://obs.line-cdn.net/preview/img.jpg',
        DOWNLOAD_URL: 'https://obs.line-cdn.net/img.jpg',
      },
    },
  ];

  function makeFetch(messages = rawMessages, contacts?: Record<string, unknown>) {
    return vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) return Promise.resolve(apiOk(messages));
      if (url.includes('getContactsV2'))
        return Promise.resolve(
          apiOk({
            contacts: contacts ?? {
              u1: { contact: { mid: 'u1', displayName: 'Alice' } },
              u2: { contact: { mid: 'u2', displayName: 'Bob' } },
            },
          }),
        );
      return Promise.resolve(apiOk(null));
    });
  }

  it('resolves sender names from contacts', async () => {
    const client = new LineClient(baseAuth, makeFetch());
    const messages = await client.getMessages('g1', 50);
    expect(messages[0].senderName).toBe('Alice');
    expect(messages[1].senderName).toBe('Bob');
  });

  it('sets previewUrl and downloadUrl for image messages (contentType 1)', async () => {
    const client = new LineClient(baseAuth, makeFetch());
    const messages = await client.getMessages('g1', 50);
    const imgMsg = messages.find((m) => m.contentType === 1);
    expect(imgMsg?.previewUrl).toBe('https://obs.line-cdn.net/preview/img.jpg');
    expect(imgMsg?.downloadUrl).toBe('https://obs.line-cdn.net/img.jpg');
  });

  it('does not set previewUrl for non-image messages', async () => {
    const client = new LineClient(baseAuth, makeFetch());
    const messages = await client.getMessages('g1', 50);
    const textMsg = messages.find((m) => m.contentType === 0);
    expect(textMsg?.previewUrl).toBeUndefined();
    expect(textMsg?.downloadUrl).toBeUndefined();
  });

  it('returns empty array for empty response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(apiOk([]));
    const client = new LineClient(baseAuth, mockFetch);
    const messages = await client.getMessages('g1', 50);
    expect(messages).toHaveLength(0);
  });

  it('uses cached contact names and skips re-fetching', async () => {
    const mockFetch = makeFetch();
    const client = new LineClient(baseAuth, mockFetch);

    // First call populates the cache
    await client.getMessages('g1', 2);
    const callsAfterFirst = mockFetch.mock.calls.length;

    // Second call with the same senders should not fetch contacts again
    await client.getMessages('g1', 2);
    const callsAfterSecond = mockFetch.mock.calls.length;

    // Only getRecentMessagesV2 was called again, not getContactsV2
    expect(callsAfterSecond - callsAfterFirst).toBe(1);
  });

  it('leaves senderName undefined when contact resolution fails', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) return Promise.resolve(apiOk(rawMessages));
      if (url.includes('getContactsV2')) return Promise.resolve(apiOk({ contacts: {} }));
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient(baseAuth, mockFetch);
    const messages = await client.getMessages('g1', 50);
    expect(messages[0].senderName).toBeUndefined();
  });

  it('throws on LINE API error', async () => {
    const mockFetch = vi.fn().mockImplementation(() => Promise.resolve(apiErr(500, 'internal')));
    const client = new LineClient(baseAuth, mockFetch);
    await expect(client.getMessages('g1', 10)).rejects.toThrow('LINE API error 500');
  });
});

describe('LineClient.getMessagesInRange', () => {
  function rawMsg(id: string, createdTime: string, from = 'u1') {
    return { id, from, to: 'g1', toType: 2, createdTime, contentType: 0, text: 'txt', hasContent: false };
  }

  it('returns empty array when no messages exist', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) return Promise.resolve(apiOk([]));
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getMessagesInRange('g1', 1700000000000, false);
    expect(result).toHaveLength(0);
  });

  it('returns messages within range from a single page', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) {
        return Promise.resolve(apiOk([
          rawMsg('m1', '1700000002000'),
          rawMsg('m2', '1700000003000'),
        ]));
      }
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getMessagesInRange('g1', 1700000001000, false);
    expect(result).toHaveLength(2);
    expect(result.map(m => m.id)).toEqual(['m1', 'm2']);
  });

  it('filters out messages older than sinceMs', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) {
        return Promise.resolve(apiOk([
          rawMsg('m1', '1699999999000'), // before sinceMs
          rawMsg('m2', '1700000002000'), // after sinceMs
        ]));
      }
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getMessagesInRange('g1', 1700000000000, false);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('m2');
  });

  it('paginates backwards and stops when oldest message is before sinceMs', async () => {
    // pageSize=2: first page is full → triggers pagination
    // second page contains one message before sinceMs → stops
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) {
        return Promise.resolve(apiOk([
          rawMsg('m3', '1700000003000'),
          rawMsg('m4', '1700000004000'),
        ]));
      }
      if (url.includes('getPreviousMessagesV2WithRequest')) {
        return Promise.resolve(apiOk([
          rawMsg('m1', '1699999999000'), // before sinceMs
          rawMsg('m2', '1700000002000'), // after sinceMs
        ]));
      }
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getMessagesInRange('g1', 1700000000000, false, 2);
    // m1 filtered out; m2, m3, m4 kept
    expect(result).toHaveLength(3);
    expect(result.map(m => m.id).sort()).toEqual(['m2', 'm3', 'm4']);
    const prevCalls = mockFetch.mock.calls.filter(([url]: string[]) =>
      url.includes('getPreviousMessagesV2WithRequest'),
    );
    expect(prevCalls).toHaveLength(1);
  });

  it('stops pagination when previous page is empty (end of history)', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) {
        return Promise.resolve(apiOk([
          rawMsg('m1', '1700000001000'),
          rawMsg('m2', '1700000002000'),
        ]));
      }
      if (url.includes('getPreviousMessagesV2WithRequest')) {
        return Promise.resolve(apiOk([]));
      }
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getMessagesInRange('g1', 1700000000000, false, 2);
    expect(result).toHaveLength(2);
    const prevCalls = mockFetch.mock.calls.filter(([url]: string[]) =>
      url.includes('getPreviousMessagesV2WithRequest'),
    );
    expect(prevCalls).toHaveLength(1);
  });

  it('resolves contact names once across all pages', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) {
        return Promise.resolve(apiOk([
          rawMsg('m3', '1700000003000', 'u1'),
          rawMsg('m4', '1700000004000', 'u2'),
        ]));
      }
      if (url.includes('getPreviousMessagesV2WithRequest')) {
        return Promise.resolve(apiOk([
          rawMsg('m1', '1699999999000', 'u3'), // before sinceMs — filtered out
          rawMsg('m2', '1700000002000', 'u4'),
        ]));
      }
      if (url.includes('getContactsV2')) {
        return Promise.resolve(apiOk({
          contacts: {
            u1: { contact: { mid: 'u1', displayName: 'Alice' } },
            u2: { contact: { mid: 'u2', displayName: 'Bob' } },
            u4: { contact: { mid: 'u4', displayName: 'Dave' } },
          },
        }));
      }
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getMessagesInRange('g1', 1700000000000, true, 2);
    const contactCalls = mockFetch.mock.calls.filter(([url]: string[]) =>
      url.includes('getContactsV2'),
    );
    expect(contactCalls).toHaveLength(1); // one batch for all in-range messages
    expect(result.find(m => m.id === 'm4')?.senderName).toBe('Bob');
    expect(result.find(m => m.id === 'm2')?.senderName).toBe('Dave');
  });

  // Progress guard tests (issue #37): non-advancing pagination must terminate

  it('terminates when the boundary message is re-included by every previous-page call', async () => {
    // pageSize=2, first page is full and above sinceMs. The previous-page API
    // re-includes the boundary message (oldest of the current page) every call,
    // alongside genuinely older messages — so without a progress guard the
    // loop would re-request the same boundary forever.
    const recent = [
      rawMsg('m4', '1700000004000'),
      rawMsg('m3', '1700000003000'),
    ];
    // First previous-page call: re-includes m3 (the boundary) plus an older m2.
    // Second previous-page call: re-includes m2 (now the boundary) plus older m1.
    // Third previous-page call: re-includes m1 plus nothing newer → m1 is the
    // boundary again and the only returned message is m1 itself.
    const prevPages = [
      [rawMsg('m3', '1700000003000'), rawMsg('m2', '1700000002000')],
      [rawMsg('m2', '1700000002000'), rawMsg('m1', '1699999999000')],
      [rawMsg('m1', '1699999999000')],
    ];
    let prevCall = 0;
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) return Promise.resolve(apiOk(recent));
      if (url.includes('getPreviousMessagesV2WithRequest')) {
        return Promise.resolve(apiOk(prevPages[prevCall++] ?? []));
      }
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getMessagesInRange('g1', 1700000000000, false, 2);
    // No duplicates despite boundary re-inclusion.
    const ids = result.map(m => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    // m1 (before sinceMs) filtered out; m2, m3, m4 kept.
    expect(ids.sort()).toEqual(['m2', 'm3', 'm4']);
    // Loop must terminate: at most prevPages.length previous-page calls.
    const prevCalls = mockFetch.mock.calls.filter(([url]: string[]) =>
      url.includes('getPreviousMessagesV2WithRequest'),
    );
    expect(prevCalls.length).toBeLessThanOrEqual(prevPages.length);
  });

  it('terminates when a full page is returned at the same createdTime (clock tie)', async () => {
    // pageSize=2, first page is full and above sinceMs. The previous-page API
    // returns a full page whose every message shares the current oldest
    // createdTime (clock collision). Without a strict-backwards guard the
    // loop would never advance past that millisecond.
    const recent = [
      rawMsg('m4', '1700000004000'),
      rawMsg('m3', '1700000003000'),
    ];
    let prevCall = 0;
    const prevPages = [
      // Both at the same ms as m3 (the current oldest). Different ids, so a
      // naive dedupe-only guard would still loop forever.
      [rawMsg('m5', '1700000003000'), rawMsg('m6', '1700000003000')],
    ];
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getRecentMessagesV2')) return Promise.resolve(apiOk(recent));
      if (url.includes('getPreviousMessagesV2WithRequest')) {
        return Promise.resolve(apiOk(prevPages[prevCall++] ?? []));
      }
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getMessagesInRange('g1', 1700000000000, false, 2);
    // Loop terminates after the single non-advancing previous-page call.
    const prevCalls = mockFetch.mock.calls.filter(([url]: string[]) =>
      url.includes('getPreviousMessagesV2WithRequest'),
    );
    expect(prevCalls).toHaveLength(1);
    // m3, m4 from the recent page are in range and kept.
    expect(result.map(m => m.id).sort()).toEqual(['m3', 'm4']);
  });
});

describe('LineClient.getMessagesBetween', () => {
  type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;

  function raw(id: string, createdTime: number, from = 'u1') {
    return { id, from, to: 'g1', toType: 2, createdTime: String(createdTime), contentType: 0, text: 'txt', hasContent: false };
  }

  function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  const flush = () => new Promise(r => setTimeout(r, 0));

  function refreshOk(accessToken = makeFakeJwt()): Response {
    return apiOk({ accessToken });
  }

  function makeFetch(routes: { recent?: Route; previous?: Route; contacts?: Route; refresh?: Route } = {}) {
    return vi.fn((url: string, init?: RequestInit): Promise<Response> => {
      const table: Array<[string, Route]> = [
        ['tokenRefresh', routes.refresh ?? (() => refreshOk())],
        ['getRecentMessagesV2', routes.recent ?? (() => apiOk([]))],
        ['getPreviousMessagesV2WithRequest', routes.previous ?? (() => apiOk([]))],
        ['getContactsV2', routes.contacts ?? (() => apiOk({ contacts: {} }))],
      ];
      const route = table.find(([part]) => url.includes(part))?.[1] ?? (() => apiOk(null));
      return Promise.resolve(route(url, init));
    });
  }

  function callsTo(fetchFn: ReturnType<typeof makeFetch>, name: string) {
    return fetchFn.mock.calls.filter(([url]) => url.includes(name));
  }

  function boundary(init?: RequestInit): { messageId: string; deliveredTime: string } {
    const [req] = JSON.parse(String(init?.body)) as [{ endMessageId: { messageId: string; deliveredTime: string } }];
    return req.endMessageId;
  }

  function setPageSize(client: LineClient, size: number) {
    (client as unknown as { history: { rangePageSize: number } }).history.rangePageSize = size;
  }

  function value(result: LineReadResult) {
    if (!result.ok) throw new Error(`expected ok, got ${result.error.kind}: ${result.error.message}`);
    return result.value;
  }

  const ids = (result: LineReadResult) => value(result).messages.map(m => m.id).sort();

  const ABORTED = { ok: false, error: { kind: 'unavailable', message: 'LINE unavailable: aborted' } };

  // ── Range and coverage ────────────────────────────────────

  it('returns exactly the range across pages', async () => {
    const fetchFn = makeFetch({
      recent: () => apiOk([raw('m5', 5000), raw('m6', 6000)]),
      previous: (_url, init) => {
        const { messageId } = boundary(init);
        if (messageId === 'm5') return apiOk([raw('m3', 3000), raw('m4', 4000)]);
        if (messageId === 'm3') return apiOk([raw('m1', 1000), raw('m2', 2000)]);
        throw new Error(`unexpected boundary ${messageId}`);
      },
    });
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    const result = await client.getMessagesBetween('g1', 2000, 4000);
    expect(ids(result)).toEqual(['m2', 'm3', 'm4']);
    expect(value(result).coverage).toBe('complete');
    expect(value(result).oldestReachedMs).toBe(1000);
  });

  it('includes both bounds', async () => {
    const fetchFn = makeFetch({
      recent: () => apiOk([raw('m1', 1000), raw('m2', 2000), raw('m3', 3000), raw('m4', 4000)]),
    });
    const client = new LineClient(baseAuth, fetchFn);

    const result = await client.getMessagesBetween('g1', 2000, 3000);
    expect(ids(result)).toEqual(['m2', 'm3']);
    expect(value(result).coverage).toBe('complete');
  });

  it('empty range inside history', async () => {
    const fetchFn = makeFetch({ recent: () => apiOk([raw('m1', 1000), raw('m5', 5000)]) });
    const client = new LineClient(baseAuth, fetchFn);

    const result = await client.getMessagesBetween('g1', 2000, 4000);
    expect(value(result)).toEqual({ messages: [], coverage: 'complete', oldestReachedMs: 1000 });
  });

  it('inclusive pagination ends in history_end', async () => {
    const fetchFn = makeFetch({
      recent: () => apiOk([raw('m3', 3000), raw('m4', 4000)]),
      previous: (_url, init) => {
        const { messageId } = boundary(init);
        if (messageId === 'm3') return apiOk([raw('m2', 2000), raw('m3', 3000)]);
        if (messageId === 'm2') return apiOk([raw('m2', 2000)]);
        throw new Error(`unexpected boundary ${messageId}`);
      },
    });
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(ids(result)).toEqual(['m2', 'm3', 'm4']);
    expect(value(result).coverage).toBe('history_end');
    expect(value(result).oldestReachedMs).toBe(2000);
  });

  it('short recent page is history_end', async () => {
    const fetchFn = makeFetch({ recent: () => apiOk([raw('m3', 3000), raw('m4', 4000)]) });
    const client = new LineClient(baseAuth, fetchFn);

    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(ids(result)).toEqual(['m3', 'm4']);
    expect(value(result).coverage).toBe('history_end');
    expect(value(result).oldestReachedMs).toBe(3000);
    expect(callsTo(fetchFn, 'getPreviousMessagesV2WithRequest')).toHaveLength(0);
  });

  it('empty chat', async () => {
    const fetchFn = makeFetch({ recent: () => apiOk([]) });
    const client = new LineClient(baseAuth, fetchFn);

    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(value(result)).toEqual({ messages: [], coverage: 'history_end', oldestReachedMs: null });
  });

  it('empty previous page is history_end', async () => {
    const fetchFn = makeFetch({
      recent: () => apiOk([raw('m3', 3000), raw('m4', 4000)]),
      previous: () => apiOk([]),
    });
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(ids(result)).toEqual(['m3', 'm4']);
    expect(value(result).coverage).toBe('history_end');
    expect(value(result).oldestReachedMs).toBe(3000);
  });

  it('replayed full page is truncated', async () => {
    const fetchFn = makeFetch({
      recent: () => apiOk([raw('m3', 3000), raw('m4', 4000)]),
      previous: () => apiOk([raw('m3', 3000), raw('m4', 4000)]),
    });
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(value(result).coverage).toBe('truncated');
  });

  it('short replay is truncated', async () => {
    const fetchFn = makeFetch({
      recent: () => apiOk([raw('m3', 3000), raw('m4', 4000), raw('m5', 5000)]),
      previous: () => apiOk([raw('m3', 3000), raw('m4', 4000)]),
    });
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 3);

    const result = await client.getMessagesBetween('g1', 0, 6000);
    expect(value(result).coverage).toBe('truncated');
  });

  it('boundary-only previous page is history_end', async () => {
    const fetchFn = makeFetch({
      recent: () => apiOk([raw('m3', 3000), raw('m4', 4000)]),
      previous: () => apiOk([raw('m3', 3000)]),
    });
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(value(result).coverage).toBe('history_end');
  });

  it('progress-guard stop keeps received messages', async () => {
    const fetchFn = makeFetch({
      recent: () => apiOk([raw('a', 3000), raw('b', 3000)]),
      previous: () => apiOk([raw('c', 3000), raw('d', 3000)]),
    });
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    const result = await client.getMessagesBetween('g1', 1000, 4000);
    expect(ids(result)).toEqual(['a', 'b', 'c', 'd']);
    expect(value(result).coverage).toBe('truncated');
    expect(callsTo(fetchFn, 'getPreviousMessagesV2WithRequest')).toHaveLength(1);
  });

  function capFetch(lastPage?: (t: number) => ReturnType<typeof raw>[]) {
    let n = 0;
    return makeFetch({
      recent: () => apiOk([raw('x1', 2_000_000), raw('x2', 2_000_001)]),
      previous: (_url, init) => {
        n++;
        const t = parseInt(boundary(init).deliveredTime, 10);
        if (n === 1000 && lastPage) return apiOk(lastPage(t));
        return apiOk([raw(`p${n}a`, t - 2), raw(`p${n}b`, t - 1)]);
      },
    });
  }

  it('iteration cap is truncated', async () => {
    const fetchFn = capFetch();
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    const result = await client.getMessagesBetween('g1', 0, 3_000_000);
    expect(value(result).coverage).toBe('truncated');
    expect(value(result).messages).toHaveLength(2002);
    expect(callsTo(fetchFn, 'getPreviousMessagesV2WithRequest')).toHaveLength(1000);
  });

  it('terminal page on the last allowed request is history_end', async () => {
    const fetchFn = capFetch(t => [raw('last', t - 1)]);
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    const result = await client.getMessagesBetween('g1', 0, 3_000_000);
    expect(value(result).coverage).toBe('history_end');
    expect(callsTo(fetchFn, 'getPreviousMessagesV2WithRequest')).toHaveLength(1000);
  });

  it('crossing sinceMs on the last allowed request is complete', async () => {
    const fetchFn = capFetch(t => [raw('old', 5), raw('last', t - 1)]);
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    const result = await client.getMessagesBetween('g1', 1000, 3_000_000);
    expect(value(result).coverage).toBe('complete');
    expect(value(result).oldestReachedMs).toBe(5);
  });

  it('rejects invalid arguments without a request', async () => {
    const fetchFn = makeFetch();
    const client = new LineClient(baseAuth, fetchFn);

    for (const [since, until] of [[5000, 4000], [-1, 10], [NaN, 10], [0, Infinity]]) {
      await expect(client.getMessagesBetween('g1', since, until)).rejects.toBeInstanceOf(RangeError);
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  // ── Errors ────────────────────────────────────────────────

  it('maps 401 to session_expired', async () => {
    const fetchFn = makeFetch({ recent: () => httpErr(401) });
    const client = new LineClient(baseAuth, fetchFn);
    expect(await client.getMessagesBetween('g1', 0, 5000)).toEqual({
      ok: false,
      error: { kind: 'session_expired', message: 'LINE session expired; log in again' },
    });
    expect(callsTo(fetchFn, 'tokenRefresh')).toHaveLength(0);
  });

  it('maps 500 to unavailable', async () => {
    const client = new LineClient(baseAuth, makeFetch({ recent: () => httpErr(500) }));
    expect(await client.getMessagesBetween('g1', 0, 5000)).toEqual({
      ok: false,
      error: { kind: 'unavailable', message: 'LINE unavailable: HTTP 500' },
    });
  });

  it('maps business error to unavailable', async () => {
    const client = new LineClient(baseAuth, makeFetch({ recent: () => apiErr(10004, 'x') }));
    expect(await client.getMessagesBetween('g1', 0, 5000)).toEqual({
      ok: false,
      error: { kind: 'unavailable', message: 'LINE unavailable: LINE error 10004' },
    });
  });

  it('maps rejected fetch to unavailable', async () => {
    const client = new LineClient(baseAuth, makeFetch({
      recent: () => { throw new TypeError('fetch failed'); },
    }));
    expect(await client.getMessagesBetween('g1', 0, 5000)).toEqual({
      ok: false,
      error: { kind: 'unavailable', message: 'LINE unavailable: network error' },
    });
  });

  it('malformed business code is not leaked', async () => {
    const client = new LineClient(baseAuth, makeFetch({
      recent: () => new Response(JSON.stringify({ code: 'eyJsecret', message: 'x', data: null }), { status: 200 }),
    }));
    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(result).toEqual({ ok: false, error: { kind: 'unavailable', message: 'LINE unavailable: LINE error' } });
    expect(JSON.stringify(result)).not.toContain('eyJsecret');
  });

  it('not authenticated is session_expired', async () => {
    const fetchFn = makeFetch();
    const client = new LineClient(null, fetchFn);
    expect(await client.getMessagesBetween('g1', 0, 5000)).toEqual({
      ok: false,
      error: { kind: 'session_expired', message: 'LINE session expired; log in again' },
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('refresh 500 then 401 is unavailable', async () => {
    const client = new LineClient(soonAuth('between-refresh-500'), makeFetch({
      refresh: () => httpErr(500),
      recent: () => httpErr(401),
    }));
    expect(await client.getMessagesBetween('g1', 0, 5000)).toEqual({
      ok: false,
      error: { kind: 'unavailable', message: 'LINE unavailable: token refresh failed' },
    });
  });

  it('overlapping reads keep their own refresh outcome', async () => {
    const refreshA = deferred<Response>();
    const refreshAEntered = deferred<void>();
    const recentA = deferred<Response>();
    const recentAEntered = deferred<void>();
    let refreshCalls = 0;
    let recentCalls = 0;
    const fetchFn = makeFetch({
      refresh: () => {
        refreshCalls++;
        if (refreshCalls === 1) { refreshAEntered.resolve(); return refreshA.promise; }
        return refreshOk();
      },
      recent: () => {
        recentCalls++;
        if (recentCalls === 1) { recentAEntered.resolve(); return recentA.promise; }
        return apiOk([]);
      },
    });
    const client = new LineClient(soonAuth('between-overlap-outcome'), fetchFn);

    const a = client.getMessagesBetween('g1', 0, 5000);
    await refreshAEntered.promise;
    refreshA.resolve(httpErr(500));
    await recentAEntered.promise;

    const b = await client.getMessagesBetween('g1', 0, 5000);
    expect(b.ok).toBe(true);
    expect(refreshCalls).toBe(2);

    recentA.resolve(httpErr(401));
    expect(await a).toEqual({
      ok: false,
      error: { kind: 'unavailable', message: 'LINE unavailable: token refresh failed' },
    });
  });

  it('refresh 401 is best-effort', async () => {
    const auth = soonAuth('between-refresh-401');
    const fetchFn = makeFetch({
      refresh: () => httpErr(401),
      recent: () => apiOk([raw('m1', 1000)]),
    });
    const client = new LineClient(auth, fetchFn);

    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(ids(result)).toEqual(['m1']);
    const [[, init]] = callsTo(fetchFn, 'getRecentMessagesV2');
    expect((init?.headers as Record<string, string>)['x-line-access']).toBe(auth.accessToken);
  });

  it('header token matches the signed token during an overlapping refresh', async () => {
    const auth = soonAuth('between-header-token');
    const newToken = makeFakeJwt();
    let refreshCalls = 0;
    const fetchFn = makeFetch({
      refresh: () => (++refreshCalls === 1 ? httpErr(500) : refreshOk(newToken)),
      recent: () => apiOk([]),
    });
    const client = new LineClient(auth, fetchFn);
    const signerEntered = deferred<void>();
    const signerGate = deferred<string>();
    let signedToken: string | undefined;
    // Hold back only read A's history request; the refresh is signed too.
    vi.mocked(signForAccount).mockImplementation((_account, input) => {
      if (signedToken !== undefined || !input.path.includes('getRecentMessagesV2')) return Promise.resolve('fake-hmac');
      signedToken = input.accessToken;
      signerEntered.resolve();
      return signerGate.promise;
    });

    const a = client.getMessagesBetween('g1', 0, 5000);
    await signerEntered.promise;
    expect((await client.getMessagesBetween('g1', 0, 5000)).ok).toBe(true);
    expect(refreshCalls).toBe(2);
    signerGate.resolve('fake-hmac');
    expect((await a).ok).toBe(true);

    const headerTokens = callsTo(fetchFn, 'getRecentMessagesV2')
      .map(([, init]) => (init?.headers as Record<string, string>)['x-line-access']);
    expect(signedToken).toBe(auth.accessToken);
    // B sent the refreshed token; A must send the token it signed, not B's.
    expect(headerTokens.sort()).toEqual([signedToken, newToken].sort());
    vi.mocked(signForAccount).mockResolvedValue('fake-hmac');
  });

  it('fails whole range when a later page fails', async () => {
    const client = new LineClient(baseAuth, makeFetch({
      recent: () => apiOk([raw('m3', 3000), raw('m4', 4000)]),
      previous: () => httpErr(500),
    }));
    setPageSize(client, 2);
    expect(await client.getMessagesBetween('g1', 0, 5000)).toEqual({
      ok: false,
      error: { kind: 'unavailable', message: 'LINE unavailable: HTTP 500' },
    });
  });

  it('fails whole range when contacts fail', async () => {
    const client = new LineClient(baseAuth, makeFetch({
      recent: () => apiOk([raw('m1', 1000)]),
      contacts: () => httpErr(500),
    }));
    expect(await client.getMessagesBetween('g1', 0, 5000)).toEqual({
      ok: false,
      error: { kind: 'unavailable', message: 'LINE unavailable: HTTP 500' },
    });
  });

  it('resolves sender names', async () => {
    const client = new LineClient(baseAuth, makeFetch({
      recent: () => apiOk([raw('m1', 1000)]),
      contacts: () => apiOk({ contacts: { u1: { contact: { mid: 'u1', displayName: 'Alice' } } } }),
    }));
    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(value(result).messages[0].senderName).toBe('Alice');
  });

  // ── Abort ─────────────────────────────────────────────────

  it('already-aborted signal', async () => {
    const fetchFn = makeFetch();
    const client = new LineClient(baseAuth, fetchFn);
    const controller = new AbortController();
    controller.abort();

    expect(await client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal })).toEqual(ABORTED);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('aborts between pages', async () => {
    const controller = new AbortController();
    const fetchFn = makeFetch({
      recent: () => apiOk([raw('m3', 3000), raw('m4', 4000)]),
      previous: () => {
        controller.abort();
        return apiOk([raw('m1', 1000), raw('m2', 2000)]);
      },
    });
    const client = new LineClient(baseAuth, fetchFn);
    setPageSize(client, 2);

    expect(await client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal })).toEqual(ABORTED);
    await flush();
    expect(callsTo(fetchFn, 'getPreviousMessagesV2WithRequest')).toHaveLength(1);
  });

  it.each([
    { name: 'aborts while signing is blocked', stopPropagation: false },
    { name: 'abort seen despite stopImmediatePropagation', stopPropagation: true },
  ])('$name', async ({ stopPropagation }) => {
    const fetchFn = makeFetch();
    const client = new LineClient(baseAuth, fetchFn);
    const controller = new AbortController();
    if (stopPropagation) {
      controller.signal.addEventListener('abort', event => event.stopImmediatePropagation());
    }
    const signerEntered = deferred<void>();
    const signerGate = deferred<string>();
    vi.mocked(signForAccount).mockImplementationOnce(() => {
      signerEntered.resolve();
      return signerGate.promise;
    });

    const read = client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal });
    await signerEntered.promise;
    controller.abort();
    expect(await read).toEqual(ABORTED);

    signerGate.resolve('fake-hmac');
    await flush();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("aborts a read that joined another read's refresh", async () => {
    const refreshEntered = deferred<void>();
    const refresh = deferred<Response>();
    const fetchFn = makeFetch({
      refresh: () => { refreshEntered.resolve(); return refresh.promise; },
      recent: () => apiOk([]),
    });
    const client = new LineClient(soonAuth('between-joined-refresh'), fetchFn);
    const controller = new AbortController();

    const a = client.getMessagesBetween('g1', 0, 5000);
    await refreshEntered.promise;
    let bSettled = false;
    const b = client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal })
      .finally(() => { bSettled = true; });
    await flush();
    expect(bSettled).toBe(false);
    expect(callsTo(fetchFn, 'tokenRefresh')).toHaveLength(1);
    expect(callsTo(fetchFn, 'getRecentMessagesV2')).toHaveLength(0);

    controller.abort();
    expect(await b).toEqual(ABORTED);

    refresh.resolve(refreshOk());
    expect((await a).ok).toBe(true);
    await flush();
    expect(callsTo(fetchFn, 'tokenRefresh')).toHaveLength(1);
    expect(callsTo(fetchFn, 'getRecentMessagesV2')).toHaveLength(1);
  });

  it('abort raised synchronously inside the refresh fetch', async () => {
    const controller = new AbortController();
    const refresh = deferred<Response>();
    const fetchFn = makeFetch({
      refresh: () => { controller.abort(); return refresh.promise; },
    });
    const client = new LineClient(soonAuth('u-sync-abort'), fetchFn);

    expect(await client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal })).toEqual(ABORTED);

    refresh.resolve(refreshOk());
    await flush();
    expect(callsTo(fetchFn, 'getRecentMessagesV2')).toHaveLength(0);
  });

  it('abort wins over a ready 401', async () => {
    const controller = new AbortController();
    const recentEntered = deferred<void>();
    const recent = deferred<Response>();
    const client = new LineClient(baseAuth, makeFetch({
      recent: () => { recentEntered.resolve(); return recent.promise; },
    }));

    const read = client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal });
    await recentEntered.promise;
    controller.abort(new Error('deadline'));
    recent.resolve(httpErr(401));
    expect(await read).toEqual(ABORTED);
  });

  it('aborts during a hanging 401 body', async () => {
    const controller = new AbortController();
    const bodyEntered = deferred<void>();
    const client = new LineClient(baseAuth, makeFetch({
      recent: () => ({
        ok: false,
        status: 401,
        text: () => { bodyEntered.resolve(); return new Promise<string>(() => {}); },
      }) as unknown as Response,
    }));

    const read = client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal });
    await bodyEntered.promise;
    controller.abort(new Error('deadline'));
    expect(await read).toEqual(ABORTED);
  });

  it('aborts during contact lookup', async () => {
    const controller = new AbortController();
    const contactsEntered = deferred<void>();
    const client = new LineClient(baseAuth, makeFetch({
      recent: () => apiOk([raw('m1', 1000)]),
      contacts: (_url, init) => {
        contactsEntered.resolve();
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        });
      },
    }));

    const read = client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal });
    await contactsEntered.promise;
    controller.abort();
    expect(await read).toEqual(ABORTED);
  });
});
