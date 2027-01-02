Planning: detailed

# Ledger Health Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans, with superpowers:test-driven-development for every task. Tick the boxes of `tasks.md`, not of this file.

**Goal:** A read-only bank tool that reports the stored catch-up state and, when asked, whether LINE still accepts the sign-in.

**Architecture:** `line-client` gets a check that cannot refresh. The composed server binds it to the caller's credentials and injects it as `BankToolDeps.checkLineAuth`. The tool sees only that function and `listSources`.

**Tech Stack:** TypeScript, zod, `@modelcontextprotocol/sdk`, vitest, the LINE mock of `tests/support`.

**Spec:** `proposal.md`, `design.md` and `specs/` of this folder.

## Global Constraints

- The answer has exactly `state`, `line_sources`, `never_caught_up`, `oldest_caught_up_at`, `newest_caught_up_at`, `last_errors`, `line_auth`.
- No schema step, no new dependency, no change of `ledger_status`, `list_transactions` or `analyze_transactions`.
- Nothing under `packages/bank-mcp/src/ledger/` imports `@raidenyn/line-client`.
- Cognitive complexity at most 15 per function; unit tests under 500 ms without real waiting; ledgers in tests with `steps: FINISHED_SCHEMA`.
- Synthetic fixtures only.

## Review Focus

- A recorded failure with an unknown code is counted as `unavailable` (task 2).
- The check throws: the stored state is still answered (task 2).
- An owner who passes `owner`, `source_id` or `check_line_auth: "true"` is refused (task 2).
- A token close to expiry: the check must not renew it (tasks 1 and 3).
- A signer that hangs: the check ends at the abort (task 1).

### Task 1: `checkLineSession` (tasks.md 1.1)

**Files:** modify `packages/line-client/src/client.ts`, `index.ts`; test `packages/line-client/src/client.test.ts`.

**Interfaces — produces:** `type LineSessionState = 'alive' | 'session_expired' | 'renewal_due' | 'unavailable'`; `LineClient.checkSession(signal?: AbortSignal): Promise<LineSessionState>`; `checkLineSession(auth: Readonly<AuthData>, options?: { fetch?: typeof globalThis.fetch; lineApiBaseUrl?: string; signal?: AbortSignal }): Promise<LineSessionState>`, exported from `index.ts` with the type.

- [ ] Failing tests, `describe('checkLineSession')`, with `soonAuth`, `apiOk`, `httpErr` of the file. Each case asserts the state, that `fetch` was called once with a URL ending in `/TalkService/getProfile`, and that `auth` equals its copy: profile of the same `mid` with a token close to expiry → `alive`; profile of another `mid` → `unavailable`; HTTP 400 with nested code 119 → `renewal_due`; HTTP 401 with a token past its expiry → `renewal_due`; HTTP 401 with a valid token, and with a token whose expiry cannot be read → `session_expired`; code 10051 with nested code 8 → `session_expired`; HTTP 500 and a rejected fetch → `unavailable`. An aborted signal → `unavailable` without a fetch; an abort while the signer hangs → `unavailable`.
- [ ] Run `pnpm exec vitest run packages/line-client/src/client.test.ts -t checkLineSession`: fails, no such export.
- [ ] Implement by the table of `design.md`: `sendRequest` only, with `read: { signal }`, errors through `isRefreshDemand`, `jwtTimes` and `classifyLineReadError`, raced against the abort as `getMessagesBetween` does.
- [ ] `./verify`, commit `feat(line-client): check a LINE session without renewing it`.

### Task 2: the tool (tasks.md 2.1)

**Files:** create `packages/bank-mcp/src/tools/ledger-health.ts`, `ledger-health.test.ts`, `packages/bank-mcp/docs/guide/tools/ledger_health.md`; modify the files that tasks.md 2.1 names and the tests that list tools: `register-tools.test.ts`, `contracts.test.ts`, `composition.test.ts`, `skills.test.ts`, `docker-smoke.test.ts`, `tests/e2e.test.ts`.

**Interfaces — consumes:** task 1. **Produces:** `BankToolDeps.checkLineAuth(principal: P): Promise<LineSessionState>`; `registerLedgerHealth(server, context, deps: { ledger: Pick<LedgerStore, 'listSources'>; checkLineAuth: (principal: P) => Promise<LineSessionState> })`.

- [ ] Failing tests with a real `McpServer` and `Client` over `InMemoryTransport` and a real `LedgerStore` filled through `addSource`, the standalone account and `publishRefresh`. Every other dependency throws when touched. One test per scenario of the added requirements of `expense-ledger`, and the first three lines of Review Focus. "Nothing changes" compares all rows of all tables and `total_changes()`.
- [ ] Run the file: fails, unknown tool.
- [ ] Implement the tool, register it after `ledger_status`, wire `checkLineAuth` in `server.ts` with `AbortSignal.timeout(10_000)` and `lineApiBaseUrl`, and answer `'alive'` in the compiled fixtures `packages/server/src/test-support.ts` and `packages/bank-mcp/src/tools/statement-test-support.ts`.
- [ ] Guide, `TOOL_GUIDES` entry, the call in `on-board-owner` § First review before "say that the ledger is ready", `ON_BOARDING_TOOLS`, and the lists of tools in the tests.
- [ ] `./verify`, commit `feat(bank-mcp): report the health of the ledger read-only`.

### Task 3: compiled server (tasks.md 2.2)

**Files:** modify `tests/smoke/mock-line-smoke.test.ts`, `tests/smoke/displaced-session.test.ts`.

- [ ] New smoke test `reports the health of the ledger without a write or a refresh`: seeded sign-in close to expiry; `expectedRefreshCount: 0`, `expectedRouteCounts: { profile: 1 }`; before setup `unconfigured`; after `add_source` `never_caught_up: 1`; the mock's `routeCounts` stay empty until the call with `check_line_auth: true`, which answers `alive`; the bytes of `bank.db` and of the sign-in file are equal before and after the health calls.
- [ ] In the displaced-session test: before `mock.displace()` the check is `alive`, after it `line_session_expired`; `expectedRejections: { displaced_session: 2 }`.
- [ ] `./verify`, commit `test: cover the ledger health on the compiled server`.

### Task 4: docs and gate (tasks.md 3.1, 3.2)

- [ ] The documents and comments that tasks.md 3.1 names; its `grep` finds nothing. Commit `docs: describe the ledger health tool`.
- [ ] `handoff.md`, commit, `./verify task-end`, `pnpm run verify:all`.

Tasks run in this order: 2 needs the type of 1, 3 the wiring of 2. After task 1 nothing uses the new function yet, which is a valid state.
