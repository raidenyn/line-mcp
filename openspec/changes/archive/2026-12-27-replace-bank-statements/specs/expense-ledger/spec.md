## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, step 17 extends `ledger_transactions` and `ledger_statement_matches` and creates `ledger_decided_evidence`, step 18 creates `ledger_refund_pairs`, step 19 extends `ledger_statements` and `ledger_statement_entries` and creates `ledger_statement_overlap_reviews`, `ledger_schema_steps` records all nineteen steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 19 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 19 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 19 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 19 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 19 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 19 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 19 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 19 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 19 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 19 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 19 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 19 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 19 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 to 19 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only steps 16 to 19 run, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Database at step 16
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 16 with a transaction of a bank message, an added one and a saved statement
- **THEN** only steps 17 to 19 run, a copy `bank.db.before-step-17` with sixteen steps exists, no transaction has a purchase date, there is no evidence of a decision, and the values that all rows had are unchanged

#### Scenario: Database at step 17
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 17 with a purchase, a credit and a link
- **THEN** only steps 18 and 19 run, a copy `bank.db.before-step-18` with seventeen steps exists, there is no refund pair, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

#### Scenario: Database at step 18
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 18 with an open statement, a link, a rejected pairing and a refund pair
- **THEN** only step 19 runs, a copy `bank.db.before-step-19` with eighteen steps exists, no statement has a staged version, no entry is informational, no overlap is confirmed, and the values the statement, its entries, the matches, the transactions and the pair had are unchanged

### Requirement: Actions for statements
`reconcile_transactions` SHALL offer exactly the actions `preview`, `save`, `compare`, `link`, `unlink`, `list`, `get`, `delete`, `stage`, `activate`, `discard` and `confirm_overlap`. Any other action, such as adding, settling or closing, SHALL be `invalid_argument`, and no guide, skill or description SHALL offer one.

#### Scenario: Action of a later release
- **WHEN** `reconcile_transactions` is called with the action `add` or `replace`
- **THEN** the answer is `invalid_argument` and names the twelve actions

### Requirement: Form of an entry
An entry of a statement SHALL have `page`, `description`, `direction` (`debit` or `credit`) and `billed_amount`, and optionally `transaction_date`, `transaction_time`, `posting_date`, `original_amount` with `original_currency`, and `informational`, true for a line that the bill prints and does not post. `false` SHALL mean the same as leaving it out. A statement SHALL have at most 200 pages and 500 entries.

#### Scenario: Too many entries
- **WHEN** the sections have 501 entries together
- **THEN** the answer is `invalid_argument` and nothing is stored

#### Scenario: Half of an original amount
- **WHEN** an entry has `original_amount` without `original_currency`, or the reverse
- **THEN** the answer is `invalid_argument` with the path of the missing field

#### Scenario: Informational left out or false
- **WHEN** a saved statement is previewed again with `informational: false` in every entry
- **THEN** `save_as` is `unchanged`

### Requirement: Problems that make a draft
A statement with a problem SHALL be a `draft`, one without `open`. Problems SHALL be `missing_pages` with the `pages` up to `page_count` that were not read, `period_unknown` when the period is not complete, `incomplete_date` for an entry that is not informational, without a date or with one sent as `MM-DD`, and `balance_missing` for a section or the whole without an opening or closing balance. `place` SHALL name the part. One complete date of an entry SHALL be enough when the other is absent.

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

### Requirement: Posting date outside the period
A complete posting date of a posted entry outside a complete period SHALL give the warning `posting_outside_period` with the place of the entry, the date, and in `fits` the same month and day of another year that lies in the period, or `null`. It SHALL NOT make a draft. A transaction date outside the period SHALL give no warning.

#### Scenario: Wrong year
- **WHEN** the period is 2026-12-06 to 2027-01-05 and an entry sent on 2027-01-10 was posted on `2026-01-03`
- **THEN** `warnings` has the entry with `fits: "2027-01-03"`, and the state stays `open`

#### Scenario: Older purchase
- **WHEN** an entry was bought two months before the period and posted in it
- **THEN** there is no warning

### Requirement: Open statement is not replaced
A `save` SHALL never replace an open statement by a changed submission: `preview` SHALL answer `save_as: null`, no token for a save, and the statement, and `save` SHALL be `conflict` with `details.reason: "statement_open"` and its id. The answer SHALL name both ways, to stage the changed statement or to delete the saved one.

#### Scenario: Corrected amount of an open statement
- **WHEN** an open statement is saved again with another amount, also with its id and its current revision
- **THEN** the answer is `conflict` with the reason `statement_open`, and the version, its entries and their ids are unchanged

