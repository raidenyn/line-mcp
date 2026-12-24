# Handoff — classify-by-merchant

## Change

- Change id: `classify-by-merchant`
- Change folder: `openspec/changes/archive/2026-12-23-classify-by-merchant/`
- Pull request: https://github.com/raidenyn/line-mcp/pull/204
- Issue: https://github.com/raidenyn/line-mcp/issues/191

## State

- Current task: none — change complete, archived; the pull request is being carried to its merge
- Head commit: see the pull request (base `cf95108`)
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

- Head review, ready and merge of the pull request

## Risks

- `contracts.test.ts` and `manage-templates.test.ts` can fail when three test suites run side by side; see "Dependencies and intermediate states" in `plan.md`
