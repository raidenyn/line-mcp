## ADDED Requirements

### Requirement: Closing a statement
`reconcile_transactions` SHALL have the action `close` with `statement_id`, `comparison_token`, `expected_revision` of the statement and `idempotency_key`, all required, and no other argument. It SHALL fetch first as `link` does, judge every condition inside the write, and then set the state `reconciled` with `closed_at` and a revision higher by one. The answer SHALL have `statement_id`, `state`, `closed_at` and `revision`. No transaction, link or total SHALL change.

#### Scenario: Complete bill
- **WHEN** a bill of two card sections has every entry linked at its billed amount, its other alerts are hidden, marked, deferred or linked to another bill, and `close` is sent
- **THEN** the state is `reconciled` with `closed_at`, `list` and `get` show it also after a restart, and every total, row and revision of a transaction is as before

#### Scenario: Only informational entries left
- **WHEN** every posted entry is linked and an informational entry names nothing
- **THEN** the bill can be closed

### Requirement: Closure in a comparison
A comparison SHALL answer `closure` with `closable`, true when no condition fails, and `unresolved`, a list of `code` and `count` in a fixed order. `count` SHALL be the number of entries or transactions, and `null` for a code of the statement, the evidence or the balances. Each item SHALL have `resolved`, false when a code is about it. `closure` SHALL allow and block no other action.

#### Scenario: Two things open
- **WHEN** a bill has one entry without a link and two alerts without an entry, and the rest is resolved
- **THEN** `closable` is false, `unresolved` has `entry_open` with 1, `transaction_open` with 2 and `linked_difference` with `null`, and only these three items have `resolved: false`

#### Scenario: Nothing open
- **WHEN** every condition holds
- **THEN** `closable` is true, `unresolved` is empty, and every item has `resolved: true`

#### Scenario: Before the fetch works again
- **WHEN** a bill is otherwise resolved and the fetch of its chat fails
- **THEN** `unresolved` has `refresh_failed` with `null`, and every item has `resolved: true`

### Requirement: Statement and evidence of a closure
A statement SHALL not be closable while it is a draft (`draft`), has an unconfirmed overlap (`overlap`) or a staged version (`staged_version`), while `refresh_failed` or `not_caught_up` hold for its source, while messages from before the end of the searched days are unread (`unread_messages`), and while one of these days, or of a linked or remaining transaction, failed to be read (`failed_read`) or is to be read again (`deferred_read`). One that no template reads SHALL prevent nothing.

#### Scenario: Each alone
- **WHEN** a bill whose entries and payments are all resolved has an unconfirmed overlap, a staged version, a failed fetch, a chat that is not caught up, unread messages, a failed message or a message to be read again
- **THEN** `unresolved` has exactly this code

#### Scenario: Unparsed message
- **WHEN** the chat has a message of the period that no template reads
- **THEN** the bill is closable

### Requirement: Entries of a closure
A posted entry without an active link SHALL be `entry_open`. A linked transaction SHALL be `hidden_link` when it is hidden, `duplicate_link` when it is marked, `not_at_billed_amount` when its base amount is missing or not the billed amount, and `possible_double` while it and another one are a late alert and its added purchase and the alert is not `checked`. An informational entry SHALL need nothing.

#### Scenario: Linked payment without a value
- **WHEN** a linked payment of USD 10 has no rate and no settlement
- **THEN** the bill has `not_at_billed_amount`

#### Scenario: Hidden payment
- **WHEN** a linked payment is hidden
- **THEN** the bill has `hidden_link` and no other code

#### Scenario: Late alert
- **WHEN** a late alert of an added, linked payment is deferred and not checked
- **THEN** the bill has only `possible_double`, and none once the owner has checked the alert

### Requirement: Remaining transactions of a closure
Every transaction without an entry that a comparison lists SHALL be `transaction_open`, unless it is linked to another statement, hidden, marked as a duplicate or deferred by this statement. A refund pair SHALL resolve nothing. A transaction with a known card or account that no section could hold SHALL not be asked for, unless it was added from this statement.

#### Scenario: Unassigned alert before the period
- **WHEN** an unassigned alert of a searched day before the period is on no entry
- **THEN** the bill is not closable until it is linked, assigned, deferred `elsewhere`, hidden or marked

