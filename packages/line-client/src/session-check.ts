import { addAbortListener } from 'node:events';
import { LineHttpError, classifyLineReadError, isRefreshDemand } from './errors';
import { jwtTimes } from './session';
import { DEFAULT_LINE_API_BASE_URL, LineTransport } from './transport';
import type { AuthData, LineSessionState } from './types';

const PROFILE_PATH = '/api/talk/thrift/Talk/TalkService/getProfile';

// The state of a session whose check failed. A 401 to a token past its expiry
// says nothing about the refresh token, which LINE may still accept.
function failedSessionState(err: unknown, accessToken: string): LineSessionState {
  if (isRefreshDemand(err)) return 'renewal_due';
  const { exp } = jwtTimes(accessToken);
  if (err instanceof LineHttpError && err.status === 401 && exp > 0 && exp <= Date.now() / 1000) return 'renewal_due';
  return classifyLineReadError(err).kind;
}

/**
 * Asks LINE with one read whether it accepts the session of `auth`. It uses the
 * transport and no LineSession, which renews the token close to expiry or when
 * LINE demands it. Never throws.
 */
export async function checkLineSession(
  auth: Readonly<AuthData>,
  options: { fetch?: typeof globalThis.fetch; lineApiBaseUrl?: string; signal?: AbortSignal } = {},
): Promise<LineSessionState> {
  const { signal } = options;
  const transport = new LineTransport(options.fetch ?? globalThis.fetch, options.lineApiBaseUrl ?? DEFAULT_LINE_API_BASE_URL);
  let resolveAborted!: () => void;
  const aborted = new Promise<'unavailable'>((resolve) => { resolveAborted = () => resolve('unavailable'); });
  const listener = signal ? addAbortListener(signal, () => resolveAborted()) : undefined;
  try {
    // Signing does not know the signal, so the race ends a wait for it.
    const answered = transport.send<{ mid?: unknown } | null>(auth, PROFILE_PATH, [2], { read: { signal } }).then(
      (profile): LineSessionState => (profile?.mid === auth.mid ? 'alive' : 'unavailable'),
      (err: unknown) => failedSessionState(err, auth.accessToken),
    );
    return await Promise.race([answered, aborted]);
  } finally {
    listener?.[Symbol.dispose]();
  }
}
