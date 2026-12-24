## 1. Make LINE's numbers visible

- [x] 1.1 Log LINE's code and nested code of every failed answer in `packages/line-client/src/client.ts` (design D1), for non-2xx answers, for HTTP 200 with a non-zero code and for the token refresh; no text of the answer reaches the log. Verify: `pnpm exec vitest run packages/line-client/src/client.test.ts` (evidence: client.test.ts 191 passed, ./verify at e8499e6)

## 2. Observe on the owner's account

- [ ] 2.1 Build the isolated copy and the recorder in `/home/dev/repos/line-mcp-live-check-236` (design D2) and rehearse them against the LINE mock: at least three accepted fetches, one local failure and one refusal are classified as design D3 says. Verify: `node /home/dev/repos/line-mcp-live-check-236/observe.mjs summary rehearsal`
- [ ] 2.2 Agree a time and the chat with the owner, sign in, and record 24 accepted timer fetches in 24 hours without a call that fetches, then stop the recorder and make one successful `ledger_status` (design D3). A refusal by LINE stops the task and asks the owner. The times and results, and the line `After the run: <result of ledger_status>`, are in `evidence.md` of this change. Verify: `node /home/dev/repos/line-mcp-live-check-236/observe.mjs summary live && grep -n "^After the run: " openspec/changes/recognise-displaced-line-session/evidence.md`
- [ ] 2.3 Let the owner sign in elsewhere and record the numbers of the read and of the refresh, or that none was sent, and the answer of `ledger_status`, in `evidence.md` (design D4). The row of design D5 that applies is named there; when it is the last one, the owner's answer is too. Verify: `grep -n "D5 row" openspec/changes/recognise-displaced-line-session/evidence.md`

## 3. Report it as session_expired

- [ ] 3.1 Play the observed answer back in the LINE mock (design D6) and map it by the row of design D5. `ledger_status` reports `line_session_expired`; codes that were not seen stay `unavailable`. Verify: `pnpm run build && pnpm exec vitest run packages/line-client/src/client.test.ts tests/smoke/displaced-session.test.ts`
- [ ] 3.2 Write both results into the RFC's Amendments, `specs/LINE_Chrome_API_Specification.md` section 4.1, `docs/ARCHITECTURE.md` and the delta spec of `line-message-read` (design D7). Verify: `pnpm exec openspec validate --all --strict && grep -n "clarification: the two live LINE assumptions" openspec/archived/design/expense-ledger/rfc-expense-ledger.md && grep -n "Session displaced by another sign-in" specs/LINE_Chrome_API_Specification.md && ! grep -n "displaced session are not verified" docs/ARCHITECTURE.md`
- [ ] 3.3 Confirm the mapped build against the displaced live session, write the line `Mapped build: <result>` (or `Mapped build: skipped, <reason>` when the session is no longer displaced) to `evidence.md` and commit it, and only then stop the server and delete the live folder with its data root. Verify: `grep -n "^Mapped build: " openspec/changes/recognise-displaced-line-session/evidence.md && test ! -e /home/dev/repos/line-mcp-live-check-236 && ./verify`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