#### Scenario: Known only by its account
- **WHEN** an alert of the period names the account and no card, and the bill has a section of a card
- **THEN** the bill has `transaction_open` until the alert is resolved

#### Scenario: Card of another bill
- **WHEN** the account has a payment of the period with a card that the bill does not have
- **THEN** it prevents nothing

#### Scenario: Pair of refund
- **WHEN** a purchase and its refund, both without an entry, are paired
- **THEN** both are `transaction_open`

### Requirement: Transactions asked for on other days
Besides those of "Transactions without an entry" a comparison SHALL list, when no entry names it, each unassigned transaction of all searched days, and on any day each one that is deferred to the statement and each one that was added from an entry of any version of it, is neither hidden nor marked and has no active link.

#### Scenario: Unassigned alert outside the period
- **WHEN** an unassigned alert that no entry names is dated two days before the period, inside the days that are searched
- **THEN** it is `ledger_only` with the reason `unassigned`, and one of a card of the bill on that day is in no result

#### Scenario: Payment that lost its link
- **WHEN** a payment added from the bill was unlinked and a late alert took its entry, or a replacement took its entry away and no other one names it, and its day is outside the period
- **THEN** it is `ledger_only` until it is linked, hidden or marked

#### Scenario: Entry still open
- **WHEN** a payment added from the bill was unlinked and nothing took its entry
- **THEN** the entry names it with `pairing_rejected`, and the bill has `entry_open`

### Requirement: Reasons of a deferred transaction
A transaction without an entry SHALL have the reason `deferred_here` when another statement deferred it to this one and `deferred` when this one deferred it, after its other reasons and before `under_investigation`, whatever its result. An entry without a link that names a transaction deferred to this statement SHALL have `deferred_here` too.

#### Scenario: Deferred twice
- **WHEN** a payment of 24 December was deferred to this bill and this bill defers it again
- **THEN** it is `ledger_only` with the reasons `deferred_here` and `deferred`, in this order

#### Scenario: Candidate
- **WHEN** a payment deferred to this bill fits one of its entries
- **THEN** the entry is `matched` with the reason `deferred_here`, and can be linked as every other pair

### Requirement: Open questions of a closure
A linked transaction, and a remaining one that is not linked to another statement, SHALL keep the statement open with `evidence_changed`, `correction_pending` and `under_investigation`, also when it is hidden, marked or deferred. `under_investigation` SHALL also count every open investigation that names an entry of the version in force, whatever the day of its transaction, each once.

#### Scenario: Hidden, marked and deferred alerts
- **WHEN** the message of a hidden and of a marked alert says another amount than at the decision, and that of an assigned and deferred alert names another card
- **THEN** the bill has `evidence_changed` with 3, and is not closable until the owner accepts the evidence or decides anew

#### Scenario: Investigation dated before the period
- **WHEN** an open investigation names an entry of the bill and a payment dated before the period
- **THEN** the bill has `under_investigation` with the count 1

### Requirement: Exact balances of a closure
Opening balance plus debits minus credits SHALL be exactly the closing balance, in billed minor units, in each section and for the whole, for the entries (`extracted_difference`) and for the linked transactions at their shown base amounts (`linked_difference`). No tolerance, explanation or confirmation SHALL pass a difference.

#### Scenario: One satang
- **WHEN** the balances of one section differ by 0.01
- **THEN** the bill is a draft, and has `draft` and `extracted_difference`

#### Scenario: Differences that offset each other
- **WHEN** a linked payment counts 5.00 more than billed in one section and another one 5.00 less in the other section
- **THEN** the bill has `not_at_billed_amount` with 2 and `linked_difference`

### Requirement: Refused closings
A `close` SHALL store nothing and be answered with the first that holds: `writes_disabled`; `not_found`; `conflict` with `current_revision` for another revision of the statement; `stale_comparison`; `already_closed` with `closed_at`; `not_closable` with `unresolved`, where each code also has `items` with `entry_id` and `transaction_id`, at most 100, or `null`, and `overlap` has `statement_ids`.

#### Scenario: Message after the comparison
- **WHEN** an alert of the period arrives after the comparison and `close` fetches it
- **THEN** the answer is `conflict` with `stale_comparison`, and the statement stays `open` with its revision

#### Scenario: Failed fetch
- **WHEN** the fetch of `close` fails after a comparison with `closable: true`
- **THEN** the answer is `conflict` and nothing is stored

