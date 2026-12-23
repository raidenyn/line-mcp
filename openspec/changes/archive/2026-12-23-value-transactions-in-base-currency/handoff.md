# Handoff — value-transactions-in-base-currency

## Change

- Change id: `value-transactions-in-base-currency`
- Change folder: `openspec/changes/value-transactions-in-base-currency/`
- Task: https://github.com/raidenyn/line-mcp/issues/137

## State

- Current task: all implemented and reviewed (2 rounds, clean); next is verify
- Head commit: see `git log -1` on `feat/137-value-every-transaction-in-the-base-curr`
- Tasks: 7 of 7 complete
- `origin/main` at `7e8c902` (#179) is merged into the branch

## Verified

- `./verify task-end` — passed at `0df8f68` (lint, build, strict OpenSpec validation, tests)
- `./verify` — passed at `42fbde8`, the review fix

## For the pull request

Change size against `origin/main`, outside `openspec/`: 32 files, 1315 insertions, 92 deletions; 755 of the
insertions are in tests.

Existing assertions that changed, each because the behavior is new:

- `ledger-store.test.ts`: the lists of applied schema steps gain step 4.
- `refresh.test.ts`: the `new` log values of the first ingest gain `base_amount` and `fx_rate`.
- `list-transactions.test.ts`: the exact list answer gains `base_currency`, `unvalued` and the four money fields; the
  log values gain `base_amount` and `rate`.
- `mock-line-smoke.test.ts`, ledger scenarios: the servers preload the offline rate stub, and the stored and listed
  transactions gain their base amounts.

Provider coverage (acceptance criterion 4), asked of `api.frankfurter.dev` for the rate to THB on 2026-12-01:

| Currency | Result |
|---|---|
| THB (the bank presets, and the base) | covered |
| USD, EUR, GBP, JPY, HUF, IDR, KRW, ISK | covered |
| KWD, CLF, BHD, VND | not covered (404): such a transaction stays unvalued and is counted in `unvalued` |

## Remaining

- Verify, finalize and the pull request

## Risks

- The rate provider hung on about a third of the requests from this host; the lookups are bounded and tried again