### Requirement: Overlapping statements
Two statements of an owner SHALL overlap when they share a card, or are of one account and one of them has a section for the account itself, and have the same statement date or periods with a common day. `preview`, `list` and `get` SHALL show the overlaps, and an overlap SHALL NOT prevent a save. `automatic_actions` SHALL be `{ allowed, blocked_by }`: not allowed while the statement is a draft or has an overlap that the owner has not confirmed, with `draft`, `overlap` or both in `blocked_by`.

#### Scenario: Common days
- **WHEN** a statement of card A for 1 to 31 December and one of card A for 31 December to 30 January are saved
- **THEN** both show the other in `overlaps`, and their `automatic_actions` is not allowed, blocked by `overlap`

#### Scenario: Other cards
- **WHEN** two statements of one account and one period have different cards and no section for the account itself
- **THEN** neither shows an overlap

#### Scenario: Overlap ends
- **WHEN** one of two overlapping open statements is deleted
- **THEN** the other has no overlap and its automatic actions are allowed

### Requirement: Contents of a saved statement
`get` SHALL return what was sent: the period with its basis, the currency, the page count and the pages, all balances in `checks`, and for each entry its `entry_id`, section, card, page, dates, time, description, direction, billed amount, original amount with its currency, and `informational: true` for such an entry. It SHALL also return the problems and warnings of that version and the list of all versions.

#### Scenario: Entry in another currency
- **WHEN** an entry with both dates, a time and an original amount of 10.00 USD is saved
- **THEN** `get` returns all of them as they were sent, with the page and an `entry_id`

#### Scenario: Date without a year in a draft
- **WHEN** a draft has an entry with the posting date `12-31`
- **THEN** `get` returns `12-31`, and no year is added

### Requirement: Retry keys of statement writes
A `save`, a `stage`, a `discard`, a `confirm_overlap`, a `link`, an `unlink`, a confirming `activate` and a confirming `delete` of `reconcile_transactions` SHALL follow the rules of "Idempotent writes": applied at most once per owner, tool and key within 24 hours, a repeat with the same arguments returns the stored answer before every check of the current state, and one with other arguments is `conflict`.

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

### Requirement: Rollback guard for statements
With the guard `off`, `save`, `stage`, `discard`, `confirm_overlap`, `link`, `unlink` and both calls of `activate` and `delete` of `reconcile_transactions` SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. `preview`, `compare`, `list` and `get` SHALL work as with `on`.

#### Scenario: Statements with the guard off
- **WHEN** a ledger with a draft and an open statement with a link is opened with the guard `off`
- **THEN** `save`, `link`, `unlink` and both calls of `delete` are refused with `writes_disabled` and change nothing, `preview`, `compare`, `list` and `get` answer as before, and a repeated call with a stored key gets its answer

#### Scenario: Reads of links with the guard off
- **WHEN** a ledger with a linked, an assigned and a retained purchase is opened with the guard `off`
- **THEN** `assign` and `revert` are refused with `writes_disabled`, and the rows, their links, overrides, history and filters are as before

#### Scenario: Replacement with the guard off
- **WHEN** a ledger with a staged version, a confirmed overlap and a reference is opened with the guard `off`
- **THEN** `stage`, `discard`, `confirm_overlap` and both calls of `activate` are refused with `writes_disabled` and change nothing, and `preview`, `compare`, `list` and `get` show the staged version, the confirmation and the reference as before

### Requirement: Kinds of transactions that are compared
Transactions of bank messages and added ones SHALL be compared alike, and hidden and marked transactions and those linked elsewhere SHALL be candidates too, within the limits of "Transactions that another decision holds" and "Hidden purchase that was added from a statement".

#### Scenario: Payment that the owner added
- **WHEN** the ledger has a payment that was added by hand with the card, day, amount and merchant of an entry
- **THEN** the entry is `matched` with it

### Requirement: Amounts that are not equal
But for "Transactions that another decision holds" and "Hidden purchase that was added from a statement", a transaction with another amount in the same currency SHALL be a candidate when its merchant agrees and it is within the days of a pair, or when its amount is within 10 % of that of the entry. It SHALL never be a certain pair. The days for the 10 % SHALL be those of a pair when a purchase date is printed, else all days of the search.

#### Scenario: Other amount
- **WHEN** the only transaction near an entry has its day, card and merchant, and another amount in the same currency, and no other entry fits it
- **THEN** the entry is `amount_difference` and names it

#### Scenario: Near amount without a merchant
- **WHEN** the bill prints 3,495.00 THB only, and an alert of that day over 3,485.00 THB names no merchant
- **THEN** the entry is `ambiguous` with the reasons `amount_differs` and `merchant_missing`