#### Scenario: Not closable
- **WHEN** `close` has the current token and revision of a bill with an open entry
- **THEN** the answer is `conflict` with `not_closable` and `entry_open` with the id of the entry, and nothing is stored

#### Scenario: Closed twice
- **WHEN** a closed statement is compared and `close` is sent with a new key
- **THEN** the answer is `conflict` with `already_closed`, and `closed_at` and the revision are unchanged

### Requirement: Closed statement in the reads
A statement in `list` and `get` SHALL have `closed_at`, a time only while its state is `reconciled`, else `null`, and `reopened`, `null` or `reasons` and `at` from the time it was opened again until it is closed again. The `statement` of a comparison SHALL show both, and `overlaps` SHALL show the state `reconciled` of another statement.

#### Scenario: Three states
- **WHEN** one statement was never closed, one is closed and one was opened again, and all are listed after a restart
- **THEN** they are `open` with `null` in both, `reconciled` with `closed_at`, and `open` with `closed_at: null` and the reasons and time of the reopening

### Requirement: Closed statement in the other actions
`preview`, `save`, `stage`, `discard`, `activate`, `compare`, `confirm_overlap`, links and `delete` SHALL treat a closed statement as an open one, wherever this specification says so of an open statement. `stage` and `discard` SHALL leave it closed. Putting a version in force, by the owner or automatically, SHALL open it.

#### Scenario: Staged version
- **WHEN** a changed version is staged for a closed bill, and a refresh with nothing new follows
- **THEN** the bill stays `reconciled` with the same `closed_at`, and its comparison has `staged_version`

#### Scenario: Version in force
- **WHEN** the staged version of a closed bill is activated, by the owner or automatically
- **THEN** the bill is `open` with the revision of the answer, and `reopened.reasons` begins with `version_changed`

#### Scenario: Same and changed content
- **WHEN** a closed bill is previewed and saved with the same content, previewed and saved with another amount, and deleted
- **THEN** the first is `unchanged`, the second `save_as: null` with a `replacement` and `conflict` with `statement_open`, and the deletion works with its two calls

### Requirement: Opening a closed statement again
A write after which a condition of the closure fails SHALL set a closed statement to `open` in the same transaction, with `reopened: { reasons, at }`, `closed_at: null` and a higher revision. Left aside SHALL be `staged_version`, `refresh_failed`, `not_caught_up`, `unread_messages`, `failed_read` and `deferred_read`. It SHALL stay open until it is closed again.

#### Scenario: Messages
- **WHEN** a refresh or a template change brings a new alert of a card and day of a closed bill, another amount of a linked, hidden, marked or deferred alert, a proposed correction, or a late alert of a linked payment
- **THEN** the bill is `open` in the next read, with the codes that hold as reasons and the time

#### Scenario: Steps of the owner
- **WHEN** on a closed bill a payment is unlinked, a linked one is hidden, marked, settled anew or put under investigation, a hidden one is restored, a mark is taken off, a deferral is taken back, a payment is added by hand in the period, or an unassigned one of the period that was deferred `elsewhere` is assigned to a card of the bill
- **THEN** each opens the bill in its own write

#### Scenario: Records and other bills
- **WHEN** a card is added or its identifier changed so that payments come into scope, a linked card is moved to another account, an overlapping statement is saved, or another statement that held a payment of the period is deleted
- **THEN** the closed bill is `open`

#### Scenario: Cause goes away
- **WHEN** the cause is undone, such as an alert that is hidden again
- **THEN** the bill stays `open` with its first reasons, and after a new comparison `close` works and `reopened` is `null`

### Requirement: Closed statement that says something else
A closed statement SHALL be opened in the same way when the version in force (`version_changed`), the coverage (`coverage_changed`), or without another version which transactions are linked or what they show (`linked_row_changed`), is another one than at the closing, and when a deferral of the statement ended (`deferral_ended`). These reasons SHALL come first, in this order, before the codes of the conditions.

#### Scenario: Conditions still hold
- **WHEN** a linked purchase of a closed bill adopts the original of its entry and still shows the billed amount
- **THEN** the bill is `open` with `linked_row_changed` as its only reason

### Requirement: What leaves a closed statement closed
A category, tags, a comment, a merchant that makes no late alert, a refund pair, a failed or late fetch, a message that no template reads, a staged version, and a change of a transaction that the statement does not ask for SHALL leave a closed statement closed, with its `closed_at`. The revision of the statement SHALL stay too, but that `stage` and `discard` raise it as for an open one.

