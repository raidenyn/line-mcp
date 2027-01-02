Planning: detailed

# One Session and One Queue per LINE Account Implementation Plan

> **For agentic workers:** use superpowers:executing-plans. Track progress in `tasks.md`; Task N here is the task with that number there.

**Goal:** Every LINE account of a server has one current login and one queue of requests, so a late renewal cannot undo a new login and nothing waits without end.

**Architecture:** `turn.ts` knows order, time limits and callers that leave. `AccountSession` puts the login, the renewal and the installation of a login on top of it. `LineAuthProvider` keeps one session per account; every client and the login page work through it.

**Tech Stack:** TypeScript (CommonJS), Node 24 (`addAbortListener` of `node:events`), Vitest with fake timers, Biome through `scripts/complexity.mjs`.

**Spec:** issue #308, `design.md` and `specs/` in this folder.

## Global Constraints

- Time limits, in one place: 10 s for a sandbox command, 30 s for the sandbox's start, 60 s for a request with its signing, 60 s for an image download with its body, 180 s for a long poll of a login.
- "No change of what the tools of `line-mcp` and `bank-mcp` answer, apart from the new texts for a time limit and a broken sandbox." "No new dependencies without asking."
- `createLineClient` and `LineClient` keep their signatures; what joins a client to a session is an addition.
- Sessions are owned by the objects of one server, never by a module-level map.
- "Code inside a turn never waits for another turn of the same queue."
- No test waits for real time; a unit test takes at most 500 ms. Fake only `setTimeout` and `clearTimeout`, so `setImmediate` still lets ready work finish.
- Never edit `packages/line-client/assets/ltsm/*`. Add no entry to `biome.json`, raise no limit, suppress no Biome rule; a function scores at most 15, tests included.
- Every other test case stays as it is. The replaced ones and their successors are the table in `design.md`; change nothing outside it.
- Red first: run the single new test file and see it fail before the code. Then `./verify` once when the task is green, and a commit with the attribution line of the session.
- The code below ran in the prototype with all tests green. Use it as it is unless the code on the branch has moved.

## Dependencies between tasks

Strictly in order; build, lint and tests pass after each.

- After 1.1 only the sandbox has changed.
- After 1.2 `line-client` is final. `line-mcp` and `server` are unchanged and still compile: each of their clients has a session of its own, so for this state two parallel tool calls of one account renew each for itself, and a login can still be undone. Nothing is released between the tasks.
- After 1.3 the behaviour is complete. After 1.4 it is proved against the mock. After 2.2 the documents are.

## Review Focus

- A caller gives up while its renewal runs: the renewal is saved once, the next turn waits for it, and the old request is not repeated. Pinned by "finishes and saves a renewal whose caller gave up, before the next turn" (1.2).
- A login replaces the login of a client while that client's request waits for a demanded renewal: the request ends with LINE's demand, not with a repeat under the new login. Pinned by the existing cases "reports the original error, unrepeated, when a login starts and …" (1.2).
- A stored login is still being loaded when a new one is installed: the older one from disk must not win. Pinned by "prefers a login that the session got during a pending disk load" (1.3).
- The sandbox script throws at its start instead of going silent: the same failure for good, with `fetch` put back. Pinned by "fails every command when the start throws" (1.1).
- A later renewal after a completed login of a direct client: `getCompletedAuth()` shows the new tokens. Pinned by "shows the tokens of a later renewal in the completed login" (1.2).

---

### Task 1.1: The sandbox never blocks

**Files:**
- Create: `packages/line-client/src/limits.ts`, `packages/line-client/src/signer-limits.test.ts`
- Modify: `packages/line-client/src/signer.ts`, `packages/line-client/src/errors.ts`, `packages/line-client/src/errors.test.ts`, `biome.json`

**Interfaces — produces:**
- `errors.ts`: `LineTimeoutError(limitMs: number)`, `SandboxBrokenError(options?: { cause?: unknown })`.
- `limits.ts`: the constants below.
- `signer.ts`: `signForAccount`, `getHmac`, `initStorageKey`, `ensureStorageKey` with their signatures of today.

- [ ] **Step 1:** Write `limits.ts`.

```ts
// How long LINE and the signing sandbox may take, in milliseconds.

/** One command of the sandbox. */
export const SANDBOX_COMMAND_LIMIT_MS = 10_000;
/** The two waits of the sandbox's start together. */
export const SANDBOX_START_LIMIT_MS = 30_000;
/** One turn: a request with its signing, and with the renewal and the repeat that it needs. */
export const REQUEST_LIMIT_MS = 60_000;
/** One image download with its body. */
export const IMAGE_LIMIT_MS = 60_000;
/** One of the two long polls of a login. LINE's own window is 150 seconds. */
export const LONG_POLL_LIMIT_MS = 180_000;
```

- [ ] **Step 2:** Write the failing tests. In `errors.test.ts` add two rows to the table of `classifyLineReadError`: `new LineTimeoutError(60_000)` gives `unavailable` with `LINE unavailable: no answer in time`; `new SandboxBrokenError()` gives `unavailable` with `LINE unavailable: requests can no longer be signed; restart the server`. Write `signer-limits.test.ts`:

```ts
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

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  sandbox.asked = [];
});
afterEach(() => vi.useRealTimers());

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
  });
});
```

- [ ] **Step 3:** Run `pnpm exec vitest run packages/line-client/src/signer-limits.test.ts --testTimeout=3000`. Expected: the cases time out, or fail because the classes are missing.
- [ ] **Step 4:** Add to `errors.ts`, and in `classifyLineReadError` the two branches with the texts of step 2, before the one for `TypeError`:

```ts
/** LINE, or the signing of the request, did not answer in time. */
export class LineTimeoutError extends Error {
  constructor(readonly limitMs: number) {
    super(`LINE did not answer within ${limitMs / 1000} seconds`);
    this.name = 'LineTimeoutError';
  }
}

/** The signing sandbox left a command without an answer, or did not start. No request can be signed any more. */
export class SandboxBrokenError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('LINE requests can no longer be signed; restart the server', options);
    this.name = 'SandboxBrokenError';
  }
}
```

- [ ] **Step 5:** Change `signer.ts`. Today's `sendCommandNow` becomes `post`, unchanged. Today's `initialize` is divided, its comments and statements kept: `prepareWindow(win)` sets `origin` and `parent`, `serveWasm(win)` returns the `fetch` for `ltsm.wasm`, `installWindowGlobals(win, nodeGlobal)` copies the list `WINDOW_GLOBALS`, `loadAndInit(win)` does `require(SANDBOX_PATH)`, waits for `loaded` and sends `init` with `post`. New:

```ts
// Once the sandbox has left a command without an answer, or has not started, it is never asked again: a late answer
// could be taken for the answer of another command.
let broken: SandboxBrokenError | null = null;

function markBroken(cause: unknown): SandboxBrokenError {
  broken ??= new SandboxBrokenError({ cause });
  return broken;
}

async function answerWithin<T>(limitMs: number, what: string, answer: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(markBroken(new Error(`No answer to ${what}`))), limitMs);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}
```

```ts
function sendCommandNow(win: SandboxWindow, command: string, payload?: unknown): Promise<unknown> {
  return answerWithin(SANDBOX_COMMAND_LIMIT_MS, command, post(win, command, payload));
}
```

