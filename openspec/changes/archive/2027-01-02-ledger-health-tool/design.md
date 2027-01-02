## Context

The owner's decisions, the assumptions with their evidence and the rejected alternatives are in `brainstorm.md`. This file fixes the contract between the three packages.

## Goals / Non-Goals

**Goals:**
- A tool that a script may call at any time, and that cannot write for any input.
- An answer that shows one stale source among fresh ones without naming it.

**Non-Goals:**
- Renewing a token, fetching messages, or saying which source is stale: `ledger_status` does that.

## Decisions

### `checkLineSession` in `@raidenyn/line-client`

`checkLineSession(auth, { fetch?, lineApiBaseUrl?, signal? }): Promise<LineSessionState>` with `LineSessionState = 'alive' | 'session_expired' | 'renewal_due' | 'unavailable'`. It builds a `LineClient` without a refresh callback and calls its new method `checkSession(signal)`, which sends `TalkService/getProfile` once through `sendRequest`: not through `request`, which renews on demand, and without `refreshOutcome`, which renews ahead of expiry. It never throws. It is raced against the signal, as `getMessagesBetween` is, because signing waits in a queue that does not know the signal; after an abort nothing is sent.

| Answer of LINE | State |
| --- | --- |
| a profile with the `mid` of the credentials | `alive` |
| nested code 119 | `renewal_due` |
| what `classifyLineReadError` calls `session_expired`: HTTP 401, or code 10051 with nested code 8 | `session_expired`; but HTTP 401 when the token's own expiry has passed is `renewal_due`, because LINE may still accept the refresh token. An expiry that cannot be read counts as not passed |
| anything else: another code, a network error, an aborted signal, a profile of another account | `unavailable` |

It stands beside `createLineClient` and not on `LineReadClient`, so that existing implementations of that interface stay valid, and takes no callback, so that a caller cannot make it store anything.

### The dependency of the bank tools

`BankToolDeps` gets `checkLineAuth(principal): Promise<LineSessionState>`. The composed server resolves the credentials of the principal by `authProvider.resolveCredentials` and calls `checkLineSession` with a limit of 10 seconds; no stored credentials are `session_expired`, as in the ledger's source port.

### The tool

`registerLedgerHealth` takes `{ ledger: Pick<LedgerStore, 'listSources'>, checkLineAuth }` instead of all `BankToolDeps`, so the compiler keeps the refresher, the message reader and every write of the store out of its reach. Its input is a loose object with the one field `check_line_auth`; any other field and a value that is not a boolean are `invalid_argument`, checked first. Its annotations are `readOnlyHint: true` and `openWorldHint: true`, because it can ask LINE. So a caller who sends `owner` or `source_id` is refused and not silently answered with something else.

The state comes from `listSources(principal.subject)`. Its `setup_required` is turned into `unconfigured`; every other error goes to the envelope. Only sources for which `isLineSource` holds are counted. A recorded failure is counted as `line_session_expired` when it has that code, else as `unavailable`; its message and time are not returned.

`checkLineAuth` runs only when asked, for the same principal, also before setup, because a sign-in does not depend on a source. When it throws, `line_auth` is `unavailable` and the stored part is still answered. `session_expired` is shown as `line_session_expired`, the name the ledger uses in `last_error`.

### What the times mean

`last_caught_up_at` changes only after a successful catch-up, by the server's timer (`BANK_REFRESH_INTERVAL_MS`, an hour by default) or by a refreshing tool. So an old `oldest_caught_up_at` means that at least one chat was not read since then, and a recent one does not say that LINE answers now. The guide says so, and gives the two Hermes commands.

### Skill

Every bank tool is called in a skill, and a test checks it. `on-board-owner` ends with "the ledger is ready", so the call goes there: after the review the agent looks whether every chat was caught up before it says so.

### Tests

- `packages/line-client/src/client.test.ts`: each row of the table, one request, no call of `tokenRefresh`, also with a token close to expiry, and unchanged credentials.
- New `tools/ledger-health.test.ts` over a real MCP client in memory: annotations, the states, a standalone account, differing times, recorded failures, two owners, the exact fields, refused arguments, every table unchanged and no call of the refresher or reader.
- `tests/smoke/mock-line-smoke.test.ts`: the compiled server over HTTP. The default call reaches no LINE route, the check reaches `getProfile` once and no refresh, and the ledger and the stored sign-in keep their bytes.
- `tests/smoke/displaced-session.test.ts`: the check says `line_session_expired` for a displaced session.

## Risks / Trade-offs

- [LINE's answer to an access token that was renewed by another request at the same moment is a refusal, so the check can once say `line_session_expired` wrongly] → renewals are about twice a day and the window is one request; the guide says to repeat the check before alarming the owner.
- [`renewal_due` leaves open whether the sign-in is alive] → the guide says so; the next fetch renews the token, and its failure is counted in `last_errors`.
- [A script that checks often sends many requests to LINE] → the check is off by default and is one request.

## Migration Plan

None. A rollback removes the tool.

## Open Questions

None.