#### Scenario: Harmless writes
- **WHEN** each of these happens to a closed bill
- **THEN** it is `reconciled` with the same `closed_at`, and with the same revision but for the staged version, where it is that of the answer of `stage`

#### Scenario: Two closed bills
- **WHEN** a payment that the first bill deferred is linked on the second, both are closed, and it is unlinked there
- **THEN** only the second is opened, and the bills of another owner of the same chat are unchanged

### Requirement: Work of a refresh on closed statements
A refresh that stores no message and changes no transaction SHALL judge no statement, also when it tries again to read a message that failed before.

#### Scenario: Nothing new
- **WHEN** an owner has twelve closed bills and a refresh brings nothing
- **THEN** no bill is judged

### Requirement: Deferring a payment
`reconcile_transactions` SHALL have the action `defer` with `statement_id`, `comparison_token`, `to`, `transactions` (1 to 100 of `transaction_id` and `expected_revision`), `reason` and `idempotency_key`, all required. The owner says that these `ledger_only` payments are not of this bill: `next_bill`, on a later bill of this account, or `elsewhere`, on another card, account or an earlier bill. It SHALL fetch nothing, store all or none, and keep them listed and counted.

#### Scenario: Payment at the end of the period
- **WHEN** the owner defers an alert of the last day to the next bill
- **THEN** the answer has its new revision, `to` and `deferred_at`, it is `ledger_only` with the reason `deferred` and `resolved: true`, every total is as before, and the bill can be closed

#### Scenario: Elsewhere
- **WHEN** a row known only by its account, or an unassigned one, is deferred with `elsewhere`
- **THEN** it is resolved for this bill, no total changes, and no other bill lists it because of that

### Requirement: Refused deferrals
A `defer` SHALL be `conflict` with `stale_comparison`, or with `blocked` and `blocked_by` for a draft or an unconfirmed overlap. Else `details.refused` SHALL have the field, id and first reason of each payment that does not fit: `stale`, `under_investigation`, `already_deferred`, `not_ledger_only`, `unassigned` for `next_bill`, and `belongs_here` for `elsewhere` of a payment of a card or account of a section with a day in the period. An id that the owner does not have SHALL be `not_found`.

#### Scenario: Payment of this bill
- **WHEN** a payment of a card of the bill with a day in the period is deferred `elsewhere`
- **THEN** it is refused as `belongs_here`, and the same payment can be deferred to the next bill

#### Scenario: Named by an entry
- **WHEN** a linked payment, a candidate of an entry or a hidden alert is deferred
- **THEN** it is refused as `not_ledger_only`, and nothing of the call is stored

#### Scenario: Investigated and unassigned
- **WHEN** a payment under investigation is deferred, and an unassigned one to the next bill
- **THEN** the refusals are `under_investigation` and `unassigned`

### Requirement: Taking a deferral back
The action `undefer` SHALL take the arguments of `defer` without `to`, end the deferrals of this statement for these payments, all or none, and answer their revisions. A payment SHALL be refused as `stale` or `not_deferred`. A draft or an overlap SHALL not prevent it.

#### Scenario: Taken back
- **WHEN** a deferral of a closed bill is taken back
- **THEN** the payment has no deferral of this bill, and the bill is `open` with `deferral_ended` and `transaction_open`

### Requirement: Next covered bill
A payment deferred to the next bill SHALL be on the saved statement of the same account, drafts included, with a known period whose last day is after that of the deferring one and a section that could hold the payment: the one with the earliest last day, then the earliest first day, then the first saved. It SHALL be worked out at each read.

#### Scenario: Saved later
- **WHEN** a payment is deferred while no later bill is saved, and the next bill is saved afterwards
- **THEN** the next bill lists it as `deferred_here`

#### Scenario: Bill between
- **WHEN** a payment is resolved on the bill of February, and the bill of January is saved after it
- **THEN** the payment deferred by the bill of December is `deferred_here` on the bill of January and no longer on that of February

#### Scenario: Other card
- **WHEN** the account has a later bill of another card only
- **THEN** that bill does not list the payment