### Requirement: Amounts that cannot be compared
But for "Transactions that another decision holds" and "Hidden purchase that was added from a statement", a transaction in another currency than the original one of the entry SHALL be a candidate when its merchant agrees, when it has no value in the base currency, or when that value is within 10 % of the billed amount. It SHALL never be a certain pair. The days SHALL be those of a pair when a purchase date is printed, else all days of the search.

#### Scenario: Estimated baht
- **WHEN** a bill prints 100.00 USD billed as 3,495.00 THB, and the alert of that day and merchant is 3,485.00 THB
- **THEN** the entry is `ambiguous` with the reason `currency_differs` and names the alert

#### Scenario: Foreign alert without a value
- **WHEN** an alert in another currency has no base amount yet and another merchant text than an entry of that day
- **THEN** the entry is not `statement_only`

### Requirement: Blocked for the whole statement
No action SHALL be allowed for a draft (`draft`), a statement with an overlap that the owner has not confirmed (`overlap`), a source whose last fetch failed (`refresh_failed`), and a chat that was never caught up or not up to today or the last day of the search (`not_caught_up`). `automatic_actions` SHALL name these codes.

#### Scenario: Overlap
- **WHEN** an open statement overlaps with another one and an entry has an equal alert
- **THEN** the entry is `matched`, and no action of the statement is allowed, blocked by `overlap`

#### Scenario: Failed fetch
- **WHEN** the fetch of the chat fails
- **THEN** the comparison is answered from the ledger with the error of the source, and no action is allowed, blocked by `refresh_failed`

#### Scenario: Not up to date
- **WHEN** the last successful catch-up of the chat was before the last day of the search and before today
- **THEN** no action is allowed, blocked by `not_caught_up`

#### Scenario: Standalone account
- **WHEN** a statement of a standalone account is compared
- **THEN** nothing is fetched, and no code about messages, a fetch or an unknown card appears

### Requirement: Arithmetic of the linked transactions
The answer SHALL have the arithmetic of the bill in `extracted`, as `get` shows it, and apart from it in `linked` the same formula over the base amounts of the linked transactions, with the numbers of entries, of linked entries and of linked transactions without a value. A proposed pair SHALL NOT count as linked. Informational entries and their references SHALL count in none of these sums and numbers.

#### Scenario: Nothing linked
- **WHEN** a statement with matched entries and no link is compared
- **THEN** `extracted` has the difference 0.00, and `linked` has debits and credits of 0.00 and 0 linked entries

#### Scenario: One entry linked
- **WHEN** an entry of 50.00 is linked to a transaction with the base amount 50.00
- **THEN** `linked` has debits of 50.00 in that section and one linked entry

### Requirement: Comparison token
`compare` SHALL answer a `comparison_token` that covers the statement with its revision and version, the overlapping statements with theirs and whether each overlap is confirmed, the scope, the gaps, every result with all its candidates and their revisions, the links with theirs, the messages that block and the arithmetic. It SHALL differ as soon as one of these does.

#### Scenario: New alert
- **WHEN** an alert that fits an entry is stored after a comparison
- **THEN** the next comparison has another token

#### Scenario: Changed coverage
- **WHEN** a statement that overlaps is saved, or a draft gets its next version
- **THEN** the next comparison has another token

#### Scenario: Linked entry
- **WHEN** an entry is linked or unlinked after a comparison
- **THEN** the next comparison has another token

### Requirement: Linking entries of a statement
`reconcile_transactions` `link` SHALL tie entries of the current version of a saved statement to transactions of the owner. It SHALL take `statement_id`, `comparison_token`, `idempotency_key` and `links`, 1 to 500 pairs of `entry_id` and `transaction_id`, and store all pairs or none. An entry SHALL have at most one linked transaction, and a transaction at most one linked entry over all statements. A reference of an informational entry SHALL be no link of the transaction.

#### Scenario: Certain pairs
- **WHEN** a comparison gives two entries as `matched` with `link` allowed, and one call links both with its token
- **THEN** both transactions have a link, the next comparison has both entries as `prior_decision` with the reason `linked` and their `link`, and the number of transactions is as before

#### Scenario: Purchase on two bills
- **WHEN** a transaction is linked to an entry of one statement, and an entry of another statement that does not overlap is to be linked to it with the owner's confirmation
- **THEN** the answer is `conflict` with the reason `transaction_linked` and the id of the first statement, and the first link stays

#### Scenario: One pair does not fit
- **WHEN** one call has a certain pair and a pair with a transaction of another card
- **THEN** the answer is `conflict` with `wrong_account` for the second in `details.refused`, and neither is linked

### Requirement: Statements that cannot be linked
A `link` for a draft or for a statement with an overlap that the owner has not confirmed SHALL be `conflict` with `details.reason: "blocked"` and the codes in `details.blocked_by`, also for pairs that the owner confirmed.

