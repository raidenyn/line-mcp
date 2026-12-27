# Handoff — compare-bank-statements

## Change

- Change id: `compare-bank-statements`
- Change folder: `openspec/changes/compare-bank-statements/`

## State

- Current task: `1.1 Add schema step 16 and store from when on a refresh left messages unread`; nothing is implemented, the planning files are complete
- Head commit: the commit that adds this text, on `feat/257-compare-a-bill-with-ledger-and-alert-evi`
- Tasks: `0` of `8` complete

## Verified

- `pnpm exec openspec validate --all --strict` — 14 passed, 0 failed
- Planning reviews (per artifact, claudeAgent/claude-opus-5-6#medium), each ended without a critical or high finding: proposal 1 round,
  design 5, specs 2, tasks 2, plan 2

## Remaining

- Apply from task 1.1 with `plan.md` (Execution: direct), then `apply.md`, `verify.md` and finalize with one pull request that closes #257

## Risks

- The pairing rules were corrected in four of the five design rounds. Work each spec scenario through `design.md` § Pairing before changing a rule.
- Nothing writes `ledger_statement_matches` before m1/5; the tests put rows into it by SQL.
- The estimate of the task (~750 lines, 12 files) is likely too low, mostly because of the tests.
