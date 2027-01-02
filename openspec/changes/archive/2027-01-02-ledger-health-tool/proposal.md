## Why

A script cannot ask whether the expense ledger still gets its messages. `hermes connectors call mcp:line` runs only tools that are marked read-only, and `ledger_status`, `list_transactions` and `analyze_transactions` rightly are not: each fetches from LINE and stores what it finds before it answers. So a LINE chat that stopped being read, or a sign-in that LINE ended, is noticed only when somebody works with the ledger through a model.

## What Changes

- New bank tool `ledger_health` in the composed server, marked `readOnlyHint: true`. It answers from the stored catch-up state of the caller: whether the ledger is set up, how many LINE sources it has, the oldest and newest last successful catch-up, how many were never caught up, and how many have a recorded failure of each kind.
- With `check_line_auth: true` it also asks LINE once whether the caller's sign-in is accepted. The check never renews or stores a token.
- New function `checkLineSession` in `@raidenyn/line-client` for that check.
- The skill `on-board-owner` uses the tool as the last look after the set-up.
- The composed server has eighteen tools instead of seventeen.

Not in this change: any change of the refreshing tools, a schema step, a verdict "stale", names or ids of sources in the answer, and a deployment.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `expense-ledger`: the tool `ledger_health`; the number of tools and guides.
- `line-session-refresh`: a check of a session that renews nothing.
- `agent-skills`: the call at the end of the on-boarding; the tools of the trial `end-to-end`.

## Impact

- Code: `packages/line-client/src` (`client.ts`, `index.ts`), `packages/bank-mcp/src` (`tools/ledger-health.ts`, `tools/index.ts`, `tools/deps.ts`, `resources.ts`), `packages/server/src/server.ts`.
- Docs: the guide `ledger_health.md`, the overviews, `on-board-owner.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/RELEASING.md`, `AGENTS.md` and comments with the number of tools, also in `Dockerfile`, `docker-compose.yml` and `ci.yml`.
- No new dependency, no migration, no change of existing answers.
