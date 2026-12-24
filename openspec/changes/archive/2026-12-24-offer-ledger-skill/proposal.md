## Why

The server serves skills, but an agent reads a resource only when something points to it. Today the owner has to say "read line://skills"
in each conversation to get a report by the rules. One tiny skill, installed once with the agent, closes this gap, and because it only leads
to the server, it never goes out of date. The server is the one place that every agent sees, so it is what suggests the install.

## What Changes

- **Installed skill**: a new resource `line://skills/expense-ledger`, the exact `SKILL.md` to install. It leads to `line://skills` and is not in the index.
- **Instructions**: the composed server tells a connecting client that it has skills, and that an agent without `expense-ledger` offers the owner to install it the first time it uses the ledger, and writes it only after a yes.
- **`ledger_status`**: its description says the same in one sentence. Its behaviour does not change.
- **`mcp-runtime`**: the host takes optional `instructions`. The standalone server sends none.
- **README**: how to install the skill by hand for Claude Code and OpenCode.
- **Skill trial**: a scenario `offer`; in every other scenario the skill is installed from the start.

Not in this change: other skills, an install script, a plugin, a stored record of the offer, a new tool or dependency.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-skills`: adds the installed skill and the offer; the index leaves the installed skill out; the standalone server sends no instructions; a trial has the skill installed unless it is about the offer.

## Impact

- **Product**: `packages/mcp-runtime/src/host.ts`; `packages/bank-mcp` (new `src/skill-offer.ts`, new `docs/skills/expense-ledger.md`, `resources.ts`, `ledger-status.ts`, `index.ts`); `packages/server/src/server.ts`.
- **Tests**: `host.test.ts`, `composition.test.ts`, `skills.test.ts`, `register-tools.test.ts`, `standalone.test.ts`, the surface check of the smoke tests.
- **Test support**: `tests/support/skill-trial.ts`.
- **Documents**: `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: what every tool takes and answers, dependencies, the standalone server, OAuth, storage.
- **Differs from the task**: nothing in scope, criteria or contracts.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M4 Agent skills
- **Task:** https://github.com/raidenyn/line-mcp/issues/232
- **Decisions this task implements:** Skills milestone, Server-agent scope, Tool envelope ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `agent-skills`, created by `expense-ledger/m4-agent-skills/6`. No task picks another new name.
  - Server-agent scope: the server searches nothing, asks nothing and schedules nothing ([Server and agent](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#server-and-agent)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
