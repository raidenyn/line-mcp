## Design Summary

`reconcile_transactions` gets a sixth action, `compare`. It fetches new alerts of the account's chat, then compares the current version of a saved
statement with the ledger and changes no financial fact. The answer says for each entry what the ledger has for it, and for each transaction in scope that no
entry explains that it is there. Each result has ids, reasons and whether an action could later run without the owner. Beside them are the gaps in the evidence,
the arithmetic of the linked transactions next to that of the bill, and a comparison token that is stale as soon as any of this changes.

Two capabilities change: `expense-ledger` and `agent-skills` (the skill `save-statement` can now show a comparison).

## Outcome

Outcome: ready
Authority: the task file statement-reconciliation/m1/4 in https://github.com/raidenyn/line-mcp/issues/257, from the RFC accepted by
the owner on 2026-12-26 (`openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`, Comparison and writes, Entry and scope,
Statement identity, Cross-cutting concerns). By the first row of `openspec/decision-policy.md` it is the owner's approval for the scope it settles.

Reconciled with the code at 2cf80cf: the one dependency, #256, merged as #273; there is no other start condition and no assumption in force. The contracts
"standalone source", "added transaction" and "saved version" are where the task expects them. Two facts the task does not name:
- Nothing stores a link or a rejected pairing yet; m1/5 writes them. This task has to compare by prior links and return prior decisions (see Key Decisions, Prior links).
- A refresh can leave messages unread without a trace in the ledger: when the templates of a chat cannot be loaded, and when it stops after five failures in a row (see Key Decisions, Unread messages).

Assumptions, read in the code at 2cf80cf (paths under `packages/bank-mcp/src`):
- A failed or late catch-up is stored in `ledger_sources.last_error` before the tool answers, and a success clears it — `ingest` in `ledger/refresh.ts`, `publishRefresh` in `ledger/ledger-store.ts`. So the state of the source can be read in the same database transaction as the rest.
- A failed read is `read_failed_at` or `reread_failed_at`, a deferred one `reread_due`, and a message no template reads has a record without a transaction — `ledger/schema.ts` steps 2, 3 and 7, `writeOutcome`.
- The first catch-up reads the whole history of a chat, so there is no start of coverage to consider — spec "LINE catch-up range".
- `ledger_transactions.revision` rises with each change of the facts and each adjustment, not with a category — spec "Revision of a transaction". A duplicate mark and a changed identifier do not raise it.
- An unassigned transaction is one that `ACCOUNT_JOIN` ties to no record; only a bank message can be unassigned — `ledger/filter-sql.ts`.
- An additive schema step gets its copy of `bank.db` by being a step — `ledger/backup.ts`.
- Nothing in the ledger marks an authorization hold; only the text of the message can show it — search of `packages/bank-mcp`.

Constraints:
- Owner isolation and the error envelope with its six codes stay — the task; `openspec/specs/expense-ledger/spec.md`, Bank tool envelope, Owner-scoped ledger.
- No PDF, full card number or credential in server data or logs; no merchant diagnostics; existing comments and user choices are kept — the task, Conditions.
- Only completed operations are offered: no link, unlink, addition from a statement, replacement, investigation or closure — the task, Guard and Out of scope.
- `compare` stores no decision and is no guarded write: it goes on with `BANK_RECONCILIATION_WRITES=off` — the task, Guard ("compatible reads").
- A copy of the ledger is made before the additive migration — the task, Guard.
- No new dependency, no live data, no change to messenger-only tools — the task.
- Existing tests are not changed or deleted to make them pass. Counts, step numbers and lists of names that the task extends are updated — the task.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- Schema steps are ordered and additive, and none is edited — the same spec, Ledger schema steps. Every `ledger_` table has an `owner` column — `contracts.test.ts`.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- Raw message text in an answer is at most 500 characters — the same spec, Raw message text.
- Cognitive complexity is at most 15 and a limit in `biome.json` only goes down — `AGENTS.md`, Code style.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- Every call and name in a skill exists on the server — `packages/server/src/skills.test.ts`.

