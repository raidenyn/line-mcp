import { describe, it, expect, vi } from 'vitest';

// Mock signer so no WASM is loaded
vi.mock('./signer', () => ({
  getHmac: vi.fn().mockResolvedValue('fake-hmac'),
  signForAccount: vi.fn().mockResolvedValue('fake-hmac'),
}));

import { checkLineSession } from './session-check';
import { signForAccount } from './signer';
import { makeFakeJwt, baseAuth, soonAuth, apiOk, httpErr } from '../../../tests/support/line-client-fixtures';

describe('checkLineSession', () => {
  const PROFILE = { mid: baseAuth.mid, displayName: 'Somebody' };
  const refused = (status: number, code: number, nested: number): Response =>
    httpErr(status, JSON.stringify({ code, message: 'RESPONSE_ERROR', data: { code: nested } }));
  const expired = { ...baseAuth, accessToken: makeFakeJwt(-60) };
  const unreadable = { ...baseAuth, accessToken: 'no-jwt' };

  it.each([
    ['alive', 'the profile, with a token close to expiry', soonAuth(baseAuth.mid), () => apiOk(PROFILE)],
    ['unavailable', 'the profile of another account', baseAuth, () => apiOk({ ...PROFILE, mid: 'u-other' })],
    ['renewal_due', 'the demand of a refresh', baseAuth, () => refused(400, 10051, 119)],
    ['renewal_due', 'HTTP 401 to an expired token', expired, () => httpErr(401)],
    ['session_expired', 'HTTP 401 to a valid token', baseAuth, () => httpErr(401)],
    ['session_expired', 'HTTP 401 to a token of unknown expiry', unreadable, () => httpErr(401)],
    ['session_expired', 'a displaced session', baseAuth, () => refused(400, 10051, 8)],
    ['unavailable', 'HTTP 500', baseAuth, () => httpErr(500)],
    ['unavailable', 'no answer', baseAuth, () => { throw new TypeError('fetch failed'); }],
  ] as const)('is %s after %s, with one request and no refresh', async (state, _answer, auth, answer) => {
    const given = { ...auth };
    const fetch = vi.fn(async (_url: string) => answer());
    expect(await checkLineSession(given, { fetch: fetch as unknown as typeof globalThis.fetch, lineApiBaseUrl: 'https://line.test' })).toBe(state);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://line.test/api/talk/thrift/Talk/TalkService/getProfile']);
    expect(given).toEqual(auth);
  });

  it('sends nothing after an abort', async () => {
    const fetch = vi.fn();
    expect(await checkLineSession(baseAuth, { fetch, signal: AbortSignal.abort() })).toBe('unavailable');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ends at the abort while the signer hangs, and sends nothing later', async () => {
    let sign!: (hmac: string) => void;
    vi.mocked(signForAccount).mockReturnValueOnce(new Promise((resolve) => { sign = resolve; }));
    const fetch = vi.fn();
    const stop = new AbortController();
    const checked = checkLineSession(baseAuth, { fetch, signal: stop.signal });
    stop.abort();
    expect(await checked).toBe('unavailable');
    sign('late');
    await new Promise((resolve) => { setImmediate(resolve); });
    expect(fetch).not.toHaveBeenCalled();
  });
});
