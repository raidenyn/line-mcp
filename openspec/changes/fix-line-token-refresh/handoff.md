# Handoff — fix-line-token-refresh

## Change

- Change id: `fix-line-token-refresh`
- Change folder: `openspec/changes/fix-line-token-refresh/`

## State

- Current task: none, all tasks implemented; the apply receipt, `verify.md` and finalize are not written
- Branch: `fix/line-auth-expiry`, not pushed
- Tasks: 4 of 4 complete

## Verified

- `pnpm exec vitest run packages/line-client/src/client.test.ts` — 149 passed
- `pnpm run test:smoke` — 93 passed
- Batched planning review: 2 rounds, clean. Code review: 2 rounds, no critical or high finding, all low findings fixed.
- The verify gate flagged `client.test.ts` because a test was added after a failed run (the failure was the 10 ms timing test in `regex-executor.test.ts`). An independent reviewer accepted the change: 19 added lines, none removed. Name this in the PR.

- `./verify task-end` on the final commit: not green. `packages/bank-mcp/src/regex-executor.test.ts` (10 ms budget, untouched here) failed at load 20-30 on 6 cores; it passes alone. All checks passed one commit earlier.
- `ledger_status stores each bank message once` failed once in a loaded gate run (0 rows instead of 3). It passed 5 of 5 alone and in the next gate run; the cause is not proven.

## Remaining

- Run `./verify task-end` again on a quiet machine; it is required before a push.
- Write `apply.md`, run `openspec-verify-change`, then open the PR (title `fix(line-client): make the LINE token refresh work`, closes #49) and finalize.
- After release: update the deployed image tag, then look for `[LINE] Token refreshed, valid for <h> h` in the log.

## Risks

- No refresh with real credentials was observed. `[LINE] Token refresh failed: status <n>` in the log would show that LINE wants something more.
