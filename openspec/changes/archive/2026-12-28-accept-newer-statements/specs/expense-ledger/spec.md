## ADDED Requirements

### Requirement: Judgement of an automatic activation
Each page of a review SHALL have `automatic: { "allowed", "blocked_by" }`. `blocked_by` SHALL name every reason that holds against putting the staged version in force without the owner, each once, in the order of "Reasons of the bill" and then "Reasons of a link". `allowed` SHALL be `true` exactly when it is empty. The judgement SHALL change nothing else of the review.

#### Scenario: Only a foreign purchase billed anew
- **WHEN** a purchase of 100.00 USD is linked and settled at 3,485.00 THB, and the staged version bills it at 3,495.00 THB with closing balances 10.00 higher
- **THEN** the review has `automatic: { "allowed": true, "blocked_by": [] }`, and its link still is an item with `entry_changed`

#### Scenario: Several reasons
- **WHEN** the staged version also has another day for a baht purchase, and the message of another link says something new
- **THEN** `blocked_by` is `["entries_changed", "evidence_changed"]`

### Requirement: Differences that an automatic activation allows
The two versions SHALL be compared by the card, dates, time, description, direction, original amount and currency and kind of their entries, and by the billed amount for each entry that is informational, or prints no original amount in a currency other than that of the statement. A posted entry, purchase or credit, that prints one SHALL be allowed another billed amount. Page numbers, the page count and the order of cards and entries SHALL be no difference.

#### Scenario: Other pages only
- **WHEN** the staged version has the same entries in another order, on other pages and with another page count
- **THEN** `automatic.allowed` is `true`, and an automatic activation settles nothing

#### Scenario: Foreign refund
- **WHEN** a linked credit of 20.00 USD is billed at 699.00 THB in place of 697.00 THB, and the closing balances are 2.00 lower
- **THEN** `automatic.allowed` is `true`

#### Scenario: Changed entry without a link
- **WHEN** only a foreign entry that no payment is linked to is billed anew
- **THEN** `automatic.allowed` is `true`, and an automatic activation changes no payment

### Requirement: Reasons of the bill
These SHALL be in `automatic.blocked_by`, in this order: `draft`; `overlap` for one that is not reviewed; `statement_changed` for another statement date, reference, currency, period, period basis or other cards; `entries_changed` for an entry that is new, missing or differs otherwise; `totals_changed` for another opening balance, or a closing balance that does not follow from the entries; `entries_alike`; `stale_replay`; `refresh_failed`; and `not_caught_up`.

#### Scenario: Other entries
- **WHEN** the staged version has, each in a case of its own, 101.00 USD in place of 100.00 USD, another billed amount of a baht purchase or of an informational entry, a new entry, a missing one, another description, another day, or an entry under another card of the bill
- **THEN** each review has `entries_changed`

#### Scenario: Other bill
- **WHEN** the staged version has, each in a case of its own, another statement date, reference or period, or a section under a card that the version in force does not have
- **THEN** each review has `statement_changed`

#### Scenario: Other balances
- **WHEN** the opening and closing balances of the staged version are both 5.00 higher and its entries are the same
- **THEN** the review has `totals_changed`

#### Scenario: Total that does not follow
- **WHEN** a foreign purchase is billed 10.00 higher and a closing balance is 12.00 higher
- **THEN** the review has `draft` and `totals_changed`, and an automatic activation is `conflict` with `blocked`

#### Scenario: Refresh that fails
- **WHEN** the source of the statement cannot be read while the review fetches
- **THEN** the review has `refresh_failed`, and the same staged version is allowed after a fetch that works

#### Scenario: Overlap
- **WHEN** the staged version overlaps with another statement and the owner has not confirmed it
- **THEN** the review has `overlap`, and not once it is confirmed

### Requirement: Entries that cannot be told apart
Entries that say the same but for a billed amount that may differ SHALL be paired by equal billed amounts when both versions bill them at the same amounts, each as often, and in any way when the staged version bills all of them at one amount. Else `blocked_by` SHALL have `entries_alike`. Another number of them SHALL be `entries_changed`.