#### Scenario: Overlap
- **WHEN** a statement overlaps another one, and a matched pair of it is sent with and without `owner_confirmed`
- **THEN** both answers are `conflict` with `blocked_by: ["overlap"]`, and nothing is stored

#### Scenario: Draft
- **WHEN** the owner confirms a pair of a draft
- **THEN** the answer is `conflict` with `blocked_by: ["draft"]`

## ADDED Requirements

### Requirement: Staging a changed statement
`reconcile_transactions` `stage` SHALL keep a changed submission of an open statement as its staged version. It SHALL take `statement`, `statement_id`, `expected_revision`, `validation_token` and `idempotency_key`, all required. The version in force SHALL stay in force for every read, comparison, link and addition, and no transaction, link or figure SHALL change.

#### Scenario: Corrected amount
- **WHEN** an open statement with a link is previewed and staged with another amount in one entry
- **THEN** `get` without a `version_id` returns the entries of the version in force, `staged` names the new one, `get` with its `version_id` returns the changed entry, and `compare`, `link`, `unlink` and `add_transactions` go on with the version in force

#### Scenario: Staged with a problem
- **WHEN** the changed statement lacks a page
- **THEN** it is staged with the state `draft` and `missing_pages`, and the statement stays `open`

#### Scenario: Staged again
- **WHEN** a second changed submission is staged
- **THEN** it takes the place of the first as the staged version, the first stays readable by its `version_id`, and the same submission staged once more is answered with `reused: true` and stores nothing

### Requirement: Preview of a changed open statement
`preview` SHALL answer `replacement`, which is `null` except for a changed submission of an open statement. There it SHALL have `save_as`, `staged` or, when this content is staged already, `unchanged`, and the `validation_token` that `stage` needs.

#### Scenario: Another amount
- **WHEN** a statement is previewed that matches an open one and has another amount
- **THEN** `save_as` and `validation_token` are `null`, and `replacement` has `save_as: "staged"` and a token

#### Scenario: Nothing to replace
- **WHEN** a new statement, a changed draft and an unchanged open statement are previewed
- **THEN** `replacement` is `null` in each answer

### Requirement: Answer of staging
The answer of `stage` SHALL have the `statement_id`, its new `revision`, `reused`, the ids of the statements that the staged version overlaps, and `staged` with `version_id`, `version`, `state`, `problems` and `created_at`.

#### Scenario: First staged version
- **WHEN** a corrected bill is staged for a statement with one version
- **THEN** `staged` has the version 2 and the state `open`, `reused` is false, and the `revision` is higher by one

### Requirement: Refusals of staging
A `stage` that does not fit SHALL store nothing and be answered with the first that holds: `writes_disabled`; the refusals of a save for account, cards, days and `billing_currency`; `statement_exists`; `conflict` with `statement_draft` when the version in force is a draft; `reused: true` for the content that is staged; `conflict` with `statement_unchanged` for the content in force; another revision, with `current_revision`; `stale_token`.

#### Scenario: Changed in between
- **WHEN** the statement got a new revision, or another statement that overlaps was saved, after the preview
- **THEN** `stage` is `conflict` with `current_revision` in the first case and `stale_token` in the second, and stores nothing

#### Scenario: Draft
- **WHEN** a draft is named
- **THEN** the answer is `conflict` with `statement_draft`, and the draft is corrected with `save` as before

#### Scenario: Token of a save
- **WHEN** `stage` has a token that is not the one of `replacement`
- **THEN** the answer is `conflict` with `stale_token`

### Requirement: Identity of a staged version
A staged version MAY have another date, reference, period or other cards than the version in force, and SHALL NOT have another account. The statement SHALL take them only when the version is activated.

#### Scenario: Corrected statement date
- **WHEN** a version with another statement date is staged, listed, and then activated
- **THEN** the statement has the old date in the list before the switch and the new one after it, under the same `statement_id`

#### Scenario: Date of another statement
- **WHEN** the changed statement has the account, date, cards and reference of another saved one
- **THEN** `stage` is `conflict` with `statement_exists`

### Requirement: Staged version of a statement
`list` and `get` SHALL show `staged` only while a version is staged. `discard` SHALL take `statement_id`, `version_id`, `expected_revision` and `idempotency_key`, all required, and take the staged version away without changing anything else but the revision of the statement; the version stays readable. A version that is not the staged one SHALL be `conflict` with `nothing_staged`. A deletion SHALL remove staged versions too and count them.

#### Scenario: Discarded
- **WHEN** a staged version is discarded
- **THEN** the statement has no `staged` and a revision higher by one, its entries, links and comparison results are as before, and `activate` is `conflict` with `nothing_staged`

#### Scenario: Other version
- **WHEN** `discard` names a version that was replaced by a newer staged one
- **THEN** the answer is `conflict` with `nothing_staged`, and the newer one stays staged

