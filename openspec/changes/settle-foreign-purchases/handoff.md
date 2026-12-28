# Handoff — settle-foreign-purchases

## Change

- Change id: `settle-foreign-purchases`
- Change folder: `openspec/changes/settle-foreign-purchases/`
- Task: https://github.com/raidenyn/line-mcp/issues/281 (`statement-reconciliation/m2/5`)

## State

- Current task: `3.2 Gate`, then the whole-branch review of the apply phase
- Head commit: the commit that holds this file, on `feat/281-settle-matched-foreign-purchases-at-the`
- Tasks: `11` of `11` complete with this commit

## Verified

- `./verify` — turn-end passed after each task
- `pnpm exec vitest run tests/smoke/statement-reconciliation.test.ts` — 18 passed
- `pnpm exec vitest run packages/server/src/skills.test.ts` — 44 passed
- `./verify task-end` — run on the commit after this one, on a clean checkout; its result is in the pull request

## Remaining

- The whole-branch review, `apply.md`, `verify.md`, then the finalize step of the schema.

## Risks

- Those of `design.md` § Risks / Trade-offs; the older build below confirms the two about an older version.

### Older build

Run on 2026-12-28 against a build of `74fe4681f028b7610371ffdb8407c1b5b8ec789e` (the merge base with `origin/main`), on copies of a
synthetic data root with a standalone account: 100.00 USD valued at 21.50 THB, linked and settled at 3,495.00 THB.

- Old list: showed the value under the settlement, 21.50 at rate 0.215, the printed day, the link, and no `settlement` field.
- Old unlink: the link went and the row kept 21.50 with its own day 2026-03-20; the settlement columns stayed in the file.
- Old delete: the statement and its link went, the row kept 21.50 and the printed day; the settlement columns stayed.
- Reopened: this branch showed 3,495.00 with the settlement on both copies, without a link, and the total counted 3,495.00.

Both left-behind settlements are the risk that `design.md` § Risks / Trade-offs names; `unset_settlement` and `revert` fit them.
