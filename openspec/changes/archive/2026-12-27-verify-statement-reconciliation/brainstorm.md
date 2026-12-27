## Design Summary

M1 of the statement reconciliation is merged task by task. Nothing yet shows that its parts hold together on a compiled server, on a ledger that an older release wrote, and with interruptions. This change adds that proof and repairs the one defect it found:

1. **One smoke file for the verified M1.** `tests/smoke/statement-reconciliation.test.ts` takes one data root through the whole review of a bill. Its 17 tests build on each other and carry the names "scenario 1" to "scenario 4" of the four criteria.
2. **A real old ledger.** `tests/support/ledger-v1.1.0.sql` is the dump of a synthetic ledger that the released v1.1.0 server wrote against the LINE mock.
3. **One repair.** The review of `activate` returns its transactions as internal rows (`amount: 90000`). It will return them as `list_transactions` does (`"amount": "900.00"`), as the guide already shows.
4. **Documents.** `README.md` names everything a restore loses, how to rehearse it on a copy, and what an older version shows on a file that was not restored. `docs/ARCHITECTURE.md` describes the new smoke file.

## Outcome

Outcome: ready
Authority: the task file statement-reconciliation/m1/9 in https://github.com/raidenyn/line-mcp/issues/262, from the RFC accepted by the owner on 2026-12-26 (`openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`, Cross-cutting concerns, Decisions to approve). By the first row of `openspec/decision-policy.md` it is the owner's approval for the scope it settles.

Reconciled with the code at 59a36d2: #261 merged as #279 and is the only dependency; there is no other start condition and no assumption in force. No scope, criterion or contract has to change. The previous release is v1.1.0 with 13 schema steps, so steps 14 to 19, all of M1, are unreleased.

Assumptions, tried on 2026-12-27 on a scratch copy of 59a36d2 with the files in `prototype/`:
- A ledger of the real v1.1.0 upgrades, keeps ids, answers, tags and comments, and leaves `bank.db.before-step-14` — smoke prototype, first test. The dump needs `PRAGMA foreign_keys = OFF;` before its first statement, because of the order of its tables.
- The whole scenario passes on the compiled server: 17 of 17 tests in about 55 s.
- It passes at any later time: the test, the mock and the servers run on a clock that starts on 2026-12-28 05:00 UTC (`shifted-clock.cjs`). Tried with the real clock 400 days ahead: 17 of 17. Without it the file would fail from July 2027 on, because `packages/bank-mcp/src/ledger/dates.ts` ignores a written date more than 366 days from its message.
- Three copies of the file at once on 4 cores made a server start take more than the 15 s that `startApplication` allows; two at once passed.
- The server can be ended inside a write, at an exact place: `crash-in-write.cjs`, preloaded as `offline-rates.cjs` is, sends SIGKILL to its own process at the n-th row inserted into a table, before the commit, or right after the commit and before the answer. Same run: inside, nothing of the batch is stored and the repeat completes it; after, everything is stored and the repeat gives the answer. A kill from outside does not do: the first prototype killed the server before the call had reached it.
- After a stop, a call whose batch was not stored is a first call: when the bank has said something new meanwhile, it is `conflict` with `stale_comparison` and stores nothing — same run.
- The tests notice breaks — one run each with a changed `dist`: totals that ignore refund pairs fail scenario 4; a ledger that skips the guard fails scenario 3; a comparison that ignores late alerts fails scenario 2; a write without its transaction fails the crash inside the links; an activation that did not commit before the second crash fails the test of the replacement. Removing only the early guard of `link` fails nothing, since the ledger checks again.
- The review of `activate` gives internal rows — seen in the smoke prototype. The new contract test fails on the present code and passes with the repair; with it `contracts.test.ts` and `active-versions.test.ts` pass (210 tests).
- The copy works with the real older version — v1.1.0 was started on the restored copy (`prototype/rollback-v1.1.0.test.ts.txt`): it lists the three old rows with their answers, and the late alert from the messages that are stored beside the ledger; LINE was off in that run. Started on the upgraded file without the restore, it counts both sides of a refund pair (outcome 1573.03 and income 900.00 in place of 673.03 and 0.00) and shows added rows without their account.
- With the documents changed, `tests/release`, `tests/architecture`, `composition.test.ts` and `register-tools.test.ts` pass (449 tests); ESLint and the complexity check pass.
- Two criteria have a proof already, which stays as it is: a repeat beyond the retry window with a controlled clock (`packages/bank-mcp/src/ledger/statement-additions.test.ts`, "two days later, as the rows are now"), and the messenger-only CLI (`tests/smoke/mock-line-smoke.test.ts`, standalone seeded credentials).

