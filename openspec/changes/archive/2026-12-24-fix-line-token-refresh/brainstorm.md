## Design Summary

LINE logins last only as long as the first access token because the client's token refresh has never worked. `LineClient` sends `POST /api/auth/tokenRefresh` without `x-line-access` and `x-hmac`; the gateway rejects that before looking at the refresh token, and the client drops the failure without a log line. The refresh token itself lives about a year, so this is our defect and not a LINE limit.

Fix, all in `packages/line-client/src/client.ts`:

1. Send the refresh through the same signed request path as every other call, unwrap the `{ code, message, data }` envelope, and validate the new token before changing any credential.
2. Renew and repeat a Talk request once when LINE demands it (`MUST_REFRESH_V3_TOKEN`, nested code 119), as the Chrome extension does.
3. Log every refresh outcome without credentials.

The LINE mock server, its contract tests and `specs/LINE_Chrome_API_Specification.md` §4.1 describe the same wrong request and are corrected.

## Outcome

Outcome: ready
Authority: routine reuse. Precedents: the signed `request()` path in `packages/line-client/src/client.ts` and the Chrome extension 3.7.2 bundle, in git at `be9d868^:specs/raw/main.js`. The owner asked on 2026-12-23: "If it's something we can fix on our side - use openspec fast forward to make the changes."
Assumptions:
- The gateway needs `x-line-access` on a refresh — live probe on 2026-12-23 with a fake refresh token and no credentials: today's request, and a signed one without the header, both got HTTP 401 `{"code":10004,"message":"REQUEST_NEED_LOGIN"}`.
- The gateway needs a valid `x-hmac` — same probe with a fake access token: unsigned or wrongly signed got HTTP 400 `{"code":10005,"message":"REQUEST_INVALID_HMAC"}`; signed with our signer it passed that check and got HTTP 400 code 99999 (the tokens were fake).
- The response is enveloped — the extension posts the refresh through its gateway client, whose response interceptor returns `data.data` (bundle lines 91361 and about 91545).
- LINE can demand a refresh before the JWT expires — the extension handles Talk code 119 by renewing and repeating the request (lines 86467-86479).
- Not proven: a refresh with real credentials. No LINE session is available in this environment. See Open Questions.
Constraints: `AGENTS.md` (Hard rules: no edits under `packages/line-client/assets/ltsm/`, no npm publish; bug fix needs a spec or a regression test); structural changes update `docs/ARCHITECTURE.md` in the same PR; no credentials in logs (`openspec/specs/line-message-read/spec.md`, "Failure messages carry no secrets").

## Approach and alternatives

One viable approach: match LINE's own client. Asking for longer-lived access tokens is not possible, and keeping sessions alive with extra traffic would not avoid the broken refresh.

## Key Decisions

- Reuse the signed request path for the refresh rather than add a second signer call, so headers and envelope handling cannot drift apart again.
- Keep the 24-hour lead before expiry. The extension uses `durationUntilRefreshInSec` (about 65 % of the lifetime), but storing it would change the persisted credential format, and code 119 covers an earlier demand by LINE.
- Refresh stays best-effort before a request: a failed refresh does not block a request the current token can still serve.
- When LINE demands a refresh and refuses it, the failure is `session_expired`, because only a new login helps.
- A client that still holds the token a finished refresh replaced takes over the renewed pair instead of spending the old refresh token again.

## Work decisions

Design: detailed — concurrent refreshes and failure classification could be built in incompatible ways from the summary alone.
Planning: detailed — the decision policy has no tasks-only opt-in row.
Execution: direct — one source file and its tests; no disjoint write scopes.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the request format is settled by live evidence, and later work is small.
- Reversible: holds — no removed requirement, stored-format change or migration.
- No staged review required: holds — no Ask or Stop row covers the planned work.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 2 rounds, clean

## Decided without you

- Review mode: batch (criteria).
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- The `line-message-read` requirements gain one case: a refresh that LINE demands and refuses is `session_expired`. Before, it fell under "any other non-2xx answer" and told the user to try later. Treated as an additive extension.
- Whole-branch review: 4 rounds, clean. All low findings were fixed, the last two (the error reported when a new login races a refresh that gets no answer, and its tests) in `bbc082f`.
- `main` was merged into the branch before the receipt, because the branch rules require an up-to-date head.
- `ledger_status stores each bank message once` failed once in a gate run on an overloaded machine, before `main` was merged. It passed alone five times and in every later run; the cause is not established.
- Head review: 1 round, clean, with two low findings, listed and not fixed:
  - A token that lives 24 hours or less is always inside the fixed 24-hour lead, so every call would refresh it. The first `valid for <h> h` log line shows whether this applies; the fix would be a lead relative to the lifetime.
  - A client that still holds an older session of the same account can save its refreshed tokens over those of a newer login. The window is short, and LINE probably refuses the older session's refresh token.

## Open Questions

- The reported lifetime of one to two days is shorter than the seven-day token in the June capture. Either LINE now issues shorter tokens or it demands a refresh early (code 119); both paths end in the same broken refresh and both are fixed here. The new log line states the lifetime of each renewed token, so the first real refresh settles it.
