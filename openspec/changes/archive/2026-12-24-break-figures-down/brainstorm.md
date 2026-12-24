## Design Summary

The new tool `analyze_transactions`, the ninth bank tool, answers every question about how much. It takes the filter of
`list_transactions`, at most one breakdown (`category`, `source`, `account`, `card`, `merchant`, `currency` or `tag`) and a
group limit, and returns `total`, `groups` with shares, `other` and `left_out`. Each group carries the filter fields that list
exactly its transactions. The figures code of the summary is generalised for it, and the filter set gets four fields for
transactions without an account, a card, a merchant or a tag.

Input: task `expense-ledger/m3-analytics/3`, https://github.com/raidenyn/line-mcp/issues/223.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at 9353e3a): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #194 and #199 are closed by the merged PRs #207 and #215. "Ready to start when" has no conditions.
- Figures by category: `LedgerStore.figures` in `ledger/ledger-store.ts` and `summarise` in `ledger/figures.ts`, called only by `tools/list-transactions.ts`.
- Filter set: `ledger/filter.ts` (declaration and checks) and `filterConditions` in `ledger/filter-sql.ts`; lists, tagging by filter, `unvalued` and figures all go through `LedgerStore.matching`, so a new field reaches them all.
- The answer parts on fetching (`sources`, `incomplete`) and the refusal of unknown arguments are private to `tools/list-transactions.ts` today.
- Four existing tests count what this task adds, beyond those the task names: the number of filter fields in `list-transactions.test.ts`, the number of guides in `composition.test.ts`, the tools called in `legacy-categories.test.ts` and the LINE requests of the daily report in `mock-line-smoke.test.ts`.

Assumptions, tested in a throwaway clone of 9353e3a outside the worktree:
- One grouped query can feed every breakdown, tags included, with each transaction counted once in `total` and `other` — the new tests with sums made by hand pass there.
- The combined filter of answer and group lists exactly the group, also after the week changed at midnight — tested there for all seven breakdowns.
- The figures of 20,000 transactions with 1,000 merchants and up to three tags each take 55 to 117 ms for each breakdown — measured there; no index is needed.
- The summary of `list_transactions` keeps its answer — its existing tests pass unchanged there.
- The change breaks no other check — lint with the complexity check and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke/mock-line-smoke.test.ts` pass there.

Constraints:
- The shape of request, result and group filters — the task, contracts Analytics request, Analytics result and Rows behind a group.
- One calculation of figures, extended and not written twice — the task, Figures by category.
- `COUNTS_IN_TOTALS` alone decides what counts — `openspec/specs/expense-ledger/spec.md`, Review and totals filters.
- No field of the filter set is renamed; the Tool envelope and the Ledger data model are frozen — RFC, Contracts.
- Analytics returns no transactions and stores nothing — RFC, Analytics-limits and No report state.
- Every row and name is owner-scoped; a name of another owner is `not_found` before any fetch — the same spec, Owner-scoped ledger and Names in a filter.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- Sums are exact integers in minor units — RFC, What is stored and what changes (Money).
- No SQL statement of the ledger holds the word `categories` alone — `packages/server/src/legacy-categories.test.ts`.
- A function has a cognitive complexity of at most 15; `filterConditions` is at its limit of 30, so a new condition goes into a function of its own — `AGENTS.md`, Code style, and `biome.json`.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- A touched `Dockerfile` or `docker-compose.yml` needs `pnpm run verify:all` — `AGENTS.md`, Pre-PR gate.
- `get_transactions` and `summarize_transactions` are named in no guide and no tool description — the same spec, Removed bank tools.
- No new dependency — the task, Out of scope.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- Six tests are known to have failed once on a loaded machine; run their file alone and do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: one query that groups the matching rows by their *set* of values, then a pure function that builds the groups.**
A row has one category but can have several tags. Grouped by the whole set, each row is in exactly one result row, so the
function can put it into the group of each of its tags and still count it once in `total` and `other`.

- Joining the tags and grouping by tag: a row with two tags is read twice, so `total`, `left_out` and `other` need a query each, and three calculations have to agree.
- Adding up rows in JavaScript: reads every matching row on each call.

## Key Decisions

- `figures(owner, query, breakdown)` returns rows with `values`, a list of `{ id, name }`; `summarise(rows, limit)` builds the groups. The summary of the list is the breakdown `category` with the limit 20.
- The value of a group stands under the name of its breakdown: a name for category, merchant and tag, a code for currency, `{ id, name }` for account and card as in the rows of the list, `{ source_id, label }` for a source. Without a value it is `uncategorised` for a category and `null` otherwise.
- `other` carries the number of its groups as `group_count`. `groups` would name a list elsewhere in the answer.
- With `tag`, `other` holds the transactions of all unnamed tags, each once, also one that a named tag has too. It is the union of the groups it stands for.
- Without a breakdown the answer has neither `groups` nor `other`. `group_by: []` is the same as no `group_by`.
- A group's `filter` holds only the fields that replace those of the answer's `filter`, as the contract says; the guide and the description tell the agent to combine them.
- `has_card: false` includes the transactions of an account itself, and `has_account: true` those of its cards, as `accounts` does.
- `true` of the four fields selects the others, so each field is a plain boolean like `marked_duplicate`.
- The shared parts move to `tools/query.ts`; `incomplete` keeps its words.
- `include_summary` stays for the daily report, which shows rows and figures together; descriptions and overviews send every other question about how much to `analyze_transactions`.
- No index is added.

## Work decisions

Design: detailed — the shape of the answer and the reading of tags are contracts that the next two tasks and M4 rely on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the steps build on each other: figures, filter, tool, documents.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC and the task settle the contracts, and the approach ran as a working prototype before the proposal was written.
- Reversible: holds — no schema step, no stored data, no removed or renamed requirement; one tool and four optional filter fields are added.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
Re-check: holds
Batched review: 1 rounds, clean
Re-check: holds (apply)

## Decided without you

- Review mode: `batch`.
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 at medium for apply reviews and head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- With `tag`, `other` holds every transaction of an unnamed tag once, also when a named tag has it too.
- The number of groups in `other` is `group_count`; a source is shown as `{ source_id, label }`, an account or card as `{ id, name }`.
- Without a breakdown the answer has no `groups` and no `other`.
- No index is added: each breakdown of 20,000 transactions takes at most 117 ms.
- Existing tests that count tools, guides, filter fields or LINE requests are changed to the new numbers.
- Head review, one low finding, fixed: a currency read through an alias with outer spaces is now trimmed, and a message without a currency is unreadable, so every currency group's filter lists its rows (`ledger/facts.ts`).

## Open Questions

None.
