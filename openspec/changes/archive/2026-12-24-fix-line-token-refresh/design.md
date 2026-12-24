## Context

`LineClient.refreshOutcome()` refreshes when the access token's JWT has less than 24 hours left. It calls `fetch` directly with the base headers only. The gateway checks, in order, `x-line-access` (code 10004), `x-hmac` (10005), then the tokens; see the evidence in `brainstorm.md`. The refresh is best-effort, so its failure was invisible until the access token expired.

Clients are short-lived (one per MCP request) but the sync loop and overlapping requests hold several clients with copies of the same credentials. `refreshLocks` (static, keyed by MID) lets overlapping refreshes share one call.

## Goals / Non-Goals

**Goals:**
- A stored login renews itself until LINE revokes it or its refresh token expires.
- A failed refresh is visible in the log and never damages the credentials.

**Non-Goals:**
- Changing the stored credential format or the 24-hour lead.
- A background keep-alive. An expired access token is still sent with the refresh, as the extension does after a long pause.
- Retry loops with backoff. The next request tries again, and there are 24 hours of them.
- Reclassifying other LINE kick-out codes (for example 8, `NOT_AUTHORIZED_DEVICE`).

## Decisions

**D1. One request path.** `request()` becomes a wrapper over `sendRequest()`, which holds today's body. The refresh calls `sendRequest('/api/auth/tokenRefresh', { refreshToken })`, so `args` widens to `unknown`. It passes no abort signal: other callers may be waiting for the same refresh.

**D2. The signed token is the sent token.** `sendRequest()` reads the access token once and uses it for both the signature and `x-line-access`. Today only the typed read does this; any other request would send a mismatched pair if a refresh finished while it was being signed.

**D3. Validate, then change.** `accessToken` must be a non-empty string and `refreshToken`, when present, too. Only then are the credentials changed and `onTokenRefreshed` called. LINE may omit `refreshToken`; the current one is then kept.

**D4. Failure statuses.** The outcome stays `{ failedStatus: number | null }`:

| Answer | `failedStatus` | Transient |
|---|---|---|
| non-2xx | the HTTP status | 5xx and 429 |
| code 10202 `AUTH_RETRY_REQUIRED`, any status | 503 | yes |
| any other error code with HTTP 200 | 400 | no |
| success without a usable token; a missing or non-numeric `code`; a body that is not a JSON object | 502 | yes |

Rejections of `fetch`, of the signer and of `onTokenRefreshed` propagate. `sendRequest()` therefore needs to tell a rejected `fetch` from an unusable body; the refresh wraps only its body handling in the 502 case.

**D5. Demanded refresh.** `request()` catches a `LineHttpError` with `lineNestedCode` 119 or a `LineApiError` with `nestedCode` 119, only for paths under `/api/talk/thrift/Talk/` and only when the login is complete (`wrappedNonce` set). Then:
- the client's token already differs from the one sent: repeat the request;
- else, after `opts.read?.signal?.throwIfAborted()`, renew. Success: repeat; `sendRequest()` checks the signal again before its `fetch`. Transient failure: throw `LineHttpError(failedStatus, "/api/auth/tokenRefresh")`, which is `unavailable` even when the demand itself was HTTP 401. Refusal: throw `LineNotAuthenticatedError(SESSION_EXPIRED_MESSAGE)` with the original as `cause` (`session_expired`).

The request is repeated once; a second 119 is thrown as is. If a new login replaced the credentials meanwhile, the original error is thrown.

**D6. Finished refreshes.** A static `lastRenewals` map keeps, per MID, the last renewed pair and the access token it replaced. A client about to refresh that still holds exactly that replaced token takes the renewed pair without a network call. Matching the exact old token keeps unrelated sessions of the same MID apart. A refresh that returns the same access token is not recorded. The record is made before `onTokenRefreshed` runs.

**D7. Logging.** Failures: `[LINE] Token refresh failed: status <n>`, or `[LINE] Token refresh failed: no answer` when the request itself failed. Success: `[LINE] Token refreshed, valid for <h> h`. Integers only.

**D8. Mock server.** The refresh route leaves `PRE_AUTH_ROUTES` and its own branch in `server.ts`, and takes the normal header and signature checks. A new rejection kind `need_login` (401, 10004) applies to the refresh route only; other routes keep `missing_auth_header`. The refresh route requires the seven common headers, `x-line-access` and a valid HMAC, still forbids the long-poll headers, answers a missing access token with 401 code 10004, and wraps its success in the envelope. It accepts an expired access token.

## Risks / Trade-offs

- [No real refresh was observed] → the request matches the extension and passes the gateway's header and signature checks; the log shows the first real outcome. A manual check after deployment is the final proof.
- [A login whose access token expired long ago] → the refresh is tried anyway; if LINE refuses it, one new login is needed.
- [Repeating a request] → the client only reads, so a repeat has no side effect.

## Migration Plan

None. Stored logins are used as they are. Rollback is the previous image.
