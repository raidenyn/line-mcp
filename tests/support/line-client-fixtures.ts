// What the tests of the parts of LineClient share. It loads no code of the package.
import type { AuthData } from '@raidenyn/line-client';

// JWT with exp 10 days from now so refreshIfExpired never triggers
export function makeFakeJwt(expOffsetSec = 86400 * 10): string {
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expOffsetSec }),
  ).toString('base64url');
  return `header.${payload}.sig`;
}

export const baseAuth: AuthData = {
  accessToken: makeFakeJwt(),
  refreshToken: 'rt',
  certificate: 'cert',
  mid: 'u123',
  wrappedNonce: 'wn',
  kdfParameter1: 'k1',
  kdfParameter2: 'k2',
};

// Auth whose JWT expires in 1 h, so every read triggers a token refresh. Use a
// unique mid per test: the refresh lock is keyed by mid.
export function soonAuth(mid: string): AuthData {
  const soonExp = Math.floor(Date.now() / 1000) + 3600;
  const soonJwt = `hdr.${Buffer.from(JSON.stringify({ exp: soonExp })).toString('base64url')}.sig`;
  return { ...baseAuth, mid, accessToken: soonJwt };
}

export function apiOk(data: unknown): Response {
  return new Response(JSON.stringify({ code: 0, message: 'ok', data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

export function apiErr(code: number, message: string, data: unknown = null): Response {
  return new Response(JSON.stringify({ code, message, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

export function httpErr(status: number, body = 'error body'): Response {
  return new Response(body, { status });
}

/** The private session of a client: the login in use, and the check before a typed read. */
type Session = { auth: AuthData; authenticateForRead(): Promise<{ refreshFailedStatus: number | null }> };
export function sessionOf(client: object): Session {
  return (client as { session: Session }).session;
}

export function authenticateForRead(client: object): Promise<{ refreshFailedStatus: number | null }> {
  return sessionOf(client).authenticateForRead();
}
