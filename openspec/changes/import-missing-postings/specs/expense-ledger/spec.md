## ADDED Requirements

### Requirement: Adding entries of a statement
`add_transactions` SHALL take, in place of `transactions`, `statement_id`, `comparison_token` and `entries`, 1 to 100 objects with an `entry_id` of the current version and optionally `date`, and store one transaction with an active link for each, all or none, in the order of the call. It SHALL fetch new messages before the write, as `link` does, and ask for no rate. Its facts SHALL come from the saved statement only. Each row SHALL get one change entry `new` and one trace entry.

#### Scenario: Missing postings of a bill
- **WHEN** an open statement has two equal purchases, a fee and a credit that the ledger does not have, and one call names these four entries with the token of a comparison of now
- **THEN** the ledger has four transactions more, two of them equal with different ids, each row has its entry in `statement_links`, outcome is higher by the two purchases and the fee and income by the credit, and a new comparison has all four entries as `prior_decision` with the reason `linked`

#### Scenario: Nothing but entries
- **WHEN** the bill prints an opening balance, a closing balance and a total
- **THEN** no call can name them, since only an entry has an `entry_id`, and none is in the ledger after the import

#### Scenario: One of two equal purchases is there
- **WHEN** a bill has two equal purchases, the ledger has the alert of one, linked to the first entry, and the second entry is added
- **THEN** the ledger has two transactions, one of each entry

### Requirement: Row of an added entry
The transaction SHALL have the origin `statement`, the revision 1, the card of the section or the account of a section without one, the description as merchant code, the direction of the entry, the original amount and currency when printed and else the billed ones, and the billed amount as `base_amount` without a rate, also when the original currency is the base currency. Its day SHALL be the printed purchase day, with the instant of a printed time and else `occurred_at: null`.

#### Scenario: Purchase in another currency
- **WHEN** an entry of 10.00 USD billed at 349.50 THB is added while no rate is known
- **THEN** its row has `amount: "10.00"`, `currency: "USD"`, `base_amount: "349.50"`, `rate: null` and `converted: false`, no rate was asked for, and a refresh when a rate is known changes nothing

#### Scenario: Original amount in the base currency
- **WHEN** an entry has the original amount 100.00 THB and is billed 103.00 THB
- **THEN** its row has the amount 100.00 THB and `base_amount: "103.00"`

#### Scenario: Day and time
- **WHEN** one entry prints 10 December 23:55 and was posted on 12 December, and another prints only 10 December
- **THEN** both rows have the day 10 December, the first with that instant in the timezone of the source and the second with `occurred_at: null`

#### Scenario: Categorisation
- **WHEN** the description of an entry matches a merchant with one category, that of another no merchant
- **THEN** the first row is `auto` in this category and the second `unidentified`, both can be answered, tagged and commented, and they are on the review list by the rules of every transaction

### Requirement: Entry without a purchase day
An entry that prints no purchase day SHALL be added only with `date`, the day that the owner gives, within the days that the comparison searched for it, not before 2000-01-01 and not after tomorrow in the timezone of the source. The posting day SHALL never be taken for it. An entry that prints a purchase day SHALL be refused with a `date`.

#### Scenario: Fee with a posting day only
- **WHEN** an absent entry prints only the posting day 12 December, and is added first without a `date` and then with 11 December
- **THEN** the first call is `conflict` with the reason `date_missing`, and after the second the row has the day 11 December and `occurred_at: null`

#### Scenario: Day that was not searched
- **WHEN** the same entry is added with a day 60 days before its posting day
- **THEN** the answer is `conflict` with the reason `date_outside`, and nothing is stored

### Requirement: Entries that cannot be added
An entry whose `automatic_action` in the current comparison is not an allowed `add` SHALL NOT be added, also not at the owner's word. A call with such an entry, one that is linked, or one whose `date` does not fit SHALL be `conflict` and store nothing, and `details.refused` SHALL name each with `field`, `entry_id` and the first `reason` that holds of `entry_linked`, `not_addable`, `date_missing`, `date_printed` and `date_outside`; `not_addable` with `result`, `reasons` and `blocked_by`.

#### Scenario: Possible duplicate
- **WHEN** one of three entries has a candidate in the ledger, so that it is `ambiguous`
- **THEN** the call is `conflict`, `details.refused` names this entry only, with `not_addable` and `result: "ambiguous"`, and no transaction, link, change or trace entry is stored

#### Scenario: Draft and overlap
- **WHEN** an absent entry belongs to a draft, or to a statement that overlaps another one
- **THEN** the call is `conflict` with `blocked_by` holding `draft` or `overlap`, and nothing is stored

#### Scenario: Decided before
- **WHEN** an entry was added, and its link was taken back
- **THEN** a call that names it is `conflict` with `result: "prior_decision"` and the reason `pairing_rejected`, and the ledger has one transaction of it

#### Scenario: Failed fetch
- **WHEN** LINE cannot be reached when a call for a LINE account comes
- **THEN** the call is `conflict` and nothing is stored

### Requirement: Additions need the current comparison
The comparison SHALL be worked out again in the transaction of the write. When it differs from that of `comparison_token`, the call SHALL be `conflict` with `details.reason: "stale_comparison"` and store nothing. New rows and their links SHALL be stored together or not at all.

#### Scenario: Alert in between
- **WHEN** the alert of an absent entry arrives after the comparison and before the call
- **THEN** the call fetches it, is `conflict` with `stale_comparison`, and the ledger has the alert only

#### Scenario: Two calls for one entry
- **WHEN** two calls with different keys and the same token name the same entry, one after the other
- **THEN** the ledger has one transaction of it, and both answers have its id

