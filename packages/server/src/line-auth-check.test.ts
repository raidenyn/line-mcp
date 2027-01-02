import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkLineSession, type AuthData } from '@raidenyn/line-client';
import type { LinePrincipal } from '@raidenyn/line-mcp';
import { createLineAuthCheck } from './line-auth-check';

// What an abort does is covered in line-client; the real signer takes a second to load.
vi.mock('@raidenyn/line-client', async (original) => ({
  ...await original<typeof import('@raidenyn/line-client')>(), checkLineSession: vi.fn(),
}));

const PRINCIPAL: LinePrincipal = { provider: 'line', subject: 'u-owner', mid: 'u-owner', scopes: [] };
const AUTH: AuthData = { accessToken: 'token', mid: 'u-owner', refreshToken: 'refresh', certificate: 'certificate' };
const check = vi.mocked(checkLineSession);

beforeEach(() => { check.mockReset().mockResolvedValue('alive'); });
afterEach(() => { vi.restoreAllMocks(); });

describe('createLineAuthCheck', () => {
  it('reports an owner without a stored sign-in as expired and asks LINE nothing', async () => {
    const resolveCredentials = vi.fn().mockResolvedValue(null);
    expect(await createLineAuthCheck({ resolveCredentials })(PRINCIPAL)).toBe('session_expired');
    expect(resolveCredentials.mock.calls).toEqual([[PRINCIPAL]]);
    expect(check).not.toHaveBeenCalled();
  });

  it('asks LINE with the stored sign-in for at most 10 seconds', async () => {
    const limit = new AbortController().signal;
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit);
    const ask = createLineAuthCheck({ resolveCredentials: () => Promise.resolve(AUTH), lineApiBaseUrl: 'http://line.test' });
    expect(await ask(PRINCIPAL)).toBe('alive');
    expect(timeout.mock.calls).toEqual([[10_000]]);
    expect(check).toHaveBeenCalledTimes(1);
    const [auth, options] = check.mock.calls[0];
    expect(auth).toBe(AUTH);
    expect(options).toEqual({ lineApiBaseUrl: 'http://line.test', signal: limit });
    expect(options?.signal).toBe(limit);
  });
});
