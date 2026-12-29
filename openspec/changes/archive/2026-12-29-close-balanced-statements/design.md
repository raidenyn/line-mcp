## Context

`StatementComparison` reads a bill with everything around it (`gather`), pairs entries and rows (`matchStatement`), and answers head, items and a token. Nothing says whether the bill is done: `ledger_statements.state` is `draft` or `open`, and the code asks only `state === 'draft'`.

Every decision of the owner or the agent runs in `LedgerStore.write()`: replay, work, record, in one transaction. What messages change runs in `publishRefresh()`, also one transaction. No other code changes a transaction, a link, an account, a merchant or a statement.

Constraints: `brainstorm.md`, Outcome, and the Design constraints of `proposal.md`.

## Goals / Non-Goals

**Goals:**
- One judgement of a bill that the comparison shows, `close` obeys and the reopening uses.
- A closed bill that is never wrong in the next read, whatever changed it.
- A way out for a payment that is on another bill, which does not get lost on the way.

**Non-Goals:**
- A tolerance, an explained difference, a confirmation that passes a condition; closing without a call; an action that opens a bill.
- Deferring an entry, or to a named bill or another account; any change of a total or a report.

## Decisions

### 1. Storage: schema step 26

```sql
ALTER TABLE ledger_statements ADD COLUMN closed_at INTEGER NULL;
ALTER TABLE ledger_statements ADD COLUMN closed_as TEXT NULL CHECK ((closed_as IS NULL) = (closed_at IS NULL));
ALTER TABLE ledger_statements ADD COLUMN reopened_at INTEGER NULL;
ALTER TABLE ledger_statements ADD COLUMN reopened_for TEXT NULL CHECK ((reopened_for IS NULL) = (reopened_at IS NULL));
CREATE INDEX ledger_statements_closed ON ledger_statements (owner) WHERE closed_at IS NOT NULL;
CREATE TABLE ledger_statement_deferrals (
  statement      TEXT NOT NULL REFERENCES ledger_statements(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
  owner          TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('next_bill', 'elsewhere')),
  reason         TEXT NOT NULL,
  deferred_at    INTEGER NOT NULL,
  amount         INTEGER NOT NULL,
  currency       TEXT NOT NULL,
  direction      TEXT NOT NULL,
  date           TEXT NOT NULL,
  account        TEXT NULL,
  card           TEXT NULL,
  PRIMARY KEY (statement, transaction_id)
) WITHOUT ROWID;
CREATE INDEX ledger_statement_deferrals_transaction ON ledger_statement_deferrals (transaction_id);
```

- `state` gets the value `reconciled`; it has no `CHECK`.
- `closed_at` is there from the closing until the reopening. `closed_as` is the JSON of section 6. `reopened_for` is the JSON list of reasons.
- The last six columns of a deferral are the facts of the payment when it was deferred (section 7). `ON DELETE CASCADE` ends the deferrals of a deleted statement, also in an older build.

### 2. Modules

| Module in `ledger/` | Holds |
| --- | --- |
| `statement-closure.ts` (new) | pure: the codes in their order, `judge`, `basisOf`, `changedSince` |
| `statement-deferrals.ts` (new) | `StatementDeferrals`, the only writer of `ledger_statement_deferrals`: `defer`, `undefer`, `endChanged`; the functions `deferralsOf` (rows of a list), `ownDeferrals` and `deferredTo` (of a statement), the pure `nextCovered` |
| `statement-closing.ts` (new) | `StatementClosing`: `close`, `reviewClosed` |
| `statement-match.ts` | wider `leftRows` |
| `statement-comparison.ts` | reads the additional rows, marks the reasons, judges, `standing` |

`StatementStore` builds `deferrals` and `closing` beside the others. `statement-closure.ts` imports types and the hashing of `request-hash.ts`, so it is tested without a database.

### 3. The rows of a comparison

`MatchInput` gets two optional fields: `window` (the searched days) and `kept` (row ids). A row that no entry names is left over when one of these holds:

1. its day is in the period and some section could hold it, as today;
2. it is a late alert of a linked row and some section could hold it, as today;
3. it has no account (`account === null`) and its day is in `window`;
4. it is in `kept`, whatever its day and card.

`kept` is made in `gather` of two sets, before the rows are loaded, and `ROWS` gets `OR t.id IN (SELECT value FROM json_each(@kept))`:

