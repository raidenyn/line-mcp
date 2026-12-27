import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { LineHttpError, LineNotAuthenticatedError, type Message, type MessageReader } from '@raidenyn/line-client';
import type { Principal, RequestContext } from '@raidenyn/mcp-runtime';
import { PresetStore } from '../preset-store';
import { RegexExecutor } from '../regex-executor';
import { TemplateStore } from '../template-store';
import type { BankToolDeps } from './deps';
import { RAW_TEXT_MAX } from './raw-text';
import { registerSampleMessages } from './sample-messages';

const CHAT = 'c-bank';
const START = Date.parse('2026-05-01T00:00:00Z');

interface Body {
  messages: Array<{ time: string; raw_text: string }>;
  next_cursor: string | null;
  preset_suggestions: Array<{ preset_name: string; matched_count: number; description: string }>;
  error?: { code: string; message: string; action?: string; details?: Record<string, unknown> };
}

let root: string;
let regex: RegexExecutor;
let client: Client;
let server: McpServer;
let stored: Message[];
let failure: unknown;
let reads: string[];
let readerFailure: unknown;

function message(id: string, ms: number, extra: Partial<Message> = {}): Message {
  return {
    id, from: 'x', to: CHAT, toType: 1, createdTime: String(ms), contentType: 0, hasContent: false, text: `text ${id}`, ...extra,
  } as Message;
}

/** `amount` messages, one a minute from the start of May. */
const history = (amount: number): Message[] =>
  Array.from({ length: amount }, (_, index) => message(`m${String(index).padStart(3, '0')}`, START + index * 60_000));

const reader: MessageReader = {
  getMessages: (_chat, count = 50) => {
    reads.push('newest');
    return failure === undefined ? Promise.resolve(stored.slice(-count)) : Promise.reject(failure);
  },
  getMessagesInRange: (_chat, sinceMs) => {
    reads.push('range');
    return failure === undefined
      ? Promise.resolve(stored.filter((entry) => Number(entry.createdTime) >= sinceMs))
      : Promise.reject(failure);
  },
};

async function sample(args: Record<string, unknown> = {}): Promise<Body> {
  const result = await client.callTool({ name: 'sample_messages', arguments: { chatMid: CHAT, ...args } }) as CallToolResult;
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.structuredContent) }]);
  const body = result.structuredContent as unknown as Body;
  expect(result.isError === true).toBe(body.error !== undefined);
  return body;
}

const texts = (body: Body): string[] => body.messages.map((entry) => entry.raw_text);

async function follow(args: Record<string, unknown>): Promise<string[][]> {
  const pages: string[][] = [];
  let cursor: string | null | undefined;
  while (cursor !== null) {
    const body = await sample({ ...args, cursor });
    pages.push(texts(body));
    cursor = body.next_cursor;
  }
  return pages;
}

function preset(pattern: string): void {
  writeFileSync(join(root, 'p.json'), JSON.stringify({
    description: 'a preset', currency_aliases: {}, templates: [{ name: 'p', pattern }],
  }));
}

// Starting its workers takes longer than most tests here, and it keeps nothing between them.
beforeAll(() => { regex = new RegexExecutor({ timeoutMs: 1000 }); });
afterAll(() => regex.close());

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'bank-sample-'));
  stored = [];
  failure = undefined;
  readerFailure = undefined;
  reads = [];
  server = new McpServer({ name: 'test', version: '0' });
  const deps = {
    createMessageReader: () => (readerFailure === undefined ? Promise.resolve(reader) : Promise.reject(readerFailure)),
    templates: new TemplateStore(join(root, 'templates')),
    presets: new PresetStore(root),
    regex,
  } as unknown as BankToolDeps<Principal>;
  registerSampleMessages(server, { principal: { subject: 'u-1', scopes: [] } } as unknown as RequestContext<Principal>, deps);
  client = new Client({ name: 'test', version: '0' });
  const [near, far] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(far), client.connect(near)]);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await client.close();
  rmSync(root, { recursive: true, force: true });
});

describe('sample_messages, answer', () => {
  it('gives each text message its time and text, oldest first', async () => {
    stored = [
      message('b', START + 1), message('a', START),
      message('image', START + 2, { contentType: 1, text: undefined }),
    ];
    expect(await sample()).toEqual({
      messages: [
        { time: '2026-05-01T00:00:00.000Z', raw_text: 'text a' },
        { time: '2026-05-01T00:00:00.001Z', raw_text: 'text b' },
      ],
      next_cursor: null,
      preset_suggestions: [],
    });
  });

  it('answers an empty chat with empty lists', async () => {
    expect(await sample()).toEqual({ messages: [], next_cursor: null, preset_suggestions: [] });
  });

  it('shortens a long text and matches presets on the full one', async () => {
    preset('END (?<original_amount>\\d+)$');
    stored = [message('long', START, { text: `${'x'.repeat(600)} END 5` })];
    const body = await sample();
    expect(body.messages[0].raw_text).toBe(`${'x'.repeat(RAW_TEXT_MAX - 1)}…`);
    expect(body.preset_suggestions).toEqual([{ preset_name: 'p', matched_count: 1, description: 'a preset' }]);
  });
});