```ts
function enqueue<T>(fn: (win: SandboxWindow) => Promise<T>): Promise<T> {
  const next = commandQueue.then(async () => {
    if (broken) throw broken;
    return fn(await initialize());
  });
  // Errors must not break the queue chain for the next caller.
  commandQueue = next.then(() => undefined, () => undefined);
  return next;
}

let initPromise: Promise<SandboxWindow> | null = null;
// The key material the sandbox holds, as one string; null while that is not known.
let loadedKey: string | null = null;

function initialize(): Promise<SandboxWindow> {
  initPromise ??= startSandbox().catch((err: unknown) => {
    throw markBroken(err);
  });
  return initPromise;
}

async function startSandbox(): Promise<SandboxWindow> {
  // Lazy-load happy-dom (7s parse time) — deferred until first LINE API call
  const { Window } = await import('happy-dom');
  const win = new Window({
    url: `${ORIGIN}/ltsm.html?sandboxId=${SANDBOX_ID}`,
  }) as SandboxWindow;
  prepareWindow(win);
  const wasmFetch = serveWasm(win);
  (win as unknown as Record<string, unknown>)['fetch'] = wasmFetch;
  const nodeGlobal = global as unknown as Record<string, unknown>;
  installWindowGlobals(win, nodeGlobal);
  // Temporarily override global fetch so the sandbox script uses wasmFetch during init
  // (the sandbox calls fetch("ltsm.wasm") as a global, not via window.fetch)
  const originalFetch = nodeGlobal['fetch'];
  nodeGlobal['fetch'] = wasmFetch;
  try {
    await answerWithin(SANDBOX_START_LIMIT_MS, 'the start of the sandbox', loadAndInit(win));
  } finally {
    nodeGlobal['fetch'] = originalFetch;
  }
  return win;
}
```

```ts
// Loads the account's key, unless the sandbox holds it already. All of the key material counts: a new login of the
// same account brings a new key.
async function loadKey(win: SandboxWindow, key: StorageKeyMaterial): Promise<void> {
  const wanted = JSON.stringify([key.mid, key.wrappedNonce, key.kdfParameter1, key.kdfParameter2]);
  if (loadedKey === wanted) return;
  loadedKey = null;
  await sendCommandNow(win, 'storage_key_init', keyPayload(key));
  loadedKey = wanted;
}
```

  `signForAccount` calls `loadKey` and then `get_hmac` in one queue slot; `ensureStorageKey` calls `loadKey`; `initStorageKey` sets `loadedKey = null` inside its slot and then calls `loadKey`, so it always loads. `currentStorageKeyMid` is gone.
- [ ] **Step 6:** Run `pnpm exec vitest run packages/line-client/src/signer.test.ts packages/line-client/src/signer-limits.test.ts packages/line-client/src/errors.test.ts`. Expected: all pass, the cases of `signer.test.ts` unchanged.
- [ ] **Step 7:** Remove the line of `signer.ts` from `biome.json`. Run `./verify`.
- [ ] **Step 8:** Commit `feat(line-client): stop waiting for a signing sandbox that does not answer`.

### Task 1.2: The turn, the queue and the account session

**Files:**
- Create: `packages/line-client/src/turn.ts`, `packages/line-client/src/account-session.ts`, `packages/line-client/src/account-session.test.ts`
- Modify: `packages/line-client/src/{session,transport,login,contacts,history,media,client,index}.ts`
- Test: `packages/line-client/src/{session,history,login,media,transport,signer}.test.ts`, `tests/support/line-client-fixtures.ts`

**Interfaces:**
- Consumes: the errors and limits of 1.1.
- Produces, exported from `index.ts`: `AccountSession` with the members of `design.md`; the type `LineAccountLink { session?: AccountSession; sessionFor?: (mid: string) => AccountSession }`; `LineClientOptions.session?: AccountSession`; a fifth constructor parameter `link?: LineAccountLink` of `LineClient`.

