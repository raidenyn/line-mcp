import { describe, it, expect, vi } from 'vitest';

// Mock signer so no WASM is loaded
vi.mock('./signer', () => ({
  getHmac: vi.fn().mockResolvedValue('fake-hmac'),
  initStorageKey: vi.fn().mockResolvedValue(undefined),
  ensureStorageKey: vi.fn().mockResolvedValue(undefined),
  signForAccount: vi.fn().mockResolvedValue('fake-hmac'),
}));

import { AccountSession } from './account-session';
import { LineClient } from './client';
import { LineHttpError, LineNotAuthenticatedError } from './errors';
import { getHmac, initStorageKey } from './signer';
import { makeFakeJwt, baseAuth, apiOk, apiErr, httpErr, authenticateForRead } from '../../../tests/support/line-client-fixtures';

/** Lets everything that is ready to run finish. Nothing here waits for a timer or the network. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve));
}

describe('LineClient QR login', () => {
  const issuedTokens = () => apiOk({
    certificate: 'replacement-cert',
    tokenV3IssueResult: { accessToken: makeFakeJwt(), refreshToken: 'new-refresh' },
    mid: 'u123',
  });
  const identityKeys = () => apiOk({
    wrappedNonce: 'new-nonce',
    kdfParameter1: 'new-kdf1',
    kdfParameter2: 'new-kdf2',
  });

  function makeLoginFetch(verifyResponse: Response) {
    // The first part that the URL contains gives the answer.
    const routes: Array<[string, () => Response]> = [
      ['createSession', () => apiOk({ authSessionId: 'session-1' })],
      ['createQrCode', () => apiOk({
        callbackUrl: 'https://line.me/R/nv/QRLogin?sid=session-1',
        longPollingMaxCount: 1,
        longPollingIntervalSec: 1,
      })],
      ['checkQrCodeVerified', () => apiOk({})],
      ['verifyCertificate', () => verifyResponse],
      ['createPinCode', () => apiOk({ pinCode: '123456' })],
      ['checkPinCodeVerified', () => apiOk({})],
      ['qrCodeLoginV2', issuedTokens],
      ['getEncryptedIdentityV3', identityKeys],
    ];
    const calls: Array<{ url: string; body: unknown[]; headers: Record<string, string> }> = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '[]')) as unknown[];
      const headers = init?.headers as Record<string, string>;
      calls.push({ url, body, headers });
      const answer = routes.find(([part]) => url.includes(part))?.[1];
      return answer ? answer() : apiOk({});
    });
    return { fetchFn, calls };
  }

  it('uses an explicit certificate, keeps QR bootstrap unauthenticated, and skips PIN when accepted', async () => {
    const { fetchFn, calls } = makeLoginFetch(apiOk({}));
    const client = new LineClient(baseAuth, fetchFn);
    vi.mocked(getHmac).mockClear();

    await client.login('saved-cert');
    await expect(client.waitForPin()).resolves.toBeNull();
    await client.waitForCompletion();

    const bootstrap = calls.filter(call =>
      call.url.includes('createSession') || call.url.includes('createQrCode'));
    expect(bootstrap.every(call => call.headers['x-line-access'] === undefined)).toBe(true);
    expect(vi.mocked(getHmac).mock.calls.slice(0, 2).every(([input]) => input.accessToken === '')).toBe(true);
    const verify = calls.find(call => call.url.includes('verifyCertificate'))!;
    expect(verify.body).toEqual([{ authSessionId: 'session-1', certificate: 'saved-cert' }]);
    expect(calls.some(call => call.url.includes('createPinCode'))).toBe(false);
    expect(calls.some(call => call.url.includes('checkPinCodeVerified'))).toBe(false);
  });

  it('sends the last requests of a login as turns of its account, with its own tokens', async () => {
    const { fetchFn, calls } = makeLoginFetch(apiOk({}));
    const session = new AccountSession({ ...baseAuth, accessToken: 'old' });
    const client = new LineClient(undefined, fetchFn, undefined, undefined, { sessionFor: () => session });
    let release!: () => void;
    const held = session.install({ ...baseAuth, accessToken: 'held' }, () => new Promise<void>(resolve => { release = resolve; }));
    const sent = (part: string) => calls.filter(call => call.url.includes(part));

    await client.login('saved-cert');
    const completed = client.waitForCompletion();
    await settled();
    expect(sent('qrCodeLoginV2')).toHaveLength(1);
    expect(sent('getEncryptedIdentityV3')).toHaveLength(0);
    release();
    await Promise.all([held, completed]);
    await client.getProfileDisplayName().catch(() => undefined);

    const { accessToken } = client.getCompletedAuth()!;
    expect(sent('TalkService').map(call => call.headers['x-line-access'])).toEqual([accessToken, accessToken]);
    expect(accessToken).not.toBe('held');
    expect(session.current?.accessToken).toBe('held');
  });

  it('shows the tokens of a later renewal in the completed login', async () => {
    const { fetchFn } = makeLoginFetch(apiOk({}));
    const client = new LineClient(null, fetchFn);
    await client.login('saved-cert');
    await client.waitForCompletion();
    const demand = httpErr(400, JSON.stringify({ code: 10051, message: 'RESPONSE_ERROR', data: { code: 119 } }));
    fetchFn.mockResolvedValueOnce(demand).mockResolvedValueOnce(apiOk({ accessToken: 'renewed', refreshToken: 'rt-2' })).mockResolvedValueOnce(apiOk([]));

    await client.getMessages('g1');

    expect(client.getCompletedAuth()).toMatchObject({ accessToken: 'renewed', refreshToken: 'rt-2', wrappedNonce: 'new-nonce' });
  });

  it('falls back to one PIN flow for LINE certificate rejection status', async () => {
    const { fetchFn, calls } = makeLoginFetch(apiErr(10051, 'rejected', { code: 2 }));
    const client = new LineClient(null, fetchFn);

    await client.login('stale-cert');
    await expect(client.waitForPin()).resolves.toBe('123456');
    await client.waitForCompletion();

    expect(calls.filter(call => call.url.includes('createPinCode'))).toHaveLength(1);
    expect(calls.filter(call => call.url.includes('checkPinCodeVerified'))).toHaveLength(1);
    expect(client.getCompletedAuth()?.certificate).toBe('replacement-cert');
  });

  it('delivers a rejected-certificate PIN without writing it to stderr', async () => {
    const pinCode = '123456';
    const { fetchFn } = makeLoginFetch(apiErr(10051, 'rejected', { code: 2 }));
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const client = new LineClient(null, fetchFn);

    await client.login('stale-cert');
    await expect(client.waitForPin()).resolves.toBe(pinCode);
    await client.waitForCompletion();

    const logs = stderr.mock.calls.map(([message]) => String(message)).join('');
    expect(logs).not.toContain(pinCode);
  });

  it('falls back to the PIN flow when real LINE reports certificate rejection as HTTP 400', async () => {
    // Real LINE answers verifyCertificate with HTTP 400 carrying the business
    // envelope ({ code: 10051, data: { code: 2 } }), unlike the mock which
    // returns the same envelope with HTTP 200.
    const { fetchFn, calls } = makeLoginFetch(httpErr(400, JSON.stringify({
      code: 10051,
      message: 'RESPONSE_ERROR',
      data: {
        name: 'SecondaryQrCodeException',
        message: 'SecondaryQrCodeException',
        code: 2,
        alertMessage: 'The verification code you entered is incorrect.',
      },
    })));
    const client = new LineClient(null, fetchFn);

    await client.login('stale-cert');
    await expect(client.waitForPin()).resolves.toBe('123456');
    await client.waitForCompletion();

    expect(calls.filter(call => call.url.includes('createPinCode'))).toHaveLength(1);
    expect(client.getCompletedAuth()?.certificate).toBe('replacement-cert');
  });

  it('fails login instead of entering PIN on a verifyCertificate server failure', async () => {
    const { fetchFn, calls } = makeLoginFetch(httpErr(500));
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await client.waitForPin();
    await expect(client.waitForCompletion()).rejects.toThrow('HTTP 500');
    expect(calls.some(call => call.url.includes('createPinCode'))).toBe(false);
  });

  it('fails login instead of entering PIN on a verifyCertificate API server error', async () => {
    const { fetchFn, calls } = makeLoginFetch(apiErr(500, 'internal server error'));
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await client.waitForPin();
    await expect(client.waitForCompletion()).rejects.toThrow('LINE API error 500');
    expect(calls.some(call => call.url.includes('createPinCode'))).toBe(false);
  });

  it('fails login instead of entering PIN on an unrelated verifyCertificate client error', async () => {
    const { fetchFn, calls } = makeLoginFetch(apiErr(400, 'bad request'));
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await client.waitForPin();
    await expect(client.waitForCompletion()).rejects.toThrow('LINE API error 400');
    expect(calls.some(call => call.url.includes('createPinCode'))).toBe(false);
  });

  it('omits remote error text from login diagnostics', async () => {
    const remoteErrorText = 'access-token-secret refresh-token-secret certificate-secret identity-secret';
    const { fetchFn } = makeLoginFetch(httpErr(500, remoteErrorText));
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await client.waitForPin();
    await expect(client.waitForCompletion()).rejects.toThrow('HTTP 500');

    const logs = stderr.mock.calls.map(([message]) => String(message)).join('');
    expect(logs).not.toContain(remoteErrorText);
    expect(logs).toContain('[LINE] HTTP 500');
  });

  it('PIN pending → throws without waiting', async () => {
    const { fetchFn: baseFetch, calls } = makeLoginFetch(apiErr(10051, 'rejected', { code: 2 }));
    const fetchFn = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('checkPinCodeVerified')) {
        calls.push({ url, body: [], headers: {} });
        return new Promise<Response>(() => {});
      }
      return baseFetch(url, init);
    });
    const client = new LineClient(null, fetchFn);

    await client.login('stale-cert');
    await expect(client.waitForPin()).resolves.toBe('123456');

    const err = await authenticateForRead(client).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LineNotAuthenticatedError);
    expect((err as Error).message).toBe('Login in progress');
    expect(calls.some(call => call.url.includes('getRecentMessagesV2'))).toBe(false);
  });

  it('login failed keeps cause', async () => {
    const { fetchFn } = makeLoginFetch(httpErr(500));
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await expect(client.waitForCompletion()).rejects.toThrow('HTTP 500');

    const err = await authenticateForRead(client).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LineNotAuthenticatedError);
    expect((err as Error).message).toBe('Login failed');
    const cause = (err as { cause?: unknown }).cause;
    expect(cause).toBeInstanceOf(LineHttpError);
    expect((cause as LineHttpError).status).toBe(500);
  });

  it('getMessagesBetween: PIN pending is session_expired', async () => {
    const { fetchFn: baseFetch, calls } = makeLoginFetch(apiErr(10051, 'rejected', { code: 2 }));
    const fetchFn = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes('checkPinCodeVerified')) return new Promise<Response>(() => {});
      return baseFetch(url, init);
    });
    const client = new LineClient(null, fetchFn);

    await client.login('stale-cert');
    await expect(client.waitForPin()).resolves.toBe('123456');

    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(result).toEqual({
      ok: false,
      error: { kind: 'session_expired', message: 'LINE session expired; log in again' },
    });
    expect(calls.some(call => call.url.includes('getRecentMessagesV2'))).toBe(false);
  });

  it('getMessagesBetween: failed login on HTTP 500 is session_expired', async () => {
    const { fetchFn, calls } = makeLoginFetch(httpErr(500));
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await expect(client.waitForCompletion()).rejects.toThrow('HTTP 500');

    const result = await client.getMessagesBetween('g1', 0, 5000);
    expect(result).toEqual({
      ok: false,
      error: { kind: 'session_expired', message: 'LINE session expired; log in again' },
    });
    expect(calls.some(call => call.url.includes('getRecentMessagesV2'))).toBe(false);
  });

  it('keeps a newer QR bootstrap unauthenticated when a superseded login completes', async () => {
    let resolveFirstPoll: (() => void) | undefined;
    let resolveSecondSession: (() => void) | undefined;
    const calls: Array<{ url: string; body: unknown[]; headers: Record<string, string> }> = [];
    let sessionCount = 0;
    const createSession = (): Response | Promise<Response> => {
      sessionCount += 1;
      if (sessionCount !== 2) return apiOk({ authSessionId: 'session-1' });
      return new Promise<Response>(resolve => {
        resolveSecondSession = () => resolve(apiOk({ authSessionId: 'session-2' }));
      });
    };
    // The first part that the URL contains gives the answer.
    const routes: Array<[string, (body: unknown[]) => Response | Promise<Response>]> = [
      ['createSession', createSession],
      ['createQrCode', ([request]) => apiOk({
        callbackUrl: `https://line.me/R/nv/QRLogin?sid=${(request as { authSessionId: string }).authSessionId}`,
        longPollingMaxCount: 1,
        longPollingIntervalSec: 1,
      })],
      ['checkQrCodeVerified', () => new Promise<Response>(resolve => {
        resolveFirstPoll = () => resolve(apiOk({}));
      })],
      ['qrCodeLoginV2', issuedTokens],
      ['getEncryptedIdentityV3', identityKeys],
    ];
    const fetchFn = vi.fn((url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const body = JSON.parse(String(init?.body ?? '[]')) as unknown[];
      calls.push({ url, body, headers });
      const answer = routes.find(([part]) => url.includes(part))?.[1];
      return Promise.resolve(answer ? answer(body) : apiOk({}));
    });
    const client = new LineClient(null, fetchFn);
    vi.mocked(getHmac).mockClear();

    await client.login('certificate-a');
    const secondLogin = client.login('certificate-b');
    await vi.waitFor(() => expect(resolveSecondSession).toBeTypeOf('function'));
    resolveFirstPoll!();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(client.getCompletedAuth()).toBeNull();
    resolveSecondSession!();
    await secondLogin;

    const secondBootstrap = calls.filter(call =>
      call.url.includes('createSession') || call.url.includes('createQrCode'),
    ).slice(-2);
    expect(secondBootstrap).toHaveLength(2);
    expect(secondBootstrap.every(call => call.headers['x-line-access'] === undefined)).toBe(true);
    const secondBootstrapHmacs = vi.mocked(getHmac).mock.calls
      .filter(([input]) => input.path.includes('createSession') || input.path.includes('createQrCode'))
      .slice(-2);
    expect(secondBootstrapHmacs.every(([input]) => input.accessToken === '')).toBe(true);
  });

  type LoginFetch = (url: string, init?: RequestInit) => Promise<Response>;
  const EXPIRED_POLL = (): Response => httpErr(400, JSON.stringify({ statusCode: 410 }));

  /** The login fetch with other answers for one route, given in order; after the last one, the usual answer. */
  function loginFetchWith(route: string, answers: Array<() => Response>, verifyResponse = apiOk({}), pollCount = 1) {
    const { fetchFn: base, calls } = makeLoginFetch(verifyResponse);
    const fetchFn = vi.fn<LoginFetch>(async (url, init) => {
      const answer = url.includes(route) ? answers.shift() : undefined;
      const usual = await base(url, init);
      if (answer) return answer();
      if (!url.includes('createQrCode')) return usual;
      return apiOk({ callbackUrl: 'https://line.me/R/nv/QRLogin?sid=session-1', longPollingMaxCount: pollCount });
    });
    const callsTo = (part: string) => calls.filter(call => call.url.includes(part));
    return { fetchFn, callsTo };
  }

  /** Collects what is written to stderr from now on, also when an earlier test left its spy. */
  function captureLogs(): () => string {
    const stderr = vi.spyOn(process.stderr, 'write').mockClear().mockImplementation(() => true);
    return () => {
      const logs = stderr.mock.calls.map(([message]) => String(message)).join('');
      stderr.mockRestore();
      return logs;
    };
  }

  it('sends an empty certificate when none is given', async () => {
    const { fetchFn, callsTo } = loginFetchWith('none', []);
    const client = new LineClient(null, fetchFn);

    await client.login();
    await client.waitForCompletion();

    expect(callsTo('verifyCertificate')[0].body).toEqual([{ authSessionId: 'session-1', certificate: '' }]);
  });

  it.each([400, 403])('goes on after HTTP %i on the QR poll', async (status) => {
    const { fetchFn, callsTo } = loginFetchWith('checkQrCodeVerified', [() => httpErr(status)], apiOk({}), 2);
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await client.waitForCompletion();

    expect(callsTo('checkQrCodeVerified')).toHaveLength(1);
    expect(client.getCompletedAuth()?.certificate).toBe('replacement-cert');
  });

  it('repeats a failed QR poll', async () => {
    const { fetchFn, callsTo } = loginFetchWith('checkQrCodeVerified', [() => httpErr(500)], apiOk({}), 2);
    const client = new LineClient(null, fetchFn);
    const logs = captureLogs();

    await client.login('saved-cert');
    await client.waitForCompletion();

    expect(callsTo('checkQrCodeVerified')).toHaveLength(2);
    expect(logs().split('\n').filter(line => line.includes('] checkQr'))).toEqual([
      '[LINE] checkQrCodeVerified attempt 1/2',
      '[LINE] checkQrCodeVerified failed',
      '[LINE] checkQrCodeVerified attempt 2/2',
    ]);
  });

  it('fails login when the last QR poll fails', async () => {
    const failed = () => httpErr(500);
    const { fetchFn, callsTo } = loginFetchWith('checkQrCodeVerified', [failed, failed, failed], apiOk({}), 2);
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await expect(client.waitForCompletion()).rejects.toThrow('HTTP 500');

    expect(callsTo('checkQrCodeVerified')).toHaveLength(2);
    expect(callsTo('verifyCertificate')).toHaveLength(0);
  });

  it.each([[1, 2], [10, 10]])('after %i expired PIN polls goes on with %i polls in all', async (expired, polls) => {
    const rejected = apiErr(10051, 'rejected', { code: 2 });
    const answers = Array.from({ length: expired }, () => EXPIRED_POLL);
    const { fetchFn, callsTo } = loginFetchWith('checkPinCodeVerified', answers, rejected);
    const client = new LineClient(null, fetchFn);
    const logs = captureLogs();

    await client.login('stale-cert');
    await client.waitForCompletion();

    expect(callsTo('checkPinCodeVerified')).toHaveLength(polls);
    expect(logs().split('\n').filter(line => line.includes('PIN') || line.includes('poll expired'))).toEqual([
      '[LINE] verifyCertificate: certificate rejected, proceeding with PIN',
      '[LINE] Waiting for PIN entry...',
      ...Array.from({ length: expired }, (_, i) =>
        `[LINE] checkPinCodeVerified poll expired (attempt ${i + 1}), retrying...`),
      '[LINE] PIN confirmed',
    ]);
    expect(client.getCompletedAuth()?.certificate).toBe('replacement-cert');
  });

  it('fails login on another error of the PIN poll', async () => {
    const rejected = apiErr(10051, 'rejected', { code: 2 });
    const { fetchFn, callsTo } = loginFetchWith('checkPinCodeVerified', [() => httpErr(400)], rejected);
    const client = new LineClient(null, fetchFn);

    await client.login('stale-cert');
    await expect(client.waitForCompletion()).rejects.toThrow('HTTP 400');

    expect(callsTo('checkPinCodeVerified')).toHaveLength(1);
    expect(callsTo('qrCodeLoginV2')).toHaveLength(0);
  });

  it.each<[string, () => Response]>([
    ['code 10051 with another nested code', () => apiErr(10051, 'x', { code: 3 })],
    ['another code with nested code 2', () => apiErr(10052, 'x', { code: 2 })],
    ['HTTP 400, code 10051 with another nested code', () => httpErr(400, JSON.stringify({ code: 10051, data: { code: 3 } }))],
    ['HTTP 400, another code with nested code 2', () => httpErr(400, JSON.stringify({ code: 10052, data: { code: 2 } }))],
  ])('fails login instead of entering PIN on %s', async (_name, answer) => {
    const { fetchFn, callsTo } = loginFetchWith('none', [], answer());
    const client = new LineClient(null, fetchFn);

    await client.login('saved-cert');
    await expect(client.waitForCompletion()).rejects.toThrow();

    expect(callsTo('createPinCode')).toHaveLength(0);
  });

  it.each([
    ['checkQrCodeVerified', apiOk({})],
    ['checkPinCodeVerified', apiErr(10051, 'rejected', { code: 2 })],
  ])('a new login aborts the running %s poll', async (route, verifyResponse) => {
    const { fetchFn: base } = makeLoginFetch(verifyResponse);
    let signal: AbortSignal | null | undefined;
    const fetchFn = vi.fn<LoginFetch>((url, init) => {
      if (!url.includes(route)) return base(url, init);
      signal ??= init?.signal;
      return new Promise<Response>(() => {});
    });
    const client = new LineClient(null, fetchFn);

    await client.login('certificate-a');
    await vi.waitFor(() => expect(signal).toBeInstanceOf(AbortSignal));
    expect(signal!.aborted).toBe(false);
    void client.login('certificate-b');
    expect(signal!.aborted).toBe(true);
  });

  // The first login waits for `route`, a second login starts, then the answer arrives.
  it.each<[string, string, (() => Response) | null]>([
    ['a QR poll that fails', 'checkQrCodeVerified', () => httpErr(500)],
    ['a QR poll that counts as scanned', 'checkQrCodeVerified', () => httpErr(400)],
    ['an accepted certificate', 'verifyCertificate', () => apiOk({})],
    ['a rejected certificate', 'verifyCertificate', null],
    ['a created PIN', 'createPinCode', null],
    ['an entered PIN', 'checkPinCodeVerified', null],
    ['an expired PIN poll', 'checkPinCodeVerified', EXPIRED_POLL],
    ['the issued tokens', 'qrCodeLoginV2', null],
    ['the identity keys', 'getEncryptedIdentityV3', null],
  ])('a superseded login does nothing more after %s', async (_name, route, answer) => {
    const { fetchFn: base, calls } = makeLoginFetch(apiErr(10051, 'rejected', { code: 2 }));
    let release: (() => void) | undefined;
    const held = new Promise<void>(resolve => { release = resolve; });
    let superseded = false;
    const fetchFn = vi.fn<LoginFetch>(async (url, init) => {
      if (superseded) return new Promise<Response>(() => {});
      const usual = await base(url, init);
      if (url.includes('createQrCode')) {
        return apiOk({ callbackUrl: 'https://line.me/R/nv/QRLogin?sid=session-1', longPollingMaxCount: 2 });
      }
      if (!url.includes(route)) return usual;
      await held;
      return answer ? answer() : usual;
    });
    vi.mocked(initStorageKey).mockClear();
    const client = new LineClient(null, fetchFn);

    await client.login('certificate-a');
    await vi.waitFor(() => expect(calls.some(call => call.url.includes(route))).toBe(true));
    superseded = true;
    void client.login('certificate-b');
    const pin = client.waitForPin();
    await vi.waitFor(() => expect(fetchFn.mock.lastCall![0]).toContain('createSession'));
    const requests = fetchFn.mock.calls.length;
    const logs = captureLogs();
    release!();
    await settled();

    expect(fetchFn.mock.calls).toHaveLength(requests);
    expect(logs()).not.toContain('PIN');
    expect(initStorageKey).not.toHaveBeenCalled();
    expect(client.isAuthenticated()).toBe(false);
    expect(client.getCompletedAuth()).toBeNull();
    if (route === 'createPinCode') await expect(Promise.race([pin, Promise.resolve('waiting')])).resolves.toBe('waiting');
  });

  it('a superseded login does not complete after the storage key is ready', async () => {
    const { fetchFn } = makeLoginFetch(apiOk({}));
    let release: (() => void) | undefined;
    vi.mocked(initStorageKey).mockClear();
    vi.mocked(initStorageKey).mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(undefined as never); }));
    const client = new LineClient(null, fetchFn);

    await client.login('certificate-a');
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    fetchFn.mockImplementation(() => new Promise<Response>(() => {}));
    void client.login('certificate-b');
    release!();
    await settled();

    expect(client.isAuthenticated()).toBe(false);
    expect(client.getCompletedAuth()).toBeNull();
  });
});