describe('sample_messages, pages', () => {
  it('without since returns the newest messages and no cursor', async () => {
    stored = history(60);
    const body = await sample();
    expect(texts(body)).toEqual(history(60).slice(-20).map((entry) => entry.text));
    expect(body.next_cursor).toBeNull();
    expect(reads).toEqual(['newest']);
  });

  it('with since returns at most count messages and the rest by the cursor, each once', async () => {
    stored = history(120);
    const pages = await follow({ since: '2026-05-01', count: 50 });
    expect(pages.map((page) => page.length)).toEqual([50, 50, 20]);
    expect(pages.flat()).toEqual(stored.map((entry) => entry.text));
    expect(texts(await sample({ since: '2026-05-01' }))).toHaveLength(20);
  });

  it('ends with null when the last page is full', async () => {
    stored = history(40);
    expect((await follow({ since: '2026-05-01' })).map((page) => page.length)).toEqual([20, 20]);
  });

  it('pages through messages of one millisecond in any stored order', async () => {
    stored = ['d', 'b', 'e', 'a', 'c'].map((id) => message(id, START));
    const first = await sample({ since: '2026-05-01', count: 2 });
    stored.reverse();
    const second = await sample({ since: '2026-05-01', count: 3, cursor: first.next_cursor });
    expect([...texts(first), ...texts(second)]).toEqual(['a', 'b', 'c', 'd', 'e'].map((id) => `text ${id}`));
  });

  it('neither repeats nor skips when a message arrives between the pages', async () => {
    stored = history(3);
    const { next_cursor: cursor } = await sample({ since: '2026-05-01', count: 2 });
    stored.push(message('new', START + 3_600_000));
    expect(texts(await sample({ since: '2026-05-01', count: 2, cursor }))).toEqual(['text m002', 'text new']);
  });

  it('keeps until on every page', async () => {
    stored = history(30);
    const pages = await follow({ since: '2026-05-01', until: '2026-05-01T00:24:00Z', count: 20 });
    expect(pages.map((page) => page.length)).toEqual([20, 5]);
  });

  it('suggests presets for the messages of the page', async () => {
    preset('text m00(?<original_amount>\\d)');
    stored = history(10);
    const first = await sample({ since: '2026-05-01', count: 8 });
    expect(first.preset_suggestions).toMatchObject([{ preset_name: 'p', matched_count: 8 }]);
    const second = await sample({ since: '2026-05-01', count: 8, cursor: first.next_cursor });
    expect(second.preset_suggestions).toMatchObject([{ matched_count: 2 }]);
  });

  it('accepts a cursor for the same dates written differently and with another count', async () => {
    stored = history(3);
    const { next_cursor: cursor } = await sample({ since: '2026-05-01', count: 2 });
    expect(texts(await sample({ since: '2026-05-01T00:00:00Z', count: 50, cursor }))).toEqual(['text m002']);
  });

  it('refuses a cursor of another call', async () => {
    stored = history(3);
    const { next_cursor: cursor } = await sample({ since: '2026-05-01', count: 2 });
    reads = [];
    for (const args of [
      { since: '2026-05-02', cursor }, { since: '2026-05-01', until: '2026-06', cursor },
      { since: '2026-05-01', chatMid: 'c-other', cursor }, { cursor }, { since: '2026-05-01', cursor: 'x' },
    ]) {
      expect((await sample(args)).error).toMatchObject({ code: 'invalid_argument', details: { field: 'cursor' } });
    }
    expect(reads).toEqual([]);
  });
});

describe('sample_messages, errors', () => {
  it.each([
    ['since', { since: 'yesterday' }], ['since', { since: '2026-02-31' }], ['since', { since: '' }], ['since', { since: 5 }],
    ['until', { until: 'nope' }], ['until', { until: '2026-04-31T00:00:00Z' }], ['until', { until: null }],
    ['count', { count: 0 }], ['count', { count: 51 }], ['count', { count: '20' }],
    ['chatMid', { chatMid: undefined }], ['chatMid', { chatMid: '../x' }], ['limit', { limit: 5 }],
  ])('refuses a wrong %s before any read: %j', async (field, args) => {
    expect((await sample(args)).error).toMatchObject({ code: 'invalid_argument', details: { field } });
    expect(reads).toEqual([]);
  });

  it.each([
    ['a displaced session', new LineHttpError(401, '/api/talk')],
    ['missing credentials', new LineNotAuthenticatedError('No LINE credentials available for u-secret')],
  ])('answers line_session_expired for %s', async (_name, error) => {
    failure = error;
    for (const args of [{}, { since: '2026-05-01' }]) {
      expect(await sample(args)).toEqual({ error: {
        code: 'line_session_expired', message: 'LINE session expired; log in again',
        action: 'Sign in to LINE again, then repeat the call.',
      } });
    }
  });

  it('answers line_session_expired when the reader cannot be opened', async () => {
    readerFailure = new LineNotAuthenticatedError('No LINE credentials available for u-secret');
    const body = await sample();
    expect(body.error).toMatchObject({ code: 'line_session_expired' });
    expect(JSON.stringify(body)).not.toContain('u-secret');
  });

  it.each([
    ['an outage', new LineHttpError(503, '/api/talk'), 'LINE unavailable: HTTP 503', 'LineHttpError'],
    ['any other failure', new SyntaxError('secret text of a message'), 'LINE unavailable: unexpected error', 'SyntaxError'],
  ])('answers a typed error without the text of the failure for %s', async (_name, error, text, kind) => {
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    failure = error;
    expect((await sample()).error).toEqual({
      code: 'internal_error', message: `The messages could not be read. ${text}`,
      action: 'Try again later.', details: { reason: 'line_unavailable' },
    });
    expect(stderr.mock.calls.map(([line]) => line)).toEqual([`sample_messages could not read: ${kind}\n`]);
  });
});

it('advertises the arguments and their types', async () => {
  const [tool] = (await client.listTools()).tools;
  expect(tool.inputSchema.properties).toMatchObject({
    chatMid: { type: 'string' }, count: { type: 'integer' }, since: { type: 'string' }, until: { type: 'string' },
    cursor: { type: 'string' },
  });
});
