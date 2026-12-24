import type { SourceError } from './source-port';

/**
 * The six error codes of the frozen bank tool envelope contract
 * (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`, Tool
 * envelope). The ledger never throws `line_session_expired`: it names a failed
 * fetch in `last_error` and `incomplete`. Only `sample_messages` answers it as a
 * tool error, because it has no stored rows to answer from.
 */
export type LedgerErrorCode =
  | 'setup_required'
  | 'invalid_argument'
  | 'not_found'
  | 'conflict'
  | 'internal_error'
  | 'line_session_expired';

export interface LedgerErrorOptions {
  action?: string;
  details?: Record<string, unknown>;
}

/**
 * A typed ledger failure. `ledger/` throws this; the MCP-facing envelope
 * helper in `tools/envelope.ts` maps it to a structured error result, so
 * `ledger/` never imports from `tools/`.
 */
export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  readonly action?: string;
  readonly details?: Record<string, unknown>;

  constructor(code: LedgerErrorCode, message: string, options: LedgerErrorOptions = {}) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
    if (options.action !== undefined) this.action = options.action;
    if (options.details !== undefined) this.details = options.details;
  }
}

/** An argument that failed validation, carrying the offending field name. */
export function invalidArgument(field: string, message: string): LedgerError {
  return new LedgerError('invalid_argument', message, { details: { field } });
}

/** Runs a check of a part of an argument, and names `place` before the field of its refusal. */
export function atField<T>(place: string, check: () => T): T {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof LedgerError) || typeof error.details?.field !== 'string') throw error;
    const { code, message, action, details } = error;
    throw new LedgerError(code, `${place}: ${message}`, { action, details: { ...details, field: `${place}.${error.details.field}` } });
  }
}

/** A failed fetch as `last_error` and `incomplete` name it. */
export function fetchError(error: SourceError): { code: 'line_session_expired' | 'unavailable'; message: string } {
  return { code: error.code === 'session_expired' ? 'line_session_expired' : error.code, message: error.message };
}
