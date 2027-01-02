import type { LineReadError, LineReadErrorKind, LineReadResult } from './types';

export class LineHttpError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly apiStatus?: number,
    // LINE answers some business errors with a non-2xx status while still
    // carrying its usual { code, message, data } envelope. Keep those codes so
    // callers can branch on them without re-reading the body.
    readonly lineCode?: number,
    readonly lineNestedCode?: number,
  ) {
    super(`HTTP ${status} on ${path}`);
  }
}

export class LineApiError extends Error {
  constructor(
    readonly code: number,
    readonly path: string,
    readonly nestedCode?: number,
  ) {
    super(`LINE API error ${code} on ${path}`);
  }
}

// Internal: thrown when the client has no usable session. `cause` carries the
// underlying failure when a login attempt failed.
export class LineNotAuthenticatedError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'LineNotAuthenticatedError';
    if (options && 'cause' in options) {
      Object.defineProperty(this, 'cause', {
        value: options.cause,
        enumerable: false,
        writable: true,
        configurable: true,
      });
    }
  }
}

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

// Gateway code: the refresh could not be done now, try again.
const AUTH_RETRY_REQUIRED = 10202;
// Talk code: LINE wants the access token renewed, whatever its expiry says.
const MUST_REFRESH_V3_TOKEN = 119;

export const SESSION_EXPIRED_MESSAGE = 'LINE session expired; log in again';

export function isCertificateRejection(err: unknown): boolean {
  return (err instanceof LineApiError && err.code === 10051 && err.nestedCode === 2) ||
    // Real LINE reports the same rejection as HTTP 400 with the business
    // envelope intact, so it surfaces as a LineHttpError carrying the codes.
    (err instanceof LineHttpError && err.lineCode === 10051 && err.lineNestedCode === 2);
}

function lineReadError(kind: LineReadErrorKind, message: string, cause?: unknown): LineReadError {
  const result: LineReadError = { kind, message };
  if (cause !== undefined) {
    Object.defineProperty(result, 'cause', {
      value: cause,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
  return result;
}

export function isRefreshDemand(err: unknown): boolean {
  return (err instanceof LineHttpError && err.lineNestedCode === MUST_REFRESH_V3_TOKEN)
    || (err instanceof LineApiError && err.nestedCode === MUST_REFRESH_V3_TOKEN);
}

/**
 * The HTTP status that stands for a failed token refresh, or null when `err`
 * is no answer from LINE (a rejected fetch or signer). 502 and 503 also stand
 * for unusable answers and for LINE's own "retry" code, so that
 * isTransientStatus() separates them from a refusal.
 */
export function refreshFailureStatus(err: unknown): number | null {
  if (err instanceof LineHttpError) return err.lineCode === AUTH_RETRY_REQUIRED ? 503 : err.status;
  if (err instanceof LineApiError) {
    if (err.code === AUTH_RETRY_REQUIRED) return 503;
    return Number.isInteger(err.code) ? 400 : 502;
  }
  return err instanceof SyntaxError ? 502 : null;
}

export function isTransientStatus(status: number): boolean {
  return Number.isInteger(status) && (status >= 500 || status === 429);
}

// LINE's answers to a session that a sign-in to the same account elsewhere has
// ended. Only pairs seen on a real account: other codes can also come during an
// outage, when a new sign-in would not help. Seen on 2026-12-25 with HTTP 400.
const SESSION_ENDED_ANSWERS: readonly { code: number; nestedCode?: number }[] = [
  { code: 10051, nestedCode: 8 },
];

function endsSession(code: number | undefined, nestedCode: number | undefined): boolean {
  return SESSION_ENDED_ANSWERS.some((answer) => answer.code === code && answer.nestedCode === nestedCode);
}

// Call this inside the try of classifyLineReadError: reading a broken error can throw.
function classifyHttpError(err: LineHttpError, refreshFailedTransiently?: boolean): LineReadError {
  if (err.status === 401) {
    return refreshFailedTransiently
      ? lineReadError('unavailable', 'LINE unavailable: token refresh failed', err)
      : lineReadError('session_expired', SESSION_EXPIRED_MESSAGE, err);
  }
  if (endsSession(err.lineCode, err.lineNestedCode)) {
    return lineReadError('session_expired', SESSION_EXPIRED_MESSAGE, err);
  }
  return lineReadError(
    'unavailable',
    Number.isInteger(err.status)
      ? `LINE unavailable: HTTP ${err.status}`
      : 'LINE unavailable: HTTP error',
    err,
  );
}

// Call this inside the try of classifyLineReadError: reading a broken error can throw.
function classifyApiError(err: LineApiError): LineReadError {
  if (endsSession(err.code, err.nestedCode)) {
    return lineReadError('session_expired', SESSION_EXPIRED_MESSAGE, err);
  }
  return lineReadError(
    'unavailable',
    Number.isInteger(err.code)
      ? `LINE unavailable: LINE error ${err.code}`
      : 'LINE unavailable: LINE error',
    err,
  );
}

/**
 * Map any failure from a LINE read into a typed result. Never throws and never
 * copies text from `err` into `message`.
 */
export function classifyLineReadError(
  err: unknown,
  context?: { refreshFailedTransiently?: boolean },
): LineReadError {
  try {
    if (err instanceof LineNotAuthenticatedError) {
      return lineReadError('session_expired', SESSION_EXPIRED_MESSAGE, err);
    }
    if (err instanceof LineHttpError) return classifyHttpError(err, context?.refreshFailedTransiently);
    if (err instanceof LineApiError) return classifyApiError(err);
    if (err instanceof LineTimeoutError) {
      return lineReadError('unavailable', 'LINE unavailable: no answer in time', err);
    }
    if (err instanceof SandboxBrokenError) {
      return lineReadError('unavailable', 'LINE unavailable: requests can no longer be signed; restart the server', err);
    }
    if (err instanceof TypeError) {
      return lineReadError('unavailable', 'LINE unavailable: network error', err);
    }
  } catch {
    // fall through to the generic result
  }
  return lineReadError('unavailable', 'LINE unavailable: unexpected error', err);
}

export function abortedReadResult(): LineReadResult {
  return { ok: false, error: lineReadError('unavailable', 'LINE unavailable: aborted') };
}
