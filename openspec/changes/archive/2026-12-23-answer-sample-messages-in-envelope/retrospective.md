# Retrospective

## Wins

- The reviews found real gaps early: the plan and catch-up reviews caught an old date rule left in `plan.md` before it was coded.
- The mutation check of the reader test (moving `createMessageReader` out of `readFromLine` fails it) showed the test guards the path.

## Misses

- The first design left the date grammar open, so non-ISO text and server-zone times passed until the apply review.

## Plan deviations

- Task 2.2 was added after verify iteration 1: strict ISO 8601 dates, UTC without an offset, whole year in `until`.

## Skill/workflow compliance

- Verify ran twice; iteration 1 failed with a pending revision, iteration 2 passed with one warning.

## Surprises

- `new Date` reads a time without an offset in the server's zone and accepts many non-ISO forms.

## Promote candidates

- Tool date arguments: check the written form before `new Date` (`transaction-parser.ts` readers may want the same rule).
