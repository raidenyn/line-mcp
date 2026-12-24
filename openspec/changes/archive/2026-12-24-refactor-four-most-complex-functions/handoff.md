# Handoff — refactor-four-most-complex-functions

## Change

- Change id: `refactor-four-most-complex-functions`
- Change folder: `openspec/changes/refactor-four-most-complex-functions/`

## State

- Current task: `none — all tasks done, next: whole-branch review, apply receipt, verify, finalize`
- Head commit: `875e590` on `refactor/217-refactor-the-four-most-complex-functions`
- Tasks: `9` of `9` complete

## Scores

Measured with `pnpm run complexity <file>`, limit 15.

| Function | Before | After | Split out, with scores |
|---|---|---|---|
| `checkWrite` (`template-check.ts`) | 73 | 14 | `readMessage` 11, `addOverlaps` 10, `addTransactionChange` 9, `runTemplate` 7, `newTallies` and `addNewlyRead` below 2 |
| `completeLogin` (`client.ts`) | 52 | 6 | `waitForQrScan` 14, `waitForPinEntry` 10, `verifyCertificate` 6, `establishSession` 3, `isCertificateRejection` 3, `confirmPin` 2, `isSuperseded` below 2 |
| handler of `list_transactions` | 43 | 4 | `readAnswer` 7, `refuseUnknownArguments` 6, `parseRequest` 4, `pageAckToken` 2 |
| `planAction` (`manage-accounts.ts`) | 41 | below 2 | `planUpdateSource` 5, `planAddSource` 4, `planUpdateSettings` 4, `planUpdateCard` 3, `planListAccounts` 2, `planUpdateAccount` 2, the other five below 2 |

Scores of 0 and 1 are not printed ("below 2").

| File in `biome.json` | Limit before | Limit after |
|---|---|---|
| `packages/bank-mcp/src/ledger/template-check.ts` | 73 | entry removed (highest 14) |
| `packages/line-client/src/client.ts` | 52 | 24 (`walkHistory`, out of scope) |
| `packages/bank-mcp/src/tools/list-transactions.ts` | 43 | entry removed (highest 7) |
| `packages/bank-mcp/src/tools/manage-accounts.ts` | 41 | entry removed (highest 5) |

## Verified

- `./verify` — passed after each task
- One `./verify` after the `list_transactions` split failed while the machine's load average was about 19; the same tree passed on the next run. The failing test was not captured.

## Remaining

- Whole-branch review, apply receipt, verify, finalize

## Risks

- See `design.md`, Risks