#### Scenario: Failure in the middle
- **WHEN** storing the third of three entries fails
- **THEN** the ledger has none of the three rows, links, changes and trace entries

### Requirement: Repeated addition of entries
When "Idempotent writes" has no stored answer and every entry of a call has an active link to a transaction of the origin `statement`, the answer SHALL be the rows of these transactions as they are now, in the order of the call, with nothing stored but the key, whatever the key, the token, the `date` and the time since the first call. A call with such entries and others SHALL be refused.

#### Scenario: Retry after two days
- **WHEN** a call is sent again with the same key and arguments 48 hours after it was stored, and one row got a category in between
- **THEN** the answer has the same ids in the same order, the row with its category, and the ledger has no transaction more

#### Scenario: Other key and order
- **WHEN** the same entries are sent in another order with a new key and an old token
- **THEN** the answer has their ids in the order of this call

#### Scenario: Partly added
- **WHEN** a call names one added and one absent entry
- **THEN** the answer is `conflict` with the first in `details.refused` as `entry_linked`, with its `transaction_id`, and nothing is stored

### Requirement: Invalid additions from a statement
These SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing: `transactions` together with `statement_id`, `comparison_token` or `entries`; only some of these three; an empty list or more than 100 entries; an unknown field; an entry named twice; and a `date` that is no day.

#### Scenario: Both forms
- **WHEN** a call has `transactions` and `statement_id`
- **THEN** the answer is `invalid_argument` with `details.field: "transactions"`

#### Scenario: Facts beside an entry
- **WHEN** an element of `entries` has an `amount`
- **THEN** the answer is `invalid_argument` with `details.field: "entries[0].amount"`

### Requirement: Added entries are private to their owner
A statement or an entry that the owner does not have, or that belongs to another statement or an old version, SHALL be `not_found` with the field and without the sent id, and store nothing.

#### Scenario: Entry of another owner
- **WHEN** an owner names their own statement and an entry of another owner's
- **THEN** the answer is `not_found` with `details.field: "entries[0].entry_id"`, the same as for an id that nobody has, and both ledgers are unchanged

### Requirement: Added entries after an unlink or a deletion
An unlink, a restore, and the deletion of the statement SHALL leave the amount, currency, base amount, day, time, account, category, tags and comment of a transaction added from a statement as they are. `hide` and `restore` SHALL take it like any added one.

#### Scenario: Unlinked
- **WHEN** an added entry is unlinked
- **THEN** its row has the same facts and `base_amount`, `statement_links: []` and `origin: "statement"`, and every total is as before

#### Scenario: Hidden and restored
- **WHEN** an added row with a category is hidden and restored
- **THEN** no total has it in between, and afterwards all totals and its category are as before

#### Scenario: Bill deleted and saved again
- **WHEN** a statement whose entries were all added is deleted, saved again and compared
- **THEN** the rows and totals are as before the deletion, no entry is `statement_only`, and a call that names any of its entries adds nothing

### Requirement: Late alert of an added purchase
A transaction of the origin `statement` and one of the origin `line` SHALL name each other in `possible_duplicates` when they have one source and direction, no different card or account, a message at most one day from the day of purchase, and either the same currency and amount, or a `base_amount` of the alert that is missing or within a tenth of the billed one and no two different merchants. Neither SHALL be hidden or marked. The hint SHALL change no total and SHALL NOT end with an answer.

#### Scenario: Alert after the import
- **WHEN** an entry of 120.00 THB is added, and the alert of this purchase arrives afterwards
- **THEN** both rows name each other in `possible_duplicates`, both count in totals, and marking the alert as a duplicate of the added row leaves the purchase once in every total and ends the hint

#### Scenario: Baht alert of a dollar purchase
- **WHEN** an entry of 100.00 USD billed at 3,495.00 THB is added, and an alert of 3,480.00 THB of the next day arrives
- **THEN** both rows name each other

#### Scenario: Other purchase
- **WHEN** an alert has another card, another direction, a day two days away, or the same day with an amount a third higher
- **THEN** no row names another one

### Requirement: Two entries prove two payments
The hint SHALL NOT be there when both transactions have an active link, or when the last of link, unlink and deletion of the statement in the history of both is a deletion and the two were linked at one time. One link alone SHALL NOT end it.

#### Scenario: Two equal purchases of one bill
- **WHEN** one of two equal entries is linked to its alert and the other is added, and the statement is deleted later
- **THEN** neither row names the other, before and after the deletion

#### Scenario: Alert takes the entry
- **WHEN** an added row is unlinked and the late alert is linked to the entry in its place
- **THEN** both rows still name each other, since both count, and hiding the added row ends the hint

#### Scenario: Added after the deletion
- **WHEN** an alert is linked to one of two equal entries and the bill is deleted, the bill is saved again and the other entry is added while the alert has no link, and the bill is deleted again
- **THEN** both rows still name each other

#### Scenario: Linked one after the other
- **WHEN** the bill of an added row is deleted, the late alert is linked to the entry of the same bill saved again, and that bill is deleted too
- **THEN** both rows still name each other

### Requirement: Review of a late alert
An alert that is not `checked` and names an added purchase SHALL need review whatever its day. A comparison SHALL give the entry of the added purchase and the alert the reason `possible_double`, also when the day of the alert is outside the days of "Transactions without an entry", and SHALL answer `possible_duplicates` with each transaction. Its token SHALL differ from the one before the alert.

#### Scenario: Before the review start
- **WHEN** a late alert dated before the `review_from` of its source arrives
- **THEN** `needs_review: true` returns it until it is answered, and the hint is on it after the answer too

