## Design Summary

`get_transactions`, `summarize_transactions` and the old `manage_categories` leave the composed server, with their guides and the
code only they used. No alias and no stub answers under the old names. The server then offers ten tools: five messenger tools and
`ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`. The legacy `categories` table stays
in `bank/bank.db` as it is; once the server runs, nothing opens or reads it. The one-time persistence migration still fills it, so
that a rollback to the previous release finds its data.

Input: task `expense-ledger/m1-ledger/12`, https://github.com/raidenyn/line-mcp/issues/142.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles. The removal is not backward compatible; the
RFC decisions Tool removal, Single release and No-migration, all agreed by the owner, settle exactly that.

Reconcile of the task with the merged code (`origin/main` at ca6ba7f): no scope, criterion, dependency or contract has to change.

- Prerequisites: #134 merged as PR #177, #137 as PR #181.
- The tools: `packages/bank-mcp/src/tools/{get-transactions,summarize-transactions,manage-categories}.ts`; the first two share
  `tools/fetch-transactions.ts`.
- The ledger uses one function of `transaction-parser.ts`: `matchTemplate`, in `ledger/refresh.ts`. `sample-messages.ts` uses
  `expandUntilBound`, `template-store.ts` uses `TransactionTemplateSchema`. Nothing else outside the three tools uses that file.
