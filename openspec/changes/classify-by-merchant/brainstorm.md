## Design Summary

A new tool, `manage_merchants`, keeps the owner's merchants: a name, patterns for the merchant codes of bank messages and
the possible categories. One rule turns a merchant code into a classification: one matching merchant with one category gives
`auto` with that category, one with several gives `suggested`, and none or more than one gives `unidentified`. The rule runs
when a transaction is stored, when an open one is read again, and for all open transactions of the owner in the same
database transaction as each merchant write. A checked transaction is never touched. Rows show `merchant` and
`suggested_categories`, the filter field `merchants` works, and each automatic change is traced.

Input: task `expense-ledger/m2-classification/12`, https://github.com/raidenyn/line-mcp/issues/191.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at cf95108): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #189 is closed by the merged PR #201, #190 by the merged PR #203. "Ready to start when" has no conditions.
- Ledger schema steps: the last merged step is 9; this change adds 10.
- Ledger data model: `ledger_transactions` has `state` (with `auto` and `suggested`) and `category_id` since step 2 and no column for the merchant.
- Where a transaction gets its values: `insertTransaction`, `applyReread`, `newValues` and `rereadValues` in `ledger/ledger-store.ts`; the effect of a template write (`ledger/template-check.ts`) uses the last two.
- Checked rule: `applyReread` and `rereadValues` skip a checked transaction; `LedgerStore.classify` is the only code that sets the state.
- Classification trace: `traceClassification(id, setBy, now)` copies the values from the row and already takes `auto`; it does not write the column `merchant` yet, which this change adds.
- Label names: `labelKey` in `ledger/validation.ts`; `findCategory`, `resolveFilter` and `comparedFilter` handle categories. The filter field `merchants` is declared since M1 and every name in it is `not_found`.
- Envelope helper `runTool`, list pages `planListPage`, write keys `LedgerStore.write`: used as they are.

Assumptions, tested in a throwaway clone of cf95108 outside the worktree:
- Pattern form can be matched in one pass without a regular expression — a matcher that cuts the pattern at each `*` is tested there, with a long hostile pattern.
- Every arrow between the open states of Appendix A follows from evaluating the code again — one test per arrow passes there.
- One additive step (three tables, one nullable column) upgrades a ledger at step 9 and changes no other value — tested there on a file at step 9.
- A merchant write over all open transactions is fast enough — measured there: 20,000 open transactions with 5,000 different codes against 1,000 merchants with 5,000 patterns take 3 to 5 s. An owner has a few hundred merchants and a few thousand open rows.
- The new tool changes no unrelated check — lint, all unit, architecture, release and smoke tests pass there.

Constraints:
- Schema steps are ordered and additive, merged steps are not edited, table names start with `ledger_`, every row has its owner — the task, Ledger schema steps.
- The Ledger data model and the Tool envelope are frozen, the Filter set may be extended: additions only — RFC, Contracts, which allows new tables, fields, members and values while milestones land. `ledger_transactions.merchant_id` is such a field.
- The rule is written once — the task, Category evaluation.
- Only `classify_transactions` leads into `checked`, and nothing but another answer changes a checked classification — the task, Checked rule.
- Another owner's name is answered exactly like an unknown one — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- No SQL statement of the ledger holds the word `categories` alone — `packages/server/src/legacy-categories.test.ts`.
- Nothing reachable from `ledger/` imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- A milestone adds to the lists of `contracts.test.ts` and removes nothing — the head comment of that file.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- `Dockerfile` or `docker-compose.yml` touched: also `pnpm run verify:all` — `AGENTS.md`, Pre-PR gate. Both name the number of tools.
- No release is dispatched before the end of M4 — the task, Conditions.
- Three tests are known to fail on a busy machine; run their file alone and do not weaken them — the task, acceptance criterion 6.

## Approach and alternatives

**Chosen: a pure rule in the ledger, `MerchantRules.classify(code)`, and one guarded update that applies its result.** An
operation loads the owner's merchants once, evaluates each code once, and updates an open transaction only when its
classification differs. The matched merchant is stored on the transaction; the suggestions are derived when a row is read.

- Matching in SQL with `GLOB` or `LIKE`: both have more special characters than `*`, and neither compares letters outside ASCII without regard to case.
- Storing the suggested categories on the transaction: they could differ from the merchant after an edit. Deriving them from the same rule cannot.
- Deriving merchant and state on every read, with nothing stored: the task stores the merchant, a checked transaction must keep the one it had, and the state filter would have to run the rule over all rows.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- Bounds: 1 to 100 patterns and 1 to 100 categories per merchant, each text of 1 to 200 characters. A repeated entry is kept once, in its first spelling.
- Normalisation: a run of white space counts as one blank, outer white space is dropped, letters are compared in lower case and then NFC, as `labelKey` does. No more: `*` lets the owner cover the rest.
- A pattern of only `*` and blanks is refused, since it would match every code. `*` has no escape: it also matches a literal `*`.
- Suggested categories come in the order the owner gave them.
- The merchant result gives counts, `{ changed, auto, suggested, unidentified }`, and no examples: `list_transactions` with the filter `merchants` shows them.
- Actions `add_merchant`, `list_merchants`, `update_merchant`, `delete_merchant`. An update replaces each list it gets as a whole.
- `expected_revision` of `add_merchant` is compared with the revision of the settings, as `add_category` and `add_source` do.
- `uncategorised` is refused as a merchant's category and as its name.
- Every stored transaction gets an `auto` entry in the trace, also an `unidentified` one: by the contract a transaction without an entry was stored before M2. A re-read or merchant write that leaves state, merchant and category as they were adds none.
- A merchant write and an automatic classification do not raise the classification revision, which only answers raise.
- The change log keeps its meaning, facts of a transaction: a merchant write adds nothing to it.
- `suggested_categories` is on every row, a list that is empty in every state but `suggested`.
- A refused deletion of a category names the kinds that use it in `details.uses`, `transactions` and `merchants`, each only when it is above 0.
- `refunded: true` alone on an `auto` transaction checks it and keeps the merchant's category: what an answer leaves out stays, as #190 decided.
- The token of a template write covers the owner's merchants, because its effect shows states that depend on them.

## Work decisions

Design: detailed — the tool, the rule, the places that apply it and the trace are contracts that later tasks extend.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — each task builds on the interfaces of the one before, and they edit the same store and test files.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: fails — a schema step adds three tables and a column that hold user data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- A merchant has 1 to 100 patterns and 1 to 100 categories of at most 200 characters each; a pattern of `*` alone is refused.
- Suggested categories come in the order the owner gave them.
- The answer of a merchant write counts the changed transactions per new state and lists no examples.
- `ledger_transactions.merchant_id` is a new column, an additive field of the Ledger data model, although the task's constraint speaks of tables and used columns only.
- Every new transaction gets an `auto` entry in the trace, also when it is `unidentified`.
- Merchant writes do not raise the classification revision and write nothing to the change log.
- A merchant write makes an unconfirmed template write show its effect again.
- An `auto` transaction that is answered with the refunded mark alone keeps its merchant's category.
- The code and tests were prototyped during planning, outside the worktree. The plan holds the tested diffs, which makes it longer than the plan skill advises, as in #189 and #190.
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- A blank next to `*` in a pattern must be in the code, also when `*` stands for nothing; a review found it and the behaviour stayed, now stated in the spec and the guide.

## Open Questions

None.
