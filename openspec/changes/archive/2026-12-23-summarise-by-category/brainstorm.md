## Design Summary

`list_transactions` gets the argument `include_summary`. With it, the answer has `summary`: income, outcome, net and count
by category, in the base currency, over everything the query matches and not only the page. It names 20 categories, sums
the rest as `other`, and lists what is in no figure by reason. One function of the ledger reads the figures, and the
analytics tool of M3 extends it.

Input: task `expense-ledger/m2-classification/15`, https://github.com/raidenyn/line-mcp/issues/194.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 285ef44): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #190, #191, #192 and #193 are closed by the merged PRs #203, #204, #205 and #206. "Ready to start when" has no conditions.
- Totals rule: `COUNTS_IN_TOTALS` in `ledger/filter-sql.ts` holds the three marks and the built-in category, whatever the state.
- Label names: `uncategorised` is reserved (`UNCATEGORISED` in `ledger/filter.ts`), so it can stand for the rows without a category in the answer as it does in the filter.
- Filter set: `resolveFilter` and `matching` of `LedgerStore`; `unvalued` beside them already totals over a whole filter.
- Envelope helper: `transactionsResult` in `tools/envelope.ts` puts `base_currency` and `unvalued` in front.
- No tool sets the duplicate mark yet (key 19); the column `duplicate_of` exists, and the tests set it directly, as the existing tests do.

Assumptions, tested in a throwaway clone of 285ef44 outside the worktree:
- One grouped query over the conditions of `matching` gives the figures; the sums equal sums made by hand in the tests — tested there.
- The figures of 20,000 transactions in 50 categories take 57 ms — measured there.
- `formatAmount` writes a negative amount wrongly today, so `net` needs a sign there — a new test fails on the code of 285ef44.
- The change breaks no other check — lint and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke/mock-line-smoke.test.ts` pass there.

Constraints:
- Per category `income`, `outcome`, `net` and `count`; only rows that count are in it; `count` includes unvalued rows, whose amounts are only in `unvalued`; left-out rows are reported apart, each once; a capped result sums the rest as `other` — the task, Figures by category.
- One SQL condition decides what counts — the task, Totals rule.
- Figures come from the same state as the page — the task, In scope.
- No figure and no report position is stored — RFC, No report state.
- The Tool envelope and the Ledger data model are frozen: additions only; the Filter set keeps its names — RFC, Contracts.
- Sums are exact integers in minor units — RFC, What is stored and what changes (Money).
- Every row is owner-scoped — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- The description no longer says that the answer has no totals, and still says that the agent must not add amounts up — the task, In scope.
- No SQL statement of the ledger holds the word `categories` alone — `packages/server/src/legacy-categories.test.ts`.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- Three tests are known to fail on a busy machine; run their file alone and do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: one grouped SQL query over the conditions of the list, then a pure function that orders and caps the groups.**
It is the shape of `unvalued`, and a later dimension only changes what the query groups by.

- Adding up rows in JavaScript: reads every matching row on each call, and nothing is gained.
- Two queries, one for the figures and one for what was left out: a row could be in both or in neither when one of them changes. One expression that gives each row its place cannot do that.

## Key Decisions

- The argument is `include_summary: true`, named like `include_changes`. It is not part of the cursor's query, so it can be asked for on any page, and the summary comes with exactly the pages that ask for it.
- `summary` has `total`, `groups`, `other` and `left_out`. `total` is there because the agent must add nothing up.
- Rows without a category are the group `uncategorised`, the value the filter takes.
- The limit is 20 named categories, fixed. `uncategorised` comes on top and is never in `other`: the RFC wants it as its own group in every result.
- The size of a category is income plus outcome, so one with a large purchase and a large refund is not hidden by a small net. Equal sizes are ordered by count, then by name.
- `other` is its own field and not a group, because an owner can name a category "other". It also says how many categories it holds, and is `null` when all are named.
- A row with several reasons is under the first of: `duplicate`, `reversal`, `refunded`, `internal_transfer`. A copy is no payment at all, so it must not add to the refunded amount; the marks say more about one transaction than its category.
- A left-out reason has the same four figures as a category, so the owner sees how much was refunded.

## Work decisions

Design: detailed — the shape of the answer is a contract that the daily report and M3 rely on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — two small tasks and the gate, the second documenting and covering the first.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC and the task settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: holds — no schema step, no stored data, one optional argument added.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Low findings of the batched review, all fixed: wrong sums in the example of the guide, an example in `design.md` not marked as shortened, no test for the order by name.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews and head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Whole-branch review: clean in round 1, no findings.
- The summary is asked for with `include_summary` and comes with each page that asks for it.
- At most 20 categories are named, by income plus outcome; `uncategorised` is always named besides them.
- A left-out row with several reasons is under the first of duplicate, reversal, refunded, internal transfer.
- Added to the contract's figures: `total` over all groups, the number of `categories` in `other`, and all four figures per left-out reason.

## Open Questions

None.