## Approach and alternatives

**Chosen: work the whole comparison out on each call, from the ledger alone, and store nothing of it.** A pure function gets the entries, the transactions and the
messages and returns the results; the token is a hash of the results. After the refresh everything is read in one database transaction, so a later write can call the same function
inside its own transaction and compare the token.

- Storing each comparison: a page would need no new calculation, but there would be private copies to keep in step and to delete, and a stored result can be old without showing it.
- A page of entries compared by itself: less work for a call, but two entries on different pages could both claim one transaction.

**Chosen: pairs are certain only when nothing else is possible.** Transactions that agree with an entry are put into groups of everything that could belong together. A group gives pairs
when it is one entry and one transaction, or when the day (or the time) alone gives a pairing of the whole group. Everything else is ambiguous. A scoring of the best pairs would
resolve more, but it would guess between equal purchases, which the RFC forbids.

## Key Decisions

No owner answer was needed. Settled by the task or the RFC: the kinds of results; the scope by account, card and posting date, provisionally purchase date; the unassigned,
hidden, duplicate and linked transactions in the search; mutual uniqueness; original amounts for identity and billed amounts for totals; what blocks an automatic action; no effect on facts.

Calls on what was left open, by the policy rows "An open design choice" and "A contract needs an additive extension":

- **Fetching:** the first page fetches the chat of the account first, as `list_transactions` does. A following page fetches nothing.
- **Drafts and overlaps:** both can be compared, but no action is allowed. A bill without printed balances stays a draft, and the owner still wants to see what is missing.
- **Days:** a pair may be one day apart when the bill prints the purchase date. When it prints only the posting date, the purchase may be up to five days before it and one after. A transaction up to five days from the purchase date, or up to 45 days before a posting without one, is still a possible candidate: it is never paired, but it prevents an addition.
- **Amounts:** the original amount and currency of the entry when the bill prints them, else the billed ones, against the amount and currency of the transaction. Another currency is not comparable: such a transaction is a candidate when its value in the base currency is unknown or within ten percent of the billed amount, or the merchant agrees. Another amount in the same currency is a candidate when it is within ten percent, or when the merchant agrees. An exact amount is one whatever the merchant.
- **Settled and unsettled:** only a link and a certain pair take a transaction away from the other entries. One in an ambiguous group or in a description difference still prevents the addition of another entry that it fits. A pair is not certain while another transaction fits the entry as well, also one without a merchant or without an account.
- **Merchants:** they agree when the owner's merchants give both the same merchant, or when they share a word of three or more characters that is not a filler such as `co` or `bangkok`. A pair with another merchant, or with none on the alert, is a description difference that the owner has to look at.
- **Settlement difference:** the original amounts agree, the value in the base currency is not the billed amount or not known yet. The pair is certain.
- **Equal purchases:** two equal entries on one day are ambiguous, also when there are two equal transactions. With a time on both sides, 15 minutes decide.
- **Prior links:** schema step 16 adds `ledger_statement_matches`: one row per pairing of an entry and a transaction, `active` or `rejected`, with at most one active row for each entry and each transaction. `compare` reads it and nothing writes it before m1/5. Without the table, two criteria could only be claimed. Tests put rows into it.
- **Rejected pairing:** that pair is never proposed again, and the entry is not added by itself either.
- **Links of other statements:** a transaction that another statement's entry is linked to is taken. An entry that fits it is a prior decision and is not added: it may be the same posting printed twice.
- **Unread messages:** step 16 also adds `ledger_sources.unread_since`, the time of the oldest message that the last refresh did not reach, 0 when the templates could not be loaded, `NULL` when it read everything. It blocks what lies after it.
- **Messages no template reads:** one is plausible for an entry when it was sent in the days of the search and states the amount of the entry or a word of its merchant. It blocks an addition, not a pair, because a pair has its own alert.
- **Failed and deferred reads:** within the days of the search they block both, since the message may be a second candidate or the alert of the pair itself.
- **Unknown cards:** a card of a chat without an identifier cannot be recognised in an alert, so nothing is added for its section until it has one. A transaction of the account without a card, and an unassigned one, are candidates that are never paired.
- **Authorization hold:** recognised by words in the message (`hold`, `authorization hold`, `pre-authorization`, `กันวงเงิน`). Such a transaction is a candidate, never a pair. The words alone `authorized` or `authorization code` are ordinary purchase alerts.
- **Pending correction:** the facts are in dispute, so the transaction is a candidate, never a pair, and it is one by its proposed facts as well as by the stored ones.
- **Boundaries:** an entry whose posting day (purchase day without one) is outside the period, or not complete, is not added. A transaction in the last five days of the period that no entry explains is marked as near the cutoff.
- **Pairs across the cutoff:** a pair whose alert is of a day outside the period or in its last five days, other than the printed purchase day, is not linked without the owner: the alert may belong to the neighbouring bill.
- **Other accounts:** a transaction of another account or of another card is never a candidate.
- **Eligibility:** `automatic_action` of each entry names the action that would fit, `link` or `add`, whether it is allowed, and what blocks it. No tool carries it out in this release, and the guide says so.
- **Linked arithmetic:** the formula of the bill over the values of the linked transactions only. Proposed pairs do not count, so it is empty until m1/5.
- **Token:** covers the statement with its revision and version, the overlapping statements with theirs, the state of the source, every result with its candidates and their revisions, and the arithmetic. A category, a tag or a comment changes nothing in it.
- **Pages:** the whole is worked out for every page; the cursor holds the token, and a changed ledger answers `conflict` with the reason `stale_comparison`.
- **Deleting a statement** removes the rows of the new table that belong to it.
- **Skill:** `save-statement` gets a short section that shows a comparison to the owner. m1/8 completes it.

