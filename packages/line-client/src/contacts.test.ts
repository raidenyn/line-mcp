import { describe, it, expect, vi } from 'vitest';

// Mock signer so no WASM is loaded
vi.mock('./signer', () => ({
  getHmac: vi.fn().mockResolvedValue('fake-hmac'),
  initStorageKey: vi.fn().mockResolvedValue(undefined),
  ensureStorageKey: vi.fn().mockResolvedValue(undefined),
  signForAccount: vi.fn().mockResolvedValue('fake-hmac'),
}));

import { LineClient } from './client';
import { baseAuth, apiOk, apiErr, httpErr } from '../../../tests/support/line-client-fixtures';

describe('LineClient.listChats', () => {
  function makeFetch(routes: Record<string, unknown>) {
    return vi.fn().mockImplementation((url: string) => {
      for (const [fragment, data] of Object.entries(routes)) {
        if (url.includes(fragment)) return Promise.resolve(apiOk(data));
      }
      return Promise.resolve(apiOk(null));
    });
  }

  it('returns groups and contacts merged', async () => {
    const mockFetch = makeFetch({
      getAllChatMids: { memberChatMids: ['g1'], invitedChatMids: [] },
      getAllContactIds: ['u1'],
      getChats: {
        chats: [{ chatMid: 'g1', chatName: 'Test Group', memberCount: 5, picturePath: null }],
      },
      getContactsV2: {
        contacts: {
          u1: { contact: { mid: 'u1', displayName: 'Alice', pictureStatus: null } },
        },
      },
    });

    const client = new LineClient(baseAuth, mockFetch);
    const chats = await client.listChats();

    expect(chats).toHaveLength(2);
    const group = chats.find((c) => c.type === 'group');
    const user = chats.find((c) => c.type === 'user');
    expect(group).toMatchObject({ mid: 'g1', name: 'Test Group', memberCount: 5 });
    expect(user).toMatchObject({ mid: 'u1', name: 'Alice' });
  });

  it('handles empty contacts list', async () => {
    const mockFetch = makeFetch({
      getAllChatMids: { memberChatMids: ['g1'], invitedChatMids: [] },
      getAllContactIds: [],
      getChats: { chats: [{ chatMid: 'g1', chatName: 'Solo Group', memberCount: 1 }] },
    });

    const client = new LineClient(baseAuth, mockFetch);
    const chats = await client.listChats();
    expect(chats).toHaveLength(1);
    expect(chats[0].type).toBe('group');
  });

  it('handles empty groups list', async () => {
    const mockFetch = makeFetch({
      getAllChatMids: { memberChatMids: [], invitedChatMids: [] },
      getAllContactIds: ['u2'],
      getContactsV2: {
        contacts: {
          u2: { contact: { mid: 'u2', displayName: 'Bob' } },
        },
      },
    });

    const client = new LineClient(baseAuth, mockFetch);
    const chats = await client.listChats();
    expect(chats).toHaveLength(1);
    expect(chats[0].type).toBe('user');
  });

  it('builds pictureUrl from picturePath for groups', async () => {
    const mockFetch = makeFetch({
      getAllChatMids: { memberChatMids: ['g1'], invitedChatMids: [] },
      getAllContactIds: [],
      getChats: {
        chats: [{ chatMid: 'g1', chatName: 'G', memberCount: 2, picturePath: '/pic/abc' }],
      },
    });

    const client = new LineClient(baseAuth, mockFetch);
    const chats = await client.listChats();
    expect(chats[0].pictureUrl).toBe('https://profile.line-scdn.net/pic/abc/preview');
  });

  it('builds pictureUrl from pictureStatus for contacts', async () => {
    const mockFetch = makeFetch({
      getAllChatMids: { memberChatMids: [], invitedChatMids: [] },
      getAllContactIds: ['u1'],
      getContactsV2: {
        contacts: {
          u1: { contact: { mid: 'u1', displayName: 'Alice', pictureStatus: 'pic123' } },
        },
      },
    });

    const client = new LineClient(baseAuth, mockFetch);
    const chats = await client.listChats();
    expect(chats[0].pictureUrl).toBe('https://profile.line-scdn.net/pic123/preview');
  });

  it('throws when LINE API returns non-zero code', async () => {
    const mockFetch = vi.fn().mockImplementation(() => Promise.resolve(apiErr(401, 'not authed')));
    const client = new LineClient(baseAuth, mockFetch);
    await expect(client.listChats()).rejects.toThrow('LINE API error 401');
  });

  it('throws when HTTP response is non-ok', async () => {
    const mockFetch = vi.fn().mockImplementation(() => Promise.resolve(httpErr(500)));
    const client = new LineClient(baseAuth, mockFetch);
    await expect(client.listChats()).rejects.toThrow('HTTP 500');
  });
});

describe('LineClient — contact batching in fetchContactsV2', () => {
  it('batches contacts into groups of 50', async () => {
    const mids = Array.from({ length: 110 }, (_, i) => `u${i}`);

    const mockFetch = vi.fn().mockImplementation((url: string, opts?: RequestInit) => {
      if (url.includes('getAllChatMids')) return Promise.resolve(apiOk({ memberChatMids: [], invitedChatMids: [] }));
      if (url.includes('getAllContactIds')) return Promise.resolve(apiOk(mids));
      if (url.includes('getContactsV2')) {
        // Return only the mids requested in this batch
        const body = JSON.parse((opts?.body as string) ?? '[[]]');
        const batch: string[] = body[0]?.targetUserMids ?? [];
        const contacts: Record<string, unknown> = {};
        for (const mid of batch) contacts[mid] = { contact: { mid, displayName: mid } };
        return Promise.resolve(apiOk({ contacts }));
      }
      return Promise.resolve(apiOk(null));
    });

    const client = new LineClient(baseAuth, mockFetch);
    const chats = await client.listChats();

    const contactCalls = mockFetch.mock.calls.filter(([url]: string[]) =>
      url.includes('getContactsV2'),
    );
    // 110 contacts → ceil(110/50) = 3 batches
    expect(contactCalls.length).toBe(3);
    expect(chats.filter((c) => c.type === 'user')).toHaveLength(110);
  });
});

describe('LineClient profile', () => {
  it('returns the authenticated account display name', async () => {
    const fetchFn = vi.fn().mockResolvedValue(apiOk({
      mid: baseAuth.mid,
      displayName: 'Personal LINE',
    }));
    const client = new LineClient(baseAuth, fetchFn);
    await expect(client.getProfileDisplayName()).resolves.toBe('Personal LINE');
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual([2]);
  });

  it.each([
    [{ mid: baseAuth.mid, displayName: '' }, 'missing display name'],
    [{ mid: 'u-other', displayName: 'Wrong Account' }, 'profile MID mismatch'],
  ])('rejects an invalid authenticated profile', async (profile, message) => {
    const client = new LineClient(baseAuth, vi.fn().mockResolvedValue(apiOk(profile)));
    await expect(client.getProfileDisplayName()).rejects.toThrow(message);
  });
});
