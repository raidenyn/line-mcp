import { describe, it, expect, vi } from 'vitest';

vi.mock('@raidenyn/line-client', async importOriginal => {
  const original = await importOriginal<typeof import('@raidenyn/line-client')>();
  return {
    ...original,
    createLineClient: vi.fn(() => ({
      getMessages: vi.fn(),
      getMessagesInRange: vi.fn(),
    })),
    withMessageCache: vi.fn((_api, _cache, ownerMid) => ({ ownerMid })),
  };
});

import { AccountSession, LineNotAuthenticatedError, classifyLineReadError, createLineClient } from '@raidenyn/line-client';
import { createRequestClientFactory } from './request-client';

describe('createRequestClientFactory gateway forwarding', () => {
  it('passes lineApiBaseUrl to each LINE client', async () => {
    const authData = {
      accessToken: 'access', refreshToken: 'refresh', certificate: 'certificate', mid: 'u-smoke',
      wrappedNonce: 'nonce', kdfParameter1: 'kdf1', kdfParameter2: 'kdf2',
    };
    const session = new AccountSession(authData);
    const factory = createRequestClientFactory({
      cache: {
        getMessages: vi.fn().mockReturnValue([]),
        upsertMessages: vi.fn(),
        latestTimestamp: vi.fn().mockReturnValue(null),
        getDistinctChatMids: vi.fn().mockReturnValue([]),
      },
      resolveSession: vi.fn().mockResolvedValue(session),
      lineApiBaseUrl: 'http://127.0.0.1:18200',
    });

    await factory({ provider: 'line', subject: authData.mid, mid: authData.mid, scopes: ['line'] });

    expect(createLineClient).toHaveBeenCalledWith(null, {
      session,
      lineApiBaseUrl: 'http://127.0.0.1:18200',
    });
  });
});

describe('createRequestClientFactory without credentials', () => {
  it('a missing credential is a missing session', async () => {
    const factory = createRequestClientFactory({
      cache: {
        getMessages: vi.fn(), upsertMessages: vi.fn(), importMessages: vi.fn(),
        latestTimestamp: vi.fn(), getDistinctChatMids: vi.fn(),
      },
      resolveSession: vi.fn().mockResolvedValue(null),
    });
    const error: unknown = await factory({ provider: 'line', subject: 'u-smoke', mid: 'u-smoke', scopes: ['line'] })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LineNotAuthenticatedError);
    expect((error as Error).message).toBe('No LINE credentials available for u-smoke');
    expect(classifyLineReadError(error).kind).toBe('session_expired');
  });
});
