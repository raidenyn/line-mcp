# Retrospective — value-transactions-in-base-currency

- **Wins:** the seven tasks applied by the plan with each new test failing first; the exact-arithmetic and time-limit
  decisions from planning needed no change.
- **Misses:** after #179 was merged in, the new server stop did not reach the rate lookups; the whole-branch review caught it.
- **Plan deviations:** the rate lookup moved from `BankToolDeps` to `LedgerRefresher`, which #179 made the one refresh path.
- **Skill/workflow compliance:** direct execution with TDD; one whole-branch review and one re-review.
- **Surprises:** #179 merged while the change was being applied and overlapped the refresh, its tests and one spec requirement.
- **Promote candidates:** fetch `origin/main` before the pre-PR gate, not only before the pull request.
