# Retrospective — summarise-by-category

## Wins

- The prototype of planning made the apply phase an application of tested diffs; all tasks passed first time.
- The whole-branch review was clean in round 1.

## Misses

- A shell command that wrote a heredoc-less `cat >` waited on standard input until it was stopped.

## Plan deviations

- None.

## Skill and workflow compliance

- Executor `executing-plans`; new tests seen failing before the code.

## Surprises

- The smoke test pins the route counts, so the summary check went into an existing list call.

## Promote candidates

- None.
