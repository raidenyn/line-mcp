## Design Summary

An owner can put a payment that no bank message reports into the expense ledger, and undo it. `add_transactions` stores a batch of
payments under a standalone or a LINE account, optionally under one of its cards. They are ordinary transactions from then on: merchants
classify them, `classify_transactions` answers them, lists and figures count them once. `adjust_transactions` hides an added
transaction, with a reason and evidence, and restores it. A row says where it comes from (`origin`), its `revision`, whether it is
`hidden`, and, on request, its `adjustment_history`.

Two capabilities change: `expense-ledger` and `agent-skills` (the new skill `record-payment`, and eleven bank tools instead of nine).

## Outcome

Outcome: ready
Authority: the task file statement-reconciliation/m1/2 in https://github.com/raidenyn/line-mcp/issues/255, from the RFC accepted by
the owner on 2026-12-26 (`openspec/archived/design/statement-reconciliation/rfc-statement-reconciliation.md`, Entry and scope, Adjustments,
Cross-cutting concerns). By the first row of `openspec/decision-policy.md` it is the owner's approval for the scope it settles.

Reconciled with the code at 70857e0: the one dependency, #254, merged as #271; there is no other start condition and no assumption in
force. Nothing in scope, criteria, contracts or dependencies has to change.

Assumptions, read in the code at 70857e0 (paths under `packages/bank-mcp/src`):
- One additive schema step is enough: `ALTER TABLE ... ADD COLUMN` with a default gives every stored row its origin, and no table is rebuilt — `ledger/schema.ts`, steps 5, 9 and 13 do the same.
- A transaction needs no message: `ledger_messages` points to the transaction, not the other way round, and every read of a list starts at `ledger_transactions` — `ledger/schema.ts` step 2, `listTransactions` and `figures` in `ledger/ledger-store.ts`. Rereads, corrections, possible duplicates, the balance check and the template check start at `ledger_messages`, so they never touch an added row.
- One join decides the account of a row everywhere (list, figures, `unvalued`, filters, first day, tagging by filter) — `ACCOUNT_JOIN` in `ledger/filter-sql.ts` and its uses in `ledger/ledger-store.ts`. So a direct reference has one place to win over the identifier.
- What needs review, counts in totals and is left out is decided by constants of one file — `ledger/filter-sql.ts`. So there is one place to leave hidden rows out.
- Late valuation reads every unvalued row of the sources of a query, standalone ones included — `valueLate` and `ratesToAsk` in `ledger/ledger-store.ts`, `refresh` in `ledger/refresh.ts`; test "values a transaction of a standalone source late" in `tools/standalone-accounts.test.ts`.
- Rates are asked for outside a database transaction, and a stopping server waits only for work that `LedgerRefresher` tracks — `askRates` in `ledger/rates.ts`, `track` and `close` in `ledger/refresh.ts`.
- Answers, tags and comments take ids without looking at `review_from` or the origin — `planAnswer`, `planTags`, `planComments` in `ledger/ledger-store.ts`.
- `parseAmount` rounds and ignores what follows a number, so it is no check of an exact amount — `ledger/money.ts`.
- `VACUUM INTO` of the bundled SQLite writes a consistent copy synchronously, which the constructor of the store needs; the `backup()` of better-sqlite3 is asynchronous. Checked by the experiment below.

Experiment on 2026-12-27 (scratch directory, removed), with the better-sqlite3 of the repository: `VACUUM INTO ?` wrote a copy with the
same rows that passes `integrity_check`, and threw for a folder that does not exist. Foreign keys are on in a connection, and
`ALTER TABLE ... ADD COLUMN` accepted both a nullable reference and a text with a default and a CHECK.

