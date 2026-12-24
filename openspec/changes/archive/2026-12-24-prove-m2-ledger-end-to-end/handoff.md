# Handoff — prove-m2-ledger-end-to-end

## Change

- Change id: `prove-m2-ledger-end-to-end`
- Change folder: `openspec/changes/prove-m2-ledger-end-to-end/`

## State

- Current task: `none — all tasks are done`; the reviews and the pull request are left
- Head commit: the head of `fix/199-prove-m2-end-to-end-and-measure-the-ques`
- Tasks: `6` of `6` complete

## Verified

- `./verify task-end` at `8c7a9c8` — passed
- Apply review of the whole branch, 2 rounds: no critical or high finding, three low ones fixed. Both gates ran again on the reviewed head; `verify.md` names it
- `pnpm run verify:all` at `8c7a9c8` — passed: 2168 tests, 8 Docker smoke tests, 7 packed-artifact tests

## For the pull request

Acceptance criteria:

1. Daily report end to end — the smoke scenario "walks the daily report of M2, from on-boarding to the next day". The expected sums are added up in the test from the texts of the messages.
2. Contracts — `packages/bank-mcp/src/contracts.test.ts`, 28 tests: one call with every argument, one bad part of each kind, every filter field with real names for the list, the summary and tagging.
3. Rollback — "keeps every M2 decision while v0.2.0 uses the root in between" in `packages/server/src/ledger-rollback.test.ts`. The real v0.2.0, built from its tag, was also run once by hand during planning, on a data root with a category, an answer, a duplicate mark and a template with the reversal hint; the suite test covers the other decisions.
4. Question rate — 1,387 transactions of one bank chat in 19 months: 214 `suggested` and 433 `unidentified` just before the owner's answer, or still, 47 % together. The counts per month are in the RFC's Amendments.
5. Messenger tools, OAuth and cache as before — `pnpm run verify:all`.
6. Standard checks — both commands above. None of the tests named as unstable failed. Another existing one failed once: "reports an outage, ingests an export during it, and recovers" listed no transaction at its start in one run of `./verify task-end`, on a machine loaded by other builds. It passed in `verify:all` right after and twice alone; the cause is not established, and the test is unchanged.

Differences from the task:

- The branch is `fix/…`, given by the conductor, not `feat/…`.
- The LINE mock could not add a message while it runs; the test support has a control route for it now.
- The guides put the templates before `add_source`, where a template write checks no message. The order is corrected.
- No temporary scaffolding of M2 was found.

Size: 562 insertions and 26 deletions in 13 files outside `openspec/`, against about 750 lines and 10 files.

## For later tasks

- M3: a new filter field must join the test "combines every field with real names, …", and the ninth bank tool must join the list of tools in `contracts.test.ts`.
- Most `unidentified` transactions are from merchants that appear once or twice in the whole period.

## Remaining

- Reviews, pull request, merge

## Risks

- None known
