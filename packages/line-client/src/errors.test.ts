import { describe, it, expect } from 'vitest';

import {
  LineHttpError, LineApiError, LineNotAuthenticatedError, LineTimeoutError, SandboxBrokenError, classifyLineReadError,
} from './errors';

describe('classifyLineReadError', () => {
  const EXPIRED = 'LINE session expired; log in again';
  const proxy = new Proxy(
    {},
    {
      get() {
        throw new Error('boom');
      },
      getPrototypeOf() {
        throw new Error('boom');
      },
    },
  );

  it.each<[string, () => unknown, { refreshFailedTransiently?: boolean } | undefined, string, string]>([
    ['401', () => new LineHttpError(401, '/p'), undefined, 'session_expired', EXPIRED],
    [
      '401 transient refresh',
      () => new LineHttpError(401, '/p'),
      { refreshFailedTransiently: true },
      'unavailable',
      'LINE unavailable: token refresh failed',
    ],
    ['500', () => new LineHttpError(500, '/p'), undefined, 'unavailable', 'LINE unavailable: HTTP 500'],
    ['503', () => new LineHttpError(503, '/p'), undefined, 'unavailable', 'LINE unavailable: HTTP 503'],
    ['429', () => new LineHttpError(429, '/p'), undefined, 'unavailable', 'LINE unavailable: HTTP 429'],
    ['400', () => new LineHttpError(400, '/p'), undefined, 'unavailable', 'LINE unavailable: HTTP 400'],
    ['403', () => new LineHttpError(403, '/p'), undefined, 'unavailable', 'LINE unavailable: HTTP 403'],
    ['404', () => new LineHttpError(404, '/p'), undefined, 'unavailable', 'LINE unavailable: HTTP 404'],
    [
      'non-integer status',
      () => new LineHttpError('eyJsecret' as unknown as number, '/p'),
      undefined,
      'unavailable',
      'LINE unavailable: HTTP error',
    ],
    ['api error', () => new LineApiError(10051, '/p'), undefined, 'unavailable', 'LINE unavailable: LINE error 10051'],
    [
      'api error non-integer',
      () => new LineApiError('eyJsecret' as unknown as number, '/p'),
      undefined,
      'unavailable',
      'LINE unavailable: LINE error',
    ],
    ['displaced session, HTTP 400', () => new LineHttpError(400, '/p', undefined, 10051, 8), undefined, 'session_expired', EXPIRED],
    ['displaced session, HTTP 200', () => new LineApiError(10051, '/p', 8), undefined, 'session_expired', EXPIRED],
    [
      'displaced session, 401 transient refresh',
      () => new LineHttpError(401, '/p', undefined, 10051, 8),
      { refreshFailedTransiently: true },
      'unavailable',
      'LINE unavailable: token refresh failed',
    ],
    ['10051 alone, HTTP 400', () => new LineHttpError(400, '/p', undefined, 10051), undefined, 'unavailable', 'LINE unavailable: HTTP 400'],
    ...[20, 101, 115].flatMap((nested): [string, () => unknown, undefined, string, string][] => [
      [`10051 nested ${nested}, HTTP 400`, () => new LineHttpError(400, '/p', undefined, 10051, nested), undefined, 'unavailable', 'LINE unavailable: HTTP 400'],
      [`10051 nested ${nested}, HTTP 200`, () => new LineApiError(10051, '/p', nested), undefined, 'unavailable', 'LINE unavailable: LINE error 10051'],
    ]),
    ['nested 8 of another code', () => new LineApiError(10052, '/p', 8), undefined, 'unavailable', 'LINE unavailable: LINE error 10052'],
    ['time limit', () => new LineTimeoutError(60_000), undefined, 'unavailable', 'LINE unavailable: no answer in time'],
    [
      'broken sandbox',
      () => new SandboxBrokenError(),
      undefined,
      'unavailable',
      'LINE unavailable: requests can no longer be signed; restart the server',
    ],
    ['TypeError', () => new TypeError('fetch failed'), undefined, 'unavailable', 'LINE unavailable: network error'],
    ['not authenticated', () => new LineNotAuthenticatedError('Not authenticated'), undefined, 'session_expired', EXPIRED],
    ['login in progress', () => new LineNotAuthenticatedError('Login in progress'), undefined, 'session_expired', EXPIRED],
    [
      'NotAuth any cause',
      () => new LineNotAuthenticatedError('x', { cause: new LineHttpError(500, '/p') }),
      undefined,
      'session_expired',
      EXPIRED,
    ],
    [
      'NotAuth TypeError cause',
      () => new LineNotAuthenticatedError('x', { cause: new TypeError() }),
      undefined,
      'session_expired',
      EXPIRED,
    ],
    ['SyntaxError', () => new SyntaxError('x'), undefined, 'unavailable', 'LINE unavailable: unexpected error'],
    ['string', () => 'a string', undefined, 'unavailable', 'LINE unavailable: unexpected error'],
    ['undefined', () => undefined, undefined, 'unavailable', 'LINE unavailable: unexpected error'],
    ['null-proto', () => Object.create(null), undefined, 'unavailable', 'LINE unavailable: unexpected error'],
    ['throwing proxy', () => proxy, undefined, 'unavailable', 'LINE unavailable: unexpected error'],
  ])('%s', (_name, make, context, kind, message) => {
    const err = make();
    const result = classifyLineReadError(err, context);
    expect(result.kind).toBe(kind);
    expect(result.message).toBe(message);
    expect(result.cause).toBe(err);
  });

  it('never copies error text into message', () => {
    const result = classifyLineReadError(new Error('Bearer eyJsecret.token'));
    expect(result.message).not.toContain('eyJsecret');
  });

  it('cause is not serialized', () => {
    const result = classifyLineReadError(new LineApiError('eyJsecret' as unknown as number, '/p'));
    expect(JSON.stringify(result)).not.toContain('eyJsecret');
    expect(Object.keys(result)).not.toContain('cause');
  });
});
