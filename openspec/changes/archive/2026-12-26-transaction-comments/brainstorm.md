## Design Summary

A ledger row can carry one optional free-text comment: the owner's own explanation of a payment, where merchant, category
and tags cannot say it. `classify_transactions` takes a new list `comments: [{ transaction_id, text }]` that sets, replaces
or (with an empty text) removes the comment of a row in any state. `list_transactions` returns `comment` (text or `null`)
beside `tags` on every row, and the shared filter set gets `has_comment`. A comment changes no state, category, mark, fact or
total. The guides and the skills tell the assistant when to store one, when not to overwrite one, and to show it in reports.

Capabilities: `expense-ledger` for the tools, `agent-skills` for what the skills tell the assistant.

## Outcome

Outcome: ready
Authority: the owner's request of 2026-12-26 and the owner's answer of the same day under Key Decisions; for the rest the
merged precedent `openspec/changes/archive/2026-12-23-tag-transactions/`, an unclassifying list of `classify_transactions`.

Assumptions, read in the code at f60cf01:
- A comment on the transaction row survives a re-read, a revised amount, an accepted correction, a late rate, a merchant write and a duplicate mark — every `UPDATE ledger_transactions` in `ledger/ledger-store.ts` names its columns, and none replaces the row.
- "A row that disappears takes it with it" needs no code — no statement in `packages/bank-mcp/src` deletes from `ledger_transactions`; rows are only hidden by a mark.
- A new nullable column is an ordinary schema step — step 10 adds `merchant_id` the same way; the last merged step is 12, so this is 13.
- A rollback stays possible — v0.2.0 has no ledger tables, and the spec "Databases after a rollback" ignores names that start with `ledger_`.
- Commenting a row does not make the `ack_token` of its page stale — `fingerprint` in `ledger/acknowledge.ts` lists the fields it covers, and tags are outside it in the same way. The exception is a page read with `has_comment` in its filter, as with `has_tag` today: the later call is a `conflict`, and nothing is stored.
- The list, tagging by filter and `analyze_transactions` get the filter field at once — all three use `parseFilter` and `filterConditions`; the presence fields are one table, `HAS` in `ledger/filter-sql.ts`.
- The idempotency record keeps no comment text — it stores a hash of the arguments and the answer, and the answer holds only counts.
- `parseText` cannot check a comment: it refuses an empty text and more than 200 characters. A comment needs a check of its own.
- A request is limited to 100 kB — `express.json()` without a limit in `packages/mcp-runtime/src/host.ts`. A Cyrillic letter takes two bytes, so about 90 comments of full length in Russian fit into one call.

Constraints:
- Schema steps are ordered and additive, merged steps are not edited — `openspec/specs/expense-ledger/spec.md`, Ledger schema steps.
- Another owner's id is answered exactly like an unknown one — the same spec, Owner-scoped ledger.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- The classification revision rises by one with each call that changed something — the same spec, Classification revision.
- The filter set adds names and renames none — the comment on `TransactionFilter` in `ledger/filter.ts`.
- Cognitive complexity is at most 15, and a limit in `biome.json` only goes down — `AGENTS.md`, Code style.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- Every call, name and address in a skill exists on the server, which `packages/server/src/skills.test.ts` checks — `openspec/specs/agent-skills/spec.md`, Skills in sync with the tools.
- No new dependency is needed.

## Approach and alternatives

**Chosen: a nullable column `comment` on `ledger_transactions` (schema step 13), written by a separate list `comments` of
`classify_transactions`.** `LedgerStore.classify` plans the entries on the state before the call, beside the other lists, and
writes them in the same database transaction.

- A table of its own: allows several entries or a history per row, which are out of scope, and costs a join. A later step can still move the column there.
- An optional `comment` in `answers[]`: puts category and comment into one object, but gives two ways to write the same thing, needs a rule for when they disagree, and does not fit a checked row, because an answer changes at most one of those per call.

## Key Decisions

Owner, 2026-12-26: "continue with the brainstorm, your leanings are fine". This accepted the table shown before it:

- Only the separate `comments` list exists; `answers[]` gets no `comment` field.
- The filter only asks whether there is a comment. `comment_contains` waits until it is needed.
- A comment has at most 500 characters. A longer one is refused and never cut.
- The tool can replace a comment. The skill tells the assistant not to overwrite the owner's words unless the owner corrects them.
- Each row keeps its own comment, a marked duplicate included.

From the owner's request of the same day: a comment is stored as the owner said it, without translation; it fits a row in any
state, checked rows included; it needs no `ack_token`; unknown ids are refused as in the other writes; one call can carry
`comments` with every other list. Out of scope: comments on merchants, categories or accounts, comment threads, and
showing who wrote a comment.

