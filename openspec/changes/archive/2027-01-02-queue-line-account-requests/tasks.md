## 1. Implementation

- [x] 1.1 Let the signing sandbox never block. Outcome: a command without an answer and a failed start make every signature fail at once with the restart text, the global `fetch` is put back, the loaded key is decided by the whole key material, all limits are in `limits.ts`, and `signer.ts` has no entry in `biome.json`. (evidence: ./verify and the signer, signer-limits and errors tests at 6f3d80f7)
  Verify: `./verify` and `! grep -q 'line-client/src/signer.ts' biome.json`
- [x] 1.2 Give `line-client` the turn, the queue and the account session, and send everything through them. Outcome: the cases of `account-session.test.ts` pass, the cases that the queue replaces in `session.test.ts` and `history.test.ts` have their successors from `design.md`, image downloads have a limit, and no renewal state is left at module level. (evidence: ./verify and the line-client tests at 1017abd9)
  Verify: `./verify` and `! grep -rq 'refreshLocks\|lastRenewals' packages/*/src`
- [x] 1.3 Keep one session per account in `LineAuthProvider`, build all clients on it and install a login through it. Outcome: the factories take `resolveSession`, `recordRefreshedAuth` and the freshness map are gone, the login page gives out a code only after the installing turn, and the replaced tests have their successors. (evidence: ./verify and the line-mcp and server tests at 57c2a332)
  Verify: `./verify` and `! grep -rq 'recordRefreshedAuth\|onAuthRefreshed: (' packages/line-mcp/src packages/server/src`
- [x] 1.4 Prove a login during a renewal with the real login pages and the LINE mock, and a renewal beside a second data root. Outcome: both smoke tests pass. (evidence: login-during-renewal and auth-cross-root-isolation smoke tests at 3743cd74)
  Verify: `./verify` and `pnpm exec vitest run tests/smoke/login-during-renewal.test.ts tests/smoke/auth-cross-root-isolation.test.ts`

## 2. Documents and proof

- [x] 2.1 Describe the session, the turn, the limits and the sandbox's failure in `docs/ARCHITECTURE.md`. Outcome: no text names the freshness map or a renewal shared by the process. (evidence: ./verify at 0507d67b)
  Verify: `./verify` and `! grep -q 'refreshLocks\|lastRenewals\|recordRefreshedAuth\|freshestCredential' docs/ARCHITECTURE.md`
- [x] 2.2 Record the evidence for the pull request in `handoff.md`. Outcome: it holds each acceptance criterion of issue #308 with its test, each replaced test with its successor, the check that no other case was removed, and what differs from the issue. (evidence: handoff.md, written from vitest list at b346e662)
  Verify: `./verify` and `grep -q 'Replaced tests' openspec/changes/queue-line-account-requests/handoff.md`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
