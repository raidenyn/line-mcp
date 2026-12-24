# Retrospective

**Wins**
- The plan held tested diffs: they applied to the branch unchanged, after the new tests were seen failing.
- One rule, `correctionStep`, serves the refresh and the effect of a template write, so the two cannot differ.

**Misses**
- The daily-report steps of the `classify_transactions` guide still name only the rows without a category (found by the whole-branch review).

**Plan deviations**
- The tick of task 1.1 was committed with the documents, so its evidence names the code commit.

**Skill/workflow compliance**
- TDD: the tests of 1.1 ran red before the implementation. The documents were checked by the Verify command of 2.1, run red first.

**Surprises**
- One test of `manage-templates.test.ts` failed once during planning and never again; the cause is not established (see `plan.md`).

**Promote candidates**
- None.
