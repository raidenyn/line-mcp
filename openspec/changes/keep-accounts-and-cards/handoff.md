# Handoff — keep-accounts-and-cards

## Change

- Change id: `keep-accounts-and-cards`
- Change folder: `openspec/changes/keep-accounts-and-cards/`
- Task: https://github.com/raidenyn/line-mcp/issues/138 (key `expense-ledger/m1-ledger/8`)

## State

- Current step: planning is complete; apply starts on the conductor's instruction
- Branch: `feat/138-keep-accounts-and-their-cards`
- Tasks: 0 of 5 complete

## Verified

- `openspec validate keep-accounts-and-cards --strict` — valid
- The tests of `plan.md` were run in a throwaway copy at `7e8c902` with a working implementation, and pass.
- `pnpm run verify` on that copy, twice: 1611 of 1612 passed. Each time one 10 ms timing test of `regex-executor.test.ts`
  failed, a different one; that file is not touched here and passes alone (3 of 3 runs). One run of `7e8c902` itself passed.

## Remaining

- Tasks 1.1 to 3.2, then verify, finalize, pull request.

## Risks

- Name in the pull request: the calls listed under "Decided without you" in `brainstorm.md`.
- `regex-executor.test.ts` measures milliseconds and fails now and then on a busy machine, as the last three pull requests
  report. The gate needs a passing run: run it again when only that file fails.
