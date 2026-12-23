import { classifyLineReadError } from '@raidenyn/line-client';
import { LedgerError } from './ledger/errors';

/** Runs a read through the message cache and turns its failure into a typed bank tool error. */
export async function readFromLine<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    // Fixed texts only: the message of the failure may hold a token or a part of a LINE answer.
    const { kind, message } = classifyLineReadError(error);
    if (kind === 'session_expired') {
      throw new LedgerError('line_session_expired', message, { action: 'Sign in to LINE again, then repeat the call.' });
    }
    // The class name tells a broken cache from an outage without any text of the failure.
    process.stderr.write(`sample_messages could not read: ${error instanceof Error ? error.constructor.name : typeof error}\n`);
    throw new LedgerError('internal_error', `The messages could not be read. ${message}`, {
      action: 'Try again later.', details: { reason: 'line_unavailable' },
    });
  }
}
