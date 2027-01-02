import * as fs from 'fs';
import * as path from 'path';
import type { Window } from 'happy-dom';
import { SandboxBrokenError } from './errors';
import { SANDBOX_COMMAND_LIMIT_MS, SANDBOX_START_LIMIT_MS } from './limits';

type SandboxWindow = Window & typeof globalThis;

const SANDBOX_ID = 'node-ltsm';
const ORIGIN = 'chrome-extension://ophjlpahpchlmihnnnihgmmeilfjmjjc';

// Assets live in a sibling `assets/ltsm` directory (not compiled by tsc), so the
// relative hop from this module up to the package root is the same whether
// __dirname is the source tree (packages/line-client/src, ts-node/dev) or the
// compiled output (packages/line-client/dist, since tsconfig rootDir=src strips
// the "src" segment on emit — both sit exactly one level below the package root).
const ASSETS_DIR = path.join(__dirname, '..', 'assets', 'ltsm');
const WASM_PATH = path.join(ASSETS_DIR, 'ltsm.wasm');
const SANDBOX_PATH = path.join(ASSETS_DIR, 'ltsmSandbox.js');

// sandbox listens on window "message" events; responds via window.parent.postMessage
const responseHandlers = new Map<string, (msg: unknown) => void>();

function handleParentPost(msg: unknown): void {
  const m = msg as { sandboxId?: string; type?: string; data?: unknown };
  if (m.sandboxId !== SANDBOX_ID) return;
  responseHandlers.get(m.type ?? '')?.(m);
}

// Once the sandbox has left a command without an answer, or has not started, it is never asked again: a late answer
// could be taken for the answer of another command.
let broken: SandboxBrokenError | null = null;

function markBroken(cause: unknown): SandboxBrokenError {
  if (!broken) {
    broken = new SandboxBrokenError({ cause });
    // Once, for the operator: only a restart repairs this. The cause stays out of the log.
    process.stderr.write(`[LINE] ${broken.message}\n`);
  }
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

// Sends a single sandbox command and waits for its response, with no queuing of
// its own. responseHandlers uses fixed keys ('response'/'error'), so calling
// this concurrently for two different in-flight commands would let one call's
// response resolve the other's promise — callers MUST serialize calls to this
// via enqueue() below.
function post(win: SandboxWindow, command: string, payload?: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    responseHandlers.set('response', (m) => {
      responseHandlers.delete('response');
      responseHandlers.delete('error');
      resolve((m as Record<string, unknown>)['data']);
    });
    responseHandlers.set('error', (m) => {
      responseHandlers.delete('response');
      responseHandlers.delete('error');
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- sandbox protocol reports failures as raw values; callers see them unchanged
      reject((m as Record<string, unknown>)['data']);
    });
    win.dispatchEvent(
      Object.assign(new win.MessageEvent('message'), {
        data: { type: 'request', sandboxId: SANDBOX_ID, data: { command, payload } },
      }),
    );
  });
}

function sendCommandNow(win: SandboxWindow, command: string, payload?: unknown): Promise<unknown> {
  return answerWithin(SANDBOX_COMMAND_LIMIT_MS, command, post(win, command, payload));
}

// Serializes all WASM sandbox operations against the shared module-level state
// (responseHandlers, loadedKey). Each call to enqueue() runs its
// callback to completion — including any number of sendCommandNow() calls
// inside it — before the next queued callback starts, so a caller that needs
// to check-and-possibly-reinitialize state before signing (see signForAccount)
// gets that as one atomic unit with no other account's operation interleaved.
let commandQueue: Promise<unknown> = Promise.resolve();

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

function prepareWindow(win: SandboxWindow): void {
  // happy-dom returns "null" for chrome-extension:// scheme — WASM reads both
  Object.defineProperty(win, 'origin', { value: ORIGIN, configurable: true, writable: true });
  try {
    Object.defineProperty(win.location, 'origin', { value: ORIGIN, configurable: true, writable: true });
  } catch {
    (win.location as unknown as Record<string, string>)['origin'] = ORIGIN;
  }

  // Intercept window.parent.postMessage so sandbox responses reach us
  Object.defineProperty(win, 'parent', {
    value: { postMessage: handleParentPost },
    configurable: true,
  });
}