#### Scenario: Compared again
- **WHEN** the late alert of an added entry arrives, dated one day before the first day of the period
- **THEN** the entry is `prior_decision` with `linked` and `possible_double`, the alert is `ledger_only` with `possible_double`, and the earlier token is `stale_comparison`

### Requirement: Pairing a refund
`adjust_transactions` SHALL offer `pair_refund` with the purchase as `transaction_id` and `expected_revision` and the refund as `refund_id` and `refund_revision`, and `unpair_refund` with either side, both with reason, evidence and key as every adjustment. A pair SHALL tie one outgoing to one incoming transaction of the owner with the same currency and amount, whatever their source, and change no fact, category, mark, tag, comment or statement link. The server SHALL pair nothing by itself.

#### Scenario: Pair and undo
- **WHEN** a purchase of 500.00 THB and a credit of 500.00 THB are paired and the pair is undone
- **THEN** both rows name each other in `refund_pair` in between, each history has `pair_refund` and `unpair_refund` with the reason and evidence, both revisions are higher by two, and all totals are as at first

#### Scenario: Answer
- **WHEN** a pair is stored
- **THEN** `adjusted` has the purchase with its new revision and `refund` with the id and new revision of the credit

#### Scenario: Retried pair
- **WHEN** the call is sent twice with the same key
- **THEN** both answers are identical, and each history has one entry

#### Scenario: Both postings reconciled
- **WHEN** the purchase and the refund of a pair are on the bills of two months, and both bills are compared and linked
- **THEN** results, differences and links are the same as without the pair, and the pair stays

#### Scenario: Equal amounts without a pair
- **WHEN** a purchase and a credit of the same amount are in the ledger
- **THEN** both count until the owner pairs them

### Requirement: Refused refund pairs
A `pair_refund` or `unpair_refund` that does not fit SHALL refuse the whole call with `conflict`, naming the place and the transaction in the first list that fits: `stale`, `paired` for one that is in a pair, `left_out` for one that a mark or its category leaves out of totals, and `not_refund`; for an undo `stale` and `not_paired`. A transaction that the owner does not have SHALL be `not_found`.

#### Scenario: Left out already
- **WHEN** one side is hidden, a marked duplicate, a reversal, refunded or an internal transfer
- **THEN** the answer is `conflict` with it in `details.left_out`, `because` naming this, and nothing changed

#### Scenario: No full refund
- **WHEN** both transactions are outgoing, or the currencies differ, or the amounts differ
- **THEN** the answer is `conflict` with the purchase in `details.not_refund`, `because` being `direction`, `currency` or `amount`, and `refund_id`

#### Scenario: Partial refund
- **WHEN** a purchase of 500.00 THB and a credit of 200.00 THB are to be paired
- **THEN** the answer is `conflict` with the purchase in `details.not_refund`, `because: "amount"`, and nothing changed

#### Scenario: Refunded mark
- **WHEN** the purchase has the mark `refunded`
- **THEN** the answer is `conflict` with it in `details.left_out`, `because: "refunded"`, the mark stays, and after the owner takes it off the pair is stored

#### Scenario: Second refund
- **WHEN** a purchase that is in a pair is to be paired with another credit
- **THEN** the answer is `conflict` with it in `details.paired`

#### Scenario: Changed in between
- **WHEN** one side got a new revision after the owner saw it
- **THEN** the answer is `conflict` with this side in `details.stale`

#### Scenario: Other owner
- **WHEN** an owner names the credit of another owner
- **THEN** the answer is `not_found`, and both ledgers are unchanged

#### Scenario: Both sides undone in one call
- **WHEN** two entries undo one pair by its two sides
- **THEN** the answer is `conflict` with the second in `details.not_paired`, and the pair stays

### Requirement: Totals of a refund pair
When the days of both sides of a pair are in the requested period, neither SHALL count in totals; when one is, it SHALL count as any other. Only the period of the request SHALL decide, not its other filters, and before anything is grouped; a request without a period, also one with `transaction_ids`, has all days. The previous period and the same span SHALL be judged by their own days.

#### Scenario: Two months
- **WHEN** a purchase of November and its full refund of December are paired
- **THEN** November has the purchase as outcome, December the refund as income, November and December together neither, and so has a request without a period

#### Scenario: Same month
- **WHEN** both sides are in December
- **THEN** December has neither in `income`, `outcome` and every group, and has both in `left_out` under `refund_pair`

#### Scenario: Previous period
- **WHEN** December is asked for
- **THEN** `total` has the refund as income, and `previous` has the purchase as outcome

#### Scenario: Grouped by month
- **WHEN** November to December is broken down by `month`, by `category` and by both
- **THEN** no group has either side, and `left_out` has both

#### Scenario: One category
- **WHEN** November to December is filtered by the category that only the purchase has
- **THEN** `total` does not have the purchase, and `left_out` has it

#### Scenario: Points
- **WHEN** a credit of points of another amount is recorded as income in the same month
- **THEN** it is in `income` as before the pair

### Requirement: Invalid refund pairs
`refund_id` and `refund_revision`, an integer of at least 1, SHALL be required for `pair_refund` and refused for every other operation, and one transaction SHALL be named once in a call, as either side. Else the call SHALL be `invalid_argument` with the place in `details.field` and store nothing.

#### Scenario: Missing or misplaced
- **WHEN** a `pair_refund` has no `refund_revision`, or a `hide` has a `refund_id`
- **THEN** the answer is `invalid_argument` with `details.field` `adjustments[0].refund_revision` or `adjustments[0].refund_id`