- `getHistoricalRate` stays: the composed server passes it to `LedgerRefresher` (#137).
- `CategoryStore` is opened by `packages/server/src/server.ts` and `test-support.ts` and read only by the three tools. The
  migration uses `readLegacyCategories` and `stageBankCategories` from `category-migration.ts`, never the store.
- No release test counts or names a tool. Files the task does not name but that name a removed tool or a tool count:
  `tests/e2e.test.ts`, three guides and the overview of `packages/line-mcp`, `AGENTS.md`, `Dockerfile`, `docker-compose.yml`, a comment in
  `.github/workflows/ci.yml`, and the skill `.claude/skills/regex-from-messages`.
- The main spec names the store once: "Stop during a timed refresh" in `openspec/specs/expense-ledger/spec.md` closes "the ledger,
  the category store and the message cache". The delta changes that scenario too.
- `npm run …` in the task is `pnpm run …` since the move to pnpm.

Assumptions, each tested on 2026-12-23 with a throwaway test against the composed server, since removed:
- A test can see every SQL statement on `bank/bank.db` — holds: spies on `Database.prototype.prepare` and `exec` of `better-sqlite3`
  see the statements of the compiled `@raidenyn/bank-mcp`. On today's code they show the `CREATE TABLE IF NOT EXISTS categories` of
  `CategoryStore` at startup and the `SELECT … FROM categories` of `manage_categories`, so the new test fails before the change.
- A second start on a migrated data root runs no migration SQL — holds: only `CategoryStore` and the ledger touched `bank.db`.
- The five kept tools do not touch the table — holds: 73 statements over all five, a filter with `categories` included, none names it.
- `bank.db` exists without `CategoryStore` — holds: `stageBankCategories` creates it with the table on every first start, and
  `LedgerStore` creates the folder and file itself.
- A long-range `sample_messages` in the smoke scenario costs one `recent` request — holds: measured 12 instead of 11, `previous` stays 2.
- A call of an unknown tool — the MCP SDK answers `isError` with the text `MCP error -32602: Tool <name> not found`.

Constraints:
- The `categories` table and `packages/server/src/persistence-migration.ts` are not touched — the task, Out of scope.
- No alias, no stub, no replacement for the totals — the task, Out of scope; RFC, Tool removal.
- `sample_messages`, `manage_templates` and the messenger tools keep their behavior — the task. Text that names a removed tool changes.
- Existing tests are not weakened: a test goes only when what it tests goes — the task, If it does not fit.
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — `openspec/specs/expense-ledger/spec.md`.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- `pnpm run verify:all` runs, because the Docker smoke names the tools — the task, Conditions.
- The pull request title carries `!` — the task, Conditions; `AGENTS.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched between the first M1 merge and the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: delete the tools with everything only they used**, `CategoryStore` included, and keep the category migration primitive.

- Keeping `CategoryStore` unused, or only its table creation, leaves a class whose one job is a table nobody reads. The migration
  creates the table without it.
- Keeping `parseTransaction` as a public export leaves a second way to read amounts and dates that disagrees with the ledger's.

## Key Decisions

All of these are the agent's calls inside the open choices of the task.

- **`CategoryStore` is deleted.** `category-migration.ts` keeps its code and its exports; only its comment that names the store changes.
- **`transaction-parser.ts` keeps** `TransactionTemplateSchema`, `TransactionTemplate`, `TemplateMatch`, `matchTemplate` and
  `expandUntilBound`. Everything else in it goes. The file keeps its name.
- **Public exports of `@raidenyn/bank-mcp`**: of the parser only `TransactionTemplateSchema` and `TransactionTemplate` stay.
  `expandUntilBound` is no longer exported, since only the package itself uses it. The packages are never published to npm, so
  no outside caller exists.
- **`BankToolDeps.categories` is removed.** `createMessageReader` stays for `sample_messages`.
- **The tests of `parseTransaction` that test template matching** move to `matchTemplate`; those of amounts, dates and aliases go,
  because the ledger has its own in `ledger/`.
- **Tests that must survive and use `CategoryStore`** read and write the table with plain SQL instead: `category-migration.test.ts`
  and "leaves user_version and the legacy categories table alone" in `ledger-store.test.ts`. `startup.test.ts` drops only the store
  from its boot and close orders.
- **Proof that the table is unread**: a new test in `packages/server` starts the real server twice on a data root with legacy categories
  and records the SQL on `bank.db` during the second run, from before the start to after the stop.
- **`sample_messages` with `since`** replaces the smoke call that drove the long-range read through a bank tool.
- **Guides** point to the ledger where they pointed to a removed tool. They carry no removal note, because agents read them to
  pick a tool. The notes are in `README.md` and `docs/ARCHITECTURE.md`.
- **A stale comment stays**: `persistence-migration.ts` mentions `CategoryStore` in a comment. The task says the file is not touched.

## Work decisions

Design: inline — the task fixes the tool set, and the decisions above fix what stays; what is left is deletion.

Planning: detailed — `openspec/decision-policy.md` has no row that allows tasks-only planning, and the tasks share files, so their order matters.

Execution: direct — the tasks edit the same files one after the other, so no part can be worked on concurrently.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the removal and the material assumptions were tested first.
- Reversible: holds — no requirement is removed or renamed, no data changes, and a revert restores the tools.
- No staged review required: fails — the policy row "a change is not backward compatible" says Stop. The accepted RFC settles the break, but the row still names the planned work.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Planning reviews: proposal 2 rounds (the first found the spec scenario that closes the category store), design 1, specs 1, tasks 1, plan 2 (the first found a guide order that would make the ledger skip messages before all templates are saved), all clean; the low findings are fixed.
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- `CategoryStore` is deleted and the category migration primitive stays.
- The public exports of the parser shrink to the template schema and its type.
- Files outside the task's list that named a removed tool or counted tools are updated too: the `line-mcp` guides, `AGENTS.md`, the Docker files, a CI comment, the live e2e suite and the skill `regex-from-messages`.
- Superseded by the merge of `main` (#183, `dc75d31`, in `b75b433`): the ledger now reads recorded messages again when a chat's
  templates or aliases change. The texts no longer warn that a later template leaves old messages unread, the setup order in
  README "Expense ledger" and the `manage_accounts` flow is `main`'s, the two warnings added to the `ledger_status` and
  `manage_accounts` descriptions and their composition test are gone, and #183's two `get_transactions` deactivation tests
  are gone with the tool (the ledger's refresh tests and `filterByTime` cover deactivation).
- A comment in `persistence-migration.ts` still names `CategoryStore`, because the task says not to touch the file.
- The apply review found no code defect; its findings were in the setup texts and two sentences about failed templates, all fixed in three rounds.
- Not changed, noted by the re-review as outside the fix: the `ledger_status` guide does not repeat the template order where it names `add_source`, and no text says that five failed reads in a row stop a source for that refresh (specified behaviour of the ledger).

## Open Questions

None.
