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
import { PendingLogin } from './login';
import { LineSession } from './session';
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

describe('AccountSession — a call that has failed', () => {
  const contactIds = Array.from({ length: 120 }, (_, i) => `u${i}`);

  it('asks for no further contacts after a batch fails', async () => {
    const { fetchFn, sent } = line(
      () => apiOk({ memberChatMids: [], invitedChatMids: [] }),
      () => apiOk(contactIds),
      () => httpErr(500),
    );
    const client = new LineClient(old, fetchFn as typeof fetch, undefined, 'http://line');

    await expect(client.listChats()).rejects.toThrow('500');
    await settled();

    expect(sent).toEqual(['getAllChatMids old', 'getAllContactIds old', 'getContactsV2 old']);
  });

  it('sends nothing more for a chat list whose first request fails', async () => {
    const { fetchFn, sent } = line(() => httpErr(500));
    const client = new LineClient(old, fetchFn as typeof fetch, undefined, 'http://line');

    await expect(client.listChats()).rejects.toThrow('500');
    await settled();

    expect(sent).toEqual(['getAllChatMids old']);
  });
});

describe('LineSession — a second QR login', () => {
  it('leaves the session of the account that the first one joined', () => {
    const shared = new AccountSession(old);
    const client = new LineSession(null, line().transport, new PendingLogin(), undefined, { sessionFor: () => shared });

    client.receiveLogin(fresh);
    client.completeLogin(fresh);
    client.startLogin();

    expect(shared.current).toEqual(old);
    expect(client.auth).toBeNull();
  });
});