### Requirement: Unchanged entries of two versions
An entry SHALL be unchanged when both versions have the same number of entries with its card, dates, time, description, direction, billed amount, original amount and currency, and kind. Its page and its place in the statement SHALL NOT count. Where the number of such equal entries differs, none of them SHALL be taken for unchanged, and no entries SHALL be paired by their order.

#### Scenario: Other page and order
- **WHEN** a statement is staged with the same entries on other pages and in another order, and one entry more
- **THEN** all entries but the new one are unchanged

#### Scenario: One of three equal entries is gone
- **WHEN** the version in force has three equal coffees with a link each and the staged one has two
- **THEN** all three links need the owner with the reason `entries_alike`, and both new entries are candidates of each

#### Scenario: Equal entries on two cards
- **WHEN** two cards have an equal coffee each, and the staged version has only that of the second card
- **THEN** the link of the second card is kept, and the link of the first needs the owner and does not have the other coffee as a candidate

### Requirement: Review of a staged version
The first call of `activate`, with `statement_id` and optionally `limit` and `cursor`, SHALL fetch new messages as `compare` does and change nothing else. It SHALL answer each link and reference that needs the owner with its `reasons`, its entry, its transaction and at most ten candidates with their total, every other entry that is removed, and every added entry, also one that is a candidate.

#### Scenario: Changed, dropped and new entries
- **WHEN** of three linked entries one keeps, one gets another posting day and one is missing in the staged version, which also has one new entry and lacks one that was never linked
- **THEN** one link is kept, two need the owner with `entry_changed`, the changed entry is the candidate of its link, and the unlinked removed entry, the changed entry and the new one are items of their own

#### Scenario: Nothing changes by looking
- **WHEN** `activate` is called with the `statement_id` only
- **THEN** the version in force, its links, the transactions, the figures and all revisions are as before

#### Scenario: Several pages
- **WHEN** a review has more items than `limit`, and the statement or a link changes between two pages
- **THEN** the pages before the change give each item once, and the next one is `conflict` with `stale_token`

### Requirement: Summary of a review
Each page of a review SHALL also have both versions with their dates, cards, state and problems; the numbers of unchanged, removed and added entries and of kept links; the `overlaps` of the staged version, `reviewed` or not; `blocked_by`; `current_revision`; and a `confirm_token`, which is `null` while the staged version is a draft.

#### Scenario: Corrected period
- **WHEN** a version with another period and one more entry is staged and reviewed
- **THEN** both periods are in the answer, `changes` has one added entry and no removed one, and there is a `confirm_token`

### Requirement: Links that need the owner
A link SHALL be kept without a decision only when its entry is unchanged and its transaction still says what it said when it was linked. Every other link SHALL need a decision, with the reasons `entry_changed` or `entries_alike`, and `evidence_changed`. A reference SHALL need one only for its entry.

#### Scenario: Message read anew
- **WHEN** the entry of a link is unchanged and a new template reads another amount from the message of its transaction
- **THEN** the link needs the owner with the reason `evidence_changed`

### Requirement: Activating a staged version
The confirming call of `activate` SHALL have `confirm_token`, `expected_revision`, `reason` and `idempotency_key` together, and where needed `decisions` and `overlap_ids`. It SHALL put the staged version in force and settle all links in one database transaction, or change nothing. It SHALL NOT add, delete or hide a transaction.

#### Scenario: Switch with decisions
- **WHEN** the owner moves the link of a changed entry, drops the link of a missing one and confirms
- **THEN** the staged version is in force, the kept and the moved transaction are linked to its entries, the dropped one is in lists and totals without a link, and the number of transactions is as before

#### Scenario: Interrupted
- **WHEN** any write of the switch fails, or the server stops in the middle of it
- **THEN** the previous version with all its links and transactions is as before, and the same call succeeds later

#### Scenario: Purchase added from the bill
- **WHEN** a purchase was added from an entry that the staged version keeps, and entries are added after the switch, also by a repeat of the first addition with its key or with old entry ids
- **THEN** the ledger has this purchase once

### Requirement: Decisions of the owner about links
`decisions` SHALL have 1 to 500 elements: `{ link_id, entry_id }` moves the link or reference to that entry of the staged version, and `{ link_id, drop: true }` ends it. Every link that needs the owner SHALL have one. The answer SHALL have both versions, the new revision, the number of kept links, `moved` and `dropped` with their transactions, and the confirmed overlaps.

#### Scenario: Nothing to decide
- **WHEN** all links are kept and the call has no `decisions`
- **THEN** the version switches, `kept` has their number, and `moved` and `dropped` are empty

