# Retrospective

- **Wins:** the prototypes made in planning applied without a change (`contracts.patch`, `smoke.patch`, `docs.patch`);
  the branch review broke the product code per filter field and found the matrix catching the faults.
- **Misses:** the design said the running week is checked against the clock and the smoke prototype did not do it;
  the branch review found it, with a comparison of `sources` that checked nothing (fixed in `a6815b1`).
- **Plan deviations:** none beyond that fix.
- **Skill/workflow compliance:** the tests cover existing behaviour, so no test failed first; each was checked by a
  deliberate break, as the plan says.
- **Surprises:** `TMPDIR` is unset in this container, so a first `verify:all` wrote nowhere and did not run.
- **Promote candidates:** none.