#### Scenario: Several new amounts
- **WHEN** two linked taxis of 10.00 USD of one day are billed at 340.00 and 340.00, and the staged version bills them at 341.00 and 342.00
- **THEN** the review has `entries_alike`

#### Scenario: One new amount
- **WHEN** the staged version bills both at 341.00
- **THEN** `automatic.allowed` is `true`, and an automatic activation settles both at 341.00

#### Scenario: One of three rose
- **WHEN** three such entries billed at 170.00, 170.00 and 175.00 are billed at 170.00, 175.00 and 175.00
- **THEN** the review has `entries_alike`

### Requirement: Stale replay of a bill
`blocked_by` SHALL have `stale_replay` when the staged version says what a version says that was in force before the present one, page numbers, page count, order and `period_basis` aside. A version that was staged and taken away, by `discard` or by staging another one, SHALL be none. An older version of which it is not known whether it was in force SHALL count as one that was.

#### Scenario: Older bill sent again
- **WHEN** a version billed at 3,495.00 replaced one billed at 3,485.00, and the first one is staged again, with the same or with other page numbers
- **THEN** the review has `stale_replay`, an automatic activation is refused, and the owner can still activate it with decisions

#### Scenario: Staged and discarded
- **WHEN** a version was staged and discarded, a later one was put in force, and the discarded one is staged again
- **THEN** the review has no `stale_replay`

#### Scenario: Replaced while it was staged
- **WHEN** a version was staged, another was staged in its place and put in force, and the first is staged again
- **THEN** the review has no `stale_replay`

#### Scenario: Unknown past
- **WHEN** a version below the one in force was stored before the upgrade, and its content is staged after it
- **THEN** the review has `stale_replay`

### Requirement: Reasons of a link
These SHALL follow in `automatic.blocked_by`, in this order: `unread_messages`, `failed_read`, `deferred_read` and `near_cutoff`, as they block a settlement of a comparison; `evidence_changed`; `correction_pending`; `hidden`; `marked_duplicate`; `settlement_reversed`, when the owner took the settlement of the link back; and `original_differs`, when the payment does not show the original amount and currency of its entry.

#### Scenario: Each reason of a changed link
- **WHEN** the payment of a purchase that is billed anew, each in a case of its own, has unread or failed messages of its days, a message day at the end of the period, a pending correction, is hidden, is a marked duplicate, had its settlement taken back by the owner, or says only baht and has no adopted original
- **THEN** each review has the reason of that case alone, an automatic activation changes nothing, and the review by the owner works as before

#### Scenario: Message that waits for a new read
- **WHEN** the fetch of the review stops before a message of the days of such a payment is read again
- **THEN** the review has `unread_messages` and `deferred_read`

### Requirement: Links that a reason holds for
`evidence_changed` SHALL hold for any link. The other "Reasons of a link" SHALL hold only for a link whose entry is billed anew, also when its payment is at the billed amount already. A reference SHALL give no reason and SHALL settle nothing.

#### Scenario: Unchanged link
- **WHEN** each of these reasons but `evidence_changed`, each in a case of its own, holds for a link whose entry is billed as before, and another purchase is billed anew
- **THEN** `automatic.allowed` is `true`, and after an automatic activation the payment of the unchanged link has another `link_id`, and its values, revision and history are as before

#### Scenario: Unchanged entry, changed message
- **WHEN** the message of a payment says something new, its entry is billed as before, and another purchase is billed anew
- **THEN** the review has `evidence_changed`

#### Scenario: Settled payment
- **WHEN** the payment of an entry that is billed anew is settled at the old amount, and a message of its day failed to be read
- **THEN** the review has `failed_read`