### Requirement: Payment deferred to a bill
The next covered bill SHALL list the payment whatever its day, and SHALL not be closed before it is linked, hidden, marked or deferred there or linked elsewhere. A closed one SHALL be opened in the write of the deferral. The first deferral SHALL stay when the payment is linked, adopted, settled or deferred again on a later bill.

#### Scenario: Closed next bill
- **WHEN** the next bill is closed and a payment is deferred to it
- **THEN** it is `open` with `transaction_open` in the same write

#### Scenario: Shared day
- **WHEN** two bills share a day, the overlap is confirmed, and the first defers a payment of that day
- **THEN** the second lists it as `deferred_here`

#### Scenario: Linked on the next bill
- **WHEN** the payment is linked on the next bill, which prints another day or whose original is adopted
- **THEN** the first bill stays `reconciled`

#### Scenario: Three bills
- **WHEN** the second bill defers the payment again
- **THEN** the third lists it, the second does not need it any more, and the first two can be closed

### Requirement: End of a deferral
A deferral SHALL end with `undefer`, with a link of the payment on the deferring statement, with that statement, and when the payment shows another amount, currency, day, direction, account or card than when it was deferred, leaving aside an active link, what a deleted statement left and any settlement. The deferring statement, when closed, SHALL be opened in the same write, also when the payment is not of its days or cards any more.

#### Scenario: Other message
- **WHEN** the message of a deferred payment says another amount, another day or another card after a reread
- **THEN** the deferral is gone, and the closed bill that deferred it is `open` with `deferral_ended`

#### Scenario: Corrected or assigned
- **WHEN** the owner corrects the amount of a deferred payment, or assigns one that was deferred `elsewhere` without an account
- **THEN** the deferral is gone

#### Scenario: Later bill deleted
- **WHEN** a payment without an account is deferred `elsewhere`, linked on another bill, and that bill is deleted, so that its day and card stay
- **THEN** the deferral stays

### Requirement: Deferrals in a row
A row SHALL have `deferrals`, a list of `statement_id`, `to`, `reason` and `deferred_at` in the order of deferring, `[]` without one. `defer` and `undefer` SHALL each be an entry of `adjustment_history` by `owner` with the reason, `deferred` before and after, `statement_id` and `to`, and raise the revision. An end by another cause SHALL be no entry.

#### Scenario: Two bills
- **WHEN** a payment was deferred by two bills and one deferral is taken back
- **THEN** the row has the other one, and its history has two `defer` and one `undefer` with their reasons

### Requirement: Invalid closings and deferrals
A `close`, `defer` or `undefer` SHALL be `invalid_argument` with the field, and store nothing, without a required argument, with one that it does not use, with `to` other than `next_bill` and `elsewhere`, with a `transactions` that is empty, longer than 100, names a transaction twice or has an unknown field, and with a `reason` that is empty, longer than 500 characters or holds a full card number.

#### Scenario: Confirmation that passes a condition
- **WHEN** `close` has `owner_confirmed` or a `reason`
- **THEN** the answer is `invalid_argument` with this field

#### Scenario: Entry deferred
- **WHEN** an element of `transactions` has an `entry_id`
- **THEN** the answer is `invalid_argument` with its field

### Requirement: Closings and deferrals are private to their owner
A statement or transaction of another owner SHALL be `not_found`, and nothing of another owner SHALL be judged, opened or shown. No log SHALL hold merchant text or a reason of a deferral.

#### Scenario: Other owner
- **WHEN** owner B sends `close` or `defer` with ids of owner A
- **THEN** the answer is `not_found`, and both ledgers are unchanged

### Requirement: Closures with the guard off
With the guard `off`, `close`, `defer` and `undefer` SHALL be `conflict` with `writes_disabled` and ask no source, while a repeated key gets its stored answer and reads show what was stored. A refresh, or a write that stays allowed, SHALL open a closed statement again as with `on`.

#### Scenario: Alert with the guard off
- **WHEN** a ledger with a closed bill is opened with the guard `off` and a new alert of its period arrives
- **THEN** the bill is `open` with `transaction_open`

### Requirement: Closures and the version before
A ledger with closed statements and deferrals that the previous version opened SHALL have them unchanged when this version opens it again. When the ledger opens, deferrals that no longer hold SHALL be ended, and a closed statement whose conditions a write of the previous version broke SHALL be opened.

#### Scenario: Round trip
- **WHEN** a ledger with a closed bill, one that was opened again and a deferral is opened and read by the previous version and by this one again
- **THEN** state, `closed_at`, reasons and deferrals are as before

