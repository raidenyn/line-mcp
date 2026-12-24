## Why

Four production functions score 73, 52, 43 and 41 against the cognitive complexity limit of 15. They are frozen in `biome.json`, so they cannot grow, but they stay hard to read and change, and the high limit of their files lets other functions in those files grow unseen. Issue #217 brings these four under the limit now that #216 enforces it.

## What Changes

- `checkWrite`, `completeLogin`, the handler of `list_transactions` and `planAction` are each split by responsibility into functions that score 15 or less, inside their files.
- `biome.json`: the entries of `template-check.ts`, `list-transactions.ts` and `manage-accounts.ts` are removed; the limit of `client.ts` goes from 52 to 24, the score of `walkHistory`, which is out of scope.
- New tests cover the moved branches that had none: in the QR login its failures, PIN polling, certificate rejections, the abort signal and superseded logins; in the template check overlap pairs, unread messages and failing templates; one-sided periods and the texts of refused arguments in `list_transactions`; single fields and a single day in `manage_accounts`.
- No behaviour, tool contract, exported name or dependency changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement changes, so the change declares `skip_specs: true`.

## Impact

- Code: `packages/bank-mcp/src/ledger/template-check.ts`, `packages/bank-mcp/src/tools/list-transactions.ts`, `packages/bank-mcp/src/tools/manage-accounts.ts`, `packages/line-client/src/client.ts`, `biome.json`.
- Tests: `packages/line-client/src/client.test.ts`, `packages/bank-mcp/src/ledger/template-check.test.ts`, `packages/bank-mcp/src/tools/list-transactions.test.ts`, `packages/bank-mcp/src/tools/ledger-tools.test.ts`.
- Release: none. The commits are `test` and `refactor`.
