## Context

`tests/smoke/` runs the compiled servers against a LINE mock. The decisions, the evidence and the constraints are in `brainstorm.md`; the tested files are in `prototype/`.

## Goals / Non-Goals

**Goals:** the four parts of the Design Summary in `brainstorm.md`. The criteria "verified M1 scenario 1" to "4" are each proved by the tests of that name in `tests/smoke/statement-reconciliation.test.ts`.

**Non-Goals:** a new tool, argument, setting or schema step; settlement, investigation and closure; a run of the old release in CI.

## Decisions

The approach and its alternatives are in `brainstorm.md`, sections Approach and alternatives and Key Decisions. What an implementer needs beside them:

- **One world, ordered tests.** `describe.sequential` with one `world`: mock, gate, data root, the running server and two MCP clients. A test starts from what the one before left. After a first failure, later failures may only follow from it.
- **The old ledger** replaces `bank.db` of a data root that the new server created and closed, together with the template of the chat. The ids of its rows are constants of the test.
- **Two moments of a crash**, both for the links, the additions and the activation. Inside: the server dies before the commit; nothing is stored, and a repeat is a first call. After: it dies between the commit and the answer; everything is stored, and the repeat gives the answer. `tests/support/crash-in-write.cjs` does it: with `CRASH_IN_WRITE=<table>:<n>:inside|after` it wraps `run` and `get` of the statements that insert into the table. A transaction is synchronous, so a microtask queued in it runs right after the commit. The script writes a line first, and the test requires it, so a crash that never happened cannot pass.
- **A fixed clock.** The ledger, the bill and the alerts have fixed days, and the server ignores a written date far from its message. `tests/support/shifted-clock.cjs` moves `Date` by `CLOCK_OFFSET_MS` in the mock and the servers, and the test uses `now()` with the same offset for tokens and messages.
- **A lost call.** The MCP client would wait a minute for its answer, so the test waits for the end of the process and closes the client.
- **The review.** `ReviewItem.transaction` gets the type `LedgerTransaction`, and `reviewPage` maps it with `toRow`. The hash of the `confirm_token` is made before that and stays the same.
- **Privacy.** The output of every server of the run is collected and searched for tokens, merchants, the comment, the card and the bank reference.

## Risks / Trade-offs

- [The crash script depends on table names and on `run` and `get`] → when either changes, the script writes no line and the test fails.
- [The new file takes about 55 s, the parallel suite about 10 s longer] → the servers are started only where an interruption or a setting needs it; `./verify` does not run it, only `task-end` and CI.
- [The dump gets old] → it is the ledger of a release, which never changes, and the clock of the scenario stays beside it.
- [An older version opens the file without the restore] → it cannot be stopped from here; `README.md` says what is wrong then.

## Migration Plan

None: no schema step and no stored value changes.

## Open Questions

None.