#### Scenario: Changed by the previous version
- **WHEN** the previous version unlinks a payment of a closed bill, or corrects a payment that an open bill deferred
- **THEN** in the first read here the closed bill is `open`, and the deferral is gone

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, step 19 extends `ledger_statements` and `ledger_statement_entries` and creates `ledger_statement_overlap_reviews`, step 20 extends `ledger_transactions` and `ledger_statement_matches`, step 21 extends `ledger_transactions`, step 22 extends `ledger_statement_versions` and `ledger_adjustments`, step 23 creates `ledger_message_evidence` and extends `ledger_decided_evidence`, step 24 extends `ledger_transactions`, step 25 creates `ledger_investigations` and `ledger_distinct_payments` and extends `ledger_statement_matches`, step 26 extends `ledger_statements` and creates `ledger_statement_deferrals`, `ledger_schema_steps` records all twenty-six steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 26 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 26 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 26 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 26 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 26 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 26 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 26 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 26 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 26 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 26 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 26 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 26 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 26 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 26 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 26 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 to 26 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only steps 18 to 26 run, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

#### Scenario: Database at step 18
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 18 with an open statement, a link, a rejected pairing and a refund pair
- **THEN** only steps 19 to 26 run, a copy `bank.db.before-step-19` with eighteen steps exists, no statement has a staged version, no entry is informational, no overlap is confirmed, and the values the statement, its entries, the matches, the transactions and the pair had are unchanged

#### Scenario: Database at step 19
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 19 with a converted transaction, a link that laid a day over it, a rejected pairing and a kept link of a replaced statement
- **THEN** only steps 20 to 26 run, a copy `bank.db.before-step-20` with nineteen steps exists, no transaction has a settlement, no reversal is remembered, every total and the values that all rows had are unchanged, and the link can be settled and taken back

#### Scenario: Database at step 20
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 20 with a settled, linked purchase and a link whose settlement was taken back
- **THEN** only steps 21 to 26 run, a copy `bank.db.before-step-21` with twenty steps exists, no transaction has an adopted amount, and every settlement, link, total and value that a row had is unchanged

#### Scenario: Database at step 21
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 21 with a statement of two versions and a staged one, an adopted purchase and its history
- **THEN** only steps 22 to 26 run, a copy `bank.db.before-step-22` with twenty-one steps exists, no version is marked as taken away, no history entry has an `order_basis`, and the values that all rows had are unchanged

#### Scenario: Database at step 22
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 22 with a linked, an assigned and a hidden added transaction, a marked alert and a marked added one
- **THEN** only steps 23 to 26 run, a copy `bank.db.before-step-23` with twenty-two steps exists, only the marked alert has a remembered message, no evidence counts as accepted, no transaction has changed evidence that had none, and the values and totals of all rows are unchanged

#### Scenario: Database at step 23
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 23 with a linked, a settled, an adopted and an assigned transaction, a hidden and a marked alert, an added row, one without a rate and one that kept the day of a deleted statement
- **THEN** only steps 24 to 26 run, a copy `bank.db.before-step-24` with twenty-three steps exists, no transaction has a correction, and the values, links, history and totals of all rows are unchanged

#### Scenario: Database at step 24
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 24 with a linked, an added, a corrected, a hidden and a settled transaction, a rejected pairing of an alert and one of an added payment
- **THEN** only steps 25 and 26 run, a copy `bank.db.before-step-25` with twenty-four steps exists, there is no investigation, only the pairs of added payments count as added, and the values, links, history and totals of all rows are unchanged

#### Scenario: Database at step 25
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 25 with an open statement and a draft, a linked, an added, a corrected and a hidden transaction, and an open and a resolved investigation
- **THEN** only step 26 runs, a copy `bank.db.before-step-26` with twenty-five steps exists, no statement was closed or opened again, there is no deferral, and the values, links, history and totals of all rows are unchanged

### Requirement: Revision of a transaction
The `revision` SHALL start at 1 and rise by one with each change of its facts, its reversal mark, its base amount or its hidden flag, and with each link, unlink, investigation or deferral step, assignment, correction, revert, settlement, refund pairing or undoing of either, accepted evidence, and deletion of its linked statement. The link that comes with an addition SHALL not raise it, a confirmed one SHALL. Answers, tags, comments, duplicate marks by themselves and merchant writes SHALL not.

