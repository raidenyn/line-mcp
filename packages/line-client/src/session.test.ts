import { describe, it, expect, vi } from 'vitest';

// Mock signer so no WASM is loaded
vi.mock('./signer', () => ({
  getHmac: vi.fn().mockResolvedValue('fake-hmac'),
  initStorageKey: vi.fn().mockResolvedValue(undefined),
  ensureStorageKey: vi.fn().mockResolvedValue(undefined),
  signForAccount: vi.fn().mockResolvedValue('fake-hmac'),
}));

import { LineClient } from './client';
import { LineHttpError, LineNotAuthenticatedError } from './errors';
import { signForAccount } from './signer';
import type { AuthData } from './types';
import { makeFakeJwt, baseAuth, soonAuth, apiOk, apiErr, httpErr, sessionOf, authenticateForRead } from '../../../tests/support/line-client-fixtures';

describe('LineClient — JWT expiry', () => {
  it('refreshes token without an issue time when JWT exp is within 24 hours', async () => {
    const soonExp = Math.floor(Date.now() / 1000) + 3600; // 1h from now
    const soonJwt = `hdr.${Buffer.from(JSON.stringify({ exp: soonExp })).toString('base64url')}.sig`;

    const newToken = makeFakeJwt();
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('tokenRefresh'))
        return Promise.resolve(
          apiOk({ accessToken: newToken }),
        );
      if (url.includes('getAllChatMids')) return Promise.resolve(apiOk({ memberChatMids: [], invitedChatMids: [] }));
      if (url.includes('getAllContactIds')) return Promise.resolve(apiOk([]));
      return Promise.resolve(apiOk(null));
    });

    const auth: AuthData = { ...baseAuth, accessToken: soonJwt };
    const onTokenRefreshed = vi.fn();
    const client = new LineClient(auth, mockFetch, onTokenRefreshed);
    await client.listChats();

    const refreshCall = mockFetch.mock.calls.find(([url]: string[]) => url.includes('tokenRefresh'));
    expect(refreshCall).toBeTruthy();
    // The fresh token is surfaced via the onTokenRefreshed callback as an
    // immutable snapshot — the caller's own `auth` object must NOT be mutated
    // in place (that used to be how callers picked up the refreshed token,
    // which meant refreshIfExpired() silently mutated shared caller state).
    expect(onTokenRefreshed).toHaveBeenCalledWith(expect.objectContaining({ accessToken: newToken }));
    expect(auth.accessToken).toBe(soonJwt);
  });

  it('does not refresh a token without an issue time when JWT exp is more than 24 hours away', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('getAllChatMids')) return Promise.resolve(apiOk({ memberChatMids: [], invitedChatMids: [] }));
      if (url.includes('getAllContactIds')) return Promise.resolve(apiOk([]));
      return Promise.resolve(apiOk(null));
    });

    const client = new LineClient(baseAuth, mockFetch);
    await client.listChats();

    const refreshCall = mockFetch.mock.calls.find(([url]: string[]) => url.includes('tokenRefresh'));
    expect(refreshCall).toBeFalsy();
  });
});

describe('LineClient — concurrent refresh deduplication', () => {
  function makeSoonAuth(mid: string): AuthData {
    const soonExp = Math.floor(Date.now() / 1000) + 3600;
    const soonJwt = `hdr.${Buffer.from(JSON.stringify({ exp: soonExp })).toString('base64url')}.sig`;
    return { ...baseAuth, mid, accessToken: soonJwt };
  }

  function makeRefreshFetch() {
    return vi.fn().mockImplementation((url: string) => {
      if (url.includes('tokenRefresh'))
        return Promise.resolve(apiOk({ accessToken: makeFakeJwt() }));
      if (url.includes('getAllChatMids')) return Promise.resolve(apiOk({ memberChatMids: [], invitedChatMids: [] }));
      if (url.includes('getAllContactIds')) return Promise.resolve(apiOk([]));
      return Promise.resolve(apiOk(null));
    });
  }

  it('two instances with the same mid fire only one tokenRefresh call', async () => {
    const auth = makeSoonAuth('concurrent-mid-1');
    const mockFetch = makeRefreshFetch();
    const client1 = new LineClient(auth, mockFetch);
    const client2 = new LineClient(auth, mockFetch);

    await Promise.all([client1.listChats(), client2.listChats()]);

    const refreshCalls = mockFetch.mock.calls.filter(([url]: string[]) => url.includes('tokenRefresh'));
    expect(refreshCalls).toHaveLength(1);
  });

  it('calls onTokenRefreshed exactly once after a successful refresh', async () => {
    const auth = makeSoonAuth('callback-mid-1');
    const mockFetch = makeRefreshFetch();
    const callback = vi.fn();
    const client = new LineClient(auth, mockFetch, callback);

    await client.listChats();

    expect(callback).toHaveBeenCalledTimes(1);
  });
});