- [ ] **Step 1:** Write `account-session.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./signer', () => ({
  getHmac: vi.fn().mockResolvedValue('fake-hmac'),
  initStorageKey: vi.fn().mockResolvedValue(undefined),
  ensureStorageKey: vi.fn().mockResolvedValue(undefined),
  signForAccount: vi.fn().mockResolvedValue('fake-hmac'),
}));

import { AccountSession } from './account-session';
import { LineClient } from './client';
import { LineNotAuthenticatedError, LineTimeoutError } from './errors';
import { signForAccount } from './signer';
import { LineTransport } from './transport';
import type { AuthData } from './types';
import { apiOk, baseAuth, httpErr, soonAuth } from '../../../tests/support/line-client-fixtures';

const READ = '/api/talk/thrift/Talk/TalkService/getRecentMessagesV2';
const old: AuthData = { ...baseAuth, accessToken: 'old', refreshToken: 'old-refresh' };
const fresh: AuthData = { ...baseAuth, accessToken: 'login', refreshToken: 'login-refresh', wrappedNonce: 'wn-2' };
const renewedTokens = { accessToken: 'renewed', refreshToken: 'renewed-refresh' };
const demand = () => httpErr(400, JSON.stringify({ code: 10051, message: 'RESPONSE_ERROR', data: { code: 119 } }));

/** A promise that the test settles. */
function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** LINE, as a list of answers in the order of the requests. Each request is recorded as "<last part of the path> <token>". */
function line(...answers: Array<() => Response | Promise<Response>>) {
  const sent: string[] = [];
  const fetchFn = vi.fn((url: string, init?: RequestInit) => {
    const token = (init?.headers as Record<string, string>)['x-line-access'];
    sent.push(`${url.split('/').pop()} ${token}`);
    return Promise.resolve((answers.shift() ?? (() => apiOk([])))());
  });
  return { sent, fetchFn, transport: new LineTransport(fetchFn as typeof fetch, 'http://line') };
}

/** Lets everything that is ready to run finish. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve));
}

const outcomeOf = (call: Promise<unknown>) => call.then(() => 'answered', (err: unknown) => err);
const noSave = () => Promise.resolve();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.mocked(signForAccount).mockReset().mockResolvedValue('fake-hmac');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AccountSession — order', () => {
  it('login during a renewal', async () => {
    const answer = held<Response>();
    const { transport, sent } = line(demand, () => answer.promise);
    const disk: string[] = [];
    const session = new AccountSession(old, login => { disk.push(login.accessToken); });

    const read = session.request(transport, READ, []);
    await settled();
    expect(sent).toEqual(['getRecentMessagesV2 old', 'tokenRefresh old']);
    const installed = session.install(fresh, () => { disk.push(fresh.accessToken); return Promise.resolve(); });
    answer.resolve(apiOk(renewedTokens));
    await Promise.all([read, installed]);

    expect(disk).toEqual(['renewed', 'login']);
    expect(session.current).toEqual(fresh);
  });

  it('login while requests wait', async () => {
    const answer = held<Response>();
    const { transport, sent } = line(() => answer.promise);
    const session = new AccountSession(old);

    const calls = [
      session.request(transport, READ, []),
      session.request(transport, READ, []),
      session.install(fresh, noSave),
      session.request(transport, READ, []),
      session.request(transport, READ, []),
    ];
    answer.resolve(apiOk([]));
    await Promise.all(calls);

    expect(sent.map(request => request.split(' ')[1])).toEqual(['old', 'old', 'login', 'login']);
  });

  it('renewal demand with others waiting', async () => {
    const { transport, sent } = line(demand, () => apiOk(renewedTokens));
    const save = vi.fn();
    const session = new AccountSession(old, save);

    await Promise.all([1, 2, 3].map(() => session.request(transport, READ, [])));

    expect(sent).toEqual([
      'getRecentMessagesV2 old', 'tokenRefresh old', 'getRecentMessagesV2 renewed',
      'getRecentMessagesV2 renewed', 'getRecentMessagesV2 renewed',
    ]);
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...old, ...renewedTokens });
  });

  it('sends another request between two pages of a walk', async () => {
    const page = (from: number) => () => apiOk([from, from + 1].map(time => ({
      id: `m${time}`, from: 'u1', to: 'g1', createdTime: String(time), text: 'x', contentType: 'NONE',
    })));
    const first = held<Response>();
    const { transport, sent, fetchFn } = line(() => first.promise);
    const session = new AccountSession(old);
    const walker = new LineClient(null, fetchFn as typeof fetch, undefined, 'http://line', { session });
    (walker as unknown as { history: { rangePageSize: number } }).history.rangePageSize = 2;

    const walk = walker.getMessagesBetween('g1', 0, 5000);
    await settled();
    const other = session.request(transport, '/api/talk/thrift/Talk/TalkService/getProfile', []);
    first.resolve(page(3000)());
    await Promise.all([walk, other]);

    expect(sent.slice(0, 3).map(request => request.split(' ')[0]))
      .toEqual(['getRecentMessagesV2', 'getProfile', 'getPreviousMessagesV2WithRequest']);
  });

  it('two accounts do not wait for each other', async () => {
    const hanging = line(() => new Promise<Response>(() => {}));
    const working = line();
    void new AccountSession(old).request(hanging.transport, READ, []).catch(() => {});
    await settled();

    await expect(new AccountSession({ ...old, mid: 'u456' }).request(working.transport, READ, [])).resolves.toEqual([]);
  });

  it('two clients of one session send one renewal', async () => {
    const { fetchFn, sent } = line(demand, () => apiOk(renewedTokens));
    const session = new AccountSession(old);
    const [one, two] = [1, 2].map(() => new LineClient(null, fetchFn as typeof fetch, undefined, 'http://line', { session }));

    await Promise.all([one.getMessages('g1'), two.getMessages('g1')]);

    expect(sent.filter(request => request.startsWith('tokenRefresh'))).toEqual(['tokenRefresh old']);
  });
});

describe('AccountSession — callers that give up', () => {
  it('sends nothing for a caller that gave up while it waited', async () => {
    const answer = held<Response>();
    const { transport, sent } = line(() => answer.promise);
    const session = new AccountSession(old);
    const controller = new AbortController();

    const first = session.request(transport, READ, []);
    const waiting = session.request(transport, READ, [], { signal: controller.signal });
    const last = session.request(transport, '/api/talk/thrift/Talk/TalkService/getProfile', []);
    controller.abort(new Error('gave up'));
    await expect(waiting).rejects.toThrow('gave up');
    answer.resolve(apiOk([]));
    await Promise.all([first, last]);

    expect(sent).toEqual(['getRecentMessagesV2 old', 'getProfile old']);
  });

  it('finishes and saves a renewal whose caller gave up, before the next turn', async () => {
    const answer = held<Response>();
    const { transport, sent } = line(demand, () => answer.promise);
    const save = vi.fn();
    const session = new AccountSession(old, save);
    const controller = new AbortController();

    const read = session.request(transport, READ, [], { signal: controller.signal });
    await settled();
    controller.abort(new Error('gave up'));
    await expect(read).rejects.toThrow('gave up');
    const next = session.request(transport, READ, []);
    await settled();
    expect(sent).toHaveLength(2);
    answer.resolve(apiOk(renewedTokens));
    await next;

    expect(save).toHaveBeenCalledOnce();
    expect(sent).toEqual(['getRecentMessagesV2 old', 'tokenRefresh old', 'getRecentMessagesV2 renewed']);
  });
});

describe('AccountSession — time limit', () => {
  it('a request that hangs', async () => {
    const { transport, sent } = line(() => new Promise<Response>(() => {}));
    const session = new AccountSession(old);

    const hanging = outcomeOf(session.request(transport, READ, []));
    const next = session.request(transport, READ, []);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(await hanging).toEqual(new LineTimeoutError(60_000));
    await expect(next).resolves.toEqual([]);
  });

  it('submits nothing when the signature comes after the limit and a newer login', async () => {
    const signature = held<string>();
    vi.mocked(signForAccount).mockReturnValueOnce(signature.promise);
    const { transport, sent } = line();
    const session = new AccountSession(old);

    const late = outcomeOf(session.request(transport, READ, []));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await late).toBeInstanceOf(LineTimeoutError);
    await session.install(fresh, noSave);
    signature.resolve('late');
    await settled();

    expect(sent).toEqual([]);
    expect(session.current).toEqual(fresh);
  });

  it('changes, saves and repeats nothing when a renewal comes after the limit and a newer login', async () => {
    const answer = held<Response>();
    const { transport, sent } = line(demand, () => answer.promise);
    const save = vi.fn();
    const session = new AccountSession(old, save);

    const late = outcomeOf(session.request(transport, READ, []));
    await settled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await late).toBeInstanceOf(LineTimeoutError);
    await session.install(fresh, noSave);
    answer.resolve(apiOk(renewedTokens));
    await settled();

    expect(save).not.toHaveBeenCalled();
    expect(sent).toHaveLength(2);
    expect(session.current).toEqual(fresh);
  });

  it('limit reached while the login is written', async () => {
    const write = held<void>();
    const { transport, sent } = line();
    const session = new AccountSession(old);

    const installed = session.install(fresh, () => write.promise);
    const next = session.request(transport, READ, []);
    await vi.advanceTimersByTimeAsync(60_000);
    await settled();
    expect(sent).toEqual([]);
    expect(session.current).toEqual(old);
    write.resolve();
    await installed;
    await next;

    expect(session.current).toEqual(fresh);
    expect(sent).toEqual(['getRecentMessagesV2 login']);
  });
});

describe('AccountSession — one renewal', () => {
  it('renews for the next request when one must not be repeated', async () => {
    const { transport, sent } = line(demand, () => apiOk(renewedTokens));
    const session = new AccountSession(old);

    await expect(session.request(transport, READ, [], { once: true })).rejects.toThrow('HTTP 400');
    await session.request(transport, READ, []);

    expect(sent).toEqual(['getRecentMessagesV2 old', 'tokenRefresh old', 'getRecentMessagesV2 renewed']);
  });

  it('reports the demand of a request that must not be repeated, also when its renewal hangs', async () => {
    const { transport, sent } = line(demand, () => new Promise<Response>(() => {}));
    const session = new AccountSession(old);

    const call = outcomeOf(session.request(transport, READ, [], { once: true }));
    await settled();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await call).toMatchObject({ status: 400, lineNestedCode: 119 });
    expect(sent).toHaveLength(2);
  });

  it('sends nothing when the login is dropped during an early renewal', async () => {
    const answer = held<Response>();
    const { transport, sent } = line(() => answer.promise);
    const session = new AccountSession(soonAuth('dropped'));

    const call = outcomeOf(session.request(transport, READ, [], { operation: { mayRenew: true, refreshFailedStatus: null } }));
    await settled();
    session.drop();
    answer.resolve(apiOk(renewedTokens));

    expect(await call).toEqual(new LineNotAuthenticatedError('Not authenticated'));
    expect(sent).toHaveLength(1);
  });

  it('keeps the old login when a new one cannot be saved', async () => {
    const session = new AccountSession(old);
    await expect(session.install(fresh, () => Promise.reject(new Error('disk full')))).rejects.toThrow('disk full');
    expect(session.current).toEqual(old);
  });

  it('sends the requests of a login that is not installed with its own tokens and never renews them', async () => {
    const { transport, sent } = line(demand);
    const session = new AccountSession(old);

    await expect(session.requestWith(fresh, transport, READ, [])).rejects.toThrow('HTTP 400');

    expect(sent).toEqual(['getRecentMessagesV2 login']);
    expect(session.current).toEqual(old);
  });
});
```

- [ ] **Step 2:** Run it. Expected: FAIL, `./account-session` does not exist.
- [ ] **Step 3:** Write `turn.ts`:

```ts
import { addAbortListener } from 'node:events';
import { LineTimeoutError } from './errors';

export interface TurnOptions {
  limitMs: number;
  /** The caller gives up when it aborts. */
  signal?: AbortSignal;
}

/**
 * The right to work for one caller until the work is done, the time limit passes or the caller gives up. Work that
 * goes on after that does nothing: every step that sends, changes the session or writes calls check() first.
 */
export class Turn {
  /** When set, the caller gets this failure, and not the one of the time limit, if the limit ends the turn. */
  failure: { reason: unknown } | null = null;
  private readonly controller = new AbortController();
  private over: { reason: unknown } | null = null;
  // Why the turn must end, while a renewal or a write still holds it.
  private late: { reason: unknown } | null = null;
  private left: { reason: unknown } | null = null;
  private renewing = false;
  private writing = false;

  /** Aborted when the turn is over. */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Throws when the turn is over. */
  check(): void {
    if (this.over) throw this.over.reason;
  }

  /** Runs a renewal. It is finished for the others also when the caller gives up; the time limit still ends it. */
  async renewal<T>(work: () => Promise<T>): Promise<T> {
    this.check();
    this.renewing = true;
    try {
      return await work();
    } finally {
      this.renewing = false;
      this.endIfDue();
    }
  }

  /** Runs a change of the login with its write to disk. Once begun it is finished, whatever happens. */
  async write<T>(work: () => Promise<T>): Promise<T> {
    this.check();
    this.writing = true;
    try {
      return await work();
    } finally {
      this.writing = false;
      this.endIfDue();
    }
  }

  /** The time limit has passed. Returns whether the turn is over now. */
  expire(reason: unknown): boolean {
    this.late ??= { reason };
    return this.endIfDue();
  }

  /** The caller gave up. Returns whether the turn is over now. */
  leave(reason: unknown): boolean {
    this.left ??= { reason };
    return this.endIfDue();
  }

  /** The work is done. Nothing it left behind may act any more. */
  close(): void {
    this.end({ reason: new Error('The turn is over') });
  }

  private endIfDue(): boolean {
    if (!this.writing) {
      if (this.late) this.end(this.late);
      else if (this.left && !this.renewing) this.end(this.left);
    }
    return this.over !== null;
  }

  private end(why: { reason: unknown }): void {
    if (this.over) return;
    this.over = why;
    this.controller.abort(why.reason);
  }
}

/**
 * Runs `work` as a turn. `answer` is for the caller and settles at once when the caller gives up. `ended` resolves when
 * the turn is over, which is later when a renewal or a write must be finished first.
 */
export function startTurn<T>(
  work: (turn: Turn) => Promise<T>,
  { limitMs, signal }: TurnOptions,
): { answer: Promise<T>; ended: Promise<void> } {
  const turn = new Turn();
  let end!: () => void;
  const ended = new Promise<void>(resolve => { end = resolve; });
  const answer = new Promise<T>((resolve, reject) => {
    const release = (): void => {
      clearTimeout(timer);
      listener?.[Symbol.dispose]();
      end();
    };
    const timer = setTimeout(() => {
      const late = new LineTimeoutError(limitMs);
      if (!turn.expire(late)) return;
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the reason that the work recorded
      reject(turn.failure ? turn.failure.reason : late);
      release();
    }, limitMs);
    const listener = signal && addAbortListener(signal, () => {
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the caller's own reason
      reject(signal.reason);
      if (turn.leave(signal.reason)) release();
    });
    work(turn).then(resolve, reject).finally(() => {
      turn.close();
      release();
    });
  });
  return { answer, ended };
}

/** Runs turns one after the other, in the order they came. */
export class TurnQueue {
  private readonly waiting: Array<() => Promise<void>> = [];
  private busy = false;

  /** Waits for its place, then runs `work` as a turn. The time limit starts with the turn. */
  run<T>(work: (turn: Turn) => Promise<T>, options: TurnOptions): Promise<T> {
    const { signal } = options;
    return new Promise<T>((resolve, reject) => {
      signal?.throwIfAborted();
      const start = (): Promise<void> => {
        listener?.[Symbol.dispose]();
        const { answer, ended } = startTurn(work, options);
        answer.then(resolve, reject);
        return ended;
      };
      const listener = signal && addAbortListener(signal, () => {
        this.waiting.splice(this.waiting.indexOf(start), 1);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the caller's own reason
        reject(signal.reason);
      });
      this.waiting.push(start);
      if (!this.busy) void this.runWaiting();
    });
  }

  private async runWaiting(): Promise<void> {
    this.busy = true;
    for (let start = this.waiting.shift(); start; start = this.waiting.shift()) await start();
    this.busy = false;
  }
}
```

- [ ] **Step 4:** Change `transport.ts`. `ReadRequest` and the option `unauthenticated` go; a call without a login passes `null`. Signature: `send<T>(turn: Turn, auth: Readonly<AuthData> | null, path: string, args: unknown, opts: RequestOptions = {}): Promise<T>`. `turn.check()` is its first statement and stands again directly before `fetch`, where `opts.read?.signal?.throwIfAborted()` stands today. `fetch` gets `signal: turn.signal`. `RequestOptions` keeps `longPoll`, `sessionId` and `signal` and gets `operation?: Operation` and `once?: boolean`:

```ts
/** What the requests of one call of a client share, such as a walk through the history. */
export interface Operation {
  /** The caller gives up when it aborts. */
  signal?: AbortSignal;
  /** The next request may renew a token that is close to expiry. Only the first one does. */
  mayRenew: boolean;
  /** The status of that renewal when LINE refused it. Each call reports its own. */
  refreshFailedStatus: number | null;
}
```

- [ ] **Step 5:** Write `account-session.ts`. `jwtTimes`, `refreshLead`, `isCloseToExpiry` and the log texts come unchanged from `session.ts`:

```ts
import {
  LineHttpError,
  LineNotAuthenticatedError,
  SESSION_EXPIRED_MESSAGE,
  isRefreshDemand,
  isTransientStatus,
  refreshFailureStatus,
} from './errors';
import { REQUEST_LIMIT_MS } from './limits';
import type { LineTransport, RequestOptions } from './transport';
import { TurnQueue, type Turn } from './turn';
import type { AuthData } from './types';

const TOKEN_REFRESH_PATH = '/api/auth/tokenRefresh';
const TALK_SERVICE_PREFIX = '/api/talk/thrift/Talk/';
const MAX_REFRESH_LEAD_SECONDS = 86400;

// What a renewal brought: new tokens, or the HTTP status that stands for its failure.
type IssuedTokens = { accessToken: string; refreshToken?: string };
type RenewalAnswer = IssuedTokens | { failedStatus: number };

/** One request, and the client that sends it. */
interface AccountRequest {
  transport: LineTransport;
  path: string;
  args: unknown;
  opts: RequestOptions;
}

// The issue and expiry times of a JWT in epoch seconds, each 0 when it cannot be read.
function jwtTimes(token: string): { iat: number; exp: number } {
  try {
    const payload = Buffer.from(token.split('.')[1], 'base64').toString('utf8');
    const { iat, exp } = JSON.parse(payload) as { iat?: unknown; exp?: unknown };
    return { iat: typeof iat === 'number' ? iat : 0, exp: typeof exp === 'number' ? exp : 0 };
  } catch {
    return { iat: 0, exp: 0 };
  }
}

// Seconds before expiry at which a token is refreshed: half its lifetime, at
// most 24 h. A fixed 24 h would refresh a token that lives 24 h or less on every
// request; less than half could let one expire between two daily syncs.
function refreshLead(iat: number, exp: number): number {
  return iat > 0 && exp > iat ? Math.min(MAX_REFRESH_LEAD_SECONDS, (exp - iat) / 2) : MAX_REFRESH_LEAD_SECONDS;
}

function isCloseToExpiry(accessToken: string): boolean {
  const { iat, exp } = jwtTimes(accessToken);
  return exp > 0 && exp - Date.now() / 1000 < refreshLead(iat, exp);
}

const isToken = (value: unknown): value is string => typeof value === 'string' && value !== '';

function refreshFailed(failedStatus: number): { failedStatus: number } {
  process.stderr.write(`[LINE] Token refresh failed: status ${failedStatus}\n`);
  return { failedStatus };
}

// One token refresh. LINE requires the current access token and a signature
// on it, also when that token has expired.
async function askForTokens(turn: Turn, transport: LineTransport, login: AuthData): Promise<RenewalAnswer> {
  let data: { accessToken?: unknown; refreshToken?: unknown } | null;
  try {
    data = await transport.send(turn, login, TOKEN_REFRESH_PATH, { refreshToken: login.refreshToken });
  } catch (err) {
    const failedStatus = refreshFailureStatus(err);
    if (failedStatus !== null) return refreshFailed(failedStatus);
    process.stderr.write('[LINE] Token refresh failed: no answer\n');
    throw err;
  }
  const accessToken = data?.accessToken;
  const refreshToken = data?.refreshToken ?? undefined;
  if (!isToken(accessToken) || (refreshToken !== undefined && !isToken(refreshToken))) return refreshFailed(502);
  return { accessToken, refreshToken };
}

function throwIfNotRenewed(failedStatus: number | null, demand: unknown): void {
  if (failedStatus === null) return;
  if (isTransientStatus(failedStatus)) throw new LineHttpError(failedStatus, TOKEN_REFRESH_PATH);
  throw new LineNotAuthenticatedError(SESSION_EXPIRED_MESSAGE, { cause: demand });
}

/**
 * The one session of a LINE account: its only current login, and the queue of its requests. A turn of the queue is one
 * request with its signing, and with the renewal that it needs. Code inside a turn must not wait for another turn.
 */
export class AccountSession {
  private readonly queue = new TurnQueue();
  private login: AuthData | null;
  private dropped = false;

  /** `saveRenewed` stores a renewed login. When it fails, the session goes on with the new tokens. */
  constructor(
    login: Readonly<AuthData> | null = null,
    private readonly saveRenewed?: (login: Readonly<AuthData>) => void | Promise<void>,
  ) {
    // A copy: a renewal must not change the caller's object.
    this.login = login ? { ...login } : null;
  }

  /** The login in use. A renewal or a new login replaces it. */
  get current(): Readonly<AuthData> | null {
    return this.login;
  }

  /** Takes a stored login, unless the session has one already. */
  adopt(stored: Readonly<AuthData>): void {
    this.login ??= { ...stored };
  }

  /** Forgets the login without a turn. A request that waits for a renewal is not repeated. */
  drop(): void {
    this.login = null;
    this.dropped = true;
  }

  /** Waits for its turn, then sends the request with the login in use at that moment, and renews that login when needed. */
  request<T>(transport: LineTransport, path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    return this.queue.run(async turn => {
      await this.renewIfDue(turn, this.loginInUse(), transport, opts);
      // Read again: the renewal replaced it, or a new login of the client dropped it.
      const login = this.loginInUse();
      try {
        return await transport.send<T>(turn, login, path, args, opts);
      } catch (err) {
        if (login.wrappedNonce === '' || !path.startsWith(TALK_SERVICE_PREFIX) || !isRefreshDemand(err)) throw err;
        return await this.answerDemand<T>(turn, login, err, { transport, path, args, opts });
      }
    }, { limitMs: REQUEST_LIMIT_MS, signal: opts.signal ?? opts.operation?.signal });
  }

  /** The same with the login given here, which is not installed yet: it is never renewed, and no other request sees it. */
  requestWith<T>(login: AuthData, transport: LineTransport, path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    return this.queue.run(
      turn => transport.send<T>(turn, login, path, args, opts),
      { limitMs: REQUEST_LIMIT_MS, signal: opts.signal ?? opts.operation?.signal },
    );
  }

  /** Waits for its turn, saves a new login and then puts it in use. When saving fails, the old one stays. */
  install(login: Readonly<AuthData>, save: () => Promise<void>): Promise<void> {
    return this.queue.run(turn => turn.write(async () => {
      await save();
      this.login = { ...login };
    }), { limitMs: REQUEST_LIMIT_MS });
  }

  private loginInUse(): AuthData {
    if (!this.login) throw new LineNotAuthenticatedError('Not authenticated');
    return this.login;
  }

  // The first turn of an operation renews a token that is close to expiry. Best-effort: a refusal is
  // noted in the operation, and the request is sent with the old token.
  private async renewIfDue(turn: Turn, login: AuthData, transport: LineTransport, { operation }: RequestOptions): Promise<void> {
    if (!operation?.mayRenew) return;
    operation.mayRenew = false;
    if (isCloseToExpiry(login.accessToken)) {
      operation.refreshFailedStatus = await this.renew(turn, login, transport);
    }
  }

  // LINE demanded a renewal: renew, then repeat the request once.
  private async answerDemand<T>(turn: Turn, login: AuthData, demand: unknown, request: AccountRequest): Promise<T> {
    const { transport, path, args, opts } = request;
    // These report the demand itself, whatever became of the renewal.
    const gaveUp = (): boolean => opts.once === true || this.dropped;
    if (opts.once) turn.failure = { reason: demand };
    const failedStatus = await this.renew(turn, login, transport).catch((err: unknown) => {
      throw gaveUp() ? demand : err;
    });
    if (gaveUp()) throw demand;
    throwIfNotRenewed(failedStatus, demand);
    return transport.send<T>(turn, this.login, path, args, opts);
  }

  // Renews the login in use. Returns null, or the status that stands for the failure.
  private renew(turn: Turn, login: AuthData, transport: LineTransport): Promise<number | null> {
    return turn.renewal(async () => {
      const answer = await askForTokens(turn, transport, login);
      if ('failedStatus' in answer) return answer.failedStatus;
      await turn.write(async () => {
        const { accessToken, refreshToken = login.refreshToken } = answer;
        const renewed = { ...login, accessToken, refreshToken };
        if (!this.dropped) this.login = renewed;
        const hours = Math.floor((jwtTimes(accessToken).exp - Date.now() / 1000) / 3600);
        process.stderr.write(`[LINE] Token refreshed${hours > 0 ? `, valid for ${hours} h` : ''}\n`);
        await this.saveRenewed?.({ ...renewed });
      });
      return null;
    });
  }
}
```

- [ ] **Step 6:** Rewrite the class in `session.ts`. The renewal, the two module-level maps and `authenticateForRead` are gone. `ensureAuthenticated` keeps its body and texts, but ends with `return { mayRenew: true, refreshFailedStatus: null }` in place of the early renewal. `requireLogin(): void` is today's `authenticateForRead` without the renewal. The rest:

```ts
/** What joins a client to the sessions that other clients use too. Without it the client has a session of its own. */
export interface LineAccountLink {
  /** The session of the account that the client works for. The login given to the client is then ignored. */
  session?: AccountSession;
  /**
   * The session of the account that a QR login of this client turns out to be for. The last requests of the login wait
   * in its queue. The caller must then install the completed login there; the client does not.
   */
  sessionFor?: (mid: string) => AccountSession;
}

/** What one client sends: its requests go through the session of the account, or belong to a login that it runs. */
export class LineSession {
  private account: AccountSession;
  // The login that this client received and that no session has yet.
  private received: AuthData | null = null;

  constructor(
    auth: AuthData | null | undefined,
    private readonly transport: LineTransport,
    private readonly pending: PendingLogin,
    private readonly onTokenRefreshed?: (snapshot: Readonly<AuthData>) => void | Promise<void>,
    private readonly link: LineAccountLink = {},
  ) {
    this.account = link.session ?? new AccountSession(auth ?? null, onTokenRefreshed);
  }

  /** The login that the next request signs with. */
  get auth(): Readonly<AuthData> | null {
    return this.received ?? this.account.current;
  }

  isAuthenticated(): boolean {
    return this.auth !== null || this.pending.completion !== null;
  }

  /** Sends a request as a turn of the account's queue. */
  request<T>(path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    return this.received
      ? this.account.requestWith<T>(this.received, this.transport, path, args, opts)
      : this.account.request<T>(this.transport, path, args, opts);
  }

  /** Sends a request of a login whose account is not known yet: outside every queue and without a login. */
  requestBeforeLogin<T>(path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    const limitMs = opts.longPoll ? LONG_POLL_LIMIT_MS : REQUEST_LIMIT_MS;
    return startTurn(turn => this.transport.send<T>(turn, null, path, args, opts), { limitMs, signal: opts.signal }).answer;
  }

  /** A QR login starts: this client has no login until it ends. A session shared with others keeps its own. */
  startLogin(): void {
    if (this.account !== this.link.session) this.account.drop();
    this.account = new AccountSession(null, this.onTokenRefreshed);
    this.received = null;
  }

  /** LINE has named the account and issued its tokens. From here the login waits in the queue of that account. */
  receiveLogin(login: AuthData): void {
    this.account = this.link.sessionFor?.(login.mid) ?? this.account;
    this.received = login;
  }

  /** The login is complete. A session of the client's own takes it at once; others wait for AccountSession.install(). */
  completeLogin(login: AuthData): void {
    this.received = login;
    if (this.link.sessionFor) return;
    this.account.adopt(login);
    this.received = null;
  }
```

