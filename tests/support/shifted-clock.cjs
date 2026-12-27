/* global process */
// Preloaded with NODE_OPTIONS into a process under test: its clock runs CLOCK_OFFSET_MS beside the real one, so that a
// scenario with fixed days (a dated message, the ledger of an old release) stays the same whenever it runs.
const RealDate = Date;
const offset = Number(process.env.CLOCK_OFFSET_MS);

globalThis.Date = class extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(RealDate.now() + offset);
    else super(...args);
  }

  static now() { return RealDate.now() + offset; }
};
