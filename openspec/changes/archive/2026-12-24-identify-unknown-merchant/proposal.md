## Why

About a third of the measured transactions had no known merchant. The server can only say that it does not know the code; finding out who it
is, and asking the owner once so that nobody has to answer for the same shop again, is the work of the agent. Without a skill each agent does
it in its own way: it may search with an amount or an account in the query, store a guess, or choose a pattern that catches other shops. The
daily report and the on-boarding will both use these steps.

## What Changes

- **Skill**: a new resource `line://skills/identify-merchant`, with its row in the index. It says how to collect and group the codes, when and with what to search the web, what to ask the owner, and what to store and when.
- **Overviews**: `line://guide` names the skill in its workflow map.
- **Skill check**: values for the placeholders of the new text.
- **Skill trial**: a scenario `identify-merchant` with a code of a real merchant, a code that nobody knows, a row without a code and a code that two merchants match. Its agent may search the web. The printed state of the ledger lists its rows.
- **Documents**: `README.md` and `docs/ARCHITECTURE.md`.

Not in this change: the review list, acknowledging and corrections; stored candidates or search results; rules for transactions without a merchant code; a web search made by the server; a new tool or dependency.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `agent-skills`: adds how an unknown merchant is identified, what a search may contain and what is stored; the trial helper gets a scenario for it, whose agent can search the web.

## Impact

- **Product**: `packages/bank-mcp` (new `docs/skills/identify-merchant.md`, `docs/skills/index.md`, `docs/guide/overview.md`, `src/resources.ts`); `packages/server/docs/guide/overview.md`.
- **Tests**: `skills.test.ts` and `composition.test.ts` in `packages/server/src`, `packages/bank-mcp/src/register-tools.test.ts`, the resource list of the smoke tests.
- **Test support**: `tests/support/skill-trial.ts`.
- **Documents**: `README.md`, `docs/ARCHITECTURE.md`.
- **Unchanged**: every tool, dependencies, the standalone server, storage.
- **Differs from the task**: nothing in scope, criteria or contracts.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M4 Agent skills
- **Task:** https://github.com/raidenyn/line-mcp/issues/233
- **Decisions this task implements:** Merchant-first, Merchant record, Internal transfer by merchant, Server-agent scope, Skills milestone ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** [Tool envelope](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#tool-envelope) (frozen), consumed; [Filter set](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#filter-set) (tested on real data in M3, [#226](https://github.com/raidenyn/line-mcp/issues/226); values are added, not renamed), consumed
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) before the end of M4.
  - OpenSpec capability: `agent-skills`, created by `expense-ledger/m4-agent-skills/6`. No task picks another new name.
  - Server-agent scope: the server searches nothing, asks nothing and schedules nothing ([Server and agent](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#server-and-agent)).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose a follow-up RFC. Do not diverge in this change's own design.
