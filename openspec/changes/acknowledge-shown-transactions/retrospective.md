# Retrospective

**Wins**
- The plan held tested diffs: they applied to the branch unchanged, after the new tests were seen failing (22 of them).
- The list and the comparison share `listTransactions` and `fingerprint`, so no second place names the frozen fields.

**Misses**
- The guide's advice for reading a stale page again is wrong for `period: "today"` after midnight and for a renamed filter name
  (found by the whole-branch review).

**Plan deviations**
- The ticks of `tasks.md` were committed after the code commits, so their evidence names those commits.

**Skill/workflow compliance**
- TDD: the tests of 1.1 ran red before the implementation. The smoke test of 2.1 was added after it, as planned.

**Surprises**
- The smoke test counts LINE requests, so it could not take another list call (found while planning).

**Promote candidates**
- None.
