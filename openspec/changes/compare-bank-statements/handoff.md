# Handoff — compare-bank-statements

## Change

- Change id: `compare-bank-statements`
- Change folder: `openspec/changes/compare-bank-statements/`

## State

- Current task: `3.1 Gate`; the implementation is complete
- Head commit: the commit that adds this text, on `feat/257-compare-a-bill-with-ledger-and-alert-evi`
- Tasks: `8` of `8` complete

## Verified

- `./verify task-end` — passed on the clean checkout at `d06ce43` (lint, strict OpenSpec validation, instructions, rules, tests)
- `pnpm run verify` — passed at `beaf7d0`: 123 test files, 3120 tests
- Whole-branch apply review: 2 rounds; 2 highs fixed in `cbf7efc`, round 2 left 1 low
- `Dockerfile`, `docker-compose.yml` and line-client packaging are unchanged, so `verify:all` is not required

## Remaining

- `verify.md`, then finalize with one pull request that closes #257

## Risks

- Nothing writes `ledger_statement_matches` before m1/5; the tests put rows into it by SQL.
- `statement-comparison.test.ts` limits one comparison of 500 entries and 5,000 transactions to 2 seconds; it takes about 1.2 s alone
  and reached 1.96 s with the whole suite, so the test takes the faster of two runs.
- The estimate of the task (~750 lines, 12 files) is too low, mostly because of the tests.