- rows deferred to this bill (section 8);
- payments with a match `added = 1` to an entry of any version of this statement that are not hidden, not marked and have no active link.

A step beside `markInvestigated`, also pure, adds the reasons after those of today and before `under_investigation`: first `deferred_here` for each row deferred to this bill, and for each entry without a link that names one; then `deferred` for each row left over that this statement deferred. `result` and `counts` do not change: a deferred row stays `ledger_only`.

### 4. The judgement

```ts
export type ClosureCode = 'draft' | 'overlap' | 'staged_version' | 'refresh_failed' | 'not_caught_up' | 'unread_messages'
  | 'failed_read' | 'deferred_read' | 'entry_open' | 'hidden_link' | 'duplicate_link' | 'not_at_billed_amount'
  | 'possible_double' | 'transaction_open' | 'evidence_changed' | 'correction_pending' | 'under_investigation'
  | 'extracted_difference' | 'linked_difference';
export interface Named { entry_id: string | null; transaction_id: string | null }
/** `items` is `null` for a code that is not about an entry or a transaction. */
export interface Finding { code: ClosureCode; items: Named[] | null }
export function judge(facts: ClosureFacts): Finding[];
```

`ClosureFacts` holds what `gather` read: the codes of statement and source, the posted entries each with its linked row, the rows left over with their reasons, the open investigations, the arithmetic. `judge` gives the findings in the order of the type.

| Code | Holds when |
| --- | --- |
| `draft`, `overlap` | they are in `current.blocked` |
| `staged_version` | the record has a staged version |
| `refresh_failed`, `not_caught_up` | as in `sourceBlockers` |
| `unread_messages` | `unread_since` is before the end of the last searched day |
| `failed_read`, `deferred_read` | a message of that kind was sent in the searched days, or belongs to a linked row or a row left over |
| `entry_open` | a posted entry has no active link |
| `hidden_link`, `duplicate_link` | its linked row is hidden, or marked |
| `not_at_billed_amount` | the base amount of its linked row is `null` or not the billed amount |
| `possible_double` | the linked row and a row of its `late` are an added payment and an alert, and the alert is not `checked` |
| `transaction_open` | a row left over is not linked to another statement, not hidden, not marked and not deferred by this statement |
| `evidence_changed`, `correction_pending` | a linked row, or a row left over without a link, has it |
| `under_investigation` | the same rows, and every open investigation of an entry of the version in force; each investigation once |
| `extracted_difference`, `linked_difference` | in a section or the whole, `expected_closing_balance` is `null` or not `closing_balance` in `arithmetic.extracted` or `arithmetic.linked` |

- An informational entry gives no finding, and neither does a message that no template reads.
- A row left over that is linked to another statement is skipped as a whole.
- Whether an alert is `checked` is one query over the ids of `late` of the linked rows and the linked rows themselves; `RowFacts` does not learn of it.
- A linked row that is hidden or marked still counts in `arithmetic.linked`, as today.
- The balances are compared as the texts that `checkOf` makes, which are exact in the minor units of the billing currency.

**In a comparison.** `head.closure` is `{ closable, unresolved }` with `unresolved: [{ code, count }]`; `count` is the length of `items`, or `null`. Each item gets `resolved`: false when a finding names its entry, or for a row left over its transaction. `Comparison` keeps the findings and what section 6 stores beside the head, for `close`. `head.statement` also shows `closed_at` and `reopened`. All of it is in the token by itself, except the findings, whose ids are in the items.

`closure` changes no `automatic_action`.

### 5. `close`

Arguments: `statement_id`, `comparison_token`, `expected_revision`, `idempotency_key`. The tool works in the order of `link`: arguments, stored answer, guard (`Closing statements`), fetch, write. In the write, the first that holds:

1. `setup_required`, `not_found`
2. `conflict` with `current_revision`: another revision of the statement
3. `stale_comparison`
4. `already_closed` with `closed_at`
5. `not_closable` with `unresolved: [{ code, count, items }]`: `items` is `null` or at most the first 100 of the finding; `overlap` has `statement_ids` also

Then `state = 'reconciled'`, `closed_at`, `closed_as`, `reopened_at` and `reopened_for` to `NULL`, revision + 1. The answer is `{ statement_id, state, closed_at, revision }`. It writes no history of a transaction and changes none.