The recorded dump asks for the JPY rate last at 2026-12-27 19:07:55 UTC, and the server asks again after 30 minutes. The clock of the scenario starts later than that, so the upgrade shows a rate that arrives late.

Constraints:
- No settlement of M2, no investigation or closure of M3, no change of messenger-only tools, no live data, no new dependency — the task, Out of scope.
- Existing tests are neither changed nor deleted, and no criterion is dropped — the task, If it does not fit.
- No merchant, card number, comment or credential in the output of the server; synthetic data only — RFC, Cross-cutting concerns; `AGENTS.md`.
- Two servers never use one data root — `AGENTS.md`, Hard rules. The rehearsal runs on a copy while the server is stopped.
- Functions of at most 15 cognitive complexity; no unit test over 500 ms or waiting for real time; one `./verify` per step — `AGENTS.md`, `.agents/hooked-rules/`.
- A change in `tests/support/` makes all smoke tests affected at `./verify task-end` — `scripts/verify-changed.mjs`.
- A structural change updates `docs/ARCHITECTURE.md` in the same PR — `.agents/hooked-rules/repo-docs-in-same-pr.md`.

## Approach and alternatives

**Chosen: one ordered scenario on one data root.** The criterion asks that the parts work on each other's results: a purchase that was added, refunded, replaced, unlinked and imported again must still be one purchase. Separate tests with their own set-up would prove less and start the server far more often.

**Chosen: a dump written by the released server.** Building the old ledger from the 13 schema steps of today's code would test the code against itself, and `ledger-rollback.test.ts` does that already. A binary database in the repository cannot be reviewed.

**Chosen: repair the review in the tool.** `toRow` is what every list uses, so the two cannot drift. Changing the guide to the internal row instead would publish storage units and contradict the RFC's decimal amounts.

## Key Decisions

Settled by the task or the RFC: the steps of the scenario, the refund rules, the guard, no action of M2 or M3.

Calls on what was left open:
- The crash is SIGKILL, so no shutdown handler runs, once inside each write and once between its commit and its answer.
- The rehearsal in the smoke test opens the restored copy with this release. The run with the real v1.1.0 is recorded here and not repeated in CI, since it needs a build of the old tag.
- "Not advertised" is checked in the tool definitions and by calling the names of the RFC, which must be `invalid_argument`.
- The repaired review needs a changed requirement. What an interruption of links and additions leaves behind is one new requirement; for an activation the spec has it already.

## Work decisions

Design: inline — the approach is in this file and the tested files are in `prototype/`; no contract or interaction is open.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the smoke file is one ordered scenario, and it needs the repair first.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the approach is proved by a prototype that passes.
- Reversible: holds — tests, documents and one answer of an unreleased action; no removed or renamed requirement, no migration.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
- Re-check: holds (apply)
- Batched review: 3 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 3 rounds, clean
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (the conductor's instruction names 5, which is also the default).
- Defect found and repaired here: the review of `activate` showed amounts in internal units. The guide and the RFC ask for decimals, and the action is unreleased, so no released answer changes.
- The rehearsal with the real v1.1.0 was run once by hand and is recorded in `prototype/`, not in CI.
- Size: about 955 added lines in 10 files against an estimate of ~450 in 7; 263 of them are the dump of the old ledger.

- Planning review round 1: two high findings, both fixed. The crashes "inside" a batch killed an idle server, so they now happen inside the write. The new requirement ignored a stale token, so it now follows "Idempotent writes" and the check of the comparison. Four low findings (wrong words on the rollback run, activation specified twice, order of task 4.1, the LINE sign-in in the rehearsal), all fixed.
- Planning review round 2: two high findings, both fixed. The scenario ran on the real clock and would have failed from July 2027 on; its clock is now fixed. Overlaps, informational lines, `discard`, `restore`, `assign`, `revert` and `unpair_refund` never ran on the compiled server; two more tests run them. One low finding (the state after the commit of an activation was not checked), fixed.
- Planning review round 3: one low finding (the cost in time was that of the file, not of the suite), fixed.
- Apply review: 1 of 5 rounds, 0 critical, 0 high, 4 low. Deferred low findings: `README.md` names the folder of the copy as `bank/`, while it is `persistence-generations/<id>/bank/` (older wording); three `conflict` checks of the smoke file assert the code and not the reason; the copy of the rehearsal test stays when an assertion there fails; the smoke file reuses one port for every server start.
- Task-start of Superpowers reads whole task numbers only; the plan was read directly. The two breaks of task 2.1 ran on copies of the worktree.
- Head review round 1: 0 critical, 0 high, 5 low. Fixed: the folder of the copy in `README.md`, and the pointer for late rates in the PR (they are shown by the upgrade test of "scenario 1"). The three others stay deferred.

## Open Questions

None.