### Requirement: Moved and kept links
A moved link SHALL be judged as if its transaction had no link, and then lay the day of the new entry over it as "Purchase date of a link" and "Account set by a link" say. A kept or moved link SHALL have a new `link_id`, and taking it back SHALL give the transaction what it had before its first link. An `unlink` with a `link_id` of an earlier version SHALL be `conflict` with `stale_link`.

#### Scenario: Corrected day
- **WHEN** a link that set the purchase day 10 December is moved to the entry corrected to 11 December, and later taken back
- **THEN** the row shows 11 December after the switch, and after the unlink the day and account that the message says

#### Scenario: Corrected card
- **WHEN** an unassigned alert was linked to an entry of card A, and the corrected entry is on card B
- **THEN** the move is accepted, and the row is on card B

#### Scenario: Unlink of before the switch
- **WHEN** an `unlink` with the `link_id` of before the switch arrives after it, with the current comparison token
- **THEN** the answer is `conflict` with `stale_link`, and the new link stays

### Requirement: History of a switch
A moved link SHALL be kept in the history of its transaction as `relink` by `owner`, with the id of the new entry, the reason of the switch, and `linked`, day, instant, account and card before and after, and raise its revision by one. A dropped one SHALL be kept as `unlink`. A kept link and a reference SHALL change neither history nor revision.

#### Scenario: Moved and kept
- **WHEN** a switch moves one link to a changed entry and keeps another
- **THEN** the first transaction has a `relink` with `linked: true` before and after and a revision higher by one, and the history and revision of the second are as before

### Requirement: Dropped links
A dropped link SHALL end as an unlink does: the transaction gets back what it had before the link, and stays in lists and totals. `dropped` SHALL have `still_counted: true` for a transaction that was added from a statement and is neither hidden nor marked as a duplicate, and the review SHALL name such a one with `added_from_statement: true`.

#### Scenario: Purchase that the corrected bill does not have
- **WHEN** a purchase was added from an entry, the corrected bill does not have it, and the owner drops the link
- **THEN** the purchase is listed and counted as before, and the answer says `still_counted: true`

#### Scenario: Misread amount
- **WHEN** a purchase of 1,000.00 was added from a misread entry, its link is dropped for a corrected entry of 100.00, and the owner hides the purchase
- **THEN** the corrected entry is `statement_only` and can be added, and the totals have 100.00

#### Scenario: Misread card
- **WHEN** a purchase was added on card A, and the corrected bill has it on card B
- **THEN** a move is refused with `wrong_account`, and after the drop and a `hide` the entry of card B is `statement_only`

### Requirement: Rejected pairings after a switch
A rejected pairing SHALL stay with an unchanged entry. One whose entry is not unchanged SHALL become a rejected pairing with each new or changed entry that could be paired with the transaction, but for the one the transaction is linked to then, and a dropped link also with its own entry when that is unchanged. A rejected pairing of an informational entry SHALL stay only with an unchanged one.

#### Scenario: Only the description changed
- **WHEN** the owner took the link of an entry back, and the staged version corrects the description of that entry
- **THEN** after the switch the entry is `prior_decision` with `pairing_rejected`, and is not linked without the owner

### Requirement: Entries that could be paired after a switch
An entry could be paired with a transaction when it is posted, of a card that is or could be that of the transaction, with the same direction, original amount and currency, and the day is within the days of a pair. Card and day SHALL be taken both as the transaction shows them and as it would show them without its link, and one of the two SHALL be enough.

#### Scenario: Transaction linked to another entry
- **WHEN** an alert of 11 December was rejected for the entry of 10 December and linked to one of 12 December, the first gets another description by a switch, and the link is then taken back
- **THEN** the first entry still has the alert as `pairing_rejected`

#### Scenario: Other amount after the drop
- **WHEN** a link is dropped for a corrected entry with another original amount
- **THEN** the two are no rejected pairing

### Requirement: Refused activations
A confirming `activate` that does not fit SHALL change nothing and be `conflict` with the first reason that holds: `writes_disabled`; another revision, with `current_revision`; `nothing_staged`; `blocked` for a staged draft; `statement_exists`; `stale_token`; `not_in_review` for a decision about a kept link; `undecided` with the `link_ids` that have no decision; `overlap_unreviewed` with the `statement_ids`; and moves that do not fit.

#### Scenario: Decision missing
- **WHEN** two links need the owner and the call decides about one
- **THEN** the answer is `conflict` with `undecided` and the `link_id` of the other

#### Scenario: Staged draft
- **WHEN** the staged version lacks a page
- **THEN** the review has `blocked_by: ["draft"]` and no token, and a confirming call is `conflict` with `blocked`