// Serve ltsm.wasm from disk; the bundle calls fetch("ltsm.wasm") with bare fetch
function serveWasm(win: SandboxWindow): (url: string) => Promise<unknown> {
  const wasmBinary = fs.readFileSync(WASM_PATH);
  // eslint-disable-next-line @typescript-eslint/require-await -- sandbox chains .then() on the result; WASM binary is read synchronously
  return async (url: string) => {
    if (String(url).endsWith('ltsm.wasm')) {
      return new win.Response(wasmBinary.buffer, { headers: { 'Content-Type': 'application/wasm' } });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
}

// Happy-dom globals that Node.js lacks, for require() of the sandbox script to pick up.
// Excludes things already present in Node.js 18+ (URL, Blob, fetch, EventTarget, etc.)
const WINDOW_GLOBALS: string[] = [
  'window', 'self', 'document', 'location',
  'HTMLElement', 'Element', 'ShadowRoot',
  'Document', 'DocumentFragment', 'Node', 'NodeList', 'Text', 'Comment',
  'HTMLAnchorElement', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLFormElement',
  'HTMLDivElement', 'HTMLSpanElement', 'HTMLImageElement', 'HTMLVideoElement',
  'MutationObserver', 'ResizeObserver', 'IntersectionObserver',
  'customElements', 'CSSStyleSheet', 'DOMParser',
  'localStorage', 'sessionStorage',
  'XMLHttpRequest', 'FileReader',
  'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle',
  'history', 'screen', 'CSS', 'Range', 'Selection',
];

function installWindowGlobals(win: SandboxWindow, nodeGlobal: Record<string, unknown>): void {
  for (const key of WINDOW_GLOBALS) {
    const val = (win as unknown as Record<string, unknown>)[key];
    if (val === undefined) continue;
    try { nodeGlobal[key] = val; } catch {
      try { Object.defineProperty(global, key, { value: val, configurable: true, writable: true }); } catch { /* skip */ }
    }
  }
}

// The two waits of the start: for the script and for its "init" command, which runs directly (not via enqueue()),
// because the start is already part of a queue slot.
async function loadAndInit(win: SandboxWindow): Promise<void> {
  // Load the sandbox — self-executes and registers a DOMContentLoaded listener
  // Loaded dynamically at runtime after global fetch/window shims are installed above;
  // cannot be a static import.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require(SANDBOX_PATH);

  // Fire DOMContentLoaded so the sandbox wires up its "message" handler and sends LOADED
  await new Promise<void>((resolve) => {
    responseHandlers.set('loaded', () => {
      responseHandlers.delete('loaded');
      resolve();
    });
    win.document.dispatchEvent(new win.Event('DOMContentLoaded', { bubbles: true }));
  });

  // INIT: loads wasm and derives static key from the Chrome extension token.
  await post(win, 'init');
}

export interface StorageKeyMaterial {
  mid: string;
  wrappedNonce: string;
  kdfParameter1: string;
  kdfParameter2: string;
}

export interface HmacInput {
  accessToken: string;
  path: string;
  body: string;
}

function keyPayload(key: StorageKeyMaterial): { wrappedNonce: string; kdfParameter1: string; kdfParameter2: string } {
  return { wrappedNonce: key.wrappedNonce, kdfParameter1: key.kdfParameter1, kdfParameter2: key.kdfParameter2 };
}

// Loads the account's key, unless the sandbox holds it already. All of the key material counts: a new login of the
// same account brings a new key.
async function loadKey(win: SandboxWindow, key: StorageKeyMaterial): Promise<void> {
  const wanted = JSON.stringify([key.mid, key.wrappedNonce, key.kdfParameter1, key.kdfParameter2]);
  if (loadedKey === wanted) return;
  loadedKey = null;
  await sendCommandNow(win, 'storage_key_init', keyPayload(key));
  loadedKey = wanted;
}

// Ensures the sandbox holds the key of `key` and computes the HMAC for `input`, as a single queued operation: no other
// account's key switch can come in between.
export function signForAccount(key: StorageKeyMaterial, input: HmacInput): Promise<string> {
  return enqueue(async win => {
    await loadKey(win, key);
    return sendCommandNow(win, 'get_hmac', input) as Promise<string>;
  });
}

export async function getHmac(params: HmacInput): Promise<string> {
  return enqueue(win => sendCommandNow(win, 'get_hmac', params) as Promise<string>);
}

// Loads the key of a new login, also when the sandbox seems to hold it.
export async function initStorageKey(params: StorageKeyMaterial): Promise<void> {
  await enqueue(win => {
    loadedKey = null;
    return loadKey(win, params);
  });
}

export async function ensureStorageKey(params: StorageKeyMaterial): Promise<void> {
  await enqueue(win => loadKey(win, params));
}
