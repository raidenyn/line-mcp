import { checkLineSession, type AuthData, type LineSessionState } from '@raidenyn/line-client';
import type { LinePrincipal } from '@raidenyn/line-mcp';

/** The longest time that ledger_health waits for LINE. */
const LINE_AUTH_CHECK_MS = 10_000;

/**
 * Asks LINE whether it accepts the stored sign-in of a principal. It does not
 * use the request client, which renews the token and stores the new one.
 */
export function createLineAuthCheck({ resolveCredentials, lineApiBaseUrl }: {
  resolveCredentials: (principal: LinePrincipal) => Promise<AuthData | null>;
  lineApiBaseUrl?: string;
}): (principal: LinePrincipal) => Promise<LineSessionState> {
  return async (principal) => {
    const auth = await resolveCredentials(principal);
    if (!auth) return 'session_expired';
    return checkLineSession(auth, { lineApiBaseUrl, signal: AbortSignal.timeout(LINE_AUTH_CHECK_MS) });
  };
}