### Requirement: Automatic activation
`activate` with `automatic: true` and `order_basis` SHALL, when nothing is in `blocked_by`, put the staged version in force, keep every link and reference, and settle the payment of each link whose entry is billed anew at the new amount, in one database transaction. It SHALL take no decision of the owner. State, category, tags, comment, day and account of a payment SHALL stay, also of a checked one, and an adopted original SHALL stay adopted. No payment SHALL be added, removed or hidden.

#### Scenario: Newer bill
- **WHEN** a checked purchase of 100.00 USD with a category is settled at 3,485.00, the staged version bills it at 3,495.00 with totals 10.00 higher, and the agent activates it automatically
- **THEN** the staged version is in force, all links are kept, the row shows `base_amount: "3495.00"` with its category and state, and the outcome of its period is higher by 10.00

#### Scenario: Not settled yet, added and adopted
- **WHEN** the links of the bill are of a purchase that was not settled yet, of one that was added from the bill, and of one with an adopted original, and all are billed anew
- **THEN** after one automatic activation each row shows the new billed amount, and the adopted one its original and `settlement.original` as before

#### Scenario: Interrupted
- **WHEN** any write of the switch fails
- **THEN** the previous version, its links, every settlement and every total are as before, and the same call succeeds later

#### Scenario: Taken back later
- **WHEN** after the switch a settlement is taken back, or its link is taken back
- **THEN** the row shows the value that it had without a settlement, or what it had before its first link

### Requirement: Basis of the order
An automatic activation SHALL have `order_basis`: `printed` when the bill shows that it is the newer one, `owner` when the owner said so. The server SHALL NOT check it. It SHALL be kept in the answer and in the history of each payment that the switch settles.

#### Scenario: Kept with the history
- **WHEN** a newer bill is activated with `order_basis: "owner"` and the settled payment is listed with its history
- **THEN** the last entry of the history has `order_basis: "owner"`, and an entry of any other change has no `order_basis`

### Requirement: Settlements of an automatic activation in the history
Each payment that an automatic activation settles SHALL have its revision raised by one and one `set_settlement` in its history, with the actor `agent`, the reason of the call, the new entry as evidence, `order_basis`, and the values of "History of a settlement" before and after. A link whose entry is billed as before SHALL change neither history nor revision nor value.

#### Scenario: Both amounts
- **WHEN** a purchase settled at 3,485.00 is settled at 3,495.00 by an automatic activation
- **THEN** its history has `set_settlement` by `agent` from `base_amount: "3485.00"` and the old entry to `base_amount: "3495.00"` and the new one

#### Scenario: Later message
- **WHEN** after the switch the message of the payment is read anew and says another amount
- **THEN** the row has changed evidence, as it would have without the switch

### Requirement: Answer of an automatic activation
The answer SHALL have the fields of every confirming `activate`, with `moved`, `dropped` and `overlaps_confirmed` empty and `kept` counting every link and reference, and `order_basis` and `settled`, one element for each payment that it settled, in the order of the entries of the previous version. The answer of an `activate` that is not automatic SHALL have neither key.

#### Scenario: One purchase of two
- **WHEN** a bill with two linked purchases is replaced automatically and one is billed at 3,495.00 in place of 3,485.00
- **THEN** `kept` is 2, and `settled` has one element with `old_base_amount: "3485.00"` and `base_amount: "3495.00"`

#### Scenario: Repeated call
- **WHEN** the call is repeated with its `idempotency_key`, also after another version was put in force
- **THEN** the answer is the stored one, and nothing changes

### Requirement: Settled payment in the answer of an activation
An element of `settled` SHALL have `old_link_id`, `link_id`, `link_revision`, `entry_id`, `transaction_id`, `revision`, `old_base_amount`, the value of the row before, and the four fields of a settled row, with `amount` and `currency` for an adopted original, as in "Answer of a settlement".

#### Scenario: Adopted original
- **WHEN** a purchase with an adopted original of 100.00 USD is settled at 3,495.00 in place of 3,485.00
- **THEN** its element has `amount: "100.00"`, `currency: "USD"`, `old_base_amount: "3485.00"`, `base_amount: "3495.00"`, `rate: null`, `converted: false` and `settlement` with its `original`

