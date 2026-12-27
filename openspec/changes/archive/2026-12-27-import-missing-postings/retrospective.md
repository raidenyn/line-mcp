# Retrospective — import-missing-postings

## Wins

- The cases of the four posted entry scenarios ran through the MCP client, so figures and lists are held against each other (`posted-entries.test.ts`).
- The plan's split into additions (1.1–1.3) and pairs (1.4–1.5) kept each part testable on its own.

## Misses

- The two speed tests put their large row sets where the timed query does not read them (open low findings of the branch review).
- In task 1.3 the implementation was first written before its tests; it was set aside, the tests were watched failing, and it was applied again.

## Plan deviations

- Schema step 18 was created in task 1.3, with a partial index on added rows: without it comparing with 5,000 rows took 2.3 s against a 2 s limit.

## Skill/workflow compliance

- One whole-branch review, 0 critical, 0 high, 3 low. No re-review was needed.

## Surprises

- The fast `./verify` exceeds its 60 s budget when the host is loaded; `./verify task-end` covers it.

## Promote candidates

- A speed test should name the query it times and put its rows where that query reads them.
