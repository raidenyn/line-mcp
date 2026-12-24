## Design Summary

`list_transactions` gives an `ack_token` with each page of a list with `needs_review: true` or `state: "open"` in ingest
order. The token says which rows the owner was shown: the filter with its resolved days, the first and last row, and a
fingerprint of the `auto` rows. `classify_transactions` takes such tokens in `acknowledge`, selects the rows again and
compares. When every page matches, its `auto` rows become `checked` with their categories; when one does not, the whole
call is refused with `conflict` and the stale tokens are named. Nothing about a token is stored.

Input: task `expense-ledger/m2-classification/16`, https://github.com/raidenyn/line-mcp/issues/195.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at af54c8d): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #190, #191, #192 and #194 are closed by the merged PRs #203, #204, #205 and #207. "Ready to start when" has no conditions.
- Classify request: `LedgerStore.classify` in `packages/bank-mcp/src/ledger/ledger-store.ts` takes one request object `ClassifyRequest` (`ledger/answers.ts`), to which `acknowledge` is added. It is refused today as an argument the tool does not have.
- Classification revision and trace: `classificationRevision` and `traceClassification` in the same store.
- Filter set: `parseFilter` in `ledger/filter.ts`; `resolveFilter(owner, filter, period)` already takes the days of an earlier page.
- The selection a token repeats: `listTransactions` in the store, whose ingest position is `t.seq`.
- Opaque values: `ledger/cursor.ts` (`queryHash`, base64url of a JSON list) is the example to copy.
- Envelope helper: `transactionsResult` for the list; the result of `classify_transactions` holds no transactions.
- Merchants before acknowledging: holds. `reclassify` runs in the merchant write, so a changed row makes the token of its page stale.

Assumptions, tested in a throwaway clone of af54c8d outside the worktree:
- Every fact, name and mark that the acknowledgement freezes is on the row that `listTransactions` returns, so the list and the comparison use one query and one fingerprint function — tested there, one test per cause of the task's third criterion.
- `seq` never changes and is unique per owner, so a range of it is the page again, without a stored position (`UNIQUE (owner, seq)` in schema step 2; no statement updates it) — read in the code.
- 20,000 open `auto` transactions, acknowledged with 100 tokens of 200 rows in one call, take 1.2 s; a token of a review list has 111 characters, so 100 of them are far below the 100 kB that a request can have — measured there.
- The change breaks no other check: lint, build and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke/mock-line-smoke.test.ts` pass there.

Constraints:
- The token is not stored; tokens are compared and tag filters resolved on the state before the call; any refusal refuses the whole call; an answer wins over the acknowledgement of its page; the same token twice is `invalid_argument` — the task, Classify request.
- The fingerprint covers amount, currency, date and time, direction, account identifier, merchant code, base amount and rate, merchant, category, and the reversal and refunded marks — the task, In scope.
- No token for a list in date order, for another list or with `transaction_ids`; no state of a report on the server; no acknowledgement without a token — the task, Out of scope.
- The result gives the number checked, the number still open, with tokens those still open on the acknowledged pages, and the revision; both open numbers leave out marked duplicates — the task, Classify request.
- A transaction becomes `checked` only through `classify_transactions` — the task, Checked rule.
- Ledger data model and Tool envelope are frozen; the six error codes stay — RFC, Contracts. No schema step is needed.
- What another owner has is answered exactly like what nobody has — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- `classify_transactions` works on stored data and fetches nothing — the task, Classify request.
- No SQL statement of the ledger holds the word `categories` alone — `packages/server/src/legacy-categories.test.ts`.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- Three tests are known to fail on a busy machine; run their file alone and do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: the token carries the query, the range and a fingerprint; `classify` runs `listTransactions` again for that range
and compares.** The list and the comparison cannot drift apart, because they share the query and `fingerprint`. The last
part of the token is a hash over the others and the owner, so a damaged token and one of another owner are known without
a look at the ledger and are answered alike.

Rejected:
- Signing the token with a server secret: it would need a stored key, and protects nothing. A token only selects rows of the caller, who can check each of them with an answer anyway.
- Listing the ids and the facts in the token: 200 rows would make it many kilobytes, and an agent has to copy it unchanged.
- A query of its own for the comparison: faster, but a second place that must know every frozen field. The shared one is fast enough.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- Encoding: base64url of the JSON list `[filter, from, to, first, last, fingerprint, check]`. Tokens have no version: when a later task adds a field to the fingerprint, older tokens become stale, which is the right answer.
- Every page with at least one row gets a token, also one without an `auto` row. An agent then sends the token of each page it showed, and the call notices a row that became `auto` meanwhile. A page without rows, and every other list, has no `ack_token` field.
- A stale token is named as `details.stale_tokens: [{ field: "acknowledge[1]", ack_token }]`, all of them at once, with an `action` that says to read these pages again.
- A damaged token, one of another owner and one that is no token are `invalid_argument` with `details.field: "acknowledge[<i>]"`.
- The merchant and the category are compared by their names, because the names are what the owner was shown. A renamed category therefore makes a page stale.
- A name in the filter that does not exist any more makes the page stale (`conflict`), not `not_found`: the agent has to read a list again in both cases.
- The number of open rows on the acknowledged pages is `open_on_pages`. It counts the rows that the pages have when the call starts, each once.
- An acknowledged reversal in state `auto` is checked like any `auto` row. One without a category stays open, as the task says for every row without a category.
- Pages may overlap, for example of two lists: a row on both is checked and counted once.
- A repeated call without an `idempotency_key` is a `conflict`, since its rows are checked by now.

## Work decisions

Design: detailed — the token, the order within a call and the refusals are a contract that later tasks (corrections, duplicates) extend.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — one code task, and the documents describe its result.

## Review mode

Mode: batch
Source: criteria
- Downstream cost: holds — the RFC and the task settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: holds — no schema step and no migration; one optional argument and one optional result field are added.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.
Re-check: holds
Re-check: holds (apply)
Batched review: 1 rounds, clean

## Decided without you

- Review mode: `batch`.
- Re-check: holds
- Re-check: holds (apply)
- Batched review: 1 rounds, clean
- Low findings of the batched review, all fixed: the rule about tags did not cover a page whose filter names tags, the commit steps left out `tasks.md`, a missing comma in `docs/ARCHITECTURE.md`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Every page with a row gets a token, also one without an `auto` row.
- Stale tokens are named in `details.stale_tokens`, by their place in the call and their text; a damaged or foreign token is `invalid_argument`.
- A renamed merchant or category, and a filter name that is gone, make a page stale.
- The number of open rows on the acknowledged pages is `open_on_pages`.
- `acknowledge` leaves the list of refused arguments in `classify-transactions.test.ts`, the rule this task replaces.
- The code and tests were prototyped during planning, outside the worktree, and the plan holds the tested diffs, as in #190 to #194.
- Reviewer: claude-opus-5-6 at medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Whole-branch review: 1 round, 0 critical, 0 high; 3 low deferred: the guide's advice for reading a stale page again (period "today" after midnight, a renamed filter name), the place of the token bullet in `docs/ARCHITECTURE.md`, the first sentence of the `classify_transactions` description.

## Open Questions

None.
