## Context

The evidence, the constraints and the choice of approach are in `brainstorm.md`. Issue #307 fixes which file takes what. This file settles how the parts hold state and reach each other.

## Goals / Non-Goals

**Goals:** nine files with one job each; every function at 15 or less; the login in use held in one place; no difference a caller, a log reader or LINE can see.

**Non-Goals:** fixing behaviour that looks wrong (the renewal state shared by the process, the PIN poll that goes on after ten attempts), the queue per account, `signer.ts`, a smaller public class.

## Decisions

### Parts

| File | Exports inside the package | Imports at run time |
|---|---|---|
| `types.ts` | the types of the issue's table, `RawMessage` included | nothing |
| `errors.ts` | `LineHttpError`, `LineApiError`, `LineNotAuthenticatedError`, `SESSION_EXPIRED_MESSAGE`, `classifyLineReadError`, `isCertificateRejection`, `isRefreshDemand`, `refreshFailureStatus`, `isTransientStatus`, `abortedReadResult` | nothing |
| `transport.ts` | `LineTransport`, `DEFAULT_LINE_API_BASE_URL`, types `RequestOptions`, `ReadRequest` | `errors`, `signer` |
| `session.ts` | `LineSession` | `errors` |
| `login.ts` | `LineLogin`, `PendingLogin` | `errors`, `signer` |
| `contacts.ts` | `LineContacts` | nothing |
| `history.ts` | `LineHistory` | `errors` |
| `media.ts` | `getImageBuffer(fetchFn, url)` | nothing |
| `client.ts` | `LineClient` | all parts but `errors` |

Classes get their parts in the constructor and import them by type only. That keeps the two-way relation of `session.ts` and `login.ts` out of the module graph at run time.

`index.ts` takes each name from the file that owns it. It exports the same names as before; `LineApiError` stays inside the package. `LineClient` keeps private members, so TypeScript still treats it as a nominal type.

### State

| State | Owner | Who else uses it |
|---|---|---|
| login in use | `LineSession.auth` | `LineLogin` replaces it, `LineContacts.getProfileDisplayName` reads its `mid` |
| renewals running and last finished, per `mid` | constants of the module `session.ts` | nobody |
| running login, its error, its PIN | `PendingLogin` | `LineLogin` writes it; `LineSession` reads it before a request, marks the PIN as shown and clears an old error |
| completed login, PIN resolver, abort controller, generation | `LineLogin` | `LineClient.getCompletedAuth` |
| names of contacts | `LineContacts` | `LineHistory` through `nameOf` and `resolveContactNames` |
| page size of the typed read | `LineHistory.rangePageSize` | tests |

After a login, `LineLogin.completedAuth` and `LineSession.auth` are the same object, as today: a renewal changes it in place, and `getCompletedAuth()` shows the new tokens.

### Timing

The order of awaits is behaviour here: a second `login()` can start at every `await`.

- `LineTransport.send` takes the login as an argument and reads its fields before its first `await`, as `sendRequest` does now. `LineSession.send` is not `async` and passes `this.auth` at the moment of the call.
- In `request`, the check `auth !== this.auth` after a renewal stays in `request`, directly before the repeat. Only the two throws for a failed renewal move out, into the synchronous `throwIfNotRenewed`. Alternative: an `async` helper for the whole renewal. Rejected: its return takes a microtask, in which a new login could start, and the repeat would be sent with another session.
- The checks for a superseded login move unchanged.
- The methods of `LineClient` are not `async` and return the promise of the part, so a call takes no extra turn.

### Splitting the three functions

- `classifyLineReadError`: `classifyHttpError` and `classifyApiError`, called inside its `try`, because reading a broken error object can throw.
- `walkHistory`: `oldestOf` finds the boundary, `stopAfterPage` holds the progress guard for one page, `stopOfWalk` names the reason for the end. The loop keeps the requests and the abort checks. When `stopAfterPage` ends the walk with no new message, `keepNonAdvancing` adds an empty list, so one branch serves both stops.
- `request`: `throwIfNotRenewed`, see Timing.

### Tests

Each `describe` block moves whole to the test file of the part it tests. The cases still go through `LineClient`; only `classifyLineReadError` is called directly. The three places that reach private members go through `client.session` and `client.history`.

Helpers used by several files go to `tests/support/line-client-fixtures.ts`, which imports the package by type only, so it loads no second copy of the code. `vi.mock('./signer')` works per file and is repeated in each file whose cases send signed requests (`contacts`, `history`, `session`, `login`, `transport`).

The source moves before the test file is divided. So the old test file, with only the three private accesses changed, proves the new source.

## Risks / Trade-offs

- [A moved line is changed by accident] → the old test file runs against the new source first; the reviewer reads the source commit with `git diff --color-moved=dimmed-zebra --color-moved-ws=allow-indentation-change`.
- [A case is lost when the tests are divided] → the lists of names before and after are compared, 202 each.
- [A test passed only because an earlier case left a spy or a login behind] → CI isolates files, and the prototype's divided files pass alone.
- [A rewritten route table answers differently] → parts are compared in the same order as the old conditions, and the assertions stay.
- [`git blame` loses the history of moved lines] → accepted; `git blame -C` finds it.

## Migration Plan

None. Rollback is a revert.

## Open Questions

None.
