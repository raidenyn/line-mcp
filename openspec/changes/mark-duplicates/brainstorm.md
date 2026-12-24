## Design Summary

`classify_transactions` gets a fifth list, `duplicates`: `{ transaction_id, duplicate_of: id | null }`. A marked transaction
points to the one that stays, is hidden from lists and their summary, does not count and needs no review; `null` takes the
mark off and the row is as it was. The filter set gets `marked_duplicate`, and `ledger_status` counts what its lists show.

Input: task `expense-ledger/m2-classification/19`, https://github.com/raidenyn/line-mcp/issues/198.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 349cf11): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #190, #195, #196 and #197 are closed by the merged PRs #203, #208, #209 and #210. "Ready to start when" has no conditions.
- Starting points, all in `packages/bank-mcp/src/ledger`: the column `ledger_transactions.duplicate_of` (`schema.ts`) and the trace column exist; `NEEDS_REVIEW`, `COUNTS_IN_TOTALS` and `LEFT_OUT_REASON` (`filter-sql.ts`) read it; nothing sets it. No schema step is needed.
- `LedgerStore.classify` plans every list on the state before the call and then writes. The list, `unvalued`, the summary, tagging by filter and the repeated page of a token all select through `LedgerStore.matching`, so one condition in `filterConditions` reaches all of them.
- `LedgerStore.transactionCounts` counts marked duplicates in `open`; the list will hide them, so the count changes here.
- A third existing test states the replaced rule, beside the two the task names: "counts the open rows of the acknowledged pages apart from all open ones" in `tools/acknowledge.test.ts` lists a marked duplicate with `state: "open"`. The contract Classify request says that `state: open` leaves them out from key 19 on, so it changes like the two.

Assumptions, tested in a throwaway clone of 349cf11 outside the worktree:
- One condition hides marked duplicates everywhere, and lists, summary, tagging and counts stay equal — tested there over twelve filters.
- A mark on an `auto` row makes the token of its page stale without a change to the compare, because the row leaves the page — tested there.
- A marked checked duplicate gets a proposal, is on the review list and leaves it after either decision, without a change to the refresh — tested there.
- The change breaks no other check: lint, build and the tests of `packages/bank-mcp`, `packages/server`, `packages/line-mcp`, `tests/architecture`, `tests/release` and the LINE mock smoke test pass there.

Constraints:
- The other transaction is a different one of the same owner and not marked; one that others point to cannot be marked; state and category stay — the task, In scope; RFC, Identity.
- No automatic mark or merge, no deletion, no detection of a wrong timezone, no way to declare a possible duplicate to be none, no change to how they are found — the task, Out of scope.
- Classify request: one database transaction, any refusal refuses the whole call, tokens and tag filters on the state before the call, no count limit, the same transaction twice is `invalid_argument`, a transaction marked in the call is not checked by a token of the call, nothing is fetched — the task, Contracts.
- Duplicate filter: `marked_duplicate`, with the two exceptions for `needs_review: true` and `transaction_ids` — the task, Assumptions in force.
- Ledger data model and Tool envelope are frozen and are extended by used columns and fields only; the six error codes stay; the filter set gets one additive field — RFC, Contracts.
- Every row and lookup is owner-scoped; another owner's id is `not_found` — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- Three tests are known to fail on a busy machine; run their file alone and do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: plan the marks in `LedgerStore.classify` by their joint result, and hide them in `filterConditions`.** The rule "no
marked transaction is the duplicate of a marked one" is checked for the state after the whole call, so the order of the
entries does not matter and one call can turn a group around.

Rejected:
- Judging the entries one after another: re-pointing a group would need a fixed order or several calls, and between them a duplicate would count.
- Hiding marked duplicates in the tool instead of the SQL condition: pages, tokens, counts and tagging would each need the rule again.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- Several entries of one call are judged by their joint result.
- A chain is `conflict` and names every bad entry: `details.marked` holds each `duplicate_of` that is, or would be, marked itself, with what it points to; `details.pointed_to` each transaction to mark that others point to, with their ids in `duplicates`. Both lists are always there.
- A mark on itself is `invalid_argument`, like the other faults that need no look at the ledger.
- The result gets `duplicates: { marked, unmarked }`, only when the call has the list. One pointed elsewhere counts as marked; an entry that repeats what is stored counts nowhere and does not raise the revision.
- A mark writes one trace entry and nothing to the change log, as answers do; a transaction answered and marked in one call gets one entry.
- An entry that repeats a mark also keeps a token of its call from checking the row: the owner said the same about it.
- The fingerprint of a token gets `duplicate_of`, because a page of marked rows shows it. Tokens given out before the update become stale once; nothing is released yet.
- Merchant writes go on to classify marked open transactions, so an unmarked one is up to date.

## Work decisions

Design: inline — the places in the code exist, and the rules are in the task and in Key Decisions.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — one code task, and the documents describe its result.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the task and the RFC settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: holds — no schema step, no migration, no removed or renamed requirement; every mark can be taken off.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
- Re-check: holds (apply)
- Batched review: 2 rounds, clean

## Decided without you

- Review mode: `batch`, because every criterion holds.
- Re-check: holds (apply)
- Batched review: 2 rounds, clean
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Several entries of one call are judged by their joint result; a refusal names every bad entry in `details.marked` and `details.pointed_to`.
- The result gives the numbers `marked` and `unmarked`; marks are in the trace and not in the change log.
- A token's fingerprint now covers `duplicate_of`, so tokens given out before the update are stale.
- A third existing test, in `tools/acknowledge.test.ts`, stated the replaced rule and changes with the two that the task names.
- First round of the batched review: one high finding (three requirement texts over the 500 characters that strict validation allows) and one low (the unit test of `fingerprint` did not cover `duplicate_of`), both fixed.
- The code, tests and documents were prototyped during planning, outside the worktree; the tested diffs are in `prototype/`.

## Open Questions

None.