### Requirement: Moves that do not fit
A move that does not fit SHALL be named in `details.refused` with `field`, `link_id`, `entry_id`, `transaction_id` and the first `reason` that holds of `entry_linked`, `other_kind` (a link to an informational entry, or a reference to a posted one), `wrong_account`, `hidden`, `marked_duplicate`, `correction_pending`, `direction_differs` and `amount_differs`. Another billed amount alone SHALL be no refusal.

#### Scenario: Other original amount
- **WHEN** a link of 3,485.00 THB is to move to an entry of 3,495.00 THB
- **THEN** the answer is `conflict` with `amount_differs` in `details.refused`, and the previous version stays in force

#### Scenario: Other billed amount
- **WHEN** a purchase of 10.00 USD is linked and the corrected entry has the same original amount and another billed one
- **THEN** the link can be moved, the amounts of the transaction stay, and the comparison shows the difference as its settlement

#### Scenario: Two moves to one entry
- **WHEN** a decision names an entry that a kept link has
- **THEN** the answer is `conflict` with `entry_linked`

### Requirement: Stale activation
The `confirm_token` SHALL cover the statement with its revision, the staged version, every link and reference with its transaction, the rejected pairings, and the overlaps with their revisions and confirmations. A confirming `activate` SHALL fetch new messages first and work the review out again in the transaction of the switch; with another token it SHALL be `conflict` with `stale_token`.

#### Scenario: Link after the review
- **WHEN** an entry of the version in force is linked, or a linked transaction changes, after the review
- **THEN** the call is `conflict` with `stale_token`, and the previous version stays in force with that link

#### Scenario: Two agents
- **WHEN** two confirming calls with different keys carry the same token
- **THEN** the first switches, and the second is `conflict` with the `current_revision`

#### Scenario: Staged anew
- **WHEN** another version is staged after the review
- **THEN** the call is `conflict` with the `current_revision`, and nothing switches

### Requirement: Confirming an overlap
`confirm_overlap` SHALL record that the owner looked at overlapping statements and they are different bills. It SHALL take `statement_id`, `comparison_token`, `overlap_ids`, `reason` and `idempotency_key`, all required, and fetch nothing. A confirming `activate` SHALL do the same for the staged version with `overlap_ids`.

#### Scenario: Common day
- **WHEN** two open bills of one card share a day, a matched pair of the first is refused as blocked by `overlap`, and the owner confirms the overlap
- **THEN** the pair can be linked, the automatic actions of both are allowed, and both show the other with `reviewed: true`

#### Scenario: Stale comparison
- **WHEN** the other statement changed after the comparison
- **THEN** `confirm_overlap` is `conflict` with `stale_comparison`, and the overlap still blocks

### Requirement: Confirmed overlap
A confirmed overlap SHALL still be shown, with `reviewed: true`, and block neither statement. It SHALL hold only while account, cards, statement date and period of both are those it was given for.

#### Scenario: Coverage changes
- **WHEN** one of the two is replaced by a version with another period that still shares a day, without `overlap_ids`
- **THEN** the `activate` is `conflict` with `overlap_unreviewed`, and with the id of the other it succeeds

#### Scenario: Entries change only
- **WHEN** one of the two is replaced by a version with the same coverage and another entry
- **THEN** the confirmation still holds

### Requirement: Comparison of an informational entry
An informational entry SHALL be `prior_decision` with the reason `informational`, no action and no gap, and SHALL never be paired, linked by itself or added. It SHALL name the transaction it refers to, with `referenced`, else the transactions that are not hidden and would be its candidates by their amounts as in "Transactions that another decision holds". Those SHALL stay candidates of every other entry.

#### Scenario: Purchase of the last bill
- **WHEN** a purchase of 3,485.00 is linked to the first bill, and the second bill prints it again as informational
- **THEN** the entry is `prior_decision` with `informational` and names the purchase, no addition is allowed, and `add_transactions` refuses it with `not_addable`

#### Scenario: Purchase that is missing
- **WHEN** no transaction fits an informational entry
- **THEN** it is `prior_decision` with `informational` and names none

### Requirement: Transactions that only an informational entry names
For "Results of a comparison" and "Transactions without an entry" a transaction that only an informational entry names SHALL count as named by no entry, and the days of an informational entry SHALL not count.

#### Scenario: Alert that is only restated
- **WHEN** an unlinked alert in the period fits an informational entry and no posted one
- **THEN** the informational entry names it, and it also has the result `ledger_only` of its own

### Requirement: Reference of an informational entry
`link` with `owner_confirmed` and a reason SHALL let an informational entry refer to one transaction, also one that is linked to another entry, and change nothing of the transaction: no day, account, revision, history or `statement_links`. The refusals of "Pairs that cannot be linked" SHALL hold but for `transaction_linked`. Without the confirmation the pair SHALL be `not_certain`. `unlink` SHALL take the reference back.