- [ ] **Step 7:** Adapt the parts.
  - `login.ts`: every request up to `qrCodeLoginV2` uses `requestBeforeLogin`, without `unauthenticated`; the two long polls keep their options. `login()` calls `this.session.startLogin()` in place of setting `auth` to `null`. `establishSession` calls `receiveLogin(…)` where it sets `auth` with an empty nonce, passes `{ signal: attempt.signal }` to the identity request, and calls `completeLogin(…)` where it sets `completedAuth`. `completedAuth` becomes a getter: the login of the session once `completed` is true, else `null`.
  - `contacts.ts` and `history.ts`: each call gets one `Operation` from `ensureAuthenticated()` and passes it to all its requests as `{ operation }`, in place of `read`. `resolveContactNames`, `fetchContactsV2`, `fetchRawPage`, `fetchPreviousMessages` and `walkHistory` take it as a required argument. `getMessagesBetween` makes its own, `{ signal, mayRenew: true, refreshFailedStatus: null }`, calls `requireLogin()`, and reads `operation.refreshFailedStatus` where it classifies a failure.
  - `client.ts`: the fifth parameter goes to `LineSession`. `index.ts`: `createLineClient` passes `{ session: options.session }`, and its comment says that clients built from `auth` do not share a renewal and do not wait for each other, and that `options.session` does that.
  - `media.ts`: the body of `getImageBuffer` runs in `startTurn(async ({ signal }) => …, { limitMs: IMAGE_LIMIT_MS }).answer`, with `fetchFn(url, { signal })`.
- [ ] **Step 8:** In `tests/support/line-client-fixtures.ts`, `Session` has `auth`, `requireLogin()` and `request()`. `authenticateForRead(client)` calls `requireLogin()`, sends one `getRecentMessagesV2` request with a new operation, and returns `{ refreshFailedStatus }` of it. Run `pnpm exec vitest run packages/line-client/src/ --testTimeout=3000`. Expected: exactly the five cases of `session.test.ts` and `history.test.ts` in the table of `design.md` fail, and "does not rewrite an absolute image URL".
- [ ] **Step 9:** Write their successors. In `transport.test.ts` the expected call gets `{ signal: expect.any(AbortSignal) }`. In `session.test.ts`:
  - "two clients built directly with the same mid renew each for itself": today's case with two `tokenRefresh` calls expected.
  - "lets a late client of the same session use the renewed tokens": today's case, both clients with `{ session }` as fifth argument and `session = new AccountSession(soonAuth('demand-late-client'))`.

```ts
it('each overlapping read reports the failure of its own renewal', async () => {
  const auth = soonAuth('read-refresh-fail-mid');
  const mockFetch = vi.fn((url: string) => Promise.resolve(url.includes('tokenRefresh') ? httpErr(500) : apiOk([])));
  const client = new LineClient(auth, mockFetch as typeof fetch);

  await expect(Promise.all([authenticateForRead(client), authenticateForRead(client)]))
    .resolves.toEqual([{ refreshFailedStatus: 500 }, { refreshFailedStatus: 500 }]);

  expect(mockFetch.mock.calls.filter(([url]) => url.includes('tokenRefresh'))).toHaveLength(2);
  expect(sessionOf(client).auth.accessToken).toBe(auth.accessToken);
});
```

  In `history.test.ts`:

```ts
it('overlapping reads keep their own refresh outcome', async () => {
  const answers = { refresh: [httpErr(500), refreshOk()], recent: [httpErr(401), apiOk([])] };
  const fetchFn = makeFetch({
    refresh: () => answers.refresh.shift()!,
    recent: () => answers.recent.shift()!,
  });
  const client = new LineClient(soonAuth('between-overlap-outcome'), fetchFn);

  const [a, b] = await Promise.all([1, 2].map(() => client.getMessagesBetween('g1', 0, 5000)));

  expect(answers).toEqual({ refresh: [], recent: [] });
  expect(a).toEqual({
    ok: false,
    error: { kind: 'unavailable', message: 'LINE unavailable: token refresh failed' },
  });
  expect(b.ok).toBe(true);
});

it('header token matches the signed token when a later read renews it', async () => {
  const auth = soonAuth('between-header-token');
  const newToken = makeFakeJwt();
  let refreshCalls = 0;
  const fetchFn = makeFetch({
    refresh: () => (++refreshCalls === 1 ? httpErr(500) : refreshOk(newToken)),
    recent: () => apiOk([]),
  });
  const client = new LineClient(auth, fetchFn);
  const signed = vi.mocked(signForAccount);
  signed.mockClear();

  const reads = await Promise.all([1, 2].map(() => client.getMessagesBetween('g1', 0, 5000)));
  expect(reads.map(read => read.ok)).toEqual([true, true]);

  const isHistory = (path: string) => path.includes('getRecentMessagesV2');
  const signedTokens = signed.mock.calls.map(([, input]) => input).filter(input => isHistory(input.path)).map(input => input.accessToken);
  const headerTokens = callsTo(fetchFn, 'getRecentMessagesV2')
    .map(([, init]) => (init?.headers as Record<string, string>)['x-line-access']);
  expect(signedTokens).toEqual([auth.accessToken, newToken]);
  expect(headerTokens).toEqual(signedTokens);
});
```

- [ ] **Step 10:** Add the new cases. In `login.test.ts`:

```ts
it('sends the last requests of a login as turns of its account, with its own tokens', async () => {
  const { fetchFn, calls } = makeLoginFetch(apiOk({}));
  const session = new AccountSession({ ...baseAuth, accessToken: 'old' });
  const client = new LineClient(undefined, fetchFn, undefined, undefined, { sessionFor: () => session });
  let release!: () => void;
  const held = session.install({ ...baseAuth, accessToken: 'held' }, () => new Promise<void>(resolve => { release = resolve; }));
  const sent = (part: string) => calls.filter(call => call.url.includes(part));

  await client.login('saved-cert');
  const completed = client.waitForCompletion();
  await settled();
  expect(sent('qrCodeLoginV2')).toHaveLength(1);
  expect(sent('getEncryptedIdentityV3')).toHaveLength(0);
  release();
  await Promise.all([held, completed]);
  await client.getProfileDisplayName().catch(() => undefined);

  const { accessToken } = client.getCompletedAuth()!;
  expect(sent('TalkService').map(call => call.headers['x-line-access'])).toEqual([accessToken, accessToken]);
  expect(accessToken).not.toBe('held');
  expect(session.current?.accessToken).toBe('held');
});

it('shows the tokens of a later renewal in the completed login', async () => {
  const { fetchFn } = makeLoginFetch(apiOk({}));
  const client = new LineClient(null, fetchFn);
  await client.login('saved-cert');
  await client.waitForCompletion();
  const demand = httpErr(400, JSON.stringify({ code: 10051, message: 'RESPONSE_ERROR', data: { code: 119 } }));
  fetchFn.mockResolvedValueOnce(demand).mockResolvedValueOnce(apiOk({ accessToken: 'renewed', refreshToken: 'rt-2' })).mockResolvedValueOnce(apiOk([]));

  await client.getMessages('g1');

  expect(client.getCompletedAuth()).toMatchObject({ accessToken: 'renewed', refreshToken: 'rt-2', wrappedNonce: 'new-nonce' });
});
```

  In `media.test.ts`, with `./signer` mocked as in the other files:

```ts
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
```

  In `signer.test.ts`, in the block on `signForAccount`, with the real `AccountSession` and `LineTransport`:

```ts
it('signs the requests of two logins of one account with the key of each, also after a failed save', async () => {
  const login = (name: string) => ({
    accessToken: name, refreshToken: 'rt', certificate: 'c', mid: 'u-one',
    wrappedNonce: name, kdfParameter1: 'k1', kdfParameter2: 'k2',
  });
  const transport = new LineTransport(() => Promise.resolve(new Response('{"code":0,"data":null}')), 'http://line');
  const session = new AccountSession(login('old'));

  await session.request(transport, '/p', []);
  await session.requestWith(login('new'), transport, '/p', []);
  await expect(session.install(login('new'), () => Promise.reject(new Error('disk full')))).rejects.toThrow();
  await session.request(transport, '/p', []);

  expect(commandTrace).toEqual(['old', 'new', 'old'].flatMap(name => [['storage_key_init', name], ['get_hmac', name]]));
});
```

- [ ] **Step 11:** Run `pnpm exec vitest run packages/line-client/src/`, then `./verify`. Expected: all pass.
- [ ] **Step 12:** Commit `feat(line-client): send the requests of an account through one queue`.