Calls on what was left open, by the policy rows "An open design choice" and "A contract needs an additive extension":

- **Filter name:** `has_comment`, not `commented` as the sketch had it. The four fields of this kind are `has_account`, `has_card`, `has_merchant` and `has_tag`. The meaning is the same.
- **Text:** outer white space is removed; everything inside stays, line breaks included. The limit counts as the other limits of the ledger do (`String.length`), after the trim. A text that is empty after the trim removes the comment. `text` is required, and `null` is refused.
- **Refusals:** an empty list, a transaction named twice, an unknown field, a missing, invalid or too long text are `invalid_argument` with the place, such as `comments[1].text`. An unknown id is `not_found`. Either refuses the whole call. No refusal repeats the text of the comment.
- **Result:** `comments: { "set": 2, "removed": 1 }`, only when the call has `comments`. `set` counts new and replaced ones. An entry that repeats what is stored, or removes nothing, counts in neither.
- **Revision:** a call that set or removed a comment raises the classification revision, once per call.
- **No log:** a comment is in neither the classification trace nor the change log, as with tags. `changed_since` does not find it, and a replaced text is gone. That is why the rule against overwriting is in the tool description and the guide too, and not only in the skill.
- **Figures:** `has_comment` narrows a list or figure like every other field. A comment itself moves no figure, and there is no breakdown by it.

What the assistant does, in the guides and the skills:

- **When to store one:** whenever the owner explains more than a category says. Also what the assistant knows for certain about this very payment from the owner's story. Never a guess, a result of a web search, or a repetition of the category, the merchant or the bank message.
- **Wording:** the owner's own words in the owner's language, without what does not concern the payment.
- **A row that has a comment already:** leave it. When the owner adds to it, send the old text with the addition. Replace or remove it only when the owner corrects it.
- **Duplicates:** a marked duplicate is hidden, and its comment with it. When the copy has a comment and the row that stays has none, the same call puts it on the row that stays. When both have one and they differ, ask the owner.
- **One payment in several transfers:** each row gets the comment, so that each explains itself.
- **Reports:** "Report wording" in `period-report`, which every report follows, shows the comment after the row, unchanged; a row with a comment has a line of its own. `daily-report` adds `comments` to its one call, and shows a stored comment instead of asking again.
- **`identify-merchant`:** hands back the owner's explanation with the id of the row, or stores it when it works alone, also when the row needs no category answer because its merchant has only one. Otherwise the explanation is lost there, because this skill asks "what was this payment" for unknown codes.

## Work decisions

Design: inline — the decisions above settle the request, storage, result, refusals and wording rules, and the tag change is the example for the code. Reassessed at `tasks` with the specs: unchanged.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks build on each other and edit the same store, tests and texts, so no split has disjoint write scopes.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the approach follows a merged precedent, and the open choices are settled above.
- Reversible: fails — a schema step adds a column that holds user data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`.
- Reviewer: opus (Opus 5.6) for all reviews (owner instruction: "Use Opus 5.6 for review")
- `agent-skills` is a modified capability beside the `expense-ledger` that the request names: the rules of the skills have a spec of their own.
- The filter field is `has_comment` instead of the sketched `commented`, to match the other `has_*` fields.
- The result gives `comments: { set, removed }`.
- A replaced comment is not kept anywhere; there is no history of comments.
- When a copy is marked as a duplicate, the skill carries its comment over to the row that stays; the server moves nothing.
- `identify-merchant` and `period-report` change too, beside the `daily-report` that the request names.
- Proposal review: clean in round 1; its five low findings are fixed.
- Design review: clean in round 1; its two low findings are fixed.
- Specs review: clean in round 1; its five low findings are fixed.
- Tasks review: clean in round 1; its five low findings are fixed.
- Plan review: clean in round 2; its one high and three low findings are fixed.
- Execution: `direct`.
- A comment is also kept out of web searches: `agent-skills`, Content of a merchant search, names it.

## Open Questions

None.
- Apply: the code and tests of 1.1 to 3.1 are those of the planning prototype; in 1.1 and 1.2 the tests were added first and seen to fail.
- Apply, whole-branch review: round 1 clean (0 critical, 0 high, 2 low). Deferred: the "nothing stored" helper of `comments.test.ts` leaves out `ledger_corrections` and `ledger_idempotency`; the description of `classify_transactions` is long.
- Apply, verify iteration 1: FAIL, a row with a comment shared a line in trial reports; the wording of `daily-report` and `period-report` was corrected and the trial run again. Not re-reviewed by the branch reviewer; the head review sees it.