A failed fetch is no error of the fetch step: it leaves `last_error`, so the token of the comparison no longer fits, or the judgement says `refresh_failed`.

### 6. What a bill was closed as

`closed_as` is `{ version, coverage, linked, deferred }`:

- `version`: the id of the version in force;
- `coverage`: account, cards, date and period, as an overlap review keeps them;
- `linked`: SHA-256 over the canonical JSON of `[entry, row, amount, currency, direction, date, occurred_at, base_amount, account, card]` of each linked row as it is shown, sorted by entry;
- `deferred`: the sorted ids of the payments that this statement deferred.

It holds no text of a message or a bill. `changedSince(basis, now)` gives, in this order, `version_changed`, `coverage_changed`, `linked_row_changed` when the hash differs while the version is the same, and `deferral_ended` when an id of `deferred` is not deferred any more.

### 7. `defer` and `undefer`

`defer` takes `statement_id`, `comparison_token`, `to`, `transactions`, `reason`, `idempotency_key`; `undefer` the same without `to`. `transactions` is a list of 1 to 100 objects with `transaction_id` and `expected_revision`, no id twice. Neither fetches. Guard name: `Deferring payments`.

Order in the write: `not_found` for the statement; `stale_comparison`; for `defer` `blocked` with `blocked_by`; `not_found` for a transaction, with its field; then the refusals of all transactions together, as `conflict` with `details.refused: [{ field, transaction_id, reason, … }]`. The first that holds for one:

| `defer` | Holds when | More |
| --- | --- | --- |
| `stale` | another revision | `current_revision` |
| `under_investigation` | the row has an open one | `investigation_id` |
| `already_deferred` | this statement deferred it | `to` |
| `not_ledger_only` | the comparison does not give it as a row left over with the result `ledger_only` | `result`, `reasons`, or neither when it is not listed |
| `unassigned` | `to: "next_bill"` and the row shows no account | |
| `belongs_here` | `to: "elsewhere"`, the row is of a card or account of a section (`own`), and its day is in the period | |

`undefer` has `stale` and `not_deferred`.

Each deferred or undeferred transaction gets an entry of its history (`defer`, `undefer`; actor `owner`; the reason; `Statement <id>`; `deferred` false → true or back, `statement_id`, `to`), which raises its revision. Answers: `{ statement_id, deferred: [{ transaction_id, revision, to, deferred_at }] }` and `{ statement_id, undeferred: [{ transaction_id, revision }] }`.

**The facts of a deferral** are what the payment shows without a link, without what a deleted statement left and without a settlement:

- amount and currency: the corrected ones, else its own;
- day: the corrected one, else its own; `purchase_date` is only ever laid by a link;
- direction;
- account and card: for a row that no message made, its record (`direct_account`); for a bank message, the record of the last `assign` or `revert` in its history when that is an `assign`, else the record that its identifier names. `direct_account` alone cannot tell, since a link lays one too.

One SQL text, `BARE_FACTS`, gives them, both for a new deferral and for the check.

**The end.** `endChanged(owner)` deletes each deferral whose stored facts differ from those of now, or whose payment has an active link to an entry of the deferring statement. It runs before the closed bills are judged (section 9). Such an end is no entry of the history and raises no revision: nobody decided anything about the payment.

**In a row.** `LedgerTransaction.deferrals: Array<{ statement_id, to, reason, deferred_at }>`, in the order of deferring, `[]` without one; `toRow` shows it after `investigation`. There is no filter for it, and `acknowledge` does not read it.

### 8. The next covered bill

`nextCovered(bills, deferral, row)` is pure. `bills` are the saved statements of the account with their cards, days and order of saving. It takes those with a known period, drafts included, whose last day is after that of the deferring one and of which a section could hold the row (`relationOf` with the account and card that the row shows now, which can come from a deleted statement; the stored facts only tell when a deferral ends), and gives the one with the earliest last day, then the earliest first day, then the first saved. Only `next_bill` has one.

The rows deferred to a statement are those of the deferrals of the other statements of the account whose next covered bill it is. A deferral stays when the row is linked, hidden or deferred again there.

### 9. Opening again

`reviewClosed(owner)`:

