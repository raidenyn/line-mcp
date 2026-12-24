## Why

The nine bank tools answer every question about spending, but an agent has to find out by itself which call fits a question, that it must
not calculate, and what a report has to say about missing rates, outages and running periods. The guides describe tools one by one. The first
agent skill closes this gap for period questions, is served by the same server as the tools so that both stay in step, and is the pattern
for the skills that follow in M4.

## What Changes

- **Two resources of the composed server**: `line://skills`, the index of the skills, and `line://skills/period-report`, for the weekly report
  (Saturday to Friday), a period by category, a category over time, a trip or another tag, a comparison with the period before, and the rows behind a figure.
- **Report wording**: a section of `period-report` that every report follows and other skills will name.
- **Skill check**: an automated test that sends every call shown in a served skill to the real tools and looks up every name and address.
- **Skill trial**: `pnpm run skill-trial` starts the LINE mock and the compiled server for a real agent, isolated from the person's configuration. Run by hand.
- **Overviews** of the composed server and of the bank package name the index. The one of the standalone server does not.

No tool changes, and the number of tools stays fourteen. Not in this change: the installed skill and the offer to install it, the daily report, merchants, on-boarding, a schedule.

## Capabilities

### New Capabilities

- `agent-skills`: the skills the composed server serves, what the skill for period questions and its report wording must say, how skills are kept in sync with the tools, and how a skill is tried with a real agent.

### Modified Capabilities

- `expense-ledger`: the requirement "Removed bank tools" counts the resources of the composed server. It now names the overview, the fourteen guides and the skills, so that a later skill changes no number.

## Impact

- **Product**: `packages/bank-mcp/src/resources.ts`, new `packages/bank-mcp/docs/skills/`, two overviews; comments in `registrations.ts` and `Dockerfile`.
- **Tests**: new `packages/server/src/skills.test.ts`; the lists of resources in `composition.test.ts`, `register-tools.test.ts` and `smoke-helpers.ts` follow the new rule; the Docker smoke reads the skills.
- **Test support**: new `skill-trial.ts`, `line-gate.ts` and `seeded-data-root.ts` (the last two moved out of existing files), a currency without a rate in `offline-rates.cjs`, a script in `package.json`.
- **Documents**: `docs/ARCHITECTURE.md`, `README.md`.
- **Unchanged**: every tool, dependencies, the standalone server, OAuth, storage.
- **Differs from the task**: nothing in scope or contracts. The count of fifteen also stood in two comments and, as eighteen texts, in one more test.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M4 Agent skills
- **Task:** https://github.com/raidenyn/line-mcp/issues/231
- **Decisions this task implements:** Skills milestone, Server-agent scope, One analytics tool, Analytics-limits ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (tested on real data in M3, [#226](https://github.com/raidenyn/line-mcp/issues/226); values are added, not renamed), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `agent-skills`, created here; the count of resources in `expense-ledger` gets a delta. No task picks another new name.
  - Server-agent scope: the server searches nothing, asks nothing and schedules nothing ([Server and agent](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#server-and-agent)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
