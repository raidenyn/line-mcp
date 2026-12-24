Planning: detailed

# LINE Token Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans to implement this plan task by task.

**Goal:** A LINE login renews its access token by itself instead of ending with the first one.

**Architecture:** `LineClient.request()` becomes a wrapper over `sendRequest()`. The token refresh uses `sendRequest()`, and the wrapper renews the token and repeats a request once when LINE demands it.

**Tech Stack:** TypeScript, vitest, the in-repo LINE mock server

**Spec:** `design.md` (decisions D1-D8), `specs/line-session-refresh/spec.md`, `specs/line-message-read/spec.md`

## Global Constraints

- No token, certificate or MID in any log line or error message.
- `AuthData`, the stored record and the public exports do not change; no new dependency.
- Do not touch `packages/line-client/assets/ltsm/`.
- Conventional Commits.

## Review Focus

- Several requests rejected with 119 at once: one refresh, all repeated (Task 2).
- A second client that still holds the replaced token: takes the renewed pair, no second refresh (Task 2).
- A refresh that finishes while another request is being signed: the header matches the signed token (Task 1).
- HTTP 200 without a usable token: the stored login is not overwritten (Task 1).
- 119 again after the repeat: no loop (Task 2).

Tasks 1 and 2 change the same file and run in order. After Task 1 the smoke suite fails, because the mock still forbids the headers; Task 3 restores it. No push between Tasks 1 and 3.

---

## Task 1: Authorized, signed refresh (tasks.md 1.1)

**Files:** `packages/line-client/src/client.ts`, `packages/line-client/src/client.test.ts`

**Interfaces, produced:**
- `private sendRequest<T>(path: string, args: unknown, opts): Promise<T>` — today's `request()` body; the access token read at its start is both signed and sent
- `private renewAccessToken(): Promise<{ failedStatus: number | null }>` — lock, refresh, apply; no expiry check
- `refreshOutcome()` keeps its signature: the expiry check, then `renewAccessToken()`

- [ ] **Step 1: Failing tests**, in a new `describe('LineClient — token refresh request')`:
  - sends `x-line-access` with the old token and `x-hmac: fake-hmac`; `signForAccount` is called with that token, `/api/auth/tokenRefresh` and `{"refreshToken":"rt"}`
  - an already expired token sends the same refresh
  - an enveloped success is used for the next request and reported through `onTokenRefreshed` with both tokens
  - no `refreshToken` in the answer: the current one is kept
  - `apiOk({})`, `apiOk({ accessToken: '' })`, `apiOk({ accessToken: 'x', refreshToken: 1 })`, a top-level `{ accessToken }` and a non-JSON body: `refreshFailedStatus` 502, callback not called, next request uses the old token
  - code 10202 with HTTP 400 and with HTTP 200: 503. `apiErr(10201, …)` with HTTP 200: 400
  - the log names the status of a failure and the lifetime of a success, and contains no token
  - a refresh finishing while another request is being signed does not change that request's `x-line-access`
- [ ] **Step 2:** Move the existing refresh stubs to the envelope (`apiOk({ accessToken, … })`). The test "header token matches the signed token during an overlapping refresh" and the new signing test must hold back the signature by request path (`getRecentMessagesV2`), not by call order, because the refresh is now signed too. Run `pnpm exec vitest run packages/line-client/src/client.test.ts`; the new tests fail.
- [ ] **Step 3:** Implement D1-D4 and D7.
- [ ] **Step 4:** Run the same command; all pass. Commit `fix(line-client): sign and authorize the LINE token refresh`.

## Task 2: Refresh demanded by LINE (tasks.md 1.2)

**Files:** as Task 1

**Interfaces, consumed:** `sendRequest`, `renewAccessToken` from Task 1.
**Produced:** `private static readonly lastRenewals: Map<string, { replaced: string; accessToken: string; refreshToken: string }>`

- [ ] **Step 1: Failing tests**, in `describe('LineClient — refresh demanded by LINE')`. The demand is HTTP 400 `{"code":10051,"message":"RESPONSE_ERROR","data":{"code":119}}`:
  - the request is repeated with the renewed token and its result returned; also when the demand comes with HTTP 200
  - a second demand: rejects, one refresh, two attempts
  - parallel demands from `listChats()`: one refresh
  - `getMessagesBetween`: refresh HTTP 400 → `session_expired`; HTTP 500 → `unavailable`, also when the demand came with HTTP 401; rejected fetch → `unavailable`
  - a second client built from the old auth after the first finished: no second refresh, uses the renewed token
  - `listChats()` with a refused refresh rejects with `LINE session expired; log in again`
  - an abort during the demanded refresh: aborted result, no repeat
  - an abort while the demand is being read: no refresh
  - a demand while the QR login still fetches its identity: no refresh, the login fails
- [ ] **Step 2:** Run `pnpm exec vitest run packages/line-client/src/client.test.ts`; the new tests fail.
- [ ] **Step 3:** Implement D5 and D6.
- [ ] **Step 4:** Run again; all pass. Commit `fix(line-client): renew the token when LINE demands it`.

## Task 3: Mock server (tasks.md 2.1)

**Files:** `tests/support/mock-line-server/server.ts`, `contracts.ts` and `state.ts` beside it, `tests/smoke/mock-line-contract.test.ts`

- [ ] **Step 1: Failing contract tests:** a refresh without `x-line-access` gets 401 code 10004 `REQUEST_NEED_LOGIN`; without `x-hmac`, or with a wrong one, 400 code 10005; a signed refresh gets the pair under `data`. Existing refresh tests send signed requests through `signedPost`.
- [ ] **Step 2:** Implement D8 in the refresh branch and in `handleRefresh` (`lineOk`).
- [ ] **Step 3:** Run `pnpm run test:smoke`; all pass. Commit `test(line-client): require the real refresh request in the LINE mock`.

## Task 4: Documents (tasks.md 2.2)

**Files:** `specs/LINE_Chrome_API_Specification.md`, `docs/ARCHITECTURE.md`

- [ ] **Step 1:** §4.1: the two required headers, the envelope, the gateway error codes 10004, 10005, 10201 and 10202, and the demand by code 119. Say which facts come from the live probe and which from the bundle.
- [ ] **Step 2:** `docs/ARCHITECTURE.md`: refresh is signed, on demand below 24 hours or on code 119, and logged.
- [ ] **Step 3:** Run `pnpm run verify`; it passes. Commit `docs: describe the LINE token refresh as LINE expects it`.