### Requirement: Invalid automatic activations
These SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing: `automatic` or `order_basis` without the four arguments of a confirming `activate`; `automatic` that is not `true`; `automatic: true` with `decisions` or `overlap_ids`, or without an `order_basis` of `printed` or `owner`; and `order_basis` without `automatic`.

#### Scenario: Order not named
- **WHEN** a confirming `activate` has `automatic: true` and no `order_basis`
- **THEN** the answer is `invalid_argument` with `details.field: "order_basis"`, and no source is asked

#### Scenario: Decision in an automatic call
- **WHEN** a confirming `activate` has `automatic: true`, `order_basis` and `decisions`
- **THEN** the answer is `invalid_argument` with `details.field: "decisions"`

### Requirement: Refused automatic activations
An automatic activation that does not fit SHALL change nothing and be `conflict` with the first that holds: `writes_disabled`; another revision, with `current_revision`; `nothing_staged`; `blocked` for a staged draft; `statement_exists`; `stale_token`; and `not_automatic` with `details.blocked_by`. The call SHALL fetch new messages first and judge again in the transaction of the switch.

#### Scenario: Reason that came after the review
- **WHEN** the review allowed it, and the fetch of the confirming call fails
- **THEN** the answer is `conflict` with `not_automatic` and `blocked_by: ["refresh_failed"]`, and the previous version stays in force

#### Scenario: Stale token
- **WHEN** a linked payment changes after the review, or the call has another revision than the statement
- **THEN** the answer is `conflict` with `stale_token`, or with the `current_revision`, and nothing changes

### Requirement: Later bills and settled purchases
A later statement that names a settled purchase of an earlier one for information SHALL change neither the settlement nor the totals of the earlier period, also with a confirmed reference to it. An adjustment that a later statement posts as an entry of its own SHALL be a payment of its own.

#### Scenario: Named again
- **WHEN** a purchase is settled at 3,485.00 on the first bill, and the second one prints it for information at 3,495.00 and the owner confirms the reference
- **THEN** its row and the totals of the first period are as before

#### Scenario: Posted adjustment
- **WHEN** the second bill posts an adjustment of 10.00 THB for that purchase as an entry of its own, and it is added
- **THEN** the ledger has a payment of 10.00 more on the day of that entry, and the purchase stays at 3,485.00 on its own bill

### Requirement: Automatic activation across an upgrade
A version that was staged before the upgrade SHALL be judged and activated as one that was staged after it. The previous version SHALL be able to read and change a ledger that this version wrote, and what it leaves unknown about earlier versions SHALL only add a `stale_replay`.

#### Scenario: Staged before the upgrade
- **WHEN** a ledger at step 21 has a linked, settled purchase and a staged version that bills it anew, and is opened by this version
- **THEN** the review allows it, and an automatic activation settles the purchase at the new amount

#### Scenario: Other owner
- **WHEN** owner B reviews or activates a statement of owner A automatically with the token and revision that A sees
- **THEN** the answer is `not_found`, no source is asked, and both ledgers are unchanged

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, step 19 extends `ledger_statements` and `ledger_statement_entries` and creates `ledger_statement_overlap_reviews`, step 20 extends `ledger_transactions` and `ledger_statement_matches`, step 21 extends `ledger_transactions`, step 22 extends `ledger_statement_versions` and `ledger_adjustments`, `ledger_schema_steps` records all twenty-two steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 22 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 22 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 22 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 22 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 22 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 22 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 22 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 22 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 22 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 22 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 22 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 22 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 22 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 22 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 22 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 to 22 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only steps 18 to 22 run, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

#### Scenario: Database at step 18
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 18 with an open statement, a link, a rejected pairing and a refund pair
- **THEN** only steps 19 to 22 run, a copy `bank.db.before-step-19` with eighteen steps exists, no statement has a staged version, no entry is informational, no overlap is confirmed, and the values the statement, its entries, the matches, the transactions and the pair had are unchanged

