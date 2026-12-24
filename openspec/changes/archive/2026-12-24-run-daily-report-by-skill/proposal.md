## Why

The daily report is what the owner uses every day, and the tools only offer its parts: a list with page tokens, a write that takes answers,
decisions and tokens, and a refusal when a page changed. An agent without instructions can ask about every row, accept pages that the owner
never saw, leave out a page that was refused, or calculate the figures itself. On-boarding will use the same four steps over a longer list.

## What Changes

- **Skill**: a new resource `line://skills/daily-report`, with its row in the index. It says how to read the list, what to show and what to ask, how to store everything in one call, what to do when the call is refused, and how to show the final list. It also covers a refund, a cancelled charge, a tag, a total that moved and a missing payment.
- **Overviews and guide**: the row "Daily report" of `line://guide` and the section "The daily report" of the guide of `classify_transactions` name the skill.
- **Skill check**: values for the placeholders of the new text.
- **Skill trial**: a scenario `daily-report` with two pages to review, and steps between the messages of the owner: a day on which every row has a category, a day with an unknown merchant, and a page that changes after it was shown while LINE cannot be read. Its agent may search the web.
- **Documents**: `README.md` and `docs/ARCHITECTURE.md`.

Not in this change: setting up the ledger and the first review of old history; a report position, a schedule or the delivery of the report; a change of a tool; a new dependency.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-skills`: adds the daily report and review; a scenario of the trial helper can have steps, and that of `daily-report` can search the web.

## Impact

- **Product**: `packages/bank-mcp` (new `docs/skills/daily-report.md`, `docs/skills/index.md`, `docs/guide/overview.md`, `docs/guide/tools/classify_transactions.md`, `src/resources.ts`); `packages/server/docs/guide/overview.md`.
- **Tests**: `skills.test.ts` and `composition.test.ts` in `packages/server/src`, `packages/bank-mcp/src/register-tools.test.ts`, the resource list of the smoke tests.
- **Test support**: `tests/support/skill-trial.ts`.
- **Documents**: `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: every tool, dependencies, the standalone server, storage.
- **Differs from the task**: nothing in scope, criteria or contracts.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M4 Agent skills
- **Task:** https://github.com/raidenyn/line-mcp/issues/234
- **Decisions this task implements:** No report state, Acknowledge to check, Bulk confirm, Corrections need the owner, Duplicate-after-restore, Duplicate-mark, Manual refund mark, Server-agent scope, Skills milestone ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (tested on real data in M3, [#226](https://github.com/raidenyn/line-mcp/issues/226); values are added, not renamed), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `agent-skills`, created by `expense-ledger/m4-agent-skills/6`. No task picks another new name.
  - Server-agent scope: the server searches nothing, asks nothing and schedules nothing ([Server and agent](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#server-and-agent)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.

