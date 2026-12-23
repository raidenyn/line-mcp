# Handoff — remove-three-old-tools

## Change

- Change id: `remove-three-old-tools`
- Change folder: `openspec/changes/remove-three-old-tools/`
- Task: https://github.com/raidenyn/line-mcp/issues/142

## State

- Current task: none — all tasks done; `main` (#183) merged, review round 4 of 5 clean, verify iteration 2 passed; next is archive
- Head commit: see `git log -1` on `feat/142-remove-the-three-old-tools`
- Tasks: 6 of 6 complete

## Verified

- `pnpm exec openspec validate remove-three-old-tools --strict` — valid
- `./verify task-end` at `b2683ac` — passed
- `pnpm run verify:all` at `b2683ac` — passed: 1713 unit, smoke and release tests, both images, 8 Docker smoke tests, 7 pack-check tests
- Size against `origin/main` without `openspec/`: 52 files changed, 391 insertions(+), 2342 deletions(-); without documents too: 38 files changed, 328 insertions(+), 2202 deletions(-)

## Remaining

- Archive, draft pull request, head review, merge

## Risks

- The live e2e suite was edited and is not run (needs a live account)

## For the pull request

Title: `feat(bank-mcp)!: remove get_transactions, summarize_transactions and manage_categories`

Search for the three removed names over `packages`, `tests`, `README.md` and `docs/ARCHITECTURE.md` (sources, not `dist`):

- `README.md` — the removal note
- `docs/ARCHITECTURE.md` — the removal note in the `bank-mcp` section
- `packages/server/src/composition.test.ts` — the test that each name is unknown and that no text names one
- `tests/support/smoke-helpers.ts` — the smoke step that calls each old name

Removed tests, each with what it tested:

- `category-store.test.ts` — the deleted `CategoryStore`
- `transaction-parser.test.ts` — `parseTransaction`, `summarize`, `applyBalanceDiffs`, `categorize`, `validateFilters` and
  `filterTransactions`, all deleted; template matching moved to `matchTemplate`
- `register-tools.test.ts` — amount warnings, the invalid category, and four timeout cases of `get_transactions`; the
  template timeout of the ledger stays in `ledger/refresh.test.ts`
- `register-tools.test.ts` — #183's two deactivation cases that read through `get_transactions`; `filterByTime` and the
  ledger's refresh tests cover deactivation
- `trusted-tenant.test.ts` — sharing of categories; sharing of templates stays
- `e2e.test.ts` — the four tests of the removed tools