#### Scenario: Database at step 19
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 19 with a converted transaction, a link that laid a day over it, a rejected pairing and a kept link of a replaced statement
- **THEN** only steps 20 to 22 run, a copy `bank.db.before-step-20` with nineteen steps exists, no transaction has a settlement, no reversal is remembered, every total and the values that all rows had are unchanged, and the link can be settled and taken back

#### Scenario: Database at step 20
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 20 with a settled, linked purchase and a link whose settlement was taken back
- **THEN** only steps 21 and 22 run, a copy `bank.db.before-step-21` with twenty steps exists, no transaction has an adopted amount, and every settlement, link, total and value that a row had is unchanged

#### Scenario: Database at step 21
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 21 with a statement of two versions and a staged one, an adopted purchase and its history
- **THEN** only step 22 runs, a copy `bank.db.before-step-22` with twenty-one steps exists, no version is marked as taken away, no history entry has an `order_basis`, and the values that all rows had are unchanged

### Requirement: Rollback guard for statements
With the guard `off`, `save`, `stage`, `discard`, `confirm_overlap`, `link`, `unlink`, the confirming call of `activate`, automatic or not, and both calls of `delete` of `reconcile_transactions` SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. `preview`, `compare`, `list`, `get` and the first call of `activate` SHALL work as with `on`.

#### Scenario: Statements with the guard off
- **WHEN** a ledger with a draft and an open statement with a link is opened with the guard `off`
- **THEN** `save`, `link`, `unlink` and both calls of `delete` are refused with `writes_disabled` and change nothing, `preview`, `compare`, `list` and `get` answer as before, and a repeated call with a stored key gets its answer

#### Scenario: Reads of links with the guard off
- **WHEN** a ledger with a linked, an assigned and a retained purchase is opened with the guard `off`
- **THEN** `assign` and `revert` are refused with `writes_disabled`, and the rows, their links, overrides, history and filters are as before

#### Scenario: Replacement with the guard off
- **WHEN** a ledger with a staged version, a confirmed overlap and a reference is opened with the guard `off`
- **THEN** `stage`, `discard`, `confirm_overlap` and a confirming `activate`, automatic or not, are refused with `writes_disabled` and change nothing, and `preview`, `compare`, `list`, `get` and the first call of `activate` show the staged version, the confirmation and the reference as before

### Requirement: Links that need the owner
In an `activate` that is not automatic, a link SHALL be kept without a decision only when its entry is unchanged and its transaction still says what it said when it was linked or its settlement was confirmed. Every other link SHALL need a decision, with the reasons `entry_changed` or `entries_alike`, and `evidence_changed`. A reference SHALL need one only for its entry.

#### Scenario: Message read anew
- **WHEN** the entry of a link is unchanged and a new template reads another amount from the message of its transaction
- **THEN** the link needs the owner with the reason `evidence_changed`

### Requirement: Activating a staged version
The confirming call of `activate` SHALL have `confirm_token`, `expected_revision`, `reason` and `idempotency_key` together, and either where needed `decisions` and `overlap_ids`, or `automatic: true` and `order_basis`. It SHALL put the staged version in force and settle all links in one database transaction, or change nothing. It SHALL NOT add, delete or hide a transaction.

#### Scenario: Switch with decisions
- **WHEN** the owner moves the link of a changed entry, drops the link of a missing one and confirms
- **THEN** the staged version is in force, the kept and the moved transaction are linked to its entries, the dropped one is in lists and totals without a link, and the number of transactions is as before

#### Scenario: Interrupted
- **WHEN** any write of the switch fails, or the server stops in the middle of it
- **THEN** the previous version with all its links and transactions is as before, and the same call succeeds later

