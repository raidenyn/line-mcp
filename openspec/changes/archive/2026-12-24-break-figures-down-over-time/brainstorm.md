## Design Summary

`analyze_transactions` takes five time buckets (`day`, `week`, `month`, `quarter`, `year`) beside its seven breakdowns, and
two breakdowns in one call, the first one outside. Every bucket of the period is returned in time order with its first and
last day, cut to the period. Each outer group holds its own `groups` and `other`; within time buckets the same inner groups
are named in each. An answer holds at most 1,000 groups.

Input: task `expense-ledger/m3-analytics/4`, https://github.com/raidenyn/line-mcp/issues/224.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 3fbcdb3): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisite: #223 is closed by the merged PR #227. "Ready to start when" has no conditions.
- Analytics request, result and rows behind a group: `tools/analyze-transactions.ts`; the figures are `LedgerStore.figures` in `ledger/ledger-store.ts` and `summarise` in `ledger/figures.ts`, both also called by `tools/list-transactions.ts`.
- Days of a period: `startOfDay` in `ledger/dates.ts`, used by `filterConditions` in `ledger/filter-sql.ts`; weeks and presets in `ledger/period.ts`.
- Tests that state a replaced rule: two rows of "refuses %s: %j, also before setup" in `analyze-transactions.test.ts` (`["category", "tag"]` and `["month"]`). The task expected one in `contracts.test.ts` too; nothing there states the replaced rule, and it passes unchanged.

Assumptions (all but the last checked with a throwaway prototype of the whole change in a scratch clone, on 2026-12-24):
- A day read from the clock is not always the day of the period filter: in `America/St_Johns` on 2010-11-07 the clock goes back from 00:01 to 23:01, and the filter keeps that hour on the new day. A day taken from `startOfDay` agrees with the filter — the prototype compares both every 15 minutes over four days in nine timezones.
- Days formed in SQL are fast enough — 20,000 transactions over three years: 97 to 160 ms per call for each breakdown tried, against 40 to 57 ms without time; the first call after a start took 970 ms, because the starts of 1,088 days were worked out once.
- One pure function covers one and two levels, and the summary of `list_transactions` keeps its answer — its tests and `figures.test.ts` pass unchanged there.
- The change breaks no other check — lint with the complexity check and the tests of `packages/bank-mcp` (1,290), `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke/mock-line-smoke.test.ts` (419) pass there.
- `period`, `date_from` and `date_to` are at most four-digit years — `parseDay` in `ledger/validation.ts`, so days compare as text.

Constraints:
- The shape of request, result and filters, the limit and the 1,000 groups — the task, contracts and Assumptions in force.
- One calculation of figures, extended and not written twice — the task, contract Analytics result.
- A transaction is in the bucket of the day on which the period filter puts it — the task, In scope; `openspec/specs/expense-ledger/spec.md`, Periods.
- No previous-period figure in a time breakdown — RFC, Analytics-limits. Week from Saturday to Friday — RFC, Product rules.
- The seven breakdowns answer as before — the task, Out of scope.
- No field of the filter set is renamed; the Tool envelope and the Ledger data model are frozen — RFC, Contracts.
- Every row and name is owner-scoped — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- Sums are exact integers in minor units — RFC, What is stored and what changes (Money).
- A function has a cognitive complexity of at most 15, and no limit in `biome.json` goes up — `AGENTS.md`, Code style.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- No new dependency — the task, Out of scope. Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- The tests known to have failed once on a loaded machine: run their file alone, do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: SQL groups by the day, code puts the days into buckets.** The figures query stays one query: a time breakdown reads
the day of each row through an SQL function over `startOfDay`, as the store already does for `minorDigits`. The rows that
come back also tell the first and the last day that count, which the open ends of a period need. Calendar arithmetic and
the building of groups stay pure functions.

- A join with a table of bucket boundaries: up to 1,000 comparisons for each transaction, and the open ends need another query first.
- `date()` of SQLite: knows no timezone of the owner.
- One query per bucket: a thousand queries for a view by day.

## Key Decisions

- The value of a time bucket is `{ from, to }`, the names of `period`, under the name of the bucket: `"month": { "from": "2026-05-01", "to": "2026-05-31" }`.
- The `filter` of an inner group holds the fields of the outer one, so one replacement in the filter of the answer lists its rows.
- Within time buckets the group without a value is named in every bucket when it has a transaction anywhere in the query, and `other` stands in every bucket with the same `group_count` when any value is beyond the limit; both may have zeros. The same lines stand in each bucket.
- With a time bucket inside, each outer group has every bucket of the period, and its `other` is `null`. The outer `other` has no groups inside.
- With `counts_in_totals: false`, buckets outside have empty `groups` and `other: null` by a second breakdown.
- The number of groups is counted after grouping, before the answer is written; buckets stop at 1,001. `other` is no group. The refusal names `group_by` and gives what helps for that request.
- Today is the day in the owner's timezone when the filter is resolved, as for a preset.
- `day`, `week` and the others are entries of `group_by` like the seven values; there is no argument of their own.

## Work decisions

Design: detailed — the shape of nested groups and of buckets is a contract that the next task and M4 rely on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the steps build on each other: days, figures, tool, documents.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC and the task settle the contracts, and the whole approach ran as a prototype before the proposal was written.
- Reversible: holds — no schema step, no stored data, no removed or renamed requirement; one argument takes more values.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: `batch`.
- Re-check: holds
- Batched review: 1 rounds, clean
- Re-check: holds (apply)
- Batched review, two low findings, fixed: the refusal of a too long answer always names a shorter period, also without a time bucket; "Breakdown of the figures" points to the rules for buckets with zeros.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- A time bucket is shown as `{ from, to }`.
- Within time buckets the group without a value and `other`, with one `group_count`, stand in every bucket, also with zeros.
- Two existing test rows that state the replaced rule (`["category", "tag"]` and `["month"]` are refused) are replaced.
- Reviewer: claude-opus-5-6 at medium for apply reviews and head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Whole-branch review, two low findings, deferred: the first time breakdown after a start works out the start of each day, about 0.7 s per 1,000 days; no test has a transaction with several tags under `tag` as the second breakdown.

## Open Questions

None.
