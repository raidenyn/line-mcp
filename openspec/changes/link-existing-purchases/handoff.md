# Handoff — link-existing-purchases

## Change

- Change id: `link-existing-purchases`
- Change folder: `openspec/changes/link-existing-purchases/`

## State

- Current task: `none — all tasks complete`; the whole-branch apply review ended in round 4 with no open critical or high finding; next are the apply receipt, verify and finalize
- Head commit: the commit that adds this text, on `feat/258-link-existing-purchases-and-undo-incorre`
- Tasks: `8` of `8` complete

## Verified

- `openspec validate --all --strict` — 14 passed
- `node .agents/harness/verify-gate/cli.mjs run task-end` at the tree of 7a3f00d — lint, complexity, OpenSpec, rules and tests passed
- `./verify task-end` on the clean checkout — the Verify command of task 3.1, run on the commit that adds this text
- The Verify command of every other task passed; the results are in `tasks.md`
- Whole-branch apply review by claudeAgent/claude-opus-5-6#medium — round 1: 4 low; round 2: 1 low; round 3: none; round 4 (tests added after verify): 5 low, deferred
- The verify gate twice refused to count a pass because a new test file changed after a failed run; each time a
  reviewer that edited nothing accepted the change: unused code and an equivalent assertion in
  `ledger/statement-links.test.ts`, an unused import in `tools/linked-purchases.test.ts`

## Remaining

- The apply receipt, verify and finalize with the pull request

## Risks

- The change is larger than the estimate of the task (~950 lines, 16 files), mostly because of the tests.
- `ledger/statement-links.test.ts` was written after `ledger/statement-links.ts`; its tests were checked by breaking
  the source and seeing them fail.
- A row with changed evidence whose tie the owner calls right stays on the review list; no action accepts the new message in place.