Constraints:
- Owner isolation and the error envelope with its six codes stay — the task; `openspec/specs/expense-ledger/spec.md`, Bank tool envelope, Owner-scoped ledger.
- No PDF, full card number or credential in server data or logs; no merchant diagnostics; existing comments and user choices are kept — the task, Conditions.
- Only completed operations are offered: no saved entry id, no `revert`, no `set_settlement`, no `correct`, and no hiding of LINE transactions — the task, Guard and Out of scope.
- Every new write is behind the guard of m1/1 and is tested there, with reads that go on — the task, Guard.
- A copy of the ledger is made before the additive migration — the task, Guard; the RFC, Migration and rollback.
- Manual add and adjustment writes require retry keys; adjustments check the revision — the task, contract "added transaction".
- No new dependency, no live data, no change to messenger-only tools — the task.
- Existing tests are not changed or deleted to make them pass. Counts, step numbers and lists of names that the task itself extends are updated — the task, If it does not fit and criterion 5.
- Every argument rule is checked in the handler and answered with `invalid_argument` — the same spec, Validation inside the envelope.
- Schema steps are ordered and additive, and none is edited — the same spec, Ledger schema steps.
- Every table whose name starts with `ledger_` has an `owner` column — `contracts.test.ts`.
- `packages/bank-mcp/src/ledger/` never imports `@raidenyn/line-client` — the same spec, Ledger import boundary.
- Cognitive complexity is at most 15 and a limit in `biome.json` only goes down — `AGENTS.md`, Code style.
- `docs/ARCHITECTURE.md` changes in the same pull request — `.agents/hooked-rules/repo-docs-in-same-pr.md`.
- Every task ends with `Verify: <exact command>` — `openspec/config.yaml`.
- Every call and name in a skill exists on the server, and each bank tool is called in a skill — `packages/server/src/skills.test.ts`.

## Approach and alternatives

**Chosen: an added payment is a row of `ledger_transactions` with an origin and a direct reference to its account or card.** The RFC
says that only ledger transactions feed the reports, so classification, filters, figures and paging work as they are.

- A table of its own for added payments, joined into each query: every list, figure and filter would need a second branch, and a row could be counted twice or not at all.
- A made-up message per payment: the task forbids fabricated messages, and rereads would work on it.

**Chosen: hiding is a flag on the row, with a log of adjustments beside it.** Deleting would lose the history, and a category "hidden"
would replace the owner's category.

## Key Decisions

No owner answer was needed. Settled by the task or the RFC: the three origins and the migration as `line`; the direct reference that
wins over the identifier; retry keys on both writes; the revision check of an adjustment; hide and restore for additions only; value at
the write and later; hidden rows outside default lists, review and totals; actor, reason, evidence and before/after in the history.

Calls on what was left open, by the policy rows "An open design choice" and "A contract needs an additive extension":

