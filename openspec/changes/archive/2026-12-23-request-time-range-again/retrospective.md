# Retrospective

## Wins
- A throwaway prototype made during planning proved the ordering of re-requests and catch-ups, so implementation had no design changes.
- The plan review found that #181 had taken schema step 5 before any code was written.

## Misses
- The prototype had no store-level tests for found messages; they were written during task 1.2.
- A range that runs out of its ten minutes reports a generic message (deferred from the branch review).

## Plan deviations
- Code and tests were ported from the prototype, each test seen failing first, instead of being written anew.

## Skill and workflow compliance
- Planning reviews and the whole-branch review ran on claude-opus-5-6 at medium.

## Surprises
- `regex-executor.test.ts` failed once under the full gate and passed on the rerun.

## Promote candidates
- None.