#### Scenario: Named twice
- **WHEN** a purchase is its own refund, or one credit is the refund in two entries
- **THEN** the answer is `invalid_argument` and names the second place

### Requirement: Refund pairs behind a figure
The filter of a time bucket SHALL also have the period of the request as `report_period` when the owner has a refund pair, and pass it on to the groups inside. The filter of the answer SHALL have it only when the request has it.

#### Scenario: Refund pair across two buckets
- **WHEN** a year with a refund pair of November and December is broken down by `month` and by `["category", "month"]`, and each group is listed with both filters combined
- **THEN** each list has exactly the transactions that its group counts, and neither side of the pair

### Requirement: Pair that no longer cancels
A side of a pair SHALL count as if there were no pair while the other side is hidden or a marked duplicate, or while the two do not have equal amounts in one currency and opposite directions. Any other mark of one side SHALL leave the other side as the pair has it.

#### Scenario: Amount changed
- **WHEN** a new read changes the amount of an open purchase in a pair
- **THEN** both sides count again, and their rows have `refund_pair.fits: false`

#### Scenario: Refund hidden
- **WHEN** the credit of a pair was added by hand and is hidden
- **THEN** the purchase counts in every period that has it, and after a restore the pair cancels as before

#### Scenario: Marked later
- **WHEN** the purchase of a pair in one month gets the mark `refunded`
- **THEN** the purchase is in `left_out` under `refunded` and the credit under `refund_pair`

### Requirement: Refund pair in a row
A row SHALL carry `refund_pair`, `null` or `{ transaction_id, date, fits }` with the other side, its shown day and whether the two are still a full refund. `counts_in_totals` of a row, the filter of that name, the summary and figures SHALL follow the period of the same request.

#### Scenario: Drill-down
- **WHEN** the pair of November and December is listed for November, for December and for both
- **THEN** the row of the purchase has `counts_in_totals: true` in the first list, that of the credit in the second, and both `false` in the third; `counts_in_totals: true` returns exactly the rows that `summary.total` counts in each

#### Scenario: Next page after midnight
- **WHEN** the first page of `period: this_month` is read before the end of the month and the next one after it
- **THEN** both pages judge pairs by the same month

### Requirement: Requested period of a filter
The filter field `report_period`, `{ from, to }` with a day or `null` for an open end, SHALL give the days by which refund pairs are judged in place of the period of the filter. It SHALL select no transaction. Without it the period of the filter SHALL hold. A missing or unknown field, a value that is no day, or a `from` after `to` SHALL be `invalid_argument`.

#### Scenario: Bucket of a year
- **WHEN** the pair of November and December is listed with the days of December and `report_period` from 1 January to 31 December
- **THEN** the credit has `counts_in_totals: false`

#### Scenario: Period before
- **WHEN** `analyze_transactions` gets the days of December and a `report_period` of the year
- **THEN** `previous` has the purchase of November as outcome

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, `ledger_schema_steps` records all eighteen steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 18 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 18 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 18 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 18 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 18 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 18 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 18 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 18 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 18 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 18 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 18 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 18 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 18 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 18 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 18 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 and 18 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only step 18 runs, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Transaction row
A row SHALL have id, source, `overrides`, `evidence_changed`, `origin`, `revision`, `hidden`, `statement_links`, date, instant or `null`, first-seen time, amount, currency, direction, money fields, merchant code, account identifier, `account` and `card` (`{ id, name }` or `null`), state, `merchant`, `category` (or `null`), `suggested_categories`, `reversal`, `refunded`, `refund_pair`, `tags`, `comment`, `needs_review`, `counts_in_totals`, `duplicate_of`, `possible_duplicates` and `correction`.

#### Scenario: The amount of a row
- **WHEN** a row is listed
- **THEN** its amount is exact unsigned text in the currency's digits

#### Scenario: Day without a time
- **WHEN** a bank message states only the day
- **THEN** its row has that `date`, `occurred_at: null` and a `first_seen_at`

#### Scenario: No possible duplicate
- **WHEN** a transaction names no other transaction
- **THEN** its row has `possible_duplicates: []`

#### Scenario: Digits of the currency
- **WHEN** the ledger holds 7 JPY and 100 THB
- **THEN** the rows have the amounts `"7"` and `"100.00"`

#### Scenario: No account
- **WHEN** no account or card of the source holds the account identifier of a transaction
- **THEN** its row has the `account_identifier`, `account: null` and `card: null`

#### Scenario: Category of a transaction
- **WHEN** one transaction has a category, another has none, and the category is renamed
- **THEN** the first row has the category's new name as `category` and the second has `category: null`

#### Scenario: Refunded transaction
- **WHEN** one transaction has the refunded mark and another has not
- **THEN** their rows have `refunded: true` and `refunded: false`, and both have the amount of the bank message

#### Scenario: Reversal
- **WHEN** one transaction has the reversal mark and another has not
- **THEN** their rows have `reversal: true` and `reversal: false`

#### Scenario: Tags
- **WHEN** one transaction carries the tags "AI" and "Trip", of which "Trip" was the first to be added with `add_tag` and the last to be put on the transaction, another carries none, and "Trip" is renamed to "Japan"
- **THEN** the first row has `tags: ["Japan", "AI"]` and the second has `tags: []`

#### Scenario: Comment
- **WHEN** one transaction has the comment "обед с Никой" and another has none
- **THEN** the first row has `comment: "обед с Никой"` and the second has `comment: null`

#### Scenario: No correction
- **WHEN** a transaction has no pending correction
- **THEN** its row has `correction: null`

