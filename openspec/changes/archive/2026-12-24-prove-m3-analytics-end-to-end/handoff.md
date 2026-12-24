# Handoff — prove-m3-analytics-end-to-end

## Change

- Change id: `prove-m3-analytics-end-to-end`
- Change folder: `openspec/changes/prove-m3-analytics-end-to-end/`

## State

- Current task: `none — all tasks complete; verify passed`
- Head commit: the head of `fix/226-prove-m3-end-to-end-and-test-the-filters`; the last commit that changes tests is `a6815b1`
- Tasks: `5` of `5` complete

## Verified

- `./verify task-end` — passed at `b043c44`
- `pnpm run verify:all` — passed at `b043c44`: 2,428 tests in 105 files, Docker smoke 8, packed client 7;
  `packages/server/src/ledger-rollback.test.ts` is among them
- `real-data.mjs test` on a copy — `PASS: no difference`

## Remaining

- Finalize: archive, pull request, head review, merge.

## Risks

- The route counts of the M3 smoke scenario change when a later task adds a fetch; a comment says where each comes from.

## Text for the pull request

### Acceptance criteria

1. **The figures on the compiled server** — done. `tests/smoke/mock-line-smoke.test.ts`, "answers the weekly report, a
   category by month and a trip of M3, the same after a restart": every figure, share, average and comparison equals a sum
   made from the mock's messages; rows are listed by the combined filter; the outage is named; the answers repeat after a
   restart. A truncated share and a same span one day too long each failed it.
2. **Every filter field with every breakdown** — done. `packages/bank-mcp/src/contracts.test.ts`, "contract: Analytics":
   22 filter fields, 12 breakdowns, the declared arguments, the answer fields and the case Nothing counts. A wrong filter
   for transactions without a card failed 17 of its tests.
3. **Real data** — done, with the owner's consent, on a copy. 1,387 transactions of one bank chat in 19 months; 96 filters
   using each of the 22 fields with each of the 12 breakdowns, two of them with every pair too; 1,551 answers compared and
   45,512 groups checked (2,370 listed by the server): no difference. 19 requests were refused as giving more than 1,000
   groups. No real data: a second source, a transaction without an account or card, income that counts, a proposed
   correction. Merchants, categories, tags, card and marks were labels made for the test; rates were invented. Answers:
   median 92 ms over 72 requests, slowest 171 ms (this year by month and category), longest single call 195 ms. The result
   is proposed in the RFC's Amendments.
4. **Messenger tools, OAuth, cache and rollback** — done: `pnpm run verify:all`, `ledger-rollback.test.ts` included.
5. **Standard checks** — done: `./verify task-end` and `pnpm run verify:all`; no unstable test failed.

### What changed, and differs from the task

- Tests and documents only; no product code, dependency or contract changed. One requirement, "Repeated analysis", is
  added to `expense-ledger`.
- The branch is `fix/226-…`, given by the conductor. The data root kept from #199 was gone (it was in memory-backed
  storage) and was built again from the same export. No temporary scaffolding of M3 was found.
- Size: 396 insertions and 10 deletions in 7 files outside `openspec/`, against an estimate of about 600 lines and 10 files.
- For M4: a new filter field or breakdown must join the matrix of `contracts.test.ts`.