#### Scenario: Two bills, one purchase
- **WHEN** a purchase is linked to the first bill and the second refers to it
- **THEN** the purchase is in the totals once, its row names the link of the first bill only, and its revision is as before

#### Scenario: Reference taken back
- **WHEN** the reference is taken back
- **THEN** the entry has the reason `informational` without `referenced`, and the link of the first bill stays

#### Scenario: Reference at a switch
- **WHEN** a version is activated that keeps one informational entry with a reference and prints another one as posted
- **THEN** the first reference is kept, and that of the second needs the owner, who can only drop it: a move is refused with `other_kind`

### Requirement: Transactions that another decision holds
A transaction linked to an entry of another statement, or marked as a duplicate of such a one, SHALL be a candidate only when it has the original amount and currency of the entry, or, on the days that "Amounts that are not equal" gives, when its amount is within 10 % of that of the entry in the same currency, its base amount within 10 % of the billed one in another, or no base amount is there to compare. Its merchant alone SHALL NOT make it one.

#### Scenario: Adjustment posted by a later bill
- **WHEN** a purchase of 3,485.00 is linked to the first bill, and the second bill posts 10.00 with its merchant and day
- **THEN** the second entry is `statement_only`, can be added, and the ledger has both postings, each linked to its own bill

#### Scenario: Adjustment of a foreign purchase
- **WHEN** a purchase of 100.00 USD with the base amount 3,485.00 THB is linked to the first bill, and the second bill posts 10.00 THB with its merchant and day
- **THEN** the second entry is `statement_only`

#### Scenario: Same purchase posted twice
- **WHEN** the second bill posts an entry with the amount and day of the purchase that is linked to the first
- **THEN** the entry is `prior_decision` with `linked_elsewhere`, and no addition is allowed

### Requirement: Hidden purchase that was added from a statement
A hidden transaction that was added from a statement SHALL be a candidate only of an entry of its own card with exactly its original amount and currency, or by a rejected pairing, whatever "Candidates of an entry" and "Scope of a comparison" say of other transactions.

#### Scenario: Corrected amount near the wrong one
- **WHEN** a hidden purchase of 1,050.00 was added from a statement, and an entry has its merchant, day and card and 1,000.00
- **THEN** the entry is `statement_only`

#### Scenario: Same amount
- **WHEN** the entry has 1,050.00
- **THEN** it is `prior_decision` with the reason `hidden`

### Requirement: Replacements are private to their owner
A statement, a version, an entry, a link or an overlapping statement that this owner does not have SHALL be `not_found` in `stage`, `activate`, `discard` and `confirm_overlap`, alike whether it belongs to another owner or to nobody, with its place in `details.field` and without the sent id, and nothing SHALL change. No answer, token or review of one owner SHALL name or depend on a record of another.

#### Scenario: Records of another owner
- **WHEN** owner B names a statement, a staged version, a link, an entry or an overlap of owner A in one of the four actions
- **THEN** the answer is the one for an id that nobody has and both ledgers are unchanged: `not_found`, but `conflict` with `nothing_staged` for a `version_id` given to `discard` with a statement of B

### Requirement: Invalid replacements
These SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing: a missing argument or one that the action does not use; only some of the four arguments of a confirming `activate`; `decisions` or `overlap_ids` without them, and `limit` or `cursor` with them; and a reason that is empty, above 500 characters or holds a full card number.

#### Scenario: Half of a confirmation
- **WHEN** `activate` has a `confirm_token` and no `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "reason"`
### Requirement: Invalid decisions about links
`decisions` or `overlap_ids` that are no list, empty or too long (500 and 100), an element with a missing or an unknown field, with both `entry_id` and `drop`, or with a `drop` that is not `true`, and a link, an entry or a statement named twice SHALL be `invalid_argument` with the place in `details.field`, before any fetch, and store nothing.

#### Scenario: Both decisions
- **WHEN** the second decision has `entry_id` and `drop: true`
- **THEN** the answer is `invalid_argument` with `details.field: "decisions[1].drop"`

#### Scenario: One link twice
- **WHEN** two decisions name one link
- **THEN** the answer is `invalid_argument` with `details.field: "decisions[1].link_id"`

### Requirement: Private texts of a replacement
No text of a bill or of the owner that `stage`, `activate` or `confirm_overlap` gets SHALL be written to the log, and no refusal SHALL repeat a value that was sent.

#### Scenario: Refused reason
- **WHEN** a reason holds a full card number
- **THEN** neither the answer, the log nor the ledger has it

### Requirement: Sums of a statement with informational entries
An informational entry SHALL count in no debit, credit or balance of a statement.

#### Scenario: Restated purchase
- **WHEN** a bill whose posted entries fit its balances also has an informational entry of 3,485.00
- **THEN** `problems` is empty, and `checks` has the sums of the posted entries only

