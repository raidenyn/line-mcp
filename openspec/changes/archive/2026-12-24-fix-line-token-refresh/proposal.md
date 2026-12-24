## Why

Users must scan the LINE QR code again every few days, although LINE issues a refresh token valid for about a year. The client's refresh request lacks the access-token header and the signature that LINE's gateway requires, so every refresh is rejected, silently, and the session ends with its first access token. The mock LINE server encodes the same wrong request, so the tests passed. This also resolves issue #49.

## What Changes

**Token refresh request**
- From: unsigned, without `x-line-access`, reading the tokens from the top level of the response
- To: signed and authorized like every other request, reading the tokens from the response envelope and validating them before use
- Reason: LINE rejects the current request with `REQUEST_NEED_LOGIN`
- Impact: non-breaking; existing stored logins start to renew while LINE still accepts their refresh token

**Refresh demanded by LINE**
- From: code 119 (`MUST_REFRESH_V3_TOKEN`) fails the request
- To: the client renews the token and repeats the request once
- Reason: LINE can demand a refresh before the token expires
- Impact: non-breaking

**Refresh outcome**
- From: a failed refresh leaves no trace
- To: success and failure are logged without credentials
- Impact: non-breaking

The LINE mock server and the protocol reference are corrected to the real request.

## Capabilities

### New Capabilities
- `line-session-refresh`: keeping a LINE login usable by renewing its access token

### Modified Capabilities
- `line-message-read`: a refresh that LINE demands and refuses is `session_expired`

## Impact

- `packages/line-client/src/client.ts` and its tests
- `tests/support/mock-line-server/`, `tests/smoke/mock-line-contract.test.ts`
- `specs/LINE_Chrome_API_Specification.md`, `docs/ARCHITECTURE.md`
- No change to the stored credential format, the public API or dependencies
