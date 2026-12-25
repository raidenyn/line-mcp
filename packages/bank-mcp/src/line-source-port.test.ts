import { describe, expect, it, vi } from 'vitest';
import type { LineReadResult, Message } from '@raidenyn/line-client';
import { createLineSourcePort } from './line-source-port';

const NOW = Date.parse('2026-06-01T03:00:00Z');
const SOURCE = { provider: 'line', native_id: 'c-1', source_id: 'c-1' } as const;

function message(id: string, extra: Partial<Message> = {}): Message {
  return {
    id, from: 'x', to: 'c-1', toType: 1, createdTime: '1000', contentType: 0, hasContent: false, text: `text ${id}`, ...extra,
  } as Message;
}

function setup(result: LineReadResult = { ok: true, value: { messages: [], coverage: 'complete', oldestReachedMs: null } }) {
  const stored: Message[] = [];
  const getMessagesBetween = vi.fn(() => Promise.resolve(result));
  const openClient = vi.fn(() => Promise.resolve<{ getMessagesBetween: typeof getMessagesBetween } | null>({ getMessagesBetween }));
  const cache = {
    getMessages: vi.fn(() => stored),
    upsertMessages: vi.fn((_owner: string, _chat: string, messages: Message[]) => { stored.push(...messages); }),
  };
  const port = createLineSourcePort({ ownerMid: 'u-1', cache, openClient, now: () => NOW });
  return { port, stored, cache, openClient, getMessagesBetween };
}

describe('LINE source port, catchUp', () => {
  it.each([
    ['the start of the history when never caught up', null, 0],
    ['ten minutes before the last catch-up', NOW - 3_600_000, NOW - 3_600_000 - 600_000],
    ['0 when the overlap would be negative', 1000, 0],
    ['the start of the history when the last catch-up is in the future', NOW + 1, 0],
  ])('fetches from %s', async (_name, last, since) => {
    const { port, getMessagesBetween } = setup();
    const result = await port.catchUp({ ...SOURCE, last_caught_up_at: last }, null);
    expect(getMessagesBetween).toHaveBeenCalledWith('c-1', since, NOW, { signal: undefined });
    expect(result).toEqual({ ok: true, messages: [], caughtUpAt: NOW });
  });

  it('stores what it fetched and returns the text messages', async () => {
    const { port, cache } = setup({
      ok: true,
      value: { messages: [message('m1'), message('m2', { contentType: 1, text: undefined })], coverage: 'history_end', oldestReachedMs: 1 },
    });
    const result = await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null);
    expect(result).toMatchObject({ ok: true, messages: [{ id: 'm1' }] });
    expect(cache.upsertMessages).toHaveBeenCalledWith('u-1', 'c-1', expect.arrayContaining([expect.objectContaining({ id: 'm2' })]));
  });

  it('is unavailable and stores nothing when the walk was truncated', async () => {
    const { port, cache } = setup({ ok: true, value: { messages: [message('m1')], coverage: 'truncated', oldestReachedMs: 1 } });
    const result = await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null);
    expect(result).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(cache.upsertMessages).not.toHaveBeenCalled();
  });

  it('passes a LINE error on without its cause', async () => {
    const { port } = setup({ ok: false, error: { kind: 'session_expired', message: 'expired', cause: new Error('secret') } });
    expect(await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null))
      .toEqual({ ok: false, error: { code: 'session_expired', message: 'expired' } });
  });

  it('is session_expired without credentials and unavailable when no client can be built', async () => {
    const { port, openClient, getMessagesBetween } = setup();
    openClient.mockResolvedValueOnce(null);
    expect(await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null)).toMatchObject({ ok: false, error: { code: 'session_expired' } });
    openClient.mockRejectedValueOnce(new Error('u-1 secret'));
    const failed = await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null);
    expect(failed).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(JSON.stringify(failed)).not.toContain('secret');
    expect(getMessagesBetween).not.toHaveBeenCalled();
  });

  it('gives the fetch a signal that ends with the deadline', async () => {
    const { port, getMessagesBetween } = setup();
    await port.catchUp({ ...SOURCE, last_caught_up_at: null }, 5000);
    expect(getMessagesBetween).toHaveBeenCalledWith('c-1', 0, NOW, { signal: expect.any(AbortSignal) as AbortSignal });
  });
});

