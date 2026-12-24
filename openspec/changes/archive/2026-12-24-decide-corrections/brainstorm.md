## Design Summary

`classify_transactions` gets a fourth list, `corrections`: `{ correction_id, decision: "accept" | "reject" }`, any number in
one call and beside answers, tags and tokens. Accepting replaces the facts of the checked transaction with the proposed
ones and works its base amount out again from what is stored; rejecting keeps them. Both end the proposal, take the
transaction off the review list and log the old and the new values. One proposal that no longer waits refuses the call.

Input: task `expense-ledger/m2-classification/18`, https://github.com/raidenyn/line-mcp/issues/197.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at e907e47): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #190 and #196 are closed by the merged PRs #203 and #209. "Ready to start when" has no conditions.
- Starting points, all in `packages/bank-mcp/src`: `LedgerStore.classify` (`ledger/ledger-store.ts`) plans every list on the state before the call and then writes; `valueOf` (`ledger/valuation.ts`) works a base amount out; `valuedFacts` in the store already calls it with the stated amount of a proposal and the stored rate, for the row; `valueLate` fills missing base amounts of a refreshed source, checked transactions included.
- Correction reference: table `ledger_corrections` (schema step 12) already allows `accepted` and `rejected`; `IN_FORCE` ends the rejections before the last accepted one. No schema step is needed.
- Confirm token of a template write: it covers the stored values and the corrections in force of every recorded message (`checkedRecords`), so a decision already makes it outdated.
- Spec: "Base amount follows the facts" says a checked transaction's amount changes by late valuation only, and "Invalid answers" refuses the argument `corrections`. Both change here; the task names the first.

Assumptions, tested in a throwaway clone of e907e47 outside the worktree:
- An accepted transaction compares equal to the next read of its message, for each cause of a proposal, so nothing is proposed again — tested there, one test per cause.
- An accepted foreign amount without a stated amount or a rate is unvalued, is valued by a later refresh through the existing code, and that causes no proposal — tested there with a stubbed provider.
- A decision between the effect of a template write and its confirmation gives `conflict` without a change to that code — tested there, for accept and reject.
- The change breaks no other check: lint, build and the tests of `packages/bank-mcp`, `packages/server`, `packages/line-mcp`, `tests/architecture`, `tests/release` and the LINE mock smoke test pass there.

Constraints:
- An accepted correction replaces facts, base amount and rate; merchant, category, marks, tags and state stay — the task, In scope.
- No acceptance by a token, a filter or automatically; no new classification; no undo — the task, Out of scope.
- Classify request: one database transaction, any refusal refuses the whole call, filters and tokens on the state before the call, no count limit, the same id twice is `invalid_argument`, nothing is fetched — the task, Contracts.
- Replaced, withdrawn or decided is `conflict`; unknown or another owner's is `not_found` — the task, acceptance criteria.
- Ledger data model and Tool envelope are frozen and are extended by used columns and fields only; the six error codes stay — RFC, Contracts.
- Every row and lookup is owner-scoped — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- Three tests are known to fail on a busy machine; run their file alone and do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: plan and apply inside `LedgerStore.classify`, with the values the row shows.** `planDecisions` reads every
proposal before anything is written and works the new values out with `valuedFacts`, the method behind `new_values` of the
row. `applyDecision` ends the proposal, replaces the facts when it is accepted, and logs.

Rejected:
- Asking the rate provider in the call: the task forbids the write to wait for the network.
- Accepting by reading the message again: it would store the latest read instead of the proposal the owner saw, and the template may have changed.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- An accepted foreign amount without a stored rate gets its rate at the next refresh of its source, as every unvalued transaction does, with the usual 30 minutes between two tries. Nothing asks for it at once.
- The result gets `corrections: { accepted, rejected }`, only when the call has the list, as `tags` does. Decisions count neither in `checked` nor in `changed`.
- `conflict` names every correction of the call that no longer waits, in `details.not_pending` with its place, id and what became of it (`replaced`, `withdrawn`, `accepted`, `rejected`), and has an `action`. `not_found` has `details.correction_id`. When a call has both, `not_found` is answered.
- `correction_rejected` logs the stored values as old and the rejected ones as new, as `correction_proposed` does.
- What the message says about the account balance is not part of a proposal, so accepting changes neither the stored balance nor `balance_mismatch`, which the spec works out only once.
- A decision writes no classification trace, because it changes no classification.

## Work decisions

Design: inline — the store has one place and one valuation for this, and the table and its rules were settled by #196.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — one code task, and the documents describe its result.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the task and the RFC settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: holds — no schema step, no migration, no removed or renamed requirement; an accepted correction keeps the old values in the change log.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
- Re-check: holds
- Batched review: 1 rounds, clean

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Re-check: holds
- Batched review: 1 rounds, clean
- Low findings of the batched review, both fixed: no test of an already accepted correction as `conflict`, and the wording of a list in `docs/ARCHITECTURE.md`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- An accepted foreign amount without a stored rate gets its rate at the next refresh, not at once.
- The result names the numbers `accepted` and `rejected`; a refusal names every correction that no longer waits in `details.not_pending`.
- Accepting changes neither the stored balance nor `balance_mismatch`.
- Existing tests change where they state what this task replaces: `corrections` is no longer an unknown argument, and the refresh tests decide through `classify` instead of writing to the table.
- The code, tests and documents were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.
- An existing test of `manage-templates.test.ts` ("shows open changes and proposed corrections with old and new values, …") failed once while three suites ran at the same time, in its setup before any new code; the file passed alone three times and in the next full run. The cause is not established.

## Open Questions

None.
