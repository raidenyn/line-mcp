/* eslint-disable @typescript-eslint/no-require-imports -- a script for --require is CommonJS */
/* global process, queueMicrotask, require, __dirname */
// Preloaded with NODE_OPTIONS into a server under test: ends it as a power cut does, in the middle of a write.
// CRASH_IN_WRITE is `<table>:<n>:inside` or `<table>:<n>:after`: at the n-th row that the server inserts into the
// table, before the transaction is committed, or right after the commit and before anything is answered.
const fs = require('fs');
const path = require('path');
const Database = require(require.resolve('better-sqlite3', { paths: [path.join(__dirname, '..', '..', 'packages', 'bank-mcp')] }));

const [table, count, moment] = process.env.CRASH_IN_WRITE.split(':');
const { prepare } = Database.prototype;
let left = Number(count);

function die() {
  fs.writeSync(2, `crash-in-write: ${process.env.CRASH_IN_WRITE}\n`);
  process.kill(process.pid, 'SIGKILL');
}

Database.prototype.prepare = function (sql, ...rest) {
  const statement = prepare.call(this, sql, ...rest);
  if (!new RegExp(`^\\s*INSERT INTO ${table}\\b`).test(sql)) return statement;
  for (const method of ['run', 'get']) {
    const original = statement[method];
    statement[method] = (...values) => {
      const result = original.apply(statement, values);
      left -= 1;
      // A transaction is synchronous, so the first microtask comes after its commit.
      if (left === 0) (moment === 'inside' ? die : () => queueMicrotask(die))();
      return result;
    };
  }
  return statement;
};
