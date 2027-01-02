import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthData } from '@raidenyn/line-client';
import type { LinePrincipal } from '@raidenyn/line-mcp';
import { createLineAuthCheck } from './line-auth-check';

const PRINCIPAL: LinePrincipal = { provider: 'line', subject: 'u-owner', mid: 'u-owner', scopes: [] };
const AUTH: AuthData = { accessToken: 'token', mid: 'u-owner', refreshToken: 'refresh', certificate: 'certificate' };

afterEach(() => { vi.restoreAllMocks(); });

describe('createLineAuthCheck', () => {
  it('reports an owner without a stored sign-in as expired and sends nothing', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const resolveCredentials = vi.fn().mockResolvedValue(null);
    expect(await createLineAuthCheck({ resolveCredentials, fetch })(PRINCIPAL)).toBe('session_expired');
    expect(resolveCredentials.mock.calls).toEqual([[PRINCIPAL]]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('gives up on a LINE that does not answer after 10 seconds', async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    const fetch = vi.fn<typeof globalThis.fetch>(() => {
      limit.abort();
      return new Promise<Response>(() => {});
    });
    expect(await createLineAuthCheck({ resolveCredentials: () => Promise.resolve(AUTH), fetch })(PRINCIPAL)).toBe('unavailable');
    expect(timeout.mock.calls).toEqual([[10_000]]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
