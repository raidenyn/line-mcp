## 1. Check of the session (`packages/line-client`)

- [x] 1.1 Add `LineClient.checkSession` and the exported `checkLineSession` with `LineSessionState` (`client.ts`, `index.ts`; tests in `client.test.ts`): every row of the table in design § `checkLineSession`, one request and no refresh also for a token close to expiry, no changed credentials, an aborted signal (spec `line-session-refresh`, Session check without a refresh, States of a session check). (evidence: `./verify task-end` at 9e9963fd)
  Verify: `./verify`

## 2. The tool

- [x] 2.1 Add `ledger_health` with its guide, its call in `on-board-owner` and the wiring of `checkLineAuth` in the composed server (`packages/bank-mcp/src/tools/{ledger-health,index,deps}.ts`, `resources.ts`, `docs/guide/tools/ledger_health.md`, `docs/skills/on-board-owner.md`, `packages/server/src/{server,test-support}.ts`, `packages/bank-mcp/src/tools/statement-test-support.ts`, `tests/support/{smoke-helpers,skill-trial}.ts`), with the new `tools/ledger-health.test.ts` and the lists and numbers of tools in the existing tests (design § The tool, § Skill; spec `expense-ledger`, all added requirements; spec `agent-skills`). (evidence: `./verify task-end` at 9e9963fd)
  Verify: `./verify`
- [x] 2.2 Cover it on the compiled server (`tests/smoke/mock-line-smoke.test.ts`, `tests/smoke/displaced-session.test.ts`): discovery, the default call without a LINE route, the check with one `getProfile` and no refresh, unchanged bytes of the ledger and the sign-in, a displaced session, whose test then expects two refusals (design § Tests). (evidence: `./verify task-end` at 9e9963fd)
  Verify: `./verify`

## 3. Docs and gate

- [x] 3.1 Describe the tool in `README.md`, `docs/ARCHITECTURE.md` and the three overviews, with the meaning of the times and the Hermes commands, and correct the number of tools in every other place, `Dockerfile`, `docker-compose.yml`, `ci.yml`, `docs/RELEASING.md`, `AGENTS.md` and code comments included. (evidence: `./verify task-end` at 9e9963fd)
  Verify: `./verify && ! grep -rniE '(seventeen|twelve)( |-|$)(composed|bank|tool|MCP|\(composed|$)|all 17 guide' README.md AGENTS.md docs/*.md Dockerfile docker-compose.yml .github packages/*/src tests`
- [x] 3.2 Write `handoff.md`, commit, and run the gates on the clean checkout; the Docker files changed, so the full one too. (evidence: `./verify task-end` and `pnpm run verify:all` at 9e9963fd)
  Verify: `test -s openspec/changes/ledger-health-tool/handoff.md && ./verify task-end && pnpm run verify:all`

After the last task: when the apply-completed lifecycle action for `openspec/schemas/superspec/entrypoints/apply-completed.md` is configured, follow it; otherwise follow the `apply:` block of `openspec/schemas/superspec/schema.yaml`, write the receipt as its `artifacts[id=apply].instruction` says, then verify.
