## Design Summary

The owner defines tags in `manage_categories`, beside the categories. One call of `classify_transactions` puts tags on
transactions or takes them off with `tags`: each entry names transactions by id or gives one filter of the Filter set, and
gets the number matched and changed. The filter is resolved by the code of the list, without its pages. Rows show `tags`,
and the filter field `tags` matches any of the names. Tags change no state, category, mark, trace or total.

Input: task `expense-ledger/m2-classification/14`, https://github.com/raidenyn/line-mcp/issues/193.

## Outcome

Outcome: ready
Authority: the task file of an accepted feature RFC (`openspec/archived/design/expense-ledger/rfc-expense-ledger.md`),
which `openspec/decision-policy.md` trusts as owner approval for the scope it settles.

Reconcile of the task with the merged code (`origin/main` at a7d3cc7): no scope, criterion, dependency, contract or
assumption has to change.

- Prerequisites: #189, #190 and #192 are closed by the merged PRs #201, #203 and #205. "Ready to start when" has no conditions.
- Label names: `labelKey` and `parseText` in `ledger/validation.ts`; the category methods of `LedgerStore` and the actions in `tools/manage-categories.ts` are the example to copy. The action names already carry the kind of label.
- Classify request: `LedgerStore.classify` in `ledger/ledger-store.ts`, `parseAnswers` in `ledger/answers.ts`. `answers` is required today and becomes one of two optional arguments, as the contract says.
- Classification revision: `ledger_owners.classification_revision` (schema step 9).
- Filter set: `parseFilter`, `comparedFilter` and `FILTER_SCHEMA` in `ledger/filter.ts`; `resolveFilter` and `matching` in the store; `filterConditions` in `ledger/filter-sql.ts`. The field `tags` is declared and answers any name with `not_found`.
- Ledger schema steps: the last merged step is 10; this change adds 11.
- Envelope helper: `runTool`. The result of `classify_transactions` holds no transactions, so `transactionsResult` is not used.

Assumptions, tested in a throwaway clone of a7d3cc7 outside the worktree:
- `matching` gives the set of the list without a page: 604 transactions of one owner beside those of another, a filter that matches more than one page, and the two sets compared — tested there.
- SQLite as shipped with better-sqlite3 returns the changed rows of `DELETE` and `INSERT OR IGNORE` (`RETURNING`), so the changed transactions need no second query — tested there.
- One additive step upgrades a ledger at step 10 and changes no row — tested there.
- One tag set of 20 on 20,000 transactions takes about 7 s, and the repeat about 1 s — measured there. Usual calls have a few tags.
- The change breaks no other check — lint and the tests of `packages/bank-mcp`, `packages/server`, `tests/architecture`, `tests/release` and `tests/smoke/mock-line-smoke.test.ts` pass there.

Constraints:
- Schema steps are ordered and additive, merged steps are not edited, table names start with `ledger_`, every row has its owner — the task, Ledger schema steps.
- The Ledger data model and the Tool envelope are frozen: additions only; the Filter set adds values and renames none — RFC, Contracts.
- The argument is `tags: [{add?, remove?, transaction_ids? or filter?}]`; any refusal refuses the whole call; filters are resolved on the state before the call; a list has no count limit of its own; the same transaction twice in one list is `invalid_argument` — the task, Classify request.
- Tags change no state, raise no question and stay outside the acknowledgement fingerprint — the task, Tags are not classification.
- A tag in use cannot be deleted (`conflict` with the number of uses) — the task, Labels in use stay.
- An unknown tag in `classify_transactions` is `not_found` and is not created — the task, Out of scope.
- Another owner's id or name is answered exactly like an unknown one — `openspec/specs/expense-ledger/spec.md`, Owner-scoped ledger.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- No SQL statement of the ledger holds the word `categories` alone — `packages/server/src/legacy-categories.test.ts`.
- A milestone adds to the lists of `contracts.test.ts` and removes nothing — the head comment of that file.
- No new dependency — the task, Out of scope.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- No release is dispatched before the end of M4 — the task, Conditions.
- Three tests are known to fail on a busy machine; run their file alone and do not weaken them — the task, last acceptance criterion.

## Approach and alternatives

**Chosen: `LedgerStore.classify` plans the answers and every entry of `tags` on the state before the call, turning each entry
into transaction ids and tag ids, and only then writes.** An entry with a filter goes through `resolveFilter` and `matching`,
the two functions of the list, so the sets cannot differ. The later arguments of the call can be planned the same way.

- Writing a filter entry as one `INSERT … SELECT` over the filter: no ids in memory, but an entry before it, or the answers of the call, could already have changed what the filter matches.
- Tags as a JSON column of the transaction: no table to join, but a rename would touch every row, and the RFC names a table `transaction_tags`.

## Key Decisions

Calls on the task's open choices, by the policy row "An open design choice that adds no dependency":

- An entry may both add and remove. The same tag in both is `invalid_argument`.
- Bound: a transaction carries at most 20 tags, counted after the whole call. More is `conflict` with `details` `{ field: "tags", limit, transactions }`. It keeps a page of 200 rows readable.
- Actions: `add_tag`, `list_tags`, `rename_tag`, `delete_tag`, with the arguments of the category actions.
- A tag has `name`, `revision`, `created_at`, `updated_at`. There is no built-in tag. `uncategorised` is refused as a tag name too, as for merchants. A tag may have the name of a category.
- Entries apply in their order, so a later entry wins over an earlier one for the same transaction and tag. The filters still match the state before the call.
- Result: `tags: [{ matched, changed }]`, one per entry in the same order, only when the call has `tags`. The other numbers are always there; a call with tags only has `checked: 0` and `changed: 0`.
- An entry that changed a transaction raises the classification revision, once per call.
- A repeated name in `add` or `remove` counts once, as in the lists of a merchant. A repeated id is `invalid_argument`.
- An empty filter `{}` matches every transaction, as in the list. A missing one is refused, so it is never a default.
- A refusal names the place, such as `tags[1].filter.period`.
- A row shows its tags in the order in which the owner added the tags to the ledger.
- Tag changes are not in the change log, which is about facts: `changed_since` does not find them.
- `tools/list` shows the whole filter schema inside an entry of `tags`, so an agent needs no other tool's schema.

## Work decisions

Design: detailed — the request, its order of application and the refusals are a contract that later tasks extend.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks build on each other and edit the same store file.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC and the task settle the rules, and the approach ran as a working prototype before the proposal was written.
- Reversible: fails — a schema step adds two tables that hold user data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: claude-opus-5-6 at medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (owner instruction: "Review rounds: 5")
- Reviewer: claude-opus-5-6 at medium for apply reviews and the head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- An entry of `tags` may add and remove; entries apply in their order, and their filters match the state before the call.
- A transaction carries at most 20 tags; more is `conflict`.
- `uncategorised` is reserved as a tag name too.
- An empty filter in an entry of `tags` matches every transaction.
- A tag change raises the classification revision and is not in the change log, so `changed_since` does not find it.
- Whole-branch review: clean in round 2; the one low finding of round 1 (the more-than-one-page test matched exactly 200 rows) is fixed.
- The internal method `LedgerStore.classify` takes one request object instead of the list of answers; seven calls in existing tests change their form, not what they assert.
- The code and tests were prototyped during planning, outside the worktree. The plan holds the tested diffs, which makes it longer than the plan skill advises, as in #190 to #192.
- Head review low, not fixed: a call with hundreds of filter entries blocks the server (400 entries over 20,000 transactions took 48 s); limiting entries or matches would need a spec change.

## Open Questions

None.