#### Scenario: What changes it
- **WHEN** a transaction of a bank message is revised by a new read, then valued late, and then answered, tagged and commented
- **THEN** its revision is 2 after the first, 3 after the second, and stays 3

#### Scenario: Link and unlink
- **WHEN** a transaction with the revision 1 is linked and unlinked
- **THEN** its revision is 2 and then 3

### Requirement: Problems that make a draft
A statement with a problem SHALL be a `draft`, one without `open` until it is closed. Problems SHALL be `missing_pages` with the unread `pages` up to `page_count`, `period_unknown` for an incomplete period, `incomplete_date` for an entry that is not informational, without a date or with one sent as `MM-DD`, and `balance_missing` for a section or the whole without an opening or closing balance. `place` SHALL name the part. One complete date of an entry SHALL be enough when the other is absent.

#### Scenario: Missing page
- **WHEN** a statement has `page_count: 3` and `pages` 1 and 3
- **THEN** `problems` has `missing_pages` with page 2 and `save_as` is `draft`

#### Scenario: Balance not available
- **WHEN** a section has no closing balance
- **THEN** `problems` has `balance_missing` with the place of the section, its `difference` in `checks` is `null`, and `save_as` is `draft`

#### Scenario: One date
- **WHEN** an entry has a complete transaction date and no posting date
- **THEN** there is no `incomplete_date`

#### Scenario: Date without a year
- **WHEN** an entry has the posting date `12-31`
- **THEN** `problems` has `incomplete_date` with the place of the entry, and `save_as` is `draft`

#### Scenario: Period not known
- **WHEN** a statement has no `period_from`
- **THEN** `problems` has `period_unknown`, and no period is derived

#### Scenario: Informational line without a date
- **WHEN** an informational entry has no date
- **THEN** there is no `incomplete_date`

### Requirement: Actions for statements
`reconcile_transactions` SHALL offer exactly the actions `preview`, `save`, `compare`, `link`, `unlink`, `list`, `get`, `delete`, `stage`, `activate`, `discard`, `confirm_overlap`, `investigate`, `resolve`, `close`, `defer` and `undefer`. Any other action, such as adding, settling or opening a closed statement, SHALL be `invalid_argument`, and no guide, skill or description SHALL offer one.

#### Scenario: Action of a later release
- **WHEN** `reconcile_transactions` is called with the action `add` or `replace`
- **THEN** the answer is `invalid_argument` and names the seventeen actions

#### Scenario: Closing
- **WHEN** `reconcile_transactions` is called with the action `close`, and with `reopen`
- **THEN** the first is judged as "Closing a statement" says, and the second is `invalid_argument`

### Requirement: After a deletion
A deletion SHALL change no figure, and of transactions only the links, history and revision of linked ones, the ids of the bill in an investigation, and the deferrals of the bill, and SHALL overwrite the deleted rows in `bank.db`. A repeat of an earlier save with its key SHALL NOT store the statement again within the life of the key.

#### Scenario: Bytes of the file
- **WHEN** a statement with a link that was made by the agent, and without an addition, is deleted and the ledger is closed
- **THEN** `bank.db` has none of its descriptions and references in its bytes

#### Scenario: Late repeat of the save
- **WHEN** the save of a deleted statement is repeated with its key and arguments
- **THEN** the stored answer is returned, and the statement stays deleted

#### Scenario: Bill with a deferral
- **WHEN** a statement that deferred a payment to the next bill is deleted
- **THEN** the payment has no deferral of it, its revision and every total are as before, and it is not `deferred_here` on the next bill

### Requirement: Retry keys of statement writes
A `save`, a `stage`, a `discard`, a `confirm_overlap`, a `link`, an `unlink`, an `investigate`, a `resolve`, a `close`, a `defer`, an `undefer`, a confirming `activate` and a confirming `delete` of `reconcile_transactions` SHALL follow the rules of "Idempotent writes": applied at most once per owner, tool and key within 24 hours, a repeat with the same arguments returns the stored answer before every check of the current state, and one with other arguments is `conflict`.

#### Scenario: Retried save
- **WHEN** a `save` is sent twice with the same `idempotency_key` and arguments, and the statement got a new version in between
- **THEN** both answers are identical, and the second call stores nothing

