import { describe, it, expect, vi } from 'vitest';

// Mock signer so no WASM is loaded
vi.mock('./signer', () => ({
  getHmac: vi.fn().mockResolvedValue('fake-hmac'),
  initStorageKey: vi.fn().mockResolvedValue(undefined),
  ensureStorageKey: vi.fn().mockResolvedValue(undefined),
  signForAccount: vi.fn().mockResolvedValue('fake-hmac'),
}));

import { LineClient } from './client';
import { createLineClient } from './index';
import { makeFakeJwt, baseAuth, soonAuth, apiOk, httpErr } from '../../../tests/support/line-client-fixtures';

describe('LineClient gateway base URL', () => {
  it('keeps the production gateway by default', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/getAllChatMids')) return apiOk({ memberChatMids: [], invitedChatMids: [] });
      if (url.endsWith('/getAllContactIds')) return apiOk([]);
      throw new Error(`unexpected URL: ${url}`);
    });
    await new LineClient(baseAuth, fetchFn).listChats();
    expect(fetchFn.mock.calls.every(([url]) =>
      url.startsWith('https://line-chrome-gw.line-apps.com/api/'),
    )).toBe(true);
  });

  it('uses and normalizes a custom gateway for ordinary requests', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/getAllChatMids')) return apiOk({ memberChatMids: [], invitedChatMids: [] });
      if (url.endsWith('/getAllContactIds')) return apiOk([]);
      throw new Error(`unexpected URL: ${url}`);
    });
    const client = new LineClient(baseAuth, fetchFn, undefined, 'http://127.0.0.1:18181/');

    await client.listChats();

    expect(fetchFn).toHaveBeenCalledTimes(2);
    for (const [url] of fetchFn.mock.calls) {
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:18181\/api\//);
      expect(url).not.toContain('18181//api');
    }
  });

  it('forwards the public createLineClient option', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/getAllChatMids')) return apiOk({ memberChatMids: [], invitedChatMids: [] });
      if (url.endsWith('/getAllContactIds')) return apiOk([]);
      throw new Error(`unexpected URL: ${url}`);
    });
    const client = createLineClient(baseAuth, {
      fetch: fetchFn,
      lineApiBaseUrl: 'http://127.0.0.1:18184',
    });

    await client.listChats();

    expect(fetchFn.mock.calls.every(([url]) =>
      url.startsWith('http://127.0.0.1:18184/api/'),
    )).toBe(true);
  });

  it('createLineClient exposes getMessagesBetween', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('getRecentMessagesV2')) {
        return apiOk([{ id: 'm1', from: 'u1', to: 'g1', toType: 2, createdTime: '2000', contentType: 0, text: 'hi', hasContent: false }]);
      }
      if (url.includes('getContactsV2')) return apiOk({ contacts: {} });
      throw new Error(`unexpected URL: ${url}`);
    });
    const client = createLineClient(baseAuth, { fetch: fetchFn });

    const result = await client.getMessagesBetween('g1', 1000, 3000);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.messages).toHaveLength(1);
  });

  it('uses the same custom gateway for token refresh', async () => {
    const soonAuth = { ...baseAuth, accessToken: makeFakeJwt(3600) };
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith('/api/auth/tokenRefresh')) {
        return apiOk({ accessToken: makeFakeJwt(), refreshToken: 'rotated' });
      }
      if (url.endsWith('/getAllChatMids')) return apiOk({ memberChatMids: [], invitedChatMids: [] });
      if (url.endsWith('/getAllContactIds')) return apiOk([]);
      throw new Error(`unexpected URL: ${url}`);
    });
    const client = new LineClient(soonAuth, fetchFn, undefined, 'http://127.0.0.1:18182');

    await client.listChats();

    expect(fetchFn.mock.calls[0][0]).toBe('http://127.0.0.1:18182/api/auth/tokenRefresh');
  });

  it('does not rewrite an absolute image URL', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(Buffer.from([1]), {
      headers: { 'content-type': 'image/jpeg' },
    }));
    const client = new LineClient(baseAuth, fetchFn, undefined, 'http://127.0.0.1:18183');

    await client.getImageBuffer('http://127.0.0.1:19191/fixture.jpg');

    expect(fetchFn).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:19191/fixture.jpg', { signal: expect.any(AbortSignal) as AbortSignal });
  });
});

describe('LineClient — log of a failed answer', () => {
  const ROUTE = '/api/talk/thrift/Talk/TalkService/getRecentMessagesV2';
  const envelope = (code: unknown, data: unknown = null) =>
    JSON.stringify({ code, message: 'secret-text', data });
  const business = envelope(10051, { code: 8, reason: 'secret-reason' });

  async function logOfRead(answer: () => Response): Promise<string[]> {
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(chunk => {
      lines.push(String(chunk));
      return true;
    });
    const fetchFn = vi.fn((url: string) =>
      Promise.resolve(url.includes('getRecentMessagesV2') ? answer() : apiOk([])));
    try {
      await expect(new LineClient(baseAuth, fetchFn).getMessages('g1')).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(lines.join('')).not.toContain('secret');
    expect(lines.join('')).not.toContain(baseAuth.accessToken);
    return lines.filter(line => line.startsWith('[LINE] HTTP'));
  }

  it.each<[string, number, string, string]>([
    ['business error', 400, business, ': code 10051, nested code 8'],
    ['business error with HTTP 200', 200, business, ': code 10051, nested code 8'],
    ['no nested code', 401, envelope(10004), ': code 10004'],
    ['no JSON', 500, 'secret-text', ''],
    ['string code', 400, envelope('secret-text', { code: 8 }), ''],
    ['string code with HTTP 200', 200, envelope('secret-text', { code: 8 }), ''],
    ['unsafe integer', 400, '{"code":1e300}', ''],
  ])('%s', async (_name, status, body, suffix) => {
    const lines = await logOfRead(() => new Response(body, { status }));
    expect(lines).toEqual([`[LINE] HTTP ${status} on ${ROUTE}${suffix}\n`]);
  });

  it('names the codes of a refused token refresh before its status', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation(chunk => {
      lines.push(String(chunk));
      return true;
    });
    const fetchFn = vi.fn((url: string) => Promise.resolve(
      url.includes('tokenRefresh') ? httpErr(400, envelope(10201)) : apiOk([])));
    try {
      await new LineClient(soonAuth('refresh-log-codes'), fetchFn).getMessages('g1');
    } finally {
      spy.mockRestore();
    }
    expect(lines).toContain('[LINE] HTTP 400 on /api/auth/tokenRefresh: code 10201\n');
    expect(lines.indexOf('[LINE] HTTP 400 on /api/auth/tokenRefresh: code 10201\n'))
      .toBeLessThan(lines.indexOf('[LINE] Token refresh failed: status 400\n'));
  });
});
