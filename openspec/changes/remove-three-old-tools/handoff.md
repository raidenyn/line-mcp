# Handoff — remove-three-old-tools

## Change

- Change id: `remove-three-old-tools`
- Change folder: `openspec/changes/remove-three-old-tools/`
- Task: https://github.com/raidenyn/line-mcp/issues/142

## State

- Current task: none — all tasks done; the apply review ended clean at round 3 of 5; next is verify
- Head commit: see `git log -1` on `feat/142-remove-the-three-old-tools`
- Tasks: 6 of 6 complete

## Verified

- `pnpm exec openspec validate remove-three-old-tools --strict` — valid
- `./verify task-end` at `1923ee1` — passed
- `pnpm run verify:all` at `1923ee1` — passed: 1678 unit, smoke and release tests, both images, 8 Docker smoke tests, 7 pack-check tests
- Size against `origin/main` without `openspec/`: 51 files changed, 384 insertions(+), 2314 deletions(-); without documents too: 37 files changed, 323 insertions(+), 2176 deletions(-)

## Remaining

- Verify and finalize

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
- `trusted-tenant.test.ts` — sharing of categories; sharing of templates stays
- `e2e.test.ts` — the four tests of the removed tools