#### Scenario: Key with other content
- **WHEN** a `save` reuses an `idempotency_key` with another entry
- **THEN** the answer is `conflict`, and nothing is stored

#### Scenario: Retried deletion
- **WHEN** a confirming `delete` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical

#### Scenario: Retried link
- **WHEN** a `link` is sent twice with the same `idempotency_key` and arguments, and the pair was unlinked in between
- **THEN** both answers are identical, the second call fetches nothing, and the pair stays unlinked

#### Scenario: Retried switch
- **WHEN** a confirming `activate` is sent twice with the same `idempotency_key` and arguments, and a moved link was taken back in between
- **THEN** both answers are identical, the second call fetches nothing, and the link stays taken back

#### Scenario: Retried closing
- **WHEN** a `close` is sent twice with the same `idempotency_key` and arguments, and the statement was opened again in between
- **THEN** both answers are identical, the second call fetches nothing, and the statement stays `open`

### Requirement: Rollback guard for statements
With the guard `off`, `save`, `stage`, `discard`, `confirm_overlap`, `link`, `unlink`, `investigate`, `resolve`, `close`, `defer`, `undefer`, the confirming call of `activate`, automatic or not, and both calls of `delete` SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. `preview`, `compare`, `list`, `get` and the first call of `activate` SHALL work as with `on`.

#### Scenario: Statements with the guard off
- **WHEN** a ledger with a draft and an open statement with a link is opened with the guard `off`
- **THEN** `save`, `link`, `unlink` and both calls of `delete` are refused with `writes_disabled` and change nothing, `preview`, `compare`, `list` and `get` answer as before, and a repeated call with a stored key gets its answer

#### Scenario: Reads of links with the guard off
- **WHEN** a ledger with a linked, an assigned and a retained purchase is opened with the guard `off`
- **THEN** `assign` and `revert` are refused with `writes_disabled`, and the rows, their links, overrides, history and filters are as before

#### Scenario: Replacement with the guard off
- **WHEN** a ledger with a staged version, a confirmed overlap and a reference is opened with the guard `off`
- **THEN** `stage`, `discard`, `confirm_overlap` and a confirming `activate`, automatic or not, are refused with `writes_disabled` and change nothing, and `preview`, `compare`, `list`, `get` and the first call of `activate` show the staged version, the confirmation and the reference as before

### Requirement: Comparison token
`compare` SHALL answer a `comparison_token` that covers the statement with its revision and version, the overlapping statements with theirs and whether each overlap is confirmed, the scope, the gaps, every result with all its candidates and their revisions, the links with theirs, the messages that block, the arithmetic and the closure. It SHALL differ as soon as one of these does.

#### Scenario: New alert
- **WHEN** an alert that fits an entry is stored after a comparison
- **THEN** the next comparison has another token

#### Scenario: Changed coverage
- **WHEN** a statement that overlaps is saved, or a draft gets its next version
- **THEN** the next comparison has another token

#### Scenario: Linked entry
- **WHEN** an entry is linked or unlinked after a comparison
- **THEN** the next comparison has another token

#### Scenario: Deferred payment
- **WHEN** a payment is deferred, or a deferral ends, after a comparison
- **THEN** the next comparison has another token

### Requirement: Interrupted work on a statement
When the server ends at any moment, also without a shutdown, a batch of links, a batch of additions from a statement, a batch of deferrals and a closing SHALL be stored whole, with every statement that they open again, with the answer under its `idempotency_key`, or not at all. After the next start a repeat of the call SHALL follow "Idempotent writes" when the batch was stored, and SHALL be treated as a first call when it was not, with the check of its `comparison_token` against new messages.

#### Scenario: Stopped inside a batch
- **WHEN** the server is killed after it wrote two of three links and before the commit, and started again
- **THEN** none of the three entries is linked, and the same call links all three

#### Scenario: Stopped before the answer
- **WHEN** the server is killed after the commit of three additions and before it answers, started again, and the call is repeated
- **THEN** the ledger has each of the three transactions once, before and after the repeat, and the repeat answers with them

#### Scenario: Message during the stop
- **WHEN** the server is killed inside a batch of additions, an alert of the statement's card and period arrives before the next start, and the call is repeated
- **THEN** the answer is `conflict` with `details.reason: "stale_comparison"`, the ledger has the alert and none of the additions, and the additions succeed with the token of a new comparison
