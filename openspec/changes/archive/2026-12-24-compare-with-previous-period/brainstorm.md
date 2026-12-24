## Design Summary

`analyze_transactions` compares a period with the one before it and gives every figure per day. Without a time bucket,
`total`, every group at both levels and `other` carry `previous`, and `previous_period` states the days compared with. While
a period lasts, `previous_same_span` has the total of the same first days of the previous period, with and without a time
bucket. `daily_average` stands in `total`, every group and `other` and states its number of days.

Input: task `expense-ledger/m3-analytics/5`, https://github.com/raidenyn/line-mcp/issues/225.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 68987de): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #223 and #224 are closed by the merged PRs #227 and #228. "Ready to start when" has no conditions.
- Analytics request and result: `tools/analyze-transactions.ts`; the figures are `LedgerStore.figures` in `ledger/ledger-store.ts` and `summarise` in `ledger/figures.ts`, both also called by `tools/list-transactions.ts`. Buckets: `ledger/buckets.ts`.
- The day "today" is already worked out once per call: `today` of `ResolvedFilter`, from the same instant as a preset.
- `resolveFilter` takes a period, but a second call would read the clock again. A resolved filter with another `period` reads the same filter without that.
- Tests that state the exact fields of an answer: `tools/analyze-transactions.test.ts`, and one line of `tests/smoke/mock-line-smoke.test.ts` that the task does not name. Nothing in `contracts.test.ts` states them.

Assumptions (checked with a throwaway prototype of the whole change in a scratch clone, on 2026-12-24):
- One pure function can group both periods together, and the summary of `list_transactions` keeps its answer — `list-transactions.test.ts` and the existing tests of `figures.test.ts` pass unchanged there.
- The start of a calendar unit before a day is already there — `bucketStart` in `ledger/buckets.ts` takes a negative number of buckets.
- A filter can name days from 0000-01-01 (`isDay` in `ledger/validation.ts`), and a day before that has no text that `dayMs` reads — so such a comparison has to be `null`.
- The change breaks no other check — in the prototype lint with the complexity check, the tests of `packages/bank-mcp` (1,346), and those of `packages/server`, `packages/line-mcp`, `tests/architecture` and `tests/release` (621) pass; `tests/smoke/mock-line-smoke.test.ts` failed only at the line above, and that test passes with the line changed. The code builds, lints and passes its tests after each of the first two tasks too.

Constraints:
- What is compared with what, which groups appear, their order, and the days of an average — the task, Assumptions in force.
- No previous-period figure in a time breakdown — RFC, Analytics-limits.
- One calculation of figures, extended and not written twice — the task, contract Analytics result.
- Everything in an answer shows one state of the ledger — `openspec/specs/expense-ledger/spec.md`, Fields beside the figures; RFC, Repeatable reads.
- `unvalued` has one shape everywhere; the Tool envelope, the Filter set and the Ledger data model are not changed — the task, Contracts.
- Sums are exact integers in minor units, no floating-point arithmetic for money — the task, Starting points.
- Every row and name is owner-scoped — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- A function has a cognitive complexity of at most 15, and no limit in `biome.json` goes up — `AGENTS.md`, Code style.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- No new dependency — the task, Out of scope. Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- The tests known to have failed once on a loaded machine: run their file alone, do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: the same query for each period, grouped together in code.** The figures of the previous period are read by
`LedgerStore.figures` with the same resolved filter and other days. Its rows join those of the period, but add only to
`previous`. `summarise` then groups all rows once, so a group of either period exists, the order can look at both, and `other`
covers the same values in both.

- One query over both periods with a column that says which: the conditions of the filter hold one period, so they would have to be split for every caller.
- Two summaries, matched afterwards: the limit of each would choose other groups, and `other` would cover other values.

## Key Decisions

- `previous` is absent in a time breakdown and `null` when the period is not compared. `previous_period` follows the same rule. `previous_same_span` is always there, `null` when it does not apply.
- `previous_period` and `previous_same_span` have the fields of `period` and `unvalued`; the second also has `total`.
- `daily_average` holds `income`, `outcome`, `net` and `days`, so each states the days it was divided by; it is `null` as a whole. A group inside a bucket is divided by the days of that bucket.
- `net` per day is the net divided, not the difference of two rounded numbers.
- `previous` has the four figures and no share and no average: the task names neither.
- What does not count in the previous period is in no figure of the answer. `left_out` stays that of the period.
- A period lasts from its first to its last day, both included, so on its last day it still has a same-span total.
- A comparison that would start before 0000-01-01, the first day a filter can name, is `null`.

## Work decisions

Design: detailed — the names and the null rules of the new fields are a contract that M4 relies on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the steps build on each other: periods, figures, tool, documents.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC and the task settle the contracts, and the whole approach ran as a prototype before the proposal was written.
- Reversible: holds — no schema step, no stored data, no removed or renamed requirement; the answer only gains fields.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: `batch`.
- Re-check: holds
- Batched review: 1 rounds, clean
- Re-check: holds (apply)
- Batched review, one low finding, fixed: the spec says that a group only in the previous period appears without a time bucket only, and a test asserts it.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Names of the new fields: `previous`, `previous_period`, `previous_same_span`, `daily_average` with `days`.
- A comparison that would start before 0000-01-01 is `null`.
- Existing tests that state the exact fields of an answer get the new fields, or compare without them; one line of `tests/smoke/mock-line-smoke.test.ts` too, which the task does not name.

- Reviewer: claude-opus-5-6 at medium for apply reviews and head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Whole-branch review, round 1: 0 critical, 0 high, 1 low. Deferred: no test has a day-only transaction that is earlier than the first one with an instant, so only `firstDay`'s current code covers that case.
- Ruling: transactions dated after today in a running or open period are in the figures and add no days to the average, as "Days of an average" says.
- Ruling: groups of the previous period count towards the 1,000 groups, as the design says.
- Ruling: the speed of the extra reads was not measured, as the design says.
- Head review, round 1: 0 critical, 0 high, 1 low, fixed: a test now has a day-only transaction earlier than every instant.

## Open Questions

None.