1. `deferrals.endChanged(owner)`.
2. For each statement with `closed_at IS NOT NULL`: `comparison.standing(owner, id)` reads and judges it without items and token. The reasons are `changedSince(closed_as)`, then the codes of the findings without `staged_version`, `refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read` and `deferred_read`.
3. With a reason: `state = 'open'`, `closed_at` and `closed_as` to `NULL`, `reopened_at` now, `reopened_for` the reasons, and revision + 1 unless the state was not `reconciled` any more.

The exception in step 3 is a version put in force: `putInForce` sets `open` and answers its revision already, here and in an older build.

It is called inside the transaction that changed something:

| Place | When |
| --- | --- |
| `LedgerStore.write()` | after the work and before the answer is recorded, when `total_changes()` rose during the work |
| `publishRefresh()` | at its end, when `total_changes()` rose while late values were laid or while an outcome was written whose `result` is not `failed` |
| opening the ledger | once for every owner with a closed statement or a deferral, for what an older build changed |

- The bookkeeping of the sources and the stored rates are left out of the count, since every refresh writes them. So is a message that fails to be read: every refresh tries it again and writes the failure, which concerns only `failed_read`.
- It asks no guard, so it works with `BANK_RECONCILIATION_WRITES=off`.
- It reads the closed statements by the partial index, so an owner without one pays one query, and step 1 one more.
- A judgement of the reopening does not depend on the clock: the only code that does is `not_caught_up`.
- It is left out in a ledger that has not reached step 26, which only tests open.

Why not find the cause at each writer, see `brainstorm.md`, Approach and alternatives.

### 10. Reads and the other actions

- `StatementRecord` always has `closed_at` (a time only while `reconciled`) and `reopened` (`null`, or `{ reasons, at }` until the statement is closed again).
- Preview, save, stage, activate, discard, compare, link, delete and overlaps already treat every state but `draft` alike. The message of `statement_open` says "open or closed". The wording of `state` in descriptions names the three values.
- Overlaps show the state of the other statement, `reconciled` included.

### 11. Tools and texts

- `reconcile_transactions` gets the seventeen actions and the arguments `to` and `transactions`; `expected_revision`, `comparison_token`, `reason`, `idempotency_key` and `statement_id` name the new actions.
- `reason` goes through `parseProof`. No refusal repeats a sent text, and nothing is logged.
- Guides: `reconcile_transactions` (closure with a table of each code and the way out, close, defer, undefer, reopening, new reasons), `list_transactions` (`deferrals`, the history), `add_transactions` (a payment that lost its link keeps the bill open), `adjust_transactions` (which operations open a bill or end a deferral). Both overviews, `README.md`, `docs/ARCHITECTURE.md`.
- `save-statement`: a section "Close the bill" in place of the paragraph that leaves closing for later, a section for payments of the next bill with the question before each deferral and `undefer`, the table of open items with the way out, and the words for a bill that was opened again, at `list`, `get` and `compare`.

## Risks / Trade-offs

- [Each write judges every closed bill, about 14 ms for 100 entries, so 24 closed bills add a third of a second to a write] → accepted: a write is a decision of the owner and rare, and the RFC puts a right state before speed. A refresh with nothing new, also one that tries a failing message again, and a write that changes nothing judge nothing; a test counts the judgements. The pull request reports both times.
- [An error in the judgement would make a write fail] → it runs the code of `compare`, and a failed write stores nothing and is reported, which is better than a wrong `reconciled`.
- [A new writer outside `write()` and `publishRefresh()` would be missed until the next one] → `docs/ARCHITECTURE.md` says that everything a bill rests on is written in one of the two.
- [The facts of a deferral read the history for an assignment] → `assign` and `revert` write it in the same transaction, and its rows are never changed. A test links, unlinks, assigns and deletes over a deferred row.
- [A payment deferred to a bill that is never saved stays open nowhere] → the deferral says so in the row, and the skill names the payments that wait for the next bill.
- [An older build closes nothing but shows `reconciled` after a change of its own] → the runbook says so; this version ends the deferrals that no longer hold and judges the closed bills at the start.

## Migration Plan

Step 26 runs at the first start after `bank.db.before-step-26` was written. It adds four columns, one table and two indexes, and changes no row, link, override or total. Rollback: set `BANK_RECONCILIATION_WRITES=off` and start the older build on the same file, or put the copy back. The older build shows `state: "reconciled"` as it is stored and ignores the rest; its changes open the bills when this version starts again.

## Open Questions

None.
