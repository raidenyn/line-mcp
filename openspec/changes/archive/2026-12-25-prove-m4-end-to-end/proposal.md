## Why

Each skill was tried alone. The single release waits for proof that they work one after the other for an owner who starts with nothing, and
that nothing the RFC asked for is missing. A first run of the whole way during planning worked, but showed a number that the agent had
calculated itself, and reading the skills side by side found rules that stand in two of them and one that contradicts the others. The
documents still count ten tools for the composed image, and the RFC names no component for what M4 adds.

## What Changes

- **Skill trial**: a scenario `end-to-end` of the helper: an empty ledger, no skill installed, a month of the bank in LINE; then the next day with an unknown merchant and a changed amount of a checked payment; then LINE that cannot be read. One recorded trial over several sessions. The LINE mock can serve another text for a message it holds.
- **Skills**: how a row is worded moves into "Report wording"; `identify-merchant` asks about one merchant at a time only when the agent works alone; `period-report` names the skill that stores a change; `on-board-owner` asks for no number that no tool gives, neither of messages nor of the payments of a merchant; the guide of `sample_messages` says that a day alone is a day in UTC, so the skills do not.
- **Tests**: `line://skills` names exactly the four skills; each of the nine bank tools is called in at least one skill; the composed image serves all of them and the installed skill.
- **Documents**: `README.md` describes the four skills, `docs/RELEASING.md` counts fourteen tools, `docs/ARCHITECTURE.md` has the scenario, and the RFC's Amendments propose the component "Agent skills".

Not in this change: a change of a tool, a new dependency, a schedule, a trial on real bank data, dispatching the release.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-skills`: rows in a report, numbers of messages and of payments in the set-up, the cards in the printed state of a trial, a merchant question when the agent works alone, the use of every bank tool, and the trial of the whole way with an agent that has no skill at the start.

## Impact

- **Product**: texts in `packages/bank-mcp/docs/skills/` and `packages/bank-mcp/docs/guide/tools/sample_messages.md`. No code of a package.
- **Tests**: `skills.test.ts` and `composition.test.ts` in `packages/server/src`, `tests/docker/docker-smoke.test.ts`, `tests/smoke/mock-line-contract.test.ts`.
- **Test support**: `tests/support/skill-trial.ts`, `tests/support/mock-line-server/state.ts`.
- **Documents**: `README.md`, `docs/ARCHITECTURE.md`, `docs/RELEASING.md`, the Amendments of the RFC.
- **Unchanged**: every tool, messenger tools, OAuth, the cache schema, dependencies, the standalone server.
- **Differs from the task**: nothing in scope, criteria or contracts. "Report wording" is extended by one point.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M4 Agent skills
- **Task:** https://github.com/raidenyn/line-mcp/issues/237
- **Decisions this task implements:** Skills milestone, Single release, Server-agent scope ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (tested on real data in M3, [#226](https://github.com/raidenyn/line-mcp/issues/226); values are added, not renamed), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `agent-skills`, created by `expense-ledger/m4-agent-skills/6`. No task picks another new name.
  - Server-agent scope: the server searches nothing, asks nothing and schedules nothing ([Server and agent](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#server-and-agent)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
