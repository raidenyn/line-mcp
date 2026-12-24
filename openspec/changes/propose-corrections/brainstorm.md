## Design Summary

A read of a checked transaction no longer ends in silence. The refresh compares what the message says now with the stored
facts and, when they differ, stores the new facts as one pending proposal in the new table `ledger_corrections`. The
latest read counts: it replaces, withdraws or keeps the proposal. The transaction itself does not change, so every figure
keeps the stored facts. The proposal shows in the row (`correction`), in "needs review", in the change log, in
`ledger_status` and in the effect of a template write. Deciding it is a later task (#197).

Input: task `expense-ledger/m2-classification/17`, https://github.com/raidenyn/line-mcp/issues/196.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 6d720e8): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #190, #191 and #195 are closed by the merged PRs #203, #204 and #208. "Ready to start when" has no conditions.
- Starting points, all in `packages/bank-mcp/src`: `applyReread` (`ledger/ledger-store.ts`) returns early for a checked transaction; `checkWrite` (`ledger/template-check.ts`) skips it; `rereadValues` serves open ones only and stays as it is; `checkedRecords` loads what an effect is based on; `toLoggedValues` (`tools/logged-values.ts`) formats old and new values.
- Checked rule: `LedgerStore.classify` is the only code that sets `checked`. It is not touched.
- Category evaluation: `MerchantRules.classify`. A proposal holds facts only and does not use it.
- Ledger schema steps: the last one is step 11, so this change appends step 12.
- Refresh entry point: `LedgerRefresher` already re-reads the messages of checked transactions and passes the result to `writeOutcome`; a failed template run never gets there.
- Token of a page (#195): its fingerprint covers `auto` rows only, so a checked row with a proposal is no part of it.
- Stated base amount: a stored base amount without a rate is one the message states, since a converted one always has its rate (`valueOf` in `ledger/valuation.ts`). For a transaction in the base currency it is its own amount.

Assumptions, tested in a throwaway clone of 6d720e8 outside the worktree:
- What the latest read said can be told from the stored columns alone, without keeping the old message text — tested there, one test per cause of the first criterion.
- The refresh and the effect of a template write can share one rule, so that the proposals after the write are the ones shown — tested there.
- A proposal that appears after a page was read leaves the token of that page unchanged — tested there.
- The change breaks no other check: lint, build, `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke` pass there, with the changed assertions listed in `plan.md`.

Constraints:
- A checked transaction keeps its facts, classification and state; no late valuation is a proposal — the task, In scope and Out of scope.
- No proposal for the reversal mark, a merchant or a category; no accept or reject; no amount edited by hand — the task, Out of scope.
- The contract Correction reference: own id, facts, stated base amount, time, decision; at most one pending; a rejection holds until another correction is accepted — the task.
- A template that failed to run is no read — the task, Withdrawn on doubt.
- Ledger data model and Tool envelope are frozen and are extended by tables, used columns and fields only; the six error codes stay — RFC, Contracts.
- Every row and lookup is owner-scoped — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- Schema steps are appended and never changed; table names start with `ledger_` — the task, Ledger schema steps.
- No SQL statement of the ledger holds the word `categories` alone — `packages/server/src/legacy-categories.test.ts`.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- Three tests are known to fail on a busy machine; run their file alone and do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: one pure rule, `correctionStep(stored, read, history)`, used by the refresh and by the effect of a template write.**
It answers what ends the pending proposal and what is proposed. `history` is the pending proposal and the rejections in force.

Rejected:
- Working the proposal out when a list is read: there would be no id to decide on, no time, no log entry and no memory of a rejection.
- Columns on `ledger_transactions` for the pending facts: the decisions and the rejections need rows of their own anyway.
- Storing the base amount of a proposal: it would go stale when a rate arrives. It is worked out from the stored rates when it is shown.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- Row: `correction: null | { id, at, old_values, new_values }`, with the field names of the change log, without `state` and `reversal`, which are no facts.
- The proposed base amount and rate are shown before the proposal is accepted, as the stored rates give them; `null` while no rate is stored. A rate that a refresh could not find for a proposal is not asked for again before the message is read again.
- Table columns: the seven facts, `stated_base_amount`, `proposed_at`, `decision`, `decided_at` and an ascending `seq`, whose order is the order of the decisions.
- The change log gets `correction_proposed` with old and new values for each new proposal. A replaced or withdrawn proposal is seen in the table only: the RFC names no log kind for it.
- Effect of a template write: one paged list `changed_transactions`, whose entries have `kind` `revised` or `correction_proposed`, and the count `proposed_corrections` beside the full `count`. A write that only keeps or withdraws a proposal lists nothing.
- `no_longer_read` still counts open transactions only.
- `ledger_status`: `transactions.proposed_corrections` per source.
- What the message says about the account balance is not stored for a checked transaction, as today.
- A ledger from before this change is not re-read: step 12 marks no message as due. No release holds a ledger with checked transactions.

## Work decisions

Design: detailed — the rule, the table and what counts as "in force" are a contract that the next task (accept or reject) builds on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — one code task, and the documents describe its result.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: fails — a schema step adds a table that holds user data, the owner's decisions included.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because a schema step adds a table that holds user data.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- The row shows both sets of facts as `old_values` and `new_values`, with the base amount the proposed facts have at the stored rates.
- The effect of a template write keeps one list, with a `kind` per entry and the count `proposed_corrections`.
- A replaced or withdrawn proposal gets no log entry.
- `ledger_status` names the count `proposed_corrections`.
- Existing assertions that state the replaced rule change: two refresh tests and one effect test about checked transactions. Others only gain the new field, table or step.
- The code and tests were prototyped during planning, outside the worktree, and the plan holds the tested diffs, as in #190 to #195.
- The proposal, the design and the specs were written together and reviewed at the same time, each by a reviewer of its own; the tasks were written after all three had ended.
- Low findings of the planning reviews, all fixed: the state and the reversal mark in the values of a proposed correction were not stated (design, specs), and the base amount of a proposal in the base currency was missing (specs).
- Low findings of the tasks and plan reviews, all fixed: a code span with backticks, no check of the "nothing accepts it yet" sentence and of `handoff.md` in the Verify commands, the description of `classify_transactions`, and no test for a changed alias and the state filter `suggested`.
- The specs were shortened after their review, because strict validation allows 500 characters per requirement; the plan review checked them again.
- An existing test of `manage-templates.test.ts` ("shows what a deleted first match changes") failed once in the prototype on a busy machine and passed in every other run; the cause is not established (see `plan.md`).
- Reviewer: claude-opus-5-6 at medium for apply reviews and the head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Whole-branch review: 1 round, 0 critical, 0 high; 1 low deferred: the daily-report steps of the `classify_transactions` guide do not mention rows with a `correction`.
- Task 1.1 was ticked with the commit of the documents, since its evidence names the code commit.

## Open Questions

None.
