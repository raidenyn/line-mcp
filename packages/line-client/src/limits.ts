// How long LINE and the signing sandbox may take, in milliseconds.

/** One command of the sandbox. */
export const SANDBOX_COMMAND_LIMIT_MS = 10_000;
/** The two waits of the sandbox's start together. */
export const SANDBOX_START_LIMIT_MS = 30_000;
/** One turn: a request with its signing, and with the renewal and the repeat that it needs. */
export const REQUEST_LIMIT_MS = 60_000;
/** One image download with its body. */
export const IMAGE_LIMIT_MS = 60_000;
/** One of the two long polls of a login. LINE's own window is 150 seconds. */
export const LONG_POLL_LIMIT_MS = 180_000;