describe('LineClient — token refresh', () => {
  type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;

  const REFRESH_PATH = '/api/auth/tokenRefresh';
  const headerToken = (init?: RequestInit) => (init?.headers as Record<string, string>)['x-line-access'];
  const demand = (status = 400) =>
    httpErr(status, JSON.stringify({ code: 10051, message: 'RESPONSE_ERROR', data: { code: 119 } }));

  function makeFetch(routes: { refresh?: Route; recent?: Route; other?: Route }) {
    return vi.fn((url: string, init?: RequestInit): Promise<Response> => {
      const route = url.includes(REFRESH_PATH) ? routes.refresh : url.includes('getRecentMessagesV2') ? routes.recent : routes.other;
      if (route) return Promise.resolve(route(url, init));
      if (url.includes('getAllChatMids')) return Promise.resolve(apiOk({ memberChatMids: [], invitedChatMids: [] }));
      return Promise.resolve(apiOk([]));
    });
  }

  function callsTo(fetchFn: ReturnType<typeof makeFetch>, name: string) {
    return fetchFn.mock.calls.filter(([url]) => url.includes(name));
  }

  function captureLog() {
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(chunk => {
      lines.push(String(chunk));
      return true;
    });
    return { text: () => lines.join(''), restore: () => spy.mockRestore() };
  }

  describe('request', () => {
    it.each([['close to expiry', 3600], ['already expired', -3600]])('is authorized and signed (%s)', async (label, offset) => {
      const auth = { ...baseAuth, mid: `refresh-signed-${label}`, accessToken: makeFakeJwt(offset) };
      const fetchFn = makeFetch({ refresh: () => apiOk({ accessToken: 'new-access', refreshToken: 'new-refresh' }) });
      const onTokenRefreshed = vi.fn();
      vi.mocked(signForAccount).mockClear();

      await new LineClient(auth, fetchFn, onTokenRefreshed).getMessages('g1');

      const [[, init]] = callsTo(fetchFn, REFRESH_PATH);
      expect(init?.headers).toMatchObject({ 'x-line-access': auth.accessToken, 'x-hmac': 'fake-hmac' });
      expect(init?.body).toBe('{"refreshToken":"rt"}');
      expect(vi.mocked(signForAccount).mock.calls[0]).toEqual([
        { mid: auth.mid, wrappedNonce: 'wn', kdfParameter1: 'k1', kdfParameter2: 'k2' },
        { accessToken: auth.accessToken, path: REFRESH_PATH, body: '{"refreshToken":"rt"}' },
      ]);
      expect(headerToken(callsTo(fetchFn, 'getRecentMessagesV2')[0][1])).toBe('new-access');
      expect(onTokenRefreshed).toHaveBeenCalledExactlyOnceWith({
        ...auth, accessToken: 'new-access', refreshToken: 'new-refresh',
      });
    });

    // [case, hours since issue, hours left, refreshes]
    it.each<[string, number, number, boolean]>([
      ['a new 24 h token', 0, 24, false],
      ['a 24 h token with 13 h left', 11, 13, false],
      ['a 24 h token with 11 h left', 13, 11, true],
      ['a 40 h token at the next daily sync', 24, 16, true],
      ['a 7 day token with 25 h left', 143, 25, false],
      ['a 7 day token with 23 h left', 145, 23, true],
      ['a token issued after it expires', -48, 23, true],
    ])('waits for the second half of the lifetime, at most 24 h: %s', async (label, age, left, refreshes) => {
      const now = Math.floor(Date.now() / 1000);
      const payload = Buffer.from(JSON.stringify({ iat: now - age * 3600, exp: now + left * 3600 })).toString('base64url');
      const auth = { ...baseAuth, mid: `refresh-lead-${label}`, accessToken: `header.${payload}.sig` };
      const fetchFn = makeFetch({ refresh: () => apiOk({ accessToken: 'new-access' }) });

      await new LineClient(auth, fetchFn).getMessages('g1');

      expect(callsTo(fetchFn, REFRESH_PATH)).toHaveLength(refreshes ? 1 : 0);
    });

    it('keeps the refresh token when LINE returns none', async () => {
      const auth = soonAuth('refresh-keep');
      const onTokenRefreshed = vi.fn();
      await new LineClient(auth, makeFetch({ refresh: () => apiOk({ accessToken: 'new-access' }) }), onTokenRefreshed)
        .getMessages('g1');
      expect(onTokenRefreshed).toHaveBeenCalledWith({ ...auth, accessToken: 'new-access' });
    });

    it.each<[string, () => Response, number]>([
      ['no token', () => apiOk({}), 502],
      ['null data', () => apiOk(null), 502],
      ['empty token', () => apiOk({ accessToken: '' }), 502],
      ['bad refresh token', () => apiOk({ accessToken: 'x', refreshToken: 1 }), 502],
      ['no envelope', () => new Response(JSON.stringify({ accessToken: 'x' })), 502],
      ['non-JSON body', () => new Response('<html>'), 502],
      ['null body', () => new Response('null'), 502],
      ['retry required, HTTP 400', () => httpErr(400, JSON.stringify({ code: 10202, message: 'AUTH_RETRY_REQUIRED' })), 503],
      ['retry required, HTTP 200', () => apiErr(10202, 'AUTH_RETRY_REQUIRED'), 503],
      ['refused, HTTP 200', () => apiErr(10201, 'AUTH_INVALID_REQUEST'), 400],
      ['refused, HTTP 401', () => httpErr(401, JSON.stringify({ code: 10004, message: 'REQUEST_NEED_LOGIN' })), 401],
    ])('leaves the credentials alone: %s', async (label, refresh, status) => {
      const auth = soonAuth(`refresh-bad-${label}`);
      const fetchFn = makeFetch({ refresh });
      const onTokenRefreshed = vi.fn();
      const client = new LineClient(auth, fetchFn, onTokenRefreshed);

      await expect(authenticateForRead(client)).resolves.toEqual({ refreshFailedStatus: status });
      await client.getMessages('g1');

      expect(onTokenRefreshed).not.toHaveBeenCalled();
      expect(headerToken(callsTo(fetchFn, 'getRecentMessagesV2')[0][1])).toBe(auth.accessToken);
    });

    it('logs the outcome without credentials', async () => {
      const failing = soonAuth('refresh-log-failure');
      const working = soonAuth('refresh-log-success');
      const renewed = makeFakeJwt(7 * 86400);
      const log = captureLog();
      try {
        await new LineClient(failing, makeFetch({ refresh: () => httpErr(401, failing.refreshToken) })).getMessages('g1');
        await new LineClient(working, makeFetch({ refresh: () => apiOk({ accessToken: renewed }) })).getMessages('g1');
      } finally {
        log.restore();
      }
      expect(log.text()).toContain('[LINE] Token refresh failed: status 401\n');
      expect(log.text()).toMatch(/\[LINE\] Token refreshed, valid for 16[78] h\n/);
      for (const secret of [failing.accessToken, working.accessToken, renewed, failing.mid, working.mid]) {
        expect(log.text()).not.toContain(secret);
      }
    });

    it('sends the token it signed when a refresh finishes during signing', async () => {
      const auth = { ...baseAuth, mid: 'refresh-during-signing' };
      const fetchFn = makeFetch({});
      const client = new LineClient(auth, fetchFn);
      let release!: (hmac: string) => void;
      vi.mocked(signForAccount).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));

      const read = client.getMessages('g1');
      await vi.waitFor(() => expect(release).toBeTypeOf('function'));
      sessionOf(client).auth.accessToken = 'renewed-meanwhile';
      release('fake-hmac');
      await read;

      expect(headerToken(callsTo(fetchFn, 'getRecentMessagesV2')[0][1])).toBe(auth.accessToken);
    });
  });

  describe('demanded by LINE', () => {
    const refreshOk = () => apiOk({ accessToken: 'new-access', refreshToken: 'new-refresh' });
    const demandUntilRenewed = (answer: () => Response, first: () => Response = demand): Route =>
      (_url, init) => (headerToken(init) === 'new-access' ? answer() : first());

    it.each<[string, () => Response]>([
      ['HTTP 400', () => demand()],
      ['HTTP 200', () => apiErr(10051, 'RESPONSE_ERROR', { code: 119 })],
    ])('renews and repeats the request (%s)', async (label, first) => {
      const fetchFn = makeFetch({
        refresh: refreshOk,
        recent: demandUntilRenewed(() => apiOk([
          { id: 'm1', from: 'u1', to: 'g1', toType: 2, createdTime: '1', contentType: 0, hasContent: false },
        ]), first),
      });
      const onTokenRefreshed = vi.fn();
      const client = new LineClient({ ...baseAuth, mid: `demand-${label}` }, fetchFn, onTokenRefreshed);

      const messages = await client.getMessages('g1', 50, false);

      expect(messages.map(m => m.id)).toEqual(['m1']);
      expect(callsTo(fetchFn, REFRESH_PATH)).toHaveLength(1);
      expect(callsTo(fetchFn, 'getRecentMessagesV2')).toHaveLength(2);
      expect(onTokenRefreshed).toHaveBeenCalledTimes(1);
    });

    it('gives up after a second demand', async () => {
      const fetchFn = makeFetch({ refresh: refreshOk, recent: () => demand() });
      const client = new LineClient({ ...baseAuth, mid: 'demand-twice' }, fetchFn);

      await expect(client.getMessages('g1')).rejects.toBeInstanceOf(LineHttpError);
      expect(callsTo(fetchFn, REFRESH_PATH)).toHaveLength(1);
      expect(callsTo(fetchFn, 'getRecentMessagesV2')).toHaveLength(2);
    });

    it('answers parallel demands with one refresh', async () => {
      const fetchFn = makeFetch({
        refresh: refreshOk,
        other: (url, init) => headerToken(init) !== 'new-access' ? demand()
          : url.includes('getAllChatMids') ? apiOk({ memberChatMids: [], invitedChatMids: [] }) : apiOk([]),
      });
      const client = new LineClient({ ...baseAuth, mid: 'demand-parallel' }, fetchFn);

      await expect(client.listChats()).resolves.toEqual([]);
      expect(callsTo(fetchFn, REFRESH_PATH)).toHaveLength(1);
    });

    it('asks for a new login when the refresh is refused', async () => {
      const fetchFn = makeFetch({ refresh: () => httpErr(400), recent: () => demand(), other: () => demand() });
      const client = new LineClient({ ...baseAuth, mid: 'demand-refused' }, fetchFn);

      await expect(client.listChats()).rejects.toThrow('LINE session expired; log in again');
      expect(await client.getMessagesBetween('g1', 0, 5000)).toEqual({
        ok: false, error: { kind: 'session_expired', message: 'LINE session expired; log in again' },
      });
    });

    it.each<[string, number, Route]>([
      ['HTTP 500', 400, () => httpErr(500)],
      ['HTTP 500 after a 401 demand', 401, () => httpErr(500)],
      ['network failure', 400, () => Promise.reject(new TypeError('fetch failed'))],
    ])('is unavailable when the refresh fails for a moment (%s)', async (label, status, refresh) => {
      const fetchFn = makeFetch({ refresh, recent: () => demand(status) });
      const client = new LineClient({ ...baseAuth, mid: `demand-transient-${label}` }, fetchFn);

      const result = await client.getMessagesBetween('g1', 0, 5000);
      expect(result).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
      expect(callsTo(fetchFn, 'getRecentMessagesV2')).toHaveLength(1);
    });

    it('lets a late client take over a finished refresh', async () => {
      const auth = soonAuth('demand-late-client');
      const fetchFn = makeFetch({ refresh: refreshOk });
      const first = new LineClient(auth, fetchFn);
      const late = new LineClient(auth, fetchFn);

      await first.getMessages('g1');
      await late.getMessages('g1');

      expect(callsTo(fetchFn, REFRESH_PATH)).toHaveLength(1);
      expect(callsTo(fetchFn, 'getRecentMessagesV2').map(([, init]) => headerToken(init))).toEqual(['new-access', 'new-access']);
    });

    it('does not repeat a read aborted during the refresh', async () => {
      const controller = new AbortController();
      let answer!: (r: Response) => void;
      const fetchFn = makeFetch({
        refresh: () => new Promise<Response>(resolve => { answer = resolve; }),
        recent: () => demand(),
      });
      const client = new LineClient({ ...baseAuth, mid: 'demand-abort' }, fetchFn);

      const read = client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal });
      await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
      controller.abort();
      expect(await read).toMatchObject({ ok: false, error: { message: 'LINE unavailable: aborted' } });
      answer(refreshOk());
      await new Promise(r => setTimeout(r, 0));
      expect(callsTo(fetchFn, 'getRecentMessagesV2')).toHaveLength(1);
    });

    it('does not refresh for a read aborted while the demand is read', async () => {
      const controller = new AbortController();
      const fetchFn = makeFetch({
        refresh: refreshOk,
        recent: () => { controller.abort(); return demand(); },
      });
      const client = new LineClient({ ...baseAuth, mid: 'demand-abort-early' }, fetchFn);

      const result = await client.getMessagesBetween('g1', 0, 5000, { signal: controller.signal });
      expect(result).toMatchObject({ ok: false, error: { message: 'LINE unavailable: aborted' } });
      await new Promise(r => setTimeout(r, 0));
      expect(callsTo(fetchFn, REFRESH_PATH)).toHaveLength(0);
    });

    it.each<[string, Route]>([
      ['succeeds', refreshOk],
      ['is refused', () => httpErr(400)],
      ['fails for a moment', () => httpErr(500)],
      ['gets no answer', () => Promise.reject(new TypeError('fetch failed'))],
    ])('reports the original error, unrepeated, when a login starts and the refresh %s', async (label, refresh) => {
      let answer!: (r: Response | Promise<Response>) => void;
      const fetchFn = makeFetch({
        refresh: () => new Promise<Response>(resolve => { answer = resolve; }),
        recent: () => demand(),
        other: () => httpErr(500),
      });
      const client = new LineClient({ ...baseAuth, mid: `demand-new-login-${label}` }, fetchFn);

      const read = client.getMessages('g1');
      const outcome = expect(read).rejects.toMatchObject({ lineNestedCode: 119 });
      await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
      await expect(client.login()).rejects.toBeInstanceOf(LineHttpError);
      answer(refresh('', undefined));

      await outcome;
      expect(callsTo(fetchFn, 'getRecentMessagesV2')).toHaveLength(1);
    });

    it('does not refresh before the login is complete', async () => {
      const fetchFn = makeFetch({ refresh: refreshOk, recent: () => demand() });
      const client = new LineClient({ ...baseAuth, mid: 'demand-in-login', wrappedNonce: '' }, fetchFn);

      await expect(client.getMessages('g1')).rejects.toBeInstanceOf(LineHttpError);
      expect(callsTo(fetchFn, REFRESH_PATH)).toHaveLength(0);
    });
  });
});