#### Scenario: Marked duplicate
- **WHEN** a transaction is marked as a duplicate of another one
- **THEN** its row has the id of the other one as `duplicate_of`, and the row of the other one has `duplicate_of: null`

#### Scenario: Row of a bank message
- **WHEN** a transaction was made from a bank message and nothing changed it since
- **THEN** its row has `origin: "line"`, `revision: 1`, `statement_links: []`, `overrides: { "purchase": null, "assigned": false }`, `evidence_changed: false` and `hidden: false`

#### Scenario: Row without a refund pair
- **WHEN** a transaction is in no refund pair
- **THEN** its row has `refund_pair: null`

### Requirement: Filter set
`list_transactions` and `analyze_transactions` SHALL take one `filter`: `period`, `date_from`, `date_to`, `sources`, `accounts`, `cards`, `categories`, `state`, `needs_review`, `changed_since`, `merchants`, `tags`, `currency`, `direction`, `amount_min`, `amount_max`, `counts_in_totals`, `marked_duplicate`, `hidden`, `has_account`, `has_card`, `has_merchant`, `has_tag`, `has_comment`, `report_period` and those of "Reconciliation filters". A transaction SHALL match each; in a list any entry.

#### Scenario: Combined
- **WHEN** a filter names a period, two sources, a state, a currency, a direction and an amount range
- **THEN** exactly the rows that match all of them are returned

#### Scenario: Amount range
- **WHEN** `amount_min: "100"` is given and the ledger holds 100.00 THB, 100 JPY and 20.50 USD
- **THEN** the first two are returned, each compared in its own currency

#### Scenario: Field outside the filter
- **WHEN** `period` or another filter field is given next to `filter` instead of inside it
- **THEN** the answer is `invalid_argument` and names the field

#### Scenario: Unknown filter field
- **WHEN** the filter has a field that the filter set does not declare
- **THEN** the answer is `invalid_argument` and names the field

### Requirement: Review and totals filters
The state `open` SHALL match all not `checked`. `needs_review: true` SHALL match the unmarked open ones dated from their source's `review_from`, or found by a re-request, any with a pending correction, changed evidence or an open late alert, but no hidden one. `counts_in_totals` SHALL be false for a reversal, a refunded, marked or hidden one, an internal transfer and a cancelled refund pair, in any state. With `false` both SHALL match the other rows that `marked_duplicate` and `hidden` leave.

#### Scenario: Older than the review start
- **WHEN** an open transaction that no re-request found is dated before its source's `review_from`
- **THEN** the state filter `open` returns it and `needs_review: true` does not

#### Scenario: Refunded
- **WHEN** a transaction is marked as refunded
- **THEN** `counts_in_totals: false` returns it and `counts_in_totals: true` does not

#### Scenario: Internal transfer
- **WHEN** a transaction without a base amount is in the category "internal transfer"
- **THEN** `counts_in_totals: false` returns it and counts it as unvalued, and `counts_in_totals: true` does neither

#### Scenario: Checked transaction with a correction
- **WHEN** a checked transaction dated before its source's `review_from` gets a proposed correction
- **THEN** `needs_review: true` and the state filter `checked` return it, and `needs_review: false` and the state filters `open`, `auto`, `suggested` and `unidentified` do not

#### Scenario: Marked duplicate with a correction
- **WHEN** a checked transaction marked as a duplicate gets a proposed correction that is withdrawn later
- **THEN** `needs_review: true` returns it until the withdrawal and not after it

#### Scenario: Changed evidence
- **WHEN** a checked transaction dated before its source's `review_from` gets changed evidence and is not hidden
- **THEN** `needs_review: true` returns it and `needs_review: false` does not

### Requirement: Transactions left out of the summary
A transaction that does not count in totals SHALL be in no group, in neither `other` nor `total`, and SHALL be in `left_out` exactly once, under the first reason that holds of `hidden`, `duplicate`, `reversal`, `refunded`, `refund_pair` and `internal_transfer`. Each reason that has transactions SHALL carry the same four figures as a group.

#### Scenario: Each reason
- **WHEN** a list with `transaction_ids` holds a purchase, an internal transfer, a reversal, a refunded purchase and a marked duplicate
- **THEN** only the purchase is in a group, each of the others is in `left_out` under its reason, and the counts of `total` and `left_out` add up to the number of rows of the list

#### Scenario: Several reasons
- **WHEN** a transaction in the category "internal transfer" also has the refunded mark
- **THEN** it is in `left_out` once, under `refunded`

#### Scenario: Marked duplicates hidden
- **WHEN** the same transactions are summed up without `transaction_ids` and without `marked_duplicate`, and then with `marked_duplicate: true`
- **THEN** the first summary has no reason `duplicate`, and the second has only that one

#### Scenario: Hidden transactions
- **WHEN** a hidden transaction that is also a marked duplicate is summed up with `hidden: true`, and then the same days without `hidden`
- **THEN** the first summary has it in `left_out` once, under `hidden`, and the second does not have it

### Requirement: Possible duplicates
When a new message has the same text in the same minute as a gone one and does not take over its record, every transaction SHALL stay, and the transactions of all recorded messages that count with that text and minute SHALL be flagged as possible duplicates of each other. This flag SHALL NOT change the state, the review or the totals of a transaction. It SHALL stay when the owner marks or unmarks one of them. Messages with the same text and minute of which none is gone SHALL NOT be flagged.

#### Scenario: Two identical imported messages
- **WHEN** two identical messages of one minute were imported and ingested, and LINE serves one copy
- **THEN** three transactions exist, the two old ones with their ids, and each names the other two as possible duplicates

