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
