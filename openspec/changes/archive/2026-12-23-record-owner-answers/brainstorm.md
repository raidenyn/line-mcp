## Design Summary

A new tool, `classify_transactions`, stores the owner's answers: for each named transaction a category, the refunded mark
or both. All answers of a call are stored or none. An answered transaction becomes `checked` and never leaves that state;
only another answer changes it. Internal transfers leave the totals, as refunded transactions already do.
`list_transactions` shows the mark and the classification revision. A trace table gets one entry per answer that changed something.

Input: task `expense-ledger/m2-classification/11`, https://github.com/raidenyn/line-mcp/issues/190.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 1bb0b38, then at 6b6e2b4): no scope, criterion, dependency, contract or
assumption has to change.

- #202 (6b6e2b4), merged during the planning, changes the time limit of a template match and its tests; the prototype's code applies to it and passes there. The new tests use the highest limit, as #202 does.
- Prerequisite: #189 is closed by the merged PR #201. It delivers `ledger_categories` (schema step 8), `labelKey`, `findCategory` and the built-in row.
- Ledger schema steps: the last merged step is 8; this change adds 9.
- Ledger data model: `state` (with `checked`), `category_id`, `reversal`, `refunded` and `duplicate_of` exist on `ledger_transactions` since step 2. No tool writes them.
- Checked rule: the ledger's re-read already skips a checked transaction (`applyReread`, `rereadValues` in `ledger/ledger-store.ts`); only the base amount can still be set (`valueLate`), which is no classification.
- Totals rule: `COUNTS_IN_TOTALS` in `ledger/filter-sql.ts` serves the row field and the filter, also in the unvalued remainder, whose query does not join the category.
- Envelope helper: `runTool` in `tools/envelope.ts`. The result holds no transactions, so `transactionsResult` is not used.
- Write keys: `LedgerStore.write` with `WriteKeys.tool`; `checkExpectedRevision` is private to the store.

Assumptions, tested in a throwaway clone of 1bb0b38 outside the worktree:
- Any own category, One checked answer per call and Refund without a category can be decided per entry on the state before the call — the acceptance criteria run as tests there and pass.
- One additive step (a column with a default, a table) upgrades a ledger at step 8 and changes no other value — tested there on a file at step 8.
- The totals rule can test the built-in category without a join — a filter with an unvalued internal transfer is tested there.
- The new tool changes no unrelated check — lint, `pnpm run test:unit` (1807 tests) and the ledger smoke test pass there.

Constraints:
- Schema steps are ordered and additive, merged steps are not edited, table names start with `ledger_`, every row has its owner — the task, Ledger schema steps.
- The Ledger data model and the Tool envelope are frozen, the Filter set may be extended: additions only — RFC, Contracts, which allows new tables, fields, members and values while milestones land. The new column of `ledger_owners` is such a field.
- The names `answers`, `transaction_id`, `category`, `refunded`, `idempotency_key` and `expected_revision` are fixed; other arguments come with later tasks and are refused until then — the task, Classify request.
- Another owner's id or name is answered exactly like an unknown one — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- The change log is not used for classifications — the task, In scope.
- No SQL statement of the ledger holds the word `categories` alone — `packages/server/src/legacy-categories.test.ts`.
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- A milestone adds to the lists of `contracts.test.ts` and removes nothing — the head comment of that file.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- `Dockerfile` or `docker-compose.yml` touched: also `pnpm run verify:all` — `AGENTS.md`, Pre-PR gate. Both name the number of tools.
- No release is dispatched before the end of M4 — the task, Conditions.

## Approach and alternatives

**Chosen: one store method, `LedgerStore.classify`, plans every entry on the stored state, then writes.** It is the only
code that sets `checked`. Later tasks add their arguments to the same call and transaction.

- Writing entry by entry and relying on the rollback: also atomic, but the limit of one changed checked answer would be found after writes, and later parts of the call must be decided on the state before it.
- The totals rule through the joined category: the remainder query has no such join, so the rule would work in one query and fail in another. A condition over the transaction alone works in all.
- The trace with ids of category and merchant: a deleted category would leave an entry without a meaning, and the merchants have no table yet. Names of the moment explain themselves.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- Result: `{ checked, changed, open, classification_revision }`. `checked` counts open transactions that became checked; `changed` (0 or 1) is added, so that a changed answer is not reported as "0 checked" alone.
- `open` counts over all sources and leaves out marked duplicates, as the contract says, although none can exist before key 19.
- The classification revision starts at 1, because `expected_revision` accepts integers from 1. It is a column of `ledger_owners`, apart from the revision of the settings.
- `refunded: false` alone is no answer for an open transaction: an open one needs a category or `refunded: true`.
- `answers` must have at least one entry. `uncategorised` as a category is `invalid_argument`, not `not_found`: it is reserved, and an answer cannot take a category away.
- Refusals name the entry in `details.field`, as `answers[<index>].<field>`; an unknown transaction keeps the existing form `details.transaction_id`; too many changed checked answers list them in `details.transaction_ids`.
- Every argument, a transaction named twice included, is checked before the setup, and `expected_revision` before the entries.
- A call that changes nothing is a success: no trace entry, same revision.
- The trace has `set_by`, `at`, `state`, `merchant`, `category` (names of that moment), `reversal`, `refunded` and `duplicate_of`. `merchant` stays empty until key 12.
- `list_transactions` returns `classification_revision` on every page and `refunded` on every row.

## Work decisions

Design: detailed — the request, the result, the order of the refusals and the trace are contracts that later tasks extend.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — each task builds on the interfaces of the one before, and they edit the same store and test files.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: fails — a schema step adds a column and a table that hold user decisions.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- The result of `classify_transactions` also has `changed`, the number of already checked transactions with another answer.
- `refunded: false` alone does not check an open transaction.
- The category `uncategorised` in an answer is `invalid_argument`; an empty list of answers too.
- The classification revision starts at 1, apart from the revision of the settings. It is a new column of `ledger_owners`, an additive field of the Ledger data model, although the task's constraint speaks of tables and used columns only.
- The trace keeps the names of category and merchant as they were when the entry was written.
- The server refuses HTTP requests over 100 kB, its existing limit, so one call holds about 700 answers of 140 bytes, more with short category names; the guide says so and the limit stays.
- The code and tests were prototyped during planning, outside the worktree.

## Open Questions

None.
