## Design Summary

A new tool, `manage_categories`, keeps the owner's categories: add, list, rename, delete. A category is named by its
name everywhere; names are compared without regard to case and returned as written. Every owner has the built-in category
"internal transfer". `list_transactions` shows the category stored on a transaction by its name and filters by it.
The categories live in a new table, `ledger_categories`; the legacy `categories` table stays unread.

Input: task `expense-ledger/m2-classification/10`, https://github.com/raidenyn/line-mcp/issues/189.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at eb52aab): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisite: #144 is closed by the merged PR #188. It changed no contract and reports that M2 to M4 extend `contracts.test.ts`.
- Envelope helper: `runTool` and `transactionsResult` in `packages/bank-mcp/src/tools/envelope.ts`.
- Ledger schema steps: `packages/bank-mcp/src/ledger/schema.ts`; the last merged step is 7, this change adds 8.
- Ledger data model: `ledger_transactions.category_id INTEGER NULL` exists since step 2, without a foreign key. No tool writes it.
- Filter set: `parseFilter` (`ledger/filter.ts`), `LedgerStore.resolveFilter`, `filterConditions` (`ledger/filter-sql.ts`).
  `categories` accepts only `uncategorised`; `toRow` in `tools/list-transactions.ts` answers `category: null`.
- Write keys: `LedgerStore.write` with `WriteKeys.tool`, already used by `manage_templates`.
- Paging: `tools/paging.ts` and `ledger/cursor.ts`.
- The case of `contracts.test.ts` for names that M1 has none of covers merchants and tags only; the one for a category is in
  `tools/list-transactions.test.ts` with the unknown name "Food" and stays true.

Assumptions, tested in a throwaway clone of eb52aab outside the worktree:
- Name, by which a category is addressed, works in every argument and filter without showing an id — the acceptance criteria run as tests there and pass.
- One additive step gives the owners of an M1 ledger the built-in category and changes no other row — tested on a file at step 7.
- The new SQL does not trip the test that no statement names the legacy `categories` table — it looks for the whole word, so the
  table is `ledger_categories` and the SQL parameter `@category_ids`, not `@categories`.
- The tool can return under the old name with every other check green — `pnpm run verify` passed there (1883 tests).

Constraints:
- Schema steps are ordered and additive, merged steps are not edited, table names start with `ledger_`, every row has its owner — the task, Ledger schema steps.
- The Ledger data model and the Tool envelope are frozen, the Filter set may be extended: additions only — RFC, Contracts.
- Label names: unique per owner without regard to case, trimmed, returned as written, no id shown, `uncategorised` reserved,
  in use is `conflict` with the number of uses, own revision per record — the task, Contracts between tasks.
- Another owner's name is answered exactly like an unknown one — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- The legacy table is neither read nor written, and no bank statement names it — the same spec, Legacy categories table.
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- No new dependency — the task, Out of scope.
- A milestone adds to the lists of `contracts.test.ts` and removes nothing — the task, Starting points.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- `Dockerfile` or `docker-compose.yml` touched: also `pnpm run verify:all` — `AGENTS.md`, Pre-PR gate. Both name the number of tools.
- No release is dispatched before the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: categories are rows, the built-in one included, and a transaction holds the id of its category.** A rename then
touches one row, the filter compares ids, and the merchants of the next tasks can point to the built-in category like to any
other, as the RFC asks.

- The name stored on the transaction: `category_id` is an integer in the frozen data model, and a rename would rewrite rows.
- The built-in category as a constant in code, without a row: every lookup, list, page and later merchant mapping would need
  a second case for it.
- The built-in row created when a list is first read: a read would write, and a filter or a later answer could come first.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- Actions: `add_category`, `list_categories`, `rename_category`, `delete_category`. They name the kind of label, so `add_tag`
  and the others can stand beside them. A rename takes `name` and `new_name`.
- A name has 1 to 200 characters after trimming, the existing bound (`parseText`).
- Two spellings of one accented letter (Unicode NFC) are the same name; this extends "without regard to case" to what looks identical.
- The built-in category is a row marked `built_in`. Schema step 8 gives it to existing owners, `add_source` to a new one with the settings.
- `list_categories` shows no number of uses; the refusal of a deletion does, as `details.uses.transactions`, so that merchants can be added beside it.
- Refusals: a taken name and the built-in category are `conflict` with the category in `details.category`; the reserved name is `invalid_argument`.
- `add_category` compares `expected_revision` with the revision of the settings, as `add_account` does.
- `uncategorised` in a filter is compared without regard to case too.
- The names of a filter become ids before the fetch, so a rename during the fetch does not empty the answer.
- The cursor of a page accepts the same category names in another case, order or encoding, as the spec asks of a query written differently.
- The three tools with an `action` share its checks in `tools/actions.ts` instead of a third copy.

## Work decisions

Design: detailed — the actions, their answers and refusals are a contract that `brainstorm.md` does not spell out.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — each task builds on the interfaces of the one before, and they edit the same store and test files.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: fails — a schema step adds a table that holds user data and gives rows to existing owners.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- The actions are `add_category`, `list_categories`, `rename_category` and `delete_category`.
- `list_categories` does not show how many transactions a category has; the refused deletion does.
- Renaming or deleting the built-in category, and adding a name that is taken, is `conflict`; the name `uncategorised` is `invalid_argument`.
- Two encodings of the same accented letter count as the same name.
- `add_category` compares `expected_revision` with the revision of the settings, as `add_account` does.
- The checks of the `action` argument move from `manage_accounts` and `manage_templates` to one shared module; nothing they answer changes.
- One sentence of the spec `docker-image-publishing` gives the number of tools of the composed image; it now refers to the composed server instead.
- The code and tests were prototyped during planning, outside the worktree.
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Apply, whole-branch review: 1 round, 0 critical, 0 high. Two low findings deferred: the "Categories" bullet of `docs/ARCHITECTURE.md` sits under `tools/paging.ts` instead of beside the ledger bullets; "belong to one account" in `README.md` can be read as a bank account.
- Head review: the two deferred wording findings are fixed, and the archived `handoff.md` is brought up to date.

## Open Questions

None.