#### Scenario: Copies in two refreshes
- **WHEN** LINE serves the second copy in a later refresh
- **THEN** four transactions exist and each names the other three

#### Scenario: Restored cache
- **WHEN** a fetched message is gone and an imported one with the same text and minute is new
- **THEN** both transactions exist and name each other

#### Scenario: Two equal payments
- **WHEN** LINE serves two messages with the same text in one minute and holds both
- **THEN** both transactions exist and neither is flagged

#### Scenario: Settled by the owner
- **WHEN** three transactions name each other as possible duplicates and the owner marks two of them as duplicates of the third
- **THEN** the third is the only one in the list, unchanged, and still names the other two in `possible_duplicates`

### Requirement: Transactions behind a figure
The answer SHALL carry `filter`, which selects exactly the transactions of `total`: that of the request with `date_from` and `date_to` in place of `period`, and with `counts_in_totals: true`. Each group SHALL carry `filter` with the fields that, put into the filter of the answer in place of its own, select exactly its transactions; a time bucket has its days there, a group inside another the fields of both. `report_period` is in "Refund pairs behind a figure". `other` SHALL carry none.

#### Scenario: Rows of each group
- **WHEN** `period: this_week` is broken down by each of the seven values and `list_transactions` is called with the filter of the answer and that of each group combined
- **THEN** it returns exactly the transactions of that group, the one without a value included, also when the next week has begun in between

#### Scenario: Request that names values
- **WHEN** the request names two accounts and a card of one of them and is broken down by `account`
- **THEN** the filter of the group replaces `accounts` and the card of the request stays, and both together list the transactions of the group

#### Scenario: Rows of a bucket and of an inner group
- **WHEN** a request is broken down by a time bucket, by a tag and a quarter, or by two values, and `list_transactions` is called with the filter of the answer and that of a bucket or an inner group combined
- **THEN** it returns exactly the transactions of that bucket or inner group

### Requirement: Rollback guard for new writes
With the guard `off`, every write that adds or changes a standalone account, its card or its source, and every call of `add_transactions` and `adjust_transactions`, in both forms and with every operation, also for LINE accounts, SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. All reads, and all writes to LINE records, settings and classification, SHALL work as with `on`.

#### Scenario: First standalone write
- **WHEN** the guard is `off` and an owner without a ledger adds a standalone account
- **THEN** the answer is `conflict` with the reason `writes_disabled`, and no settings, source or account exist

#### Scenario: Reads stay
- **WHEN** a ledger with a standalone account and a card is opened with the guard `off`
- **THEN** `get_source`, `list_sources`, `list_accounts`, `list_cards`, `ledger_status` and `list_transactions` answer as before, and `update_source`, `update_account`, `add_card` and `update_card` on the standalone records are refused with `writes_disabled`

#### Scenario: LINE writes stay
- **WHEN** the guard is `off` and an owner adds a LINE source, an account and a card, and changes them
- **THEN** all are stored

#### Scenario: Additions and adjustments
- **WHEN** a ledger with an added, a hidden and a LINE transaction is opened with the guard `off`
- **THEN** `add_transactions` to a LINE and to a standalone account, a hide and a restore are refused with `writes_disabled` and ask for no rate, the lists, the figures and the adjustment history are as before, the added transaction can still be answered, tagged and commented, and a repeated call with a stored key gets its answer

#### Scenario: Entries and refund pairs
- **WHEN** a ledger with a row added from a statement, a refund pair and an absent entry is opened with the guard `off`
- **THEN** an addition of the entry, also a repeat of a stored one with a new key, a `pair_refund` and an `unpair_refund` are refused with `writes_disabled`, fetch nothing and change nothing, and rows, links, pairs, hints, comparisons and figures are as before

### Requirement: Added transactions
Without a statement, `add_transactions` SHALL store the payments of `transactions`, 1 to 100 entries, with `account_id`, `date`, `description`, `direction`, `amount`, `currency` and optionally `card_id` and `time`, all or none. It SHALL require an `idempotency_key`. Each SHALL become one transaction with a lasting random id, the next sequence number in the order of the entries, the origin `manual` and one change entry `new`. No bank message SHALL be recorded for it, and LINE SHALL not be asked.

#### Scenario: Batch for both kinds of account
- **WHEN** an owner adds in one call a payment of 350.00 THB in cash to a standalone account with a time, one to a card of it without a time, and an incoming one to an account of a LINE source
- **THEN** the list has these three once each, in this order, with the account, the card, the day, the direction and the exact amount of their entries, the first with its instant and the others with `occurred_at: null`, and the ledger has no message more than before

#### Scenario: Two equal payments
- **WHEN** a call has two equal entries
- **THEN** two transactions with different ids are stored, and figures count both

#### Scenario: After a restart
- **WHEN** the server is restarted after an addition
- **THEN** the rows are listed with the same ids, values and revisions

### Requirement: Value of an added transaction
A transaction added by the owner's words SHALL get its base amount when it is stored: its own amount in the base currency, else the amount converted by the rules of a conversion. Before the write the server SHALL ask for the rates that are missing, within the limits and the waiting time of a refresh. Without a rate it SHALL be stored without a base amount and be valued late as any other, also under a standalone account. A call that is refused before the write SHALL ask for no rate.

#### Scenario: Converted at once
- **WHEN** the base currency is THB, the provider gives 33.835 for the day, and 10.00 USD are added
- **THEN** the row has `base_amount: "338.35"`, `rate: "33.835"` and `converted: true`

#### Scenario: Rate comes later
- **WHEN** the provider has no rate when 10.00 USD are added to a standalone account, and gives one when the list is read 30 minutes later
- **THEN** the row of the first answer has `base_amount: null` and its `unvalued` counts it, lists count it as unvalued until then, and afterwards it has the base amount, one `valued` entry after `new`, and `revision: 2`

