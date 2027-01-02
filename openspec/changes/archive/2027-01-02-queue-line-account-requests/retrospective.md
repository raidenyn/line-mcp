# Retrospective

## Wins

- The planning prototype made the implementation phase short: six tasks applied with no design question.
- The whole-branch review found two real defects that the plan carried (a failed `list_chats` kept batches in the
  queue; a second `login()` dropped the shared session), both reproduced before the fix.

## Misses

- The prototype left out one step of the plan (a stub in `import-service.test.ts`); no check noticed, because the
  stub is an unused property.
- Neither the plan nor its review asked what stays queued when one of several parallel requests fails.

## Plan deviations

- `listChats` and the contact batches are sequential (review).

## Skill/workflow compliance

- `executing-plans` with test-first per task; apply reviews on the reviewer the owner named, 2 rounds.

## Surprises

- The fast level of `./verify` takes 50 to 60 s for changes in `line-client`, close to its 60 s limit; the first run
  of task 1.1 timed out.

## Promote candidates

- When requests become serialised, review every `Promise.all` that feeds the queue.