describe('LineClient — authenticateForRead', () => {
  it('no auth → LineNotAuthenticatedError', async () => {
    const mockFetch = vi.fn();
    const client = new LineClient(null, mockFetch);

    const err = await authenticateForRead(client).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LineNotAuthenticatedError);
    expect((err as Error).message).toBe('Not authenticated');
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('refresh failure is returned to each joined caller', async () => {
    const soonExp = Math.floor(Date.now() / 1000) + 3600;
    const soonJwt = `hdr.${Buffer.from(JSON.stringify({ exp: soonExp })).toString('base64url')}.sig`;
    let resolveRefresh: ((r: Response) => void) | undefined;
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('tokenRefresh')) {
        return new Promise<Response>(resolve => { resolveRefresh = resolve; });
      }
      return Promise.resolve(apiOk(null));
    });
    const client = new LineClient({ ...baseAuth, mid: 'read-refresh-fail-mid', accessToken: soonJwt }, mockFetch);

    const first = authenticateForRead(client);
    const second = authenticateForRead(client);
    await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'));
    resolveRefresh!(httpErr(500));

    await expect(first).resolves.toEqual({ refreshFailedStatus: 500 });
    await expect(second).resolves.toEqual({ refreshFailedStatus: 500 });
    const refreshCalls = mockFetch.mock.calls.filter(([url]: string[]) => url.includes('tokenRefresh'));
    expect(refreshCalls).toHaveLength(1);
    expect(sessionOf(client).auth.accessToken).toBe(soonJwt);
  });
});