#### Scenario: Refused call
- **WHEN** a call with an amount in USD names an account that the owner does not have
- **THEN** the provider is not asked

#### Scenario: Stop during the lookup
- **WHEN** the server stops while an addition waits for a rate
- **THEN** the lookup is ended, the payment is stored without a base amount, and only then the ledger closes

### Requirement: Revision of a transaction
The `revision` of a transaction SHALL start at 1 and rise by one with each change of its facts, its reversal mark, its base amount or its hidden flag, and with each link, unlink, assignment, revert, refund pairing or its undoing, and deletion of its linked statement. The link that comes with an addition SHALL not raise it. Answers, tags, comments, duplicate marks and merchant writes SHALL not change it.

#### Scenario: What changes it
- **WHEN** a transaction of a bank message is revised by a new read, then valued late, and then answered, tagged and commented
- **THEN** its revision is 2 after the first, 3 after the second, and stays 3

#### Scenario: Link and unlink
- **WHEN** a transaction with the revision 1 is linked and unlinked
- **THEN** its revision is 2 and then 3

### Requirement: Invalid adjustments
`invalid_argument` with the place in `details.field`, storing nothing, SHALL be: a missing `idempotency_key`; an empty list or more than 100 entries; an entry with a missing or an unknown field; an operation other than `hide`, `restore`, `assign`, `revert`, `pair_refund` and `unpair_refund`; an `expected_revision` that is not an integer of at least 1; a reason or evidence that is empty or above 500 characters; and a transaction named by two entries.

#### Scenario: Operation of a later release
- **WHEN** an entry has the operation `set_settlement` or `correct`
- **THEN** the answer is `invalid_argument` and names the operation, and the input schema in `tools/list` shows only the six operations

#### Scenario: No reason
- **WHEN** the second entry has a blank `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[1].reason"`

### Requirement: Automatic action of an entry
Each entry SHALL have `automatic_action` with `action`, `allowed` and `blocked_by`: `link` for a certain pair, `add` for `statement_only`, `null` for every other result. `allowed` SHALL be true only when there is an action and nothing blocks it. `link` SHALL carry out an allowed `link` without the owner; `add_transactions` SHALL carry out an allowed `add` without the owner, but for the day of "Entry without a purchase day".

#### Scenario: Nothing in the way
- **WHEN** an open statement without an overlap has a matched entry and one without any candidate, and all messages of the chat were read
- **THEN** the first has `link` and the second `add`, both allowed

#### Scenario: Result for the owner
- **WHEN** an entry is `ambiguous`, `description_difference`, `amount_difference` or `prior_decision`
- **THEN** its action is `null` and not allowed

### Requirement: Transactions without an entry
A transaction of the statement's sections with a day in the period that no entry names, also one that is unassigned or whose card is unclear, SHALL be `ledger_only`, or `prior_decision` when it is hidden, marked as a duplicate or linked elsewhere. A late alert of a transaction that is linked to the statement SHALL be there on any day. Without a period the days from the earliest to the latest day of an entry SHALL count.

#### Scenario: Card that the bill does not have
- **WHEN** the statement has only sections of cards, and the account has another card
- **THEN** the transactions of that card are in no result

### Requirement: Reasons of a transaction without an entry
A `ledger_only` transaction SHALL have the reasons `unassigned`, `card_unclear`, `authorization_hold` and `correction_pending` where they apply, `possible_double` for a late alert, and `near_cutoff` when its day is on or after the fifth day before the last day of the period.

#### Scenario: Unassigned alert without an entry
- **WHEN** an unassigned alert of the chat in the middle of the period fits no entry
- **THEN** it is `ledger_only` with the reason `unassigned`

#### Scenario: Last days of the period
- **WHEN** the period ends on 25 December and the card has an alert of 24 December that no entry names
- **THEN** it is `ledger_only` with the reason `near_cutoff`

### Requirement: Saved statements do not change spending
Saving, correcting and deleting a statement SHALL NOT add or change a transaction, a balance, a figure, a category or a comment, but for what "Transactions of a deleted statement" says of linked ones. A list or figure of transactions SHALL depend on a statement only through a link or an addition from it.

#### Scenario: Figures after a save
- **WHEN** a statement with purchases that the ledger does not have is saved, compared and then deleted without a link
- **THEN** `list_transactions`, `analyze_transactions` and `ledger_status` answer the same before, between and after

### Requirement: Base amount
Each stored transaction SHALL have an amount in the owner's base currency, or none. It SHALL be the billed amount of an entry that was added from a statement; else the transaction's own amount when that is in the base currency; else the amount the message states in the base currency, when the template captures `amount` and `currency`; else its converted amount. A balance or a difference of balances SHALL NOT be used as an amount.

#### Scenario: Base currency
- **WHEN** a transaction that was not added from a statement is in the base currency
- **THEN** its base amount equals its amount, it has no rate and `converted: false`, and the provider is not asked

#### Scenario: Stated by the message
- **WHEN** a message gives 10 USD and also an amount of 352.00 in the account currency THB, the base currency
- **THEN** the base amount is 352.00 with no rate and `converted: false`, and the provider is not asked

#### Scenario: Only a foreign amount and no rate
- **WHEN** a message gives a foreign amount and a balance, the balance before it is known, and there is no rate
- **THEN** the transaction has no base amount

