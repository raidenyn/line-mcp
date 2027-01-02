import { LineApiError, LineHttpError } from './errors';
import { getHmac, signForAccount } from './signer';
import type { Turn } from './turn';
import type { AuthData } from './types';

export const DEFAULT_LINE_API_BASE_URL = 'https://line-chrome-gw.line-apps.com';

const BASE_HEADERS: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'en-US',
  'content-type': 'application/json',
  origin: 'chrome-extension://ophjlpahpchlmihnnnihgmmeilfjmjjc',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
  'x-lal': 'en_US',
  'x-line-chrome-version': '3.7.2',
};

// One line per failed answer of LINE. Only integers of the answer are written,
// never its text; the nested code appears only beside a usable code.
function logFailedAnswer(status: number, path: string, code: unknown, nestedCode: unknown): void {
  let numbers = '';
  if (Number.isSafeInteger(code)) {
    numbers = `: code ${code as number}`;
    if (Number.isSafeInteger(nestedCode)) numbers += `, nested code ${nestedCode as number}`;
  }
  process.stderr.write(`[LINE] HTTP ${status} on ${path}${numbers}\n`);
}

// A non-2xx answer as an error, with the codes of its envelope when it has one.
function lineHttpError(status: number, path: string, body: string): LineHttpError {
  let apiStatus: number | undefined;
  let lineCode: number | undefined;
  let lineNestedCode: number | undefined;
  try {
    const parsed = JSON.parse(body) as { statusCode?: unknown; code?: unknown; data?: unknown };
    if (typeof parsed.statusCode === 'number') apiStatus = parsed.statusCode;
    if (typeof parsed.code === 'number') {
      lineCode = parsed.code;
      const nested = (parsed.data as { code?: unknown } | null)?.code;
      if (typeof nested === 'number') lineNestedCode = nested;
    }
  } catch {
    // Non-JSON error responses have no status metadata beyond HTTP status.
  }
  return new LineHttpError(status, path, apiStatus, lineCode, lineNestedCode);
}

/** What the requests of one call of a client share, such as a walk through the history. */
export interface Operation {
  /** The caller gives up when it aborts. */
  signal?: AbortSignal;
  /** The next request may renew a token that is close to expiry. Only the first one does. */
  mayRenew: boolean;
  /** The status of that renewal when LINE refused it. Each call reports its own. */
  refreshFailedStatus: number | null;
}

export interface RequestOptions {
  longPoll?: boolean;
  sessionId?: string;
  signal?: AbortSignal;
  operation?: Operation;
  /** Send it once only: when LINE demands a renewal, the next request gets it and this one fails. */
  once?: boolean;
}

/** Signs and sends one request to LINE's gateway and reads the answer. It keeps no login. */
export class LineTransport {
  private readonly baseUrl: string;

  constructor(private readonly fetchFn: typeof globalThis.fetch, baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async send<T>(turn: Turn, auth: Readonly<AuthData> | null, path: string, args: unknown, opts: RequestOptions = {}): Promise<T> {
    turn.check();
    const body = JSON.stringify(args);
    const accessToken = auth?.accessToken ?? '';
    // Once the account's real storage-key material is known (wrappedNonce is
    // populated), sign via signForAccount(): it checks the loaded storage key
    // and computes the HMAC as one atomic queued operation, so a concurrent
    // request for a *different* account can't swap the loaded storage key out
    // from under this one between the check and the sign (see signer.ts).
    // Calls without a login and the brief in-flight window during login (after
    // qrCodeLoginV2 but before getEncryptedIdentityV3 resolves the identity,
    // when wrappedNonce is still '') fall back to plain getHmac, exactly as
    // before — there is no account-scoped storage key to coordinate yet.
    const hmac = auth?.wrappedNonce
      ? await signForAccount(
          {
            mid: auth.mid,
            wrappedNonce: auth.wrappedNonce,
            kdfParameter1: auth.kdfParameter1,
            kdfParameter2: auth.kdfParameter2,
          },
          { accessToken, path, body },
        )
      : await getHmac({ accessToken, path, body });

    const headers: Record<string, string> = {
      ...BASE_HEADERS,
      'x-hmac': hmac,
    };
    // Always the token that was signed: LINE rejects a mismatched pair.
    if (accessToken) {
      headers['x-line-access'] = accessToken;
    }
    if (opts.longPoll) {
      headers['x-lst'] = '150000';
      if (opts.sessionId) headers['x-line-session-id'] = opts.sessionId;
    }

    turn.check();
    const response = await this.fetchFn(this.baseUrl + path, {
      method: 'POST',
      headers,
      body,
      signal: turn.signal,
    });

    if (!response.ok) {
      const error = lineHttpError(response.status, path, await response.text().catch(() => ''));
      logFailedAnswer(response.status, path, error.lineCode, error.lineNestedCode);
      throw error;
    }
    const rawText = await response.text();
    const json = JSON.parse(rawText) as { code: number; message: string; data: T } | null;
    if (json === null) throw new SyntaxError('LINE answered with an empty JSON body');
    if (json.code !== 0) {
      const nestedCode = typeof (json.data as { code?: unknown } | null)?.code === 'number'
        ? (json.data as { code: number }).code
        : undefined;
      logFailedAnswer(response.status, path, json.code, nestedCode);
      throw new LineApiError(json.code, path, nestedCode);
    }
    return json.data;
  }
}