- **Arguments of `add_transactions`:** `transactions`, 1 to 100 entries with `account_id`, optional `card_id`, `date`, optional `time`, `description`, `direction`, `amount` and `currency`, and `idempotency_key`. The whole call is stored or nothing. Two equal entries are two payments.
- **Amount:** a text such as `"350.00"`, above zero, with no more digits after the point than the currency has. A JSON number is refused, because it may have lost digits already. Nothing is rounded.
- **Date and time:** `date` from 2000-01-01 to tomorrow in the timezone of the account's source, which catches a mistyped year and leaves room for an owner who travels. `time` is `HH:MM` or `HH:MM:SS` in that timezone; without it the row has a day only.
- **Description:** becomes the `merchant_code` of the row, with the white space rule of a captured merchant, so the owner's merchants match it. 1 to 200 characters.
- **Account:** `account_identifier` of an added row is `null`; `account` and `card` come from the direct reference. A card has to be one of the account. When a card moves to another account of its source, its added rows move with it, as its LINE rows do.
- **Review:** an added row needs review by the rule of every open row. One dated before `review_from` is not on the review list; the answer of the call has its id and state, and it is classified by that id.
- **Answers:** `add_transactions` returns the rows as `list_transactions` does, with `unvalued`, in the order of the call. `adjust_transactions` returns id, revision and hidden flag of each, because a row can hold a comment, which the record of a retry key must not keep.
- **Arguments of `adjust_transactions`:** `adjustments`, 1 to 100 entries with `transaction_id`, `expected_revision`, `operation` (`hide` or `restore`), `reason` and `evidence`, all required, and `idempotency_key`. The RFC lists reason and evidence without calling them optional, and a rule can be loosened later but not tightened.
- **Refused adjustments:** a stale revision, a LINE transaction, hiding what is hidden and restoring what is not are `conflict`, and nothing of the call is stored. A LINE transaction is a state of the ledger, not a malformed argument, and M3 will allow it.
- **Revision of a transaction:** starts at 1 and rises with each change of the facts, the reversal mark, the base amount or the hidden flag. Category, tags, comments and marks do not raise it: they have the classification revision, and the RFC says that category edits do not reopen a statement.
- **Actor:** `owner`, the only one there is now. The column is a text without a CHECK, as `kind` of the change log is, so that later tasks can add others.
- **Filter:** `hidden: true` finds only hidden rows, marked duplicates among them included; `false` only the others; without it hidden rows are left out unless `transaction_ids` names them. In figures that include them they are left out under the reason `hidden`, before every other reason.
- **History:** `include_adjustment_history: true` adds `adjustment_history` to each row of the list. `changes` stays the log of facts. `changed_since` matches adjustments too, because they move a total.
- **Hidden rows and duplicate marks:** a transaction that others are marked as duplicates of cannot be hidden, and none can be marked as a duplicate of a hidden one: `conflict`. Otherwise a payment would count nowhere without anybody having said so.
- **Rates:** the call asks for the missing rates before it writes, with the limits of a refresh, and only after the stored answer, the guard and the accounts were checked. Without a rate the row is stored unvalued.
- **Card numbers:** a description, a reason or evidence with a full card number is refused, without repeating it, on LINE accounts too: these are texts of the new writes, and the condition covers server data.
- **Guard:** `BANK_RECONCILIATION_WRITES=off` refuses both tools, also for LINE accounts; a stored answer is still returned. Its message names added transactions; that of the standalone writes stays.
- **Copy before the schema step:** opening a ledger that has recorded steps and pending ones first writes a copy beside it, `bank.db.before-step-<n>`, `<n>` being the first pending step. It is written under a temporary name, gets the file mode of the original and is then renamed, so a partial file never passes for a copy. An existing copy is never overwritten: the next one is `bank.db.before-step-<n>.2`, then `.3`. When the copy cannot be written, the server does not start and nothing has changed. When a step fails after it, the ledger is unchanged, and the copy just made is removed, so that a server that restarts again and again does not fill the disk. A new ledger gets no copy. The rule holds for later steps too. The server deletes no copy of a successful upgrade; `README.md` says what it is and how to go back.
- **Skill:** a new skill `record-payment` has the calls of both tools: look for the payment first, ask what is missing, add, classify by id, undo. `daily-report` leads to it where it says today that a payment cannot be added.

## Work decisions

Design: detailed — origin, reference, revision, visibility and the copy are contracts that four later tasks build on.
Planning: detailed — the decision policy has no opt-in row for tasks-only planning.
Execution: direct — the tasks edit the same store, test file and inventories one after the other, so no write scopes are disjoint.

## Review mode

Mode: per-artifact
Source: criteria
- Downstream cost: holds — the RFC settles the approach, and each open choice above is local to one function or argument.
- Reversible: fails — the change has a schema step on stored data.
- No staged review required: holds — no policy row marks the planned work Ask or Stop, and no owner instruction asks for a staged review.

## Decided without you

- Review mode: `per-artifact`, because of the schema step.
- Reviewer: claude-opus-5-6 for planning reviews (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Reviewer: claude-opus-5-6 for apply reviews, head review (owner instruction: "Use claudeAgent/claude-opus-5-6#medium for review.")
- Review cap: 5 for all reviews (the conductor's instruction names 5, which is also the default).
- The server itself copies `bank.db` before a schema step, and does not start when it cannot.
- `reason` and `evidence` are both required.
- A transaction that others are duplicates of cannot be hidden, and none can be marked as a duplicate of a hidden one.
- Hidden rows get a left-out reason of their own, `hidden`.
- The skill for both tools is a new one, `record-payment`.
- `legacy-categories.test.ts` also calls the two new tools, because it asserts that every bank tool is called; the plan did not name it.
- An unused helper was removed from `added-transactions.test.ts` after a lint failure; a reviewer that edits nothing accepted the change to the gate.
- Apply, whole-branch review: one low finding fixed (a sentence of `ledger_status.md`); deferred: a time that a midnight clock change skips (America/Santiago, America/Havana) lands on the previous day, and no test makes `VACUUM INTO` itself fail.
- Head review: four low findings in skill and guide text fixed (tags and the refunded mark when an added row is replaced, a list with `incomplete`, hidden rows in the count of a category in use, the owner's words never searched on the web).

## Open Questions

None.

## Questions to the owner

None were needed.