### Task 1.3: One session per account in the servers

**Files:**
- Modify: `packages/line-mcp/src/auth/line-auth-provider.ts`, `packages/line-mcp/src/auth/oauth-router.ts`, `packages/line-mcp/src/{request-client,standalone,sync}.ts`, `packages/server/src/{request-client,server}.ts`
- Create: `tests/support/account-session.ts`
- Test: `packages/line-mcp/src/auth/{line-auth-provider,token-transition,oauth-router}.test.ts`, `packages/line-mcp/src/import-service.test.ts`, `packages/line-mcp/src/request-client.test.ts`, `packages/server/src/request-client.test.ts`

**Interfaces:**
- Consumes: `AccountSession`, `LineAccountLink`, `LineClientOptions.session` of 1.2.
- Produces: `LineAuthProvider.resolveSession(principal: LinePrincipal): Promise<AccountSession | null>`; `RequestClientFactoryOptions.resolveSession` and `ServerRequestClientOptions.resolveSession` with that type, in place of `resolveCredentials` and `onAuthRefreshed`; `OAuthRouterDeps.sessionFor(mid: string): AccountSession` in place of `recordRefreshedAuth`.

- [ ] **Step 1:** Write the helper `tests/support/account-session.ts`:

```ts
// Drives the account sessions of a LineAuthProvider without LINE and without the signing sandbox.
import { LineHttpError, type AccountSession, type AuthData } from '@raidenyn/line-client';
import type { LineAuthProvider } from '@raidenyn/line-mcp';

export async function sessionOfAccount(provider: LineAuthProvider, mid: string): Promise<AccountSession> {
  const session = await provider.resolveSession({ provider: 'line', subject: mid, mid, scopes: ['line'] });
  if (!session) throw new Error(`no login for ${mid}`);
  return session;
}

/** Sends a request for which LINE demands a renewal, and answers the renewal with the tokens of `renewed`. */
export async function renewAccount(provider: LineAuthProvider, renewed: AuthData): Promise<void> {
  const { accessToken, refreshToken } = renewed;
  const answers = [
    () => Promise.reject(new LineHttpError(400, '/path', undefined, 10051, 119)),
    () => Promise.resolve({ accessToken, refreshToken }),
    () => Promise.resolve(null),
  ];
  const transport = { send: () => answers.shift()!() };
  await (await sessionOfAccount(provider, renewed.mid)).request(transport as never, '/api/talk/thrift/Talk/TalkService/getProfile', []);
}
```

- [ ] **Step 2:** Write the replaced tests by the table of `design.md`. In `line-auth-provider.test.ts` and `token-transition.test.ts` a renewal is `await renewAccount(provider, login)` after `persistAuthData(AUTH, …)`; where the provider has no usable store, and where a login arrives during a pending load, it is `provider.seedTestToken('seeded', login)` followed by `authenticate` with that bearer. Assertions to add: the other data root keeps `AUTH.accessToken` in use and on disk; `sessionOfAccount` returns the same object before and after two renewals. In the tests of the two factories, `resolveSession` returns `new AccountSession(authData)`, and `createLineClient` is expected with `(null, { session, lineApiBaseUrl })`. In `oauth-router.test.ts`, "forwards lineApiBaseUrl …" expects a fifth argument `{ sessionFor: expect.any(Function) }`. In `import-service.test.ts` the stub `recordRefreshedAuth` becomes `sessionFor: () => new AccountSession()`.
- [ ] **Step 3:** Add two cases to "OAuth completion persistence" in `oauth-router.test.ts`:

```ts
it('keeps the old login in use and reports the failure when a new login cannot be saved', async () => {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'line-oauth-keep-'));
  const old = { ...sampleAuthData, mid: 'umid', accessToken: 'old-token' };
  persistAuthData(old, undefined, store);
  await withOAuthServer(store, async (serverBase, provider) => {
    const session = await sessionOfAccount(provider, 'umid');
    vi.spyOn(FileCredentialStore.prototype, 'saveAtomic').mockRejectedValueOnce(new Error('disk full'));
    const authorize = await req(`${serverBase}/authorize?${routeParams()}`);
    const pollBody = await waitForTerminalLogin(serverBase, sessionIdFromQrPage(bodyAsHtml(authorize)));

    expect(pollBody).toMatchObject({ phase: 'failed', error: expect.stringContaining('Unable to save LINE login') as string });
    expect(session.current).toEqual(old);
  });
});

it('installs the login as a turn of the account, and gives out the code only after it', async () => {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'line-oauth-queue-'));
  const old = { ...sampleAuthData, mid: 'umid', accessToken: 'old-token' };
  persistAuthData(old, undefined, store);
  await withOAuthServer(store, async (serverBase, provider) => {
    const session = await sessionOfAccount(provider, 'umid');
    const install = vi.spyOn(session, 'install');
    let release!: () => void;
    const held = session.install(old, () => new Promise<void>(resolve => { release = resolve; }));

    const authorize = await req(`${serverBase}/authorize?${routeParams()}`);
    const sid = sessionIdFromQrPage(bodyAsHtml(authorize));
    await vi.waitFor(() => expect(install).toHaveBeenCalledTimes(2));
    const waiting = await req(`${serverBase}/authorize/poll?sid=${sid}`);
    expect(waiting.body).not.toHaveProperty('code');
    expect(loadStoredAuthRecord('umid', store)?.accessToken).toBe('old-token');

    const { LineClient } = await import('@raidenyn/line-client') as unknown as { LineClient: ReturnType<typeof vi.fn> };
    const link = LineClient.mock.calls.at(-1)![4] as { sessionFor(mid: string): unknown };
    expect(link.sessionFor('umid')).toBe(session);

    release();
    await held;
    expect((await waitForTerminalLogin(serverBase, sid)).code).toBeTypeOf('string');
    expect(loadStoredAuthRecord('umid', store)?.accessToken).toBe('tok');
    expect(session.current?.accessToken).toBe('tok');
  });
});
```

- [ ] **Step 4:** Run the test files of this task. Expected: FAIL, `resolveSession` is missing.
- [ ] **Step 5:** Change `line-auth-provider.ts`: `freshness`, `freshestCredential`, `recordRefreshedAuth` and the priming in `issueTokens` go. `authenticate` calls `this.sessionFor(override.mid).adopt(override)` for a seeded token. `issueFromRefresh` uses `loadSession` and answers `null` when it has no login. `resolveCredentials` returns `(await this.resolveSession(principal))?.current ?? null`. `resolveSession` returns `null` when `subject` and `mid` differ, else `loadSession(mid)`. New:

```ts
  /** The one session of an account. It has no login until one is loaded or installed. */
  private sessionFor(mid: string): AccountSession {
    let session = this.sessions.get(mid);
    if (!session) {
      session = new AccountSession(null, login => this.saveRenewed(login));
      this.sessions.set(mid, session);
    }
    return session;
  }

  // A renewed login that cannot be written is still served from memory until
  // the restart, so the failure is logged, without credentials, and not thrown.
  private saveRenewed(login: Readonly<AuthData>): void {
    try {
      persistAuthData(login, undefined, this.options.authStoreDir);
    } catch {
      process.stderr.write(
        `[OAuth] Refreshed LINE auth for ${maskMid(login.mid)} but could not persist it\n`,
      );
    }
  }

  // Loads the stored login when the session has none. One that was installed
  // during the load wins over what the disk returned.
  private async loadSession(mid: string): Promise<AccountSession | null> {
    const session = this.sessionFor(mid);
    if (!session.current) {
      const stored = await this.options.credentialStore.load(mid);
      if (stored) session.adopt(stored);
    }
    return session.current ? session : null;
  }
```