#### Scenario: Purchase added from the bill
- **WHEN** a purchase was added from an entry that the staged version keeps, and entries are added after the switch, also by a repeat of the first addition with its key or with old entry ids
- **THEN** the ledger has this purchase once

### Requirement: History of a switch
A moved link SHALL be kept in the history of its transaction as `relink` by `owner`, with the id of the new entry, the reason of the switch, and `linked`, day, instant, account and card before and after, with those of "History of a settlement", and raise its revision by one. A dropped one SHALL be kept as `unlink`. A kept link and a reference SHALL change neither history nor revision, but for "Settlements of an automatic activation in the history".

#### Scenario: Moved and kept
- **WHEN** a switch moves one link to a changed entry and keeps another
- **THEN** the first transaction has a `relink` with `linked: true` before and after and a revision higher by one, and the history and revision of the second are as before

### Requirement: Rejected pairings after a switch
A rejected pairing SHALL stay with an unchanged entry. One whose entry is not unchanged SHALL become a rejected pairing with each new or changed entry that could be paired with the transaction, but for the one the transaction is linked to then, and a dropped link also with its own entry when that is unchanged. A rejected pairing of an informational entry SHALL stay only with an unchanged one. An automatic activation SHALL carry it to the entry in the place of its own only.

#### Scenario: Only the description changed
- **WHEN** the owner took the link of an entry back, and the staged version corrects the description of that entry
- **THEN** after the switch the entry is `prior_decision` with `pairing_rejected`, and is not linked without the owner

#### Scenario: Automatic activation
- **WHEN** a pairing with one of two foreign entries of the same card, day and original amount but another description was rejected, and both are billed anew by an automatic activation
- **THEN** the payment is rejected for the entry with the description of the first, and not for the other

### Requirement: Refused activations
A confirming `activate` that is not automatic and does not fit SHALL change nothing and be `conflict` with the first reason that holds: `writes_disabled`; another revision, with `current_revision`; `nothing_staged`; `blocked` for a staged draft; `statement_exists`; `stale_token`; `not_in_review` for a decision about a kept link; `undecided` with the `link_ids` that have no decision; `overlap_unreviewed` with the `statement_ids`; and moves that do not fit.

#### Scenario: Decision missing
- **WHEN** two links need the owner and the call decides about one
- **THEN** the answer is `conflict` with `undecided` and the `link_id` of the other

#### Scenario: Staged draft
- **WHEN** the staged version lacks a page
- **THEN** the review has `blocked_by: ["draft"]` and no token, and a confirming call is `conflict` with `blocked`

### Requirement: Settlement of a moved link
When the owner moves the link of a settled transaction in `activate`, the transaction SHALL take the billed amount of the new entry in the same write when that entry prints an original amount and it has the amount and currency of the transaction, and else SHALL lose the settlement. An adopted one follows "Adoption after a replacement". A transaction without a settlement SHALL get none. A kept link SHALL keep the settlement, but for a new billed amount of an "Automatic activation".

#### Scenario: Corrected billed amount
- **WHEN** a purchase of 100.00 USD settled at 3,495.00 is moved to the corrected entry of 100.00 USD billed at 3,500.00
- **THEN** after the switch its row has `base_amount: "3500.00"`, the answer says so, its history has one `relink` with both amounts, and an unlink shows the value from before the first link

#### Scenario: Owner's case
- **WHEN** a purchase of 1,000.00 THB, settled at 1,010.00 after the owner's yes, is moved to an entry that prints 1,000.00 THB and is billed at 1,012.00 THB
- **THEN** its row has `base_amount: "1012.00"`

#### Scenario: No original any more
- **WHEN** a settled purchase of 100.00 USD is moved to an entry that prints no original amount
- **THEN** its row shows the value of its message, and the next comparison has `settle` for the entry, blocked by `original_missing`

#### Scenario: Kept link
- **WHEN** a corrected bill leaves the entry of a settled purchase as it was
- **THEN** its row but for the `link_id`, its revision and its history are as before, and the comparison offers no `settle`
