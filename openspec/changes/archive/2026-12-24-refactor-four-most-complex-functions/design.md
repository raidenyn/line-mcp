## Context

The scores, the evidence and the constraints are in `brainstorm.md`. All four functions are private or keep their exported signature, so nothing outside their files changes, except four test files and `biome.json`.

## Goals / Non-Goals

**Goals:** every function that comes out of the four scores 15 or less; each file's limit equals its highest score; behaviour stays the same, including log lines, the order of validation errors and the handling of a superseded login.

**Non-Goals:** the other functions above 15 (`walkHistory` 24, `sendRequest` 23 and `request` 17 in the same `client.ts`), new files, fixes of odd behaviour, shared helpers across tools.

## Decisions

### `completeLogin` (`client.ts`)

A `LoginAttempt { generation, authSessionId, signal }` replaces the separate parameters. `completeLogin` becomes the sequence of four steps:

| Method | Responsibility |
|---|---|
| `waitForQrScan` | polls until the QR code is scanned |
| `verifyCertificate` | answers whether LINE accepted the certificate |
| `confirmPin`, with `waitForPinEntry` | gets the PIN, hands it to the waiting call and polls until it is entered |
| `establishSession` | exchanges the session for tokens and identity keys and stores them |

`isSuperseded(attempt)` compares generations. The rule for it: **after every `await`, check before the next request, log line or change of state.** One log line is the exception: `checkQrCodeVerified failed` is written before the check, as today. The rule includes the `await` of a helper in `completeLogin` and `confirmPin`, although the helper checked too: the return itself takes microtasks in which a newer `login()` can start. A helper returns normally when superseded, and the caller's check ends the login. Alternative: throw a private "superseded" error. Rejected: it would reach the `.catch` of `login()` and add a second kind of failure there.

`isCertificateRejection(err)` is a function of the module, next to the error classes.

### `checkWrite` (`template-check.ts`)

| Function | Responsibility |
|---|---|
| `newTallies` | a tally per active template |
| `runTemplate` | one template on one text, with failure counting; `'failed'` for a failure or a stopped template |
| `readMessage` | all templates on one message: `{ reads, unchecked, unknown }` |
| `addOverlaps` | overlap pairs of one message |
| `addNewlyRead`, `addTransactionChange` | what one message changes in the ledger |

`checkWrite` keeps the loop, the counters and the answer. `runTemplate` still throws the errors that are not the template's fault. The ledger results are collected in one `LedgerChanges` object, filled in place, as the maps were before.

### Handler of `list_transactions` (`list-transactions.ts`)

`parseRequest` (with `refuseUnknownArguments`) checks the arguments; the handler resolves the filter, checks the ids and refreshes; `readAnswer` (with `pageAckToken`) reads and builds the answer. `readAnswer` is not `async`: everything it reads shows one state of the ledger. The order of the checks stays: unknown arguments, `filter`, `transaction_ids`, `order`, `include_raw_text`, `include_changes`, `include_summary`, `limit`, `cursor`, then the names in the filter, then the ids.

### `planAction` (`manage-accounts.ts`)

One function per action with fields to check, `planAddSource` to `planRequestRange`, holding the body of its `case` unchanged. The `switch` stays, so TypeScript still proves that every action is handled; `list_sources` and `get_settings` stay inline, being one call each. Alternative: a table of functions. Rejected: same score, larger diff.

### Tests first

Moved branches without a test get one on the unchanged code, in a commit before the refactoring. A new test must pass before and after; a test that fails before describes something else and is wrong.

## Risks / Trade-offs

- [A check for a superseded login is lost or comes too late] → a test per waiting point; each check was disabled in the prototype and a test failed.
- [Validation order changes unnoticed, as tests rarely send two bad fields] → bodies move unchanged, and the order above is part of the review.
- [The diff of `manage-accounts.ts` looks large] → `git diff --color-moved=dimmed-zebra --color-moved-ws=allow-indentation-change` shows the moved lines.
- [Helpers return some microtasks later than inline code] → only the order inside one login attempt could depend on it, and the check after each await covers a newer login.

## Migration Plan

None. Rollback is a revert.

## Open Questions

None.
