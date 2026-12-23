# Handoff — classify-by-merchant

## Change

- Change id: `classify-by-merchant`
- Change folder: `openspec/changes/classify-by-merchant/`
- Issue: https://github.com/raidenyn/line-mcp/issues/191

## State

- Current task: none — implementation complete; review, verify and finalize remain
- Head commit: `63980aa` on `feat/191-classify-open-transactions-by-their-merc` (base `cf95108`)
- Tasks: `6` of `6` complete

## Verified

- `./verify task-end` — passed at `63980aa`
- `pnpm run verify:all` — passed at `63980aa`: 95 test files with 1965 tests, then the Docker smoke (8) and the pack check

## Change size

- Outside `openspec/changes/`: 46 files, 1553 insertions, 153 deletions

## Changed existing assertions

- Ledger schema step lists end at 10
- The classification trace starts with the entry of the ingest
- Rows have `merchant` and `suggested_categories`
- Lists and numbers of tools and guides, and the smoke request count 7 to 9
- `contracts.test.ts`: additions only

## Remaining

- Whole-branch review, apply receipt, verify, finalize and the pull request

## Risks

- `contracts.test.ts` and `manage-templates.test.ts` can fail when three test suites run side by side; see "Dependencies and intermediate states" in `plan.md`
