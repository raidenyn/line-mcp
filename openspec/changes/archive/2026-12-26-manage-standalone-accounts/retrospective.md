# Retrospective

## Wins

- Making the source port take `LineSourceRef` let the compiler find every place where a standalone source could reach LINE.
- The four scenarios ran red before each part; the whole-branch review then needed one fix round and was clean at round 2.

## Misses

- The card number check followed the spec's words, "spaces or hyphens", and missed the other dashes and digits that callers type. The review found it.
- The docs written in task 2.2 named a guard case in the contract test that task 1.2 had not written.

## Plan deviations

- `requireWritable(provider, texts)` with two helpers in place of the planned `requireStandaloneWrite(texts)`, to keep each function at the complexity limit.
- `sample_messages` calls the check only when it has a ledger, because existing tests build it without one.

## Skill and workflow compliance

- Executor `executing-plans`; tests first in every task with behavior; one whole-branch review with a child reviewer.

## Surprises

- A shell `sed` with `/` in the evidence text failed without stopping the command, so a task tick was committed one step late.

## Promote candidates

- A check of free text for secrets or card numbers should normalise the text first.