### Requirement: History of links
Each link, unlink and deletion of a linked statement SHALL be kept in the history of the transaction as an adjustment, but for the link that comes with an addition, with `linked`, `date`, `occurred_at`, `account_id` and `card_id` before and after. The actor SHALL be `agent` for a pair linked without the owner's confirmation, else `owner`. The evidence of a link SHALL name the entry by its id, and no text of the bill SHALL be written by the server.

#### Scenario: History of a link
- **WHEN** a certain pair is linked, unlinked by the owner with a reason, and the transaction is listed with its history
- **THEN** it has `link` by `agent` with the entry id in its evidence and `unlink` by `owner` with the reason, each with the values before and after

#### Scenario: Added entry
- **WHEN** an entry is added from a statement, and the row is listed with its history
- **THEN** its history is empty and its revision 1, and an unlink adds the first entry and makes it 2

### Requirement: Invalid additions
A call without an `idempotency_key`, with an empty list or more than 100 entries, or with an entry that has a missing, unknown or invalid field, a saved entry id included, SHALL be `invalid_argument` with the place in `details.field`, such as `transactions[1].amount`, and store nothing.

#### Scenario: Each invalid value
- **WHEN** an entry has an amount that is `"0"`, `"-5"`, `"+5"`, `"5 THB"`, `"1,000.00"` or above `Number.MAX_SAFE_INTEGER` minor units; the currency `ABC`; the day 2026-02-30, 1999-12-31 or the day after tomorrow in the timezone of the source; the time `24:00` or `9:5`; the direction `both`; a blank description or one of 201 characters
- **THEN** each answer is `invalid_argument` and names that field of the entry

#### Scenario: Limits that are allowed
- **WHEN** an entry has the day 2000-01-01 or tomorrow in the timezone of the source, the time `23:59:59`, or a description of 200 characters
- **THEN** it is stored

#### Scenario: One bad entry
- **WHEN** the second of three entries has the amount `"10.005"` in THB, and the others are valid
- **THEN** the answer is `invalid_argument` with `details.field: "transactions[1].amount"`, and no transaction, rate or change entry is stored

#### Scenario: Number instead of a text
- **WHEN** an amount is the JSON number 350
- **THEN** the answer is `invalid_argument` and names the amount

#### Scenario: Card of another account
- **WHEN** an entry names an account and a card of another account of the owner
- **THEN** the answer is `invalid_argument` with `details.field: "transactions[0].card_id"`

#### Scenario: Statement entry
- **WHEN** an entry has a field for a saved statement entry
- **THEN** the answer is `invalid_argument`, names that field, and the input schema in `tools/list` shows none for an entry of `transactions`

### Requirement: Duplicate marks
`duplicates` of `classify_transactions` SHALL be a list of entries with a `transaction_id` and a `duplicate_of`. The id of another transaction of the owner that is not hidden, flagged or not, SHALL mark the first as a duplicate of it or point a marked one to it; `null` SHALL take the mark off. A mark SHALL change nothing else of either transaction, and write one trace entry set by `owner` and nothing to the change log. The server SHALL mark nothing by itself.

#### Scenario: Marked and unmarked
- **WHEN** an open transaction dated after `review_from` is marked as a duplicate of another one, and unmarked later
- **THEN** while marked it has the same state and category, `counts_in_totals: false` and `needs_review: false`, the row of the other one is unchanged but for a hint about the marked one, and after the second call its row is as it was before the first and needs review again

#### Scenario: Checked transaction
- **WHEN** a checked transaction that counts is marked and unmarked
- **THEN** it is `checked` with its category throughout, and the figures are the same before and after

### Requirement: Links and rejected pairings of a statement
An entry with a link to a transaction SHALL be `prior_decision` with the reason `linked`, whatever the facts, followed by `evidence_changed`, `correction_pending` and `possible_double` when they hold for the transaction, and have `link` with id and revision. A rejected pairing SHALL never be proposed again, and its transaction SHALL stay a candidate of the entry whatever its facts, so that the entry is not added by itself. Deleting a statement SHALL delete its links and rejected pairings.

#### Scenario: Linked before
- **WHEN** an entry is linked to a transaction with another amount and another day
- **THEN** the entry is `prior_decision` with the reason `linked` and names it, and no other entry does

#### Scenario: Rejected before
- **WHEN** the owner rejected the pairing of an entry with the only transaction that fits it
- **THEN** the entry is `prior_decision` with the reason `pairing_rejected`

#### Scenario: Rejected pairing of another day
- **WHEN** the owner rejected the pairing of an entry with a transaction ten days later, and nothing else fits the entry
- **THEN** the entry is `prior_decision` with the reason `pairing_rejected`, and no addition is allowed

#### Scenario: Rejected for one, linked to the other
- **WHEN** of two equal entries the pairing of the first with a transaction was rejected, and the second is linked to it
- **THEN** both are `prior_decision`, the first with the reason `pairing_rejected`, and no addition is allowed

#### Scenario: Statement deleted
- **WHEN** a statement with links and rejected pairings is deleted
- **THEN** none of them is left, and the facts of the transactions are unchanged

### Requirement: After a deletion
A deletion SHALL change no figure, and of transactions only the links, history and revision of linked ones, and SHALL overwrite the deleted rows in `bank.db`. A repeat of an earlier save with its key SHALL NOT store the statement again within the life of the key.

#### Scenario: Bytes of the file
- **WHEN** a statement with a link that was made by the agent, and without an addition, is deleted and the ledger is closed
- **THEN** `bank.db` has none of its descriptions and references in its bytes

#### Scenario: Late repeat of the save
- **WHEN** the save of a deleted statement is repeated with its key and arguments
- **THEN** the stored answer is returned, and the statement stays deleted
