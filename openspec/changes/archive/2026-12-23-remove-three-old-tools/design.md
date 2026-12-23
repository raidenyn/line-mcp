## Context

`brainstorm.md` in this folder holds the approach, the tested assumptions, the decisions and the constraints. This file only
points to them and adds what an implementer needs to see in one place: what goes and what stays.

Today `registerBankTools` registers eight tools. Three of them share a stateless path: `tools/fetch-transactions.ts` reads messages,
`transaction-parser.ts` parses, converts, categorises, filters and sums them, and `CategoryStore` holds the categories on its own
connection to `bank/bank.db`. The ledger has its own path and takes only `matchTemplate` from the parser.

## Goals / Non-Goals

**Goals:**
- The three tools, their guides and the code only they used are gone, and no file offers them.
- After startup nothing opens or reads the legacy `categories` table, proved by a test that would fail on today's code.

**Non-Goals:**
- Dropping or changing the legacy table or the persistence migration.
- An alias, a stub, a totals tool, or the new `manage_categories`.

## Decisions

The reasons are in `brainstorm.md`, Key Decisions.

| Place | Goes | Stays |
|---|---|---|
| `bank-mcp/src/tools/` | `get-transactions.ts`, `summarize-transactions.ts`, `manage-categories.ts`, `fetch-transactions.ts` | the other files |
| `bank-mcp/src/transaction-parser.ts` | everything else, `parseTransaction` included | `TransactionTemplateSchema`, `TransactionTemplate`, `TemplateMatch`, `matchTemplate`, `expandUntilBound`, and the private `TRANSACTION_CAPTURES`, which limits what the regex worker returns |
| `bank-mcp/src/category-store.ts` and its test | the files | the tests of the legacy table in `category-migration.test.ts` and `ledger-store.test.ts`, on plain SQL |
| `bank-mcp/src/category-migration.ts` | the comment that names `CategoryStore` | code and exports, unchanged |
| `bank-mcp/src/fx-rates.ts` | — | all: the ledger's rate lookup |
| `bank-mcp/src/index.ts` | exports of removed code, and `expandUntilBound` | `TransactionTemplateSchema`, `TransactionTemplate`, and every export of other files |
| `BankToolDeps` | `categories` | the other fields |
| `server/src/server.ts` | the store's construction and close | the order of the rest: bootstrap, line cache, ledger, regex executor; on stop the ledger closes before the line cache |
| `server/src/persistence-migration.ts` | — | all, byte for byte |

**Proof of the unread table.** A test in `packages/server` starts the real composed server on a data root whose legacy
database holds categories, so that the migration fills `bank/bank.db`, and stops it. It then records every statement prepared or
executed on that file while a second server starts, answers calls of all five bank tools and stops.
The calls succeed on a registered source with a stored transaction, and include a write and a list filtered by category; only LINE is
replaced, by the test double of `test-support.ts`. No statement may name the table
`categories`. The table's definition and rows are compared before and after. The list of tools it calls is checked against
`tools/list`, so a later bank tool cannot be left out. The test also shows that its recorder sees a read of the table.

## Risks / Trade-offs

- [Users lose totals until M3] → agreed by the owner; no release ships before the end of M4.
- [A rollback needs the table] → it is neither dropped nor written; the migration still creates it on a first start.
- [Deleting tests hides a loss of coverage] → tests of template matching move to `matchTemplate`; the pull request lists each removed test group with its reason.
- [A guide still sends an agent to a removed tool] → a search for the three names is a task check and its result goes into the pull request. A second search, for the removed symbols, "category store", "categories", "older tools" and the old counts (comments in `registrations.ts` and `data-layout.ts` hold some), finds text that names no tool.
