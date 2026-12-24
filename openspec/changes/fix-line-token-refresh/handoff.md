# Handoff — fix-line-token-refresh

## Change

- Change id: `fix-line-token-refresh`
- Change folder: `openspec/changes/fix-line-token-refresh/`, archived by the ship flow

## State

- Current task: none, 4 of 4 complete; the ship flow (archive, pull request, head review) is running
- Branch: `fix/line-auth-expiry`

## Verified

- `./verify task-end` passed all checks at `bbc082f`; see `verify.md` for the run on the shipped tree.
- Planning review: 2 rounds, clean. Whole-branch review: 4 rounds, clean, every low finding fixed.
- The gate asked for an acceptance because `client.test.ts` changed after a failed run. The failures were a 10 ms timing test in `bank-mcp`, since fixed on `main` by #202. An independent non-editing reviewer decided on the acceptance.

## Remaining

- Release, then update the image tag of the deployment and look for `[LINE] Token refreshed, valid for <h> h` in the log.

## Risks

- No refresh with real credentials was observed. `[LINE] Token refresh failed: status <n>` in the log would show that LINE wants something more.
- `ledger_status stores each bank message once` failed once in a loaded gate run and never again; the cause is not established.