Not in M1 and not here: a deferral to the next bill (no M1 task produces one), and evidence of a repayment on the paying account.

## Work decisions

Design: detailed — the results, the reasons and the token are contracts that m1/5 to m1/8 build on, and the pairing rules can be read in more than one way.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — pairing, store, tool and inventories build on each other, so no write scopes are disjoint.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the approach, and each open choice above is local.
- Reversible: fails — the change has a schema step on stored data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claudeAgent/claude-opus-5-6#medium for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claudeAgent/claude-opus-5-6#medium for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (the conductor's instruction names 5, which is also the default).
- Schema step 16 creates the table of links and rejected pairings, which `compare` reads and only m1/5 will write.
- Schema step 16 also records from when on a refresh left messages unread, since that was nowhere to be seen.
- Drafts and overlapping statements can be compared; no action is allowed for them.
- Two equal purchases of one day are always for the owner, also when the ledger has two as well.
- A pair whose alert names no merchant is a description difference and not a certain match.
- Tolerances: one day for a pair, five days for a candidate, five days from a purchase to its posting for a pair and 45 for a candidate, ten percent for a value in another currency.
- An authorization hold is recognised by words in the message.
- A pair is not linked without the owner in the last five days of the period unless the alert has the printed purchase day.
- A transaction with a proposed correction counts by its stored and by its proposed facts.
- `compare` shows the bank message of a transaction only with `include_raw_text`, as `list_transactions`; a message that blocks an action is always shown.
- A card of a chat without an identifier blocks additions to its section.
- The skill `save-statement` shows a comparison; the full review of a bill comes with m1/8.
- Apply: a text without any letter or digit counts as a missing merchant.
- Apply: the comparison token hashes a SHA-256 of each transaction row in place of the row, for speed.
- Apply: an unread message holds a significant word also inside a longer word, since Thai has no blanks.
- Apply: the speed test takes the faster of two comparisons.
- Apply, whole-branch review: amounts printed with zeros beyond the currency's decimals are read, unless a group of three.
- Apply, whole-branch review: a marked duplicate of a settled transaction is left out only with the same direction, currency and amount.
- Apply, whole-branch review: three low findings are deferred (time with many unread messages; Indian, Swiss and Arabic number
  separators; a marked duplicate beside a rejected original).

## Open Questions

None.

## Questions to the owner

None were needed.
