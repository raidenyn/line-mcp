## Why

The composed server still offers `get_transactions`, `summarize_transactions` and the old `manage_categories` next to the expense
ledger. They answer the same questions from a stateless parse, with other amounts, dates and categories than the ledger, so an
agent can pick the wrong one. The owner agreed to remove them as early as possible, and M2 needs the name `manage_categories` for
its per-owner contract. The ledger now lists and values transactions (#134, #137), so the old tools can go.

## What Changes

- **BREAKING:** `get_transactions`, `summarize_transactions` and `manage_categories` are removed, with their three guides. A call
  of an old name fails as an unknown tool. There is no alias and no stub.
- The composed server offers ten tools and eleven resources instead of thirteen and fourteen. The bank tools are `ledger_status`,
  `manage_accounts`, `list_transactions`, `manage_templates` and `sample_messages`.
- The code only the removed tools used goes: the stateless fetch and parse, the summary, the regex categorisation, the transaction
  filters, the balance-difference conversion and the category store.
- The bank tools no longer open or read the legacy `categories` table. The table, its rows and the one-time migration that
  fills it stay as they are, so a rollback to the previous release finds its data.
- Guides, tool descriptions and documents that sent the reader to a removed tool point to the ledger.

Not in this change: a tool for totals (M3), the new `manage_categories` (M2), any change to the legacy table, the persistence
migration, the messenger tools, or what `sample_messages` and `manage_templates` do.

## Capabilities

### New Capabilities

None. The task fixes `expense-ledger` as the capability of every bank task.

### Modified Capabilities

- `expense-ledger`: the composed tool surface becomes ten tools; a stop during a refresh closes the ledger and then the
  message cache, without a category store; new requirements for the removed tools and for the untouched, unread legacy
  `categories` table.

## Impact

- **`packages/bank-mcp`**: four files under `src/tools/`, `category-store.ts` and three guides deleted; `transaction-parser.ts`,
  the public exports, `BankToolDeps`, the registrations and the texts of `manage_templates` shrink or change.
- **`packages/server`**: no longer constructs or closes a `CategoryStore`; the composed overview changes; a new test proves that
  the legacy table is unchanged and unread.
- **`packages/line-mcp`**: guide texts only.
- **Tests**: tests of removed code go with it. The smoke, Docker smoke, live e2e and composition suites expect the new tool set.
- **Documentation**: `README.md`, `docs/ARCHITECTURE.md`, `AGENTS.md`, comments in the Docker files and the CI workflow, the skill `regex-from-messages`.
- **Users**: an agent that calls an old tool gets an error. Until M3 no tool returns totals. No release ships in between.
- **Dependencies**: none added or removed.

## Design constraints

- **RFC:** [openspec/archived/design/expense-ledger/rfc-expense-ledger.md](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md) · **Milestone:** M1 Ledger
- **Task:** https://github.com/raidenyn/line-mcp/issues/142
- **Decisions this task implements:** Tool removal, Single release, No-migration ([Decisions to approve](https://github.com/raidenyn/line-mcp/blob/main/openspec/archived/design/expense-ledger/rfc-expense-ledger.md#decisions-to-approve))
- **Contracts:** none produced or consumed.
- **Conditions:**
  - Single release: no release is dispatched (`.github/workflows/release.yml`, manual only) between the first M1 merge and the end of M4.
  - Repo process (`AGENTS.md`): a `feat/<topic>` branch from `origin/main`, the full OpenSpec flow, this block copied into the change's proposal, an independent review before human review. OpenSpec capability: `expense-ledger` for every bank task, created by the task with key `expense-ledger/m1-ledger/2`; `line-message-read` for the LINE read task. No task picks another name.
  - Run `npm run verify:all`: the Docker smoke suite names the tools.
  - This is the breaking step. The pull request title carries `!` (`AGENTS.md`, Conventional Commits).
- **Rule:** Follow the frozen contracts and agreed decisions as written. If one turns out wrong, stop and propose an RFC amendment. Do not diverge in this change's own design.
