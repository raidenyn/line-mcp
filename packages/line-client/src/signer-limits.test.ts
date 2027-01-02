import Module, { createRequire } from 'module';
import * as path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// What the sandbox leaves without an answer, and what it was asked.
const sandbox = vi.hoisted(() => ({ silentOn: '', asked: [] as string[] }));

vi.mock('happy-dom', () => {
  type Listener = (event: { data: { data: { command: string } } }) => void;
  class FakeWindow {
    MessageEvent = class {};
    Event = class {};
    Response = class {};
    location = { origin: '' };
    parent = { postMessage: (_msg: unknown) => {} };
    private readonly post = (step: string, type: string) => {
      sandbox.asked.push(step);
      if (step !== sandbox.silentOn) this.parent.postMessage({ sandboxId: 'node-ltsm', type, data: 'signature' });
    };
    dispatchEvent: Listener = event => queueMicrotask(() => this.post(event.data.data.command, 'response'));
    document = {
      addEventListener() {},
      dispatchEvent: () => {
        if (sandbox.silentOn === 'throw') throw new Error('no start');
        this.post('loaded', 'loaded');
      },
    };
  }
  return { Window: FakeWindow };
});

// The fake window answers in place of the sandbox's script, so the script is not run.
const script = path.join(__dirname, '..', 'assets', 'ltsm', 'ltsmSandbox.js');
const { cache } = createRequire(__filename);
beforeAll(() => { cache[script] = Object.assign(new Module(script), { loaded: true }); });
afterAll(() => { delete cache[script]; });

const input = { accessToken: 'token', path: '/path', body: '[]' };
const key = { mid: 'u1', wrappedNonce: 'wn', kdfParameter1: 'k1', kdfParameter2: 'k2' };
const RESTART = 'LINE requests can no longer be signed; restart the server';
const originalFetch = globalThis.fetch;
const outcomeOf = (call: Promise<unknown>) => call.then(() => 'signed', (err: Error) => err.message);
let logged: string[] = [];

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  sandbox.asked = [];
  logged = [];
  vi.spyOn(process.stderr, 'write').mockImplementation(line => logged.push(String(line)) > 0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function expectBroken(silentOn: string, limitMs: number): Promise<void> {
  sandbox.silentOn = silentOn;
  const { getHmac, signForAccount } = await import('./signer');

  const first = outcomeOf(getHmac(input));
  const waiting = outcomeOf(signForAccount(key, input));
  while (!sandbox.asked.includes(silentOn)) await new Promise(resolve => setImmediate(resolve));
  await vi.advanceTimersByTimeAsync(limitMs - 1);
  const asked = [...sandbox.asked];
  await vi.advanceTimersByTimeAsync(1);

  expect(await first).toBe(RESTART);
  expect(await waiting).toBe(RESTART);
  expect(await outcomeOf(getHmac(input))).toBe(RESTART);
  expect(sandbox.asked).toEqual(asked);
  expect(globalThis.fetch).toBe(originalFetch);
  expect(logged).toEqual([`[LINE] ${RESTART}\n`]);
}

describe('a sandbox that does not answer', () => {
  it('fails this and every later command when a command gets no answer', () => expectBroken('get_hmac', 10_000));
  it('fails every command when the sandbox does not load', () => expectBroken('loaded', 30_000));
  it('fails every command when the sandbox does not answer its init', () => expectBroken('init', 30_000));

  it('fails every command when the start throws', async () => {
    sandbox.silentOn = 'throw';
    const { getHmac } = await import('./signer');
    expect([await outcomeOf(getHmac(input)), await outcomeOf(getHmac(input))]).toEqual([RESTART, RESTART]);
    expect(globalThis.fetch).toBe(originalFetch);
    expect(logged).toEqual([`[LINE] ${RESTART}\n`]);
  });
});
