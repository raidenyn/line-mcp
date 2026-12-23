# Handoff — ingest-bank-messages

## Change

- Change id: `ingest-bank-messages`
- Change folder: `openspec/changes/ingest-bank-messages/`
- Task: https://github.com/raidenyn/line-mcp/issues/133 (key `expense-ledger/m1-ledger/3`)

## State

- Current step: all tasks are implemented. Next is the whole-branch review of the apply step, then `apply.md`, verify and finalize.
- Branch: `feat/133-ingest-new-bank-messages-as-transactions`
- Tasks: 9 of 9 complete

## Verified

- Planning reviews, all by claude-opus-5-6 at medium, each ended clean: proposal 4 rounds, design 2, specs 2, tasks 1, plan 2. The low findings of the last rounds are fixed too.
- `pnpm exec openspec validate ingest-bank-messages --strict` — valid
- The code blocks of `plan.md` were applied task by task in a throwaway copy outside the repository. Before the plan review every "See them fail" command failed as described and every "See everything pass" command passed. After the review fixes the changed tasks 1.1, 2.1 and 4.1 passed again; the others are unchanged.
- The LINE route counts in task 3.2 were measured against the mock, not calculated.

- `./verify task-end` at 9a87881 on a clean checkout: passed. Change size: 28 files, 1628 insertions, 78 deletions without docs and planning files; 16 code files (846 changed lines), 12 test files (860).

## Remaining

- The apply review, the receipt, verify, finalize and the pull request.

## Risks

- Size: about 1,600 lines of code and tests against the task's ~1,000. `openspec/decision-policy.md` has no size stop for a conductor run; name the size in the pull request.
- To report in the pull request: the ledger reads dates and amounts itself, not through `parseTransaction`; a failed fetch is only logged until "Report a failed catch-up and refresh hourly"; messages recorded before a chat has templates stay unread until the re-read task of the milestone.
