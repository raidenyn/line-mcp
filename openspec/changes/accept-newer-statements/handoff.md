# Handoff — accept-newer-statements

## Change

- Change id: `accept-newer-statements`
- Change folder: `openspec/changes/accept-newer-statements/`
- Issue: https://github.com/raidenyn/line-mcp/issues/283 (`statement-reconciliation/m2/7`)

## State

- Current task: `none — change complete`
- Head commit: the commit that adds this file after `49f9011`, on `feat/283-accept-newer-bills-that-differ-only-in-f`
- Tasks: `11` of `11` complete

## Verified

- `./verify` — passed after each task, the last time on the tree of `49f9011`
- `pnpm exec vitest run tests/smoke/statement-reconciliation.test.ts` — 25 of 25 passed
- `./verify task-end` — run on the commit after this one; its result is in the pull request. `pnpm run build`, `lint`, `test:unit` and `test:smoke` are the parts of the CI run of that commit.
- `tests/support/ledger-m1.sql` was written once by the server built from `git archive 74fe468` (19 schema steps) against the LINE mock, all through its tools, with the clock a day before the one of the smoke test.

## Remaining

- The whole-branch review, the receipt, verification and the pull request.

## Risks

- An older build that runs in between does not mark the versions it takes away, so the owner may be asked once more than needed; see below.
- Two lint fixes in tests were made after a failed verify and accepted by a non-editing reviewer (`verify-gate accept`); the pull request names them.

### Older build

Old build: `acb7fce` (the merge base with `origin/main`, 21 schema steps), from `git archive` into a scratch folder. A synthetic ledger: a standalone account, one purchase of 100.00 USD linked and settled at 3,495.00 THB, a newer bill at 3,505.00 put in force with `order_basis: "printed"`. Writes on, one copy of the data root for each case, one server at a time.

- Old list: the row shows 100.00 USD counted at 3505.00, one link, version 2, and three history entries, the last `set_settlement` without `order_basis`; no error.
- Old stage: a bill at 3515.00 was staged as version 3 and discarded; version 2 stayed in force at 3505.00 and the statement went to revision 5.
- Old unset: `unset_settlement` was accepted; the purchase counted at 21.50 by the served rate, the link stayed and version 2 stayed in force.
- Reopened: this branch shows `set_settlement(printed)` again on all three copies; the bill discarded by the old build, staged again, is `automatic.allowed: true` (no `stale_replay`); after the old unset the comparison says `settlement_reversed`.

That matches design § Migration Plan.
