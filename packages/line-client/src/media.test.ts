import { describe, it, expect, vi } from 'vitest';

vi.mock('./signer', () => ({ signForAccount: vi.fn().mockResolvedValue('fake-hmac') }));

import { LineClient } from './client';
import { LineTimeoutError } from './errors';
import { apiOk, baseAuth, httpErr } from '../../../tests/support/line-client-fixtures';

describe('LineClient.getImageBuffer', () => {
  it('returns buffer and mimeType on success', async () => {
    const imageBytes = Buffer.from([0xff, 0xd8, 0xff]);
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(imageBytes, {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      }),
    );
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getImageBuffer('https://example.com/img.jpg');
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.buffer).toEqual(imageBytes);
  });

  it('strips charset from content-type', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(Buffer.from([1]), {
        status: 200,
        headers: { 'content-type': 'image/png; charset=utf-8' },
      }),
    );
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getImageBuffer('https://example.com/img.png');
    expect(result.mimeType).toBe('image/png');
  });

  it('defaults mimeType to image/jpeg when content-type header is absent', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(Buffer.from([1]), { status: 200 }),
    );
    const client = new LineClient(baseAuth, mockFetch);
    const result = await client.getImageBuffer('https://example.com/img');
    expect(result.mimeType).toBe('image/jpeg');
  });

  it('throws on non-ok response', async () => {
    const mockFetch = vi.fn().mockResolvedValue(httpErr(404));
    const client = new LineClient(baseAuth, mockFetch);
    await expect(client.getImageBuffer('https://example.com/img.jpg')).rejects.toThrow('404');
  });

  it('gives up a download that hangs, and keeps no request of the account waiting', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const body = new ReadableStream({ start: controller => controller.enqueue(new Uint8Array([1])) });
      const fetchFn = vi.fn((url: string) => Promise.resolve(url.includes('img') ? new Response(body) : apiOk([])));
      const client = new LineClient(baseAuth, fetchFn as typeof fetch);

      const download = client.getImageBuffer('https://example.com/img.jpg').catch((err: unknown) => err);
      await expect(client.getMessages('g1')).resolves.toEqual([]);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await download).toEqual(new LineTimeoutError(60_000));
    } finally {
      vi.useRealTimers();
    }
  });
});