- [ ] **Step 6:** Change `oauth-router.ts`. `startQrLogin` passes `{ sessionFor: (mid) => deps.sessionFor(mid) }` as the fifth argument of `LineClient`. In `monitorLogin` the `try` around the save holds `await deps.sessionFor(authData.mid).install(authData, () => credentialStore.saveAtomic(authData, displayName))`, its `catch` stays, and the call of `recordRefreshedAuth` goes.
- [ ] **Step 7:** Change the factories: `createRequestClientFactory` calls `createLineClient(null, { session, lineApiBaseUrl })` and keeps its `LineNotAuthenticatedError` when there is no session; `packages/server` passes `resolveSession` on. `standalone.ts` and `server.ts` give `resolveSession: (principal) => authProvider.resolveSession(principal)`; the ledger's port in `server.ts` stays as it is. Update the comments that name the old hooks, also in `sync.ts`.
- [ ] **Step 8:** Run the test files again, then `./verify`. Expected: all pass.
- [ ] **Step 9:** Commit `feat(line-mcp): give each LINE account of a server one session`.

### Task 1.4: Proof against the LINE mock

**Files:**
- Create: `tests/support/line-hold.ts`, `tests/smoke/login-during-renewal.test.ts`
- Modify: `tests/smoke/auth-cross-root-isolation.test.ts`

- [ ] **Step 1:** Write `line-hold.ts`, a proxy before the mock:

```ts
import * as http from 'http';
import type { AddressInfo } from 'net';

export interface LineHold {
  readonly origin: string;
  /** The requests that LINE got, as "<last part of the path> <access token>". */
  readonly sent: string[];
  /** Resolves when LINE has answered the held request, whose answer has not been passed on. */
  readonly holding: Promise<void>;
  close(): Promise<void>;
}

/** Forwards to the mock, but keeps back the first answer to `heldPath` until an answer to `releasePath` was passed on. */
export async function startLineHold(origin: string, heldPath: string, releasePath: string): Promise<LineHold> {
  const sent: string[] = [];
  let holds!: () => void;
  let release!: () => void;
  const holding = new Promise<void>(resolve => { holds = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  const server = http.createServer(async (req, res) => {
    const path = req.url ?? '';
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    sent.push(`${path.split('/').pop()} ${String(req.headers['x-line-access'] ?? '')}`);
    const upstream = http.request(`${origin}${path}`, { method: req.method, headers: req.headers }, async answer => {
      if (path.endsWith(heldPath)) {
        holds();
        await released;
      }
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
      if (path.endsWith(releasePath)) res.on('finish', release);
    });
    upstream.on('error', () => res.destroy());
    upstream.end(Buffer.concat(chunks));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    sent,
    holding,
    close: () => new Promise(resolve => { release(); server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
```

- [ ] **Step 2:** Write `login-during-renewal.test.ts`. The stored login of the seeded data root is close to expiry, so the first tool call renews it:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { loadStoredAuthRecord } from '@raidenyn/line-mcp';
import {
  startMockLineServer,
  reserveFreePort,
  createTemporaryDataRoot,
  startApplication,
  connectMcp,
  type RunningMock,
  type RunningApp,
  type McpConnection,
} from '../support/process-harness';
import { startLineHold } from '../support/line-hold';
import { buildMockFixtures, MOCK_ACCOUNT_MID } from '../support/mock-line-server/fixtures';
import { authorizeWithPkce, prepareSeededDataRoot } from '../support/smoke-helpers';

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const epochSeconds = Math.floor(Date.now() / 1000);

describe('A login while a renewal of the same account waits for LINE', () => {
  let mock: RunningMock;
  beforeAll(async () => { mock = await startMockLineServer(PROJECT_ROOT); }, 60_000);
  afterAll(async () => { await mock.shutdown({ verify: true }); }, 15_000);

  it('leaves the new login on disk and in use', async () => {
    const port = await reserveFreePort();
    const dataRoot = createTemporaryDataRoot('line-smoke-login-renewal-');
    const fixtures = buildMockFixtures({ origin: mock.origin, epochSeconds });
    const line = await startLineHold(mock.origin, '/tokenRefresh', '/qrCodeLoginV2');
    let app: RunningApp | undefined;
    let connection: McpConnection | undefined;
    try {
      await mock.reset();
      await mock.configure({
        scenarioId: 'login-during-renewal', mode: 'seeded', epochSeconds,
        expectedRefreshCount: 1, expectedLoginBranches: ['pin'], expectedRejections: {},
      });
      const bearer = prepareSeededDataRoot({ dataRoot, appPort: port, fixtures });
      app = await startApplication({
        target: 'standalone', projectRoot: PROJECT_ROOT, dataRoot, port, lineApiBaseUrl: line.origin,
      });
      connection = await connectMcp(app.mcpUrl, bearer);
      const { client } = connection;

      const duringLogin = client.callTool({ name: 'list_chats', arguments: {} });
      await line.holding;
      await authorizeWithPkce(app.origin, { expectPin: true });
      expect((await duringLogin).isError).toBeFalsy();

      const steps = line.sent.map(request => request.split(' ')[0]);
      // The read whose renewal was held goes first; the login waits in the queue behind it.
      expect(steps.indexOf('getEncryptedIdentityV3')).toBeGreaterThan(steps.indexOf('getAllChatMids'));
      const loginToken = line.sent[steps.indexOf('getEncryptedIdentityV3')].split(' ')[1];
      const stored = loadStoredAuthRecord(MOCK_ACCOUNT_MID, path.join(dataRoot, 'auth'));
      expect(stored?.accessToken).toBe(loginToken);
      line.sent.length = 0;
      expect((await client.callTool({ name: 'list_chats', arguments: {} })).isError).toBeFalsy();
      expect(new Set(line.sent.map(request => request.split(' ')[1]))).toEqual(new Set([loginToken]));
      expect((await mock.report()).verificationErrors).toEqual([]);
    } finally {
      await connection?.close().catch(() => {});
      await app?.stop().catch(() => {});
      await line.close();
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
```

- [ ] **Step 3:** Extend `auth-cross-root-isolation.test.ts`. `startAccessStub(renewsTo?: string)` answers the first request that is no renewal with HTTP 400, code 10051 and nested code 119 when `renewsTo` is given, and `/api/auth/tokenRefresh` with the tokens `renewsTo` and `<renewsTo>-refresh`. New case "a renewal in data root A leaves the login of data root B alone": both roots hold `SAME_MID` on disk and as `testAuth`, the stub of A renews to `renewed-a`. After one `list_chats` on each, A's stub got `renewed-a`, B's stub got only `access-b`, and the files of the two roots hold `renewed-a` and `access-b`.
- [ ] **Step 4:** Run `pnpm run build && pnpm exec vitest run tests/smoke/login-during-renewal.test.ts tests/smoke/auth-cross-root-isolation.test.ts`. Expected: 3 pass. These tests prove finished code, so they have no red state on this branch.
- [ ] **Step 5:** `./verify`, then commit `test: log in while a renewal waits for LINE`.

### Task 2.1: Architecture

**Files:** Modify `docs/ARCHITECTURE.md`.

- [ ] **Step 1:** In the section on `line-client`: entries for `account-session.ts` (the session, its members, what a turn is, no waiting for another turn inside one) and `turn.ts` with `limits.ts` (over stays over, the two exceptions, the five limits); `session.ts` becomes what one client sends; `media.ts` is outside every queue; `signer.ts` chooses the key by the whole key material and fails for good after a missing answer or a failed start.
- [ ] **Step 2:** In the entry `auth/` and under "Token lifecycle": the provider keeps one session per MID and loads the stored login lazily; a completed login is saved and installed by one turn before the code exists; renewals run inside a turn and are then written, a failed write is logged and not fatal; two providers in one process share neither a login nor a renewal (#79). The note on `refreshLocks` and `lastRenewals` goes.
- [ ] **Step 3:** `./verify`, then commit `docs: describe the account session`.

### Task 2.2: Evidence

**Files:** Modify `openspec/changes/queue-line-account-requests/handoff.md`.

- [ ] **Step 1:** Write the evidence: each acceptance criterion of issue #308 with its test; under `Replaced tests` the table of `design.md`; the two lists of case names from `pnpm exec vitest list packages` on `origin/main` (in a scratch clone) and on the branch, whose difference must hold only names of that table and new cases; the size against the estimate of about 1,400 lines; what differs from the issue (the one limit for a whole turn, the removed options of the factories, the entry of `signer.ts` in `biome.json`).
- [ ] **Step 2:** `./verify`, then commit `docs(openspec): record the evidence of the account queue`.
