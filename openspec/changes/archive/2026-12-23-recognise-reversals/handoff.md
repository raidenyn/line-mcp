# Handoff — recognise-reversals

## Change

- Change id: `recognise-reversals`
- Change folder: `openspec/changes/archive/2026-12-23-recognise-reversals/`
- Issue: https://github.com/raidenyn/line-mcp/issues/192
- Pull request: https://github.com/raidenyn/line-mcp/pull/205

## State

- Current task: none — tasks done; whole-branch review, verify and the pull request follow
- Head commit: see the branch (base `292fa7a`)
- Tasks: `4` of `4` complete

## Verified

- `./verify task-end` — passed at `a18f712`
- `pnpm exec openspec validate recognise-reversals --strict` — passed
- `pnpm run verify:all` — not run: no Docker or line-client packaging file changed

## Change size

- Outside `openspec/changes/`: 25 files, 350 insertions, 62 deletions

## Changed existing assertions

- The exact row in `list-transactions.test.ts` and the exact log values in `refresh.test.ts` and `list-transactions.test.ts` gain `reversal: false`
- The reads built in `ledger-store.test.ts` and `merchants.test.ts` gain `reversal: false`
- `contracts.test.ts` is unchanged

## Remaining

- Head review, ready and merge of the pull request

## Risks

- Three tests named in the issue can fail on a busy machine: run their file alone, do not weaken them
