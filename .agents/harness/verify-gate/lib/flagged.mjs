// Generated from modules/verify-gate/src/verify-gate/lib/flagged.mts by scripts/build.mts. Do not edit.
// What the hooks tell an agent about a flagged pass, and the command an editing agent may not run
// (design D9, D12).
import { flaggedText, FLAGGED_STALE } from './guard.mjs';

// The command by path, an optional quote, whitespace or line continuations, then `accept`.
const ACCEPT_CALL = /verify-gate\/cli\.mjs["']?(?:\s|\\\r?\n)+accept(?![\w-])/;

export const isAcceptCall = (command) => typeof command === 'string' && ACCEPT_CALL.test(command);

export const ACCEPT_DENIED =
  'verify: an agent that edited files cannot accept a flagged change. Have a reviewer that edited nothing judge it and run this command, ask the owner, or put the files back. If the command only quotes this text, pass the text from a file (--body-file, -F).';

/** The block of a charged flagged turn end, or the notice when nothing was charged. */
export function flaggedTurnEnd(what, flagged, charge, settle) {
  const text = flaggedText(what, flagged);
  const id = charge?.charged ? charge.id : undefined;
  if (!id) return { context: text };
  return { block: text, stale: FLAGGED_STALE, ack: () => settle.ack(id), release: () => settle.release(id) };
}