describe('LINE source port, fetchRange', () => {
  it.each([['complete', true], ['history_end', false]] as const)('fetches exactly the range, coverage %s', async (coverage, reachedStart) => {
    const { port, cache, getMessagesBetween } = setup({
      ok: true, value: { messages: [message('m1'), message('m2', { contentType: 1 })], coverage, oldestReachedMs: 1 },
    });
    expect(await port.fetchRange(SOURCE, 5, 9, null)).toEqual({
      ok: true, reachedStart, messages: [{ id: 'm1', createdAtMs: 1000, text: 'text m1', imported: false }],
    });
    expect(getMessagesBetween).toHaveBeenCalledWith('c-1', 5, 9, { signal: undefined });
    expect(cache.upsertMessages).toHaveBeenCalledTimes(1);
  });

  it('stores nothing when the walk was truncated or the fetch is stopped', async () => {
    const { port, cache } = setup({ ok: true, value: { messages: [message('m1')], coverage: 'truncated', oldestReachedMs: 1 } });
    expect(await port.fetchRange(SOURCE, 5, 9, 5000)).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(await port.fetchRange(SOURCE, 5, 9, null, AbortSignal.abort())).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(cache.upsertMessages).not.toHaveBeenCalled();
  });

  it('is session_expired without credentials', async () => {
    const { port, openClient } = setup();
    openClient.mockResolvedValueOnce(null);
    expect(await port.fetchRange(SOURCE, 5, 9, null)).toMatchObject({ ok: false, error: { code: 'session_expired' } });
  });
});

describe('LINE source port, read', () => {
  it('returns stored text messages without opening a client', () => {
    const { port, stored, cache, openClient } = setup();
    stored.push(message('m1'), message('m2', { contentType: 1 }), message('m3', { text: '' }), message('export-9'));
    expect(port.read(SOURCE, { sinceMs: 5, untilMs: 9 })).toEqual([
      { id: 'm1', createdAtMs: 1000, text: 'text m1', imported: false },
      { id: 'export-9', createdAtMs: 1000, text: 'text export-9', imported: true },
    ]);
    expect(cache.getMessages).toHaveBeenCalledWith('u-1', 'c-1', 5, 9);
    expect(openClient).not.toHaveBeenCalled();
  });
});

describe('LINE source port, flex messages', () => {
  const card = JSON.stringify({ type: 'bubble', body: { contents: [{ type: 'text', text: 'รายการ' }, { type: 'text', text: 'SHOP' }] } });
  const flex = message('f1', {
    contentType: 22, text: undefined, createdTime: '61000', contentMetadata: { ALT_TEXT: 'PAY 1', FLEX_JSON: card },
  });
  const read = { id: 'f1', createdAtMs: 61_000, text: '[PAY 1]\nรายการ SHOP', imported: false };

  it('gives them the form of an export and leaves out the imported copy', () => {
    const { port, stored } = setup();
    stored.push(message('export-1', { createdTime: '60000', text: '[PAY 1]' }), flex);
    expect(port.read(SOURCE, {})).toEqual([read]);
  });

  it('returns them from both fetches', async () => {
    const { port } = setup({ ok: true, value: { messages: [flex], coverage: 'complete', oldestReachedMs: 1 } });
    expect(await port.catchUp({ ...SOURCE, last_caught_up_at: null }, null)).toMatchObject({ messages: [read] });
    expect(await port.fetchRange(SOURCE, 5, 9, null)).toMatchObject({ messages: [read] });
  });
});

describe('LINE source port, stop', () => {
  it.each([null, 5000])('ends the fetch and stores nothing when stopped, with a deadline of %s', async (deadlineMs) => {
    const { port, cache, getMessagesBetween } = setup({
      ok: true, value: { messages: [message('m1')], coverage: 'complete', oldestReachedMs: 1 },
    });
    const stop = new AbortController();
    const running = port.catchUp({ ...SOURCE, last_caught_up_at: null }, deadlineMs, stop.signal);
    stop.abort();
    expect(await running).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(getMessagesBetween).toHaveBeenCalledTimes(1);
    expect(cache.upsertMessages).not.toHaveBeenCalled();
  });
});
