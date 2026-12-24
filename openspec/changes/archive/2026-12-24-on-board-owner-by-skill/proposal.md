## Why

Nobody can start without a ledger that is set up: the other skills need sources, templates, merchants and categories. The tools offer the
parts, but two answers cannot be repaired later: the base currency, which never changes, and the timezone of an export, which moves every
payment and is not detected. An agent without instructions may guess both, save a template that nobody saw, or ask about hundreds of rows one
by one. This skill comes last in M4 because it uses all the others.

## What Changes

- **Skill**: a new resource `line://skills/on-board-owner`, with its row in the index. It says what to ask first, how to add the chats, import an export and set the review start, how to show and save templates, how to settle merchants and accounts, how to do the first review, how to go on after a stop, and what to do when the bank writes in a new form.
- **Other skills**: `period-report` and `daily-report` name it where they send the agent to a set-up or an import.
- **Guides**: the overviews name the skill; the guide of `complete_import` describes its answer.
- **Skill check**: values for the placeholders of the new text.
- **Skill trial**: a scenario `on-board-owner` (empty ledger, a bank chat with 110 days of messages, then a new form of them) and a scenario `on-board-export` (two weeks in LINE and an export of a month, which the agent may upload with `curl`). The printed state has the accounts.
- **Documents**: `README.md` and `docs/ARCHITECTURE.md`.

Not in this change: how a merchant is identified or a list is reviewed, which other skills say; moving old categories; a default set of categories in the server; finding an export that was imported with a wrong timezone; a change of a tool; a new dependency.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-skills`: adds the on-boarding and its trials; the agent of a trial can search the web in the new scenarios, and in one of them it has a file and `curl`.

## Impact

- **Product**: `packages/bank-mcp` (new `docs/skills/on-board-owner.md`; `docs/skills/index.md`, `period-report.md`, `daily-report.md`, `docs/guide/overview.md`, `src/resources.ts`); `packages/line-mcp/docs/guide/tools/complete_import.md`; `packages/server/docs/guide/overview.md`.
- **Tests**: `skills.test.ts` and `composition.test.ts` in `packages/server/src`, `packages/bank-mcp/src/register-tools.test.ts`, the resource list in `tests/support/smoke-helpers.ts`.
- **Test support**: `tests/support/skill-trial.ts`.
- **Documents**: `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: every tool, dependencies, storage. The standalone server changes only in the text of one guide.
- **Differs from the task**: nothing in scope, criteria or contracts.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M4 Agent skills
- **Task:** https://github.com/raidenyn/line-mcp/issues/235
- **Decisions this task implements:** Review start, No wrong-timezone handling, New template for a new format, Template rescan, Product rules, No-migration, Server-agent scope, Skills milestone ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (tested on real data in M3, [#226](https://github.com/raidenyn/line-mcp/issues/226); values are added, not renamed), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `agent-skills`, created by `expense-ledger/m4-agent-skills/6`. No task picks another new name.
  - Server-agent scope: the server searches nothing, asks nothing and schedules nothing ([Server and agent](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#server-and-agent)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.

