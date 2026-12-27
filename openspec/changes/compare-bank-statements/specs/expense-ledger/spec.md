## ADDED Requirements

### Requirement: Comparing a statement
`reconcile_transactions` `compare` SHALL compare the current version of a saved statement of the owner, draft or open, with the ledger. It SHALL first fetch new messages of the source of the statement's account, as `list_transactions` does, and answer from what is stored when the fetch fails. It SHALL store nothing but what the fetch brings: no transaction, link, statement, revision, category, comment or figure changes because of a comparison.

#### Scenario: First comparison
- **WHEN** an owner compares a statement of a LINE account while LINE has a new alert that a template reads
- **THEN** the alert is stored as a transaction and takes part in the comparison

#### Scenario: Facts stay
- **WHEN** a statement is compared twice and no new message came
- **THEN** both answers have the same results, counts and token, and the transactions, figures, statements and revisions are as before

#### Scenario: Unknown statement
- **WHEN** `compare` has a `statement_id` that the owner does not have
- **THEN** the answer is `not_found` and nothing is fetched

#### Scenario: Not set up
- **WHEN** an owner without a source calls `compare`
- **THEN** the answer is `setup_required`

### Requirement: Results of a comparison
Every entry of the version SHALL have exactly one result of `matched`, `settlement_difference`, `description_difference`, `amount_difference`, `ambiguous`, `statement_only` and `prior_decision`. Every transaction in scope that no entry names SHALL have a result of its own, `ledger_only` or `prior_decision`.

#### Scenario: One of each
- **WHEN** a statement has an entry with one equal alert, one without any transaction and one with two equal alerts, and the card has one more transaction in the period
- **THEN** the results are `matched`, `statement_only`, `ambiguous` with the reason `several_candidates` and both transaction ids, and `ledger_only`

### Requirement: Evidence of a result
Each result SHALL have the entry with its id, the transactions with their ids and revisions, at most ten and their total number, the messages that block it, at most five and their total number, and reasons. An `ambiguous` result SHALL always have a reason. `counts` SHALL give the number of each result over all pages.

#### Scenario: Long list of candidates
- **WHEN** an entry has more than ten candidates
- **THEN** ten are shown and `transactions_total` gives their number

### Requirement: Raw text in a comparison
A transaction of a comparison SHALL have the text of its bank message only with `include_raw_text`. A message that blocks an action SHALL always be shown with its text. Both SHALL be at most 500 characters.

#### Scenario: Without the option
- **WHEN** `compare` is called without `include_raw_text`
- **THEN** no transaction has a `raw_text`, and with it each transaction of a bank message has one

### Requirement: Scope of a comparison
Only transactions of the source of the statement's account SHALL be compared. A transaction of the section's card SHALL count as its own; for a section without a card, one of the account without a card. A transaction that belongs to no record, and one of the account where exactly one side has a card, SHALL be a candidate only, with the reason `unassigned` or `card_unclear`, and never be a pair. A transaction of another account or another card SHALL be neither.

#### Scenario: Transfer on another account
- **WHEN** a bill has a payment of 5,000.00 and the ledger has a transfer of 5,000.00 of the same day on the owner's savings account
- **THEN** the entry does not name the transfer, whatever its direction

#### Scenario: Two cards
- **WHEN** a statement has sections for two cards, and both have an entry and an alert of the same day and amount
- **THEN** each entry is matched with the alert of its own card

#### Scenario: Unassigned alert
- **WHEN** an alert of the same chat with an identifier of no record has the day and amount of an entry
- **THEN** the entry is `ambiguous` with the reason `unassigned`

#### Scenario: Alert without a card
- **WHEN** an alert of the account names no card and has the day and amount of an entry of a card section
- **THEN** the entry is `ambiguous` with the reason `card_unclear`

### Requirement: Candidates of an entry
Candidates SHALL be searched from 5 days before to 5 days after a printed purchase date, and from 45 days before to 5 days after the posting date when no purchase date is printed, also outside the period of the statement. A transaction of the same direction in these days SHALL be a candidate when it has the original currency and amount of the entry, whatever its merchant. An entry with a candidate SHALL NOT be `statement_only`.

#### Scenario: Purchase before the period
- **WHEN** an entry posted on the first day of the period has a purchase date three days earlier, and the ledger has its alert of that day
- **THEN** the entry is `matched` with that alert

#### Scenario: Four days apart
- **WHEN** the only transaction with the amount of an entry is four days from its purchase date
- **THEN** the entry is `ambiguous` with the reason `date_differs`, also when the merchant is another

#### Scenario: Only a posting date
- **WHEN** an entry has a posting date only and the only transaction with its amount is 12 days earlier
- **THEN** the entry is `ambiguous` with the reason `date_differs`

#### Scenario: Incomplete date
- **WHEN** an entry of a draft has a day without a year and no other date
- **THEN** it is `ambiguous` with the reason `date_incomplete`

### Requirement: Transactions that are taken
A transaction that is linked to an entry of the version, or in a pair that is `matched` or `settlement_difference`, SHALL be no candidate of another entry, unless its pairing with that entry was rejected. One of an `ambiguous` result or of a `description_difference` SHALL stay a candidate of every entry it fits.

#### Scenario: One alert missing
- **WHEN** a bill has the same coffee on 10 and on 12 January, and the ledger has only the alert of 10 January
- **THEN** the first entry is `matched` and the second is `statement_only`

### Requirement: Kinds of transactions that are compared
Transactions of bank messages and added ones SHALL be compared alike, and hidden and marked transactions and those linked elsewhere SHALL be candidates too.

#### Scenario: Payment that the owner added
- **WHEN** the ledger has a payment that was added by hand with the card, day, amount and merchant of an entry
- **THEN** the entry is `matched` with it

### Requirement: Amounts that are not equal
A transaction with another amount in the same currency SHALL be a candidate when its merchant agrees and it is within the days of a pair, or when its amount is within 10 % of that of the entry. It SHALL never be a certain pair. The days for the 10 % SHALL be those of a pair when a purchase date is printed, else all days of the search.

#### Scenario: Other amount
- **WHEN** the only transaction near an entry has its day, card and merchant, and another amount in the same currency, and no other entry fits it
- **THEN** the entry is `amount_difference` and names it

#### Scenario: Near amount without a merchant
- **WHEN** the bill prints 3,495.00 THB only, and an alert of that day over 3,485.00 THB names no merchant
- **THEN** the entry is `ambiguous` with the reasons `amount_differs` and `merchant_missing`

### Requirement: Amounts that cannot be compared
A transaction in another currency than the original one of the entry SHALL be a candidate when its merchant agrees, when it has no value in the base currency, or when that value is within 10 % of the billed amount. It SHALL never be a certain pair. The days SHALL be those of a pair when a purchase date is printed, else all days of the search.

#### Scenario: Estimated baht
- **WHEN** a bill prints 100.00 USD billed as 3,495.00 THB, and the alert of that day and merchant is 3,485.00 THB
- **THEN** the entry is `ambiguous` with the reason `currency_differs` and names the alert

#### Scenario: Foreign alert without a value
- **WHEN** an alert in another currency has no base amount yet and another merchant text than an entry of that day
- **THEN** the entry is not `statement_only`

### Requirement: Certain pairs
An entry and a transaction SHALL be a certain pair, `matched` or `settlement_difference`, only when direction, original currency and original amount are equal, the merchant agrees, the days are at most one apart (with a posting date only: the transaction is from 5 days before to 1 after it), and neither could belong to another entry or transaction.

#### Scenario: Other direction
- **WHEN** a purchase entry and the only transaction with its day, merchant and amount have opposite directions
- **THEN** the entry is `statement_only` and does not name the transaction

#### Scenario: One day apart
- **WHEN** the alert of a purchase at 23:50 is dated the day before the printed purchase date, with the same merchant and amount, and nothing else fits
- **THEN** the entry is `matched`

### Requirement: Several possible pairs
When several entries or transactions could belong together, a pair SHALL be certain only when times at most 15 minutes apart, or the equal purchase day where one side has no time, give every one of them exactly one partner. Order SHALL never decide. An entry that another transaction without a merchant, without an account or with an unclear card fits as well SHALL be `ambiguous`, and so SHALL one whose transaction could be of another section.

#### Scenario: Same price on two days
- **WHEN** a bill has the same coffee on 10 and on 11 January, and the ledger has one alert for each day
- **THEN** both are `matched`, each with the alert of its day, with the reason `same_day`

#### Scenario: Two equal purchases of one day
- **WHEN** a bill has two equal entries of one day, and the ledger has two equal alerts of that day
- **THEN** both entries are `ambiguous` with `several_candidates` and name both alerts

#### Scenario: One alert for two entries
- **WHEN** a bill has two equal entries of one day and the ledger has one such alert
- **THEN** both entries are `ambiguous`, and neither is `statement_only`

#### Scenario: Unassigned rival
- **WHEN** an entry has one alert of its card that fits, and an unassigned alert of the same day and amount without a merchant
- **THEN** the entry is `ambiguous` and names both

#### Scenario: Alert that could be of a card
- **WHEN** a statement has a section for the account itself and one for a card, both have an equal entry of one day, and the only alert names no card
- **THEN** both entries are `ambiguous`, and no action is allowed for them

#### Scenario: Rival of an alert without a merchant
- **WHEN** an alert of the card and an unassigned one have the day and amount of an entry, and neither names a merchant
- **THEN** the entry is `ambiguous` and names both

#### Scenario: Other order
- **WHEN** the same entries and transactions are compared in another order
- **THEN** every entry has the same result

### Requirement: Merchants of a pair
Merchants SHALL agree when the owner's merchants give both texts the same merchant, or when the texts share a significant word. A pair that is certain but for its merchant SHALL be `description_difference`, with the reason `merchant_differs`, or `merchant_missing` when the alert names none. It SHALL still be a candidate for every other entry it fits.

#### Scenario: Shorter name
- **WHEN** the bill prints `STARBUCKS SILOM BANGKOK` and the alert `Starbucks Coffee`
- **THEN** the entry is `matched`

#### Scenario: Merchant of the owner
- **WHEN** the owner has a merchant whose patterns cover both `GRAB*A-123` and `GrabTaxi`
- **THEN** the merchants agree

#### Scenario: Alert without a merchant
- **WHEN** the only alert with the day and amount of an entry names no merchant
- **THEN** the entry is `description_difference` with the reason `merchant_missing`

#### Scenario: Transaction of a doubtful pair
- **WHEN** the transaction of a `description_difference` also has the amount of another entry two days later
- **THEN** the other entry is not `statement_only`

### Requirement: Settled amounts
For a certain pair whose value in the base currency is not the billed amount, the result SHALL be `settlement_difference`, with the reason `settlement_differs`, or `not_valued` without a value. Every single paired or linked transaction SHALL come with the billed amount, its base amount and the difference, base less billed. No base amount SHALL be changed.

#### Scenario: Purchase abroad
- **WHEN** an entry of 10.00 USD is billed as 350.00 THB and its alert of 10.00 USD is valued at 345.00 THB
- **THEN** the entry is `settlement_difference` with the difference `-5.00`, and the transaction keeps 345.00

### Requirement: Prior decisions
When every candidate of an entry is hidden, marked as a duplicate, linked elsewhere or rejected for it, the entry SHALL be `prior_decision` with the reasons `hidden`, `marked_duplicate`, `linked_elsewhere` and `pairing_rejected`. `linked_elsewhere` SHALL mean a link to any entry that is not of the compared version. A transaction marked as a duplicate SHALL be left out when it adds nothing to the one it duplicates.

#### Scenario: Hidden addition
- **WHEN** the only transaction that fits an entry was added by hand and hidden
- **THEN** the entry is `prior_decision` with the reason `hidden`, and no addition is allowed

#### Scenario: Marked duplicate
- **WHEN** an entry fits two transactions and one is marked as a duplicate of the other
- **THEN** the entry is `matched` with the other one

#### Scenario: Copy of an alert that another entry has
- **WHEN** a marked duplicate repeats the money of a transaction already paired with or linked to another entry
- **THEN** it is no candidate, so a second purchase without an alert is `statement_only`, unless its own pairing was rejected

#### Scenario: Linked to another statement
- **WHEN** the only transaction that fits an entry is linked to an entry of another statement
- **THEN** the entry is `prior_decision` with the reason `linked_elsewhere`, and no addition is allowed

### Requirement: Links and rejected pairings of a statement
An entry with a link to a transaction SHALL be `prior_decision` with the reason `linked`, whatever the facts. A rejected pairing SHALL never be proposed again, and its transaction SHALL stay a candidate of the entry whatever its facts, so that the entry is not added by itself. Deleting a statement SHALL delete its links and rejected pairings.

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
- **THEN** none of them is left, and the transactions are unchanged

### Requirement: Transactions without an entry
A transaction of the statement's sections with a day in the period that no entry names, also one that is unassigned or whose card is unclear, SHALL be `ledger_only`, or `prior_decision` when it is hidden, marked as a duplicate or linked elsewhere. Without a period the days from the earliest to the latest day of an entry SHALL count.

#### Scenario: Card that the bill does not have
- **WHEN** the statement has only sections of cards, and the account has another card
- **THEN** the transactions of that card are in no result

### Requirement: Reasons of a transaction without an entry
A `ledger_only` transaction SHALL have the reasons `unassigned`, `card_unclear`, `authorization_hold` and `correction_pending` where they apply, and `near_cutoff` when its day is on or after the fifth day before the last day of the period.

#### Scenario: Unassigned alert without an entry
- **WHEN** an unassigned alert of the chat in the middle of the period fits no entry
- **THEN** it is `ledger_only` with the reason `unassigned`

#### Scenario: Last days of the period
- **WHEN** the period ends on 25 December and the card has an alert of 24 December that no entry names
- **THEN** it is `ledger_only` with the reason `near_cutoff`

### Requirement: Automatic action of an entry
Each entry SHALL have `automatic_action` with `action`, `allowed` and `blocked_by`: `link` for a certain pair, `add` for `statement_only`, `null` for every other result. `allowed` SHALL be true only when there is an action and nothing blocks it. No tool SHALL carry out such an action, and the guide SHALL say so.

#### Scenario: Nothing in the way
- **WHEN** an open statement without an overlap has a matched entry and one without any candidate, and all messages of the chat were read
- **THEN** the first has `link` and the second `add`, both allowed

#### Scenario: Result for the owner
- **WHEN** an entry is `ambiguous`, `description_difference`, `amount_difference` or `prior_decision`
- **THEN** its action is `null` and not allowed

### Requirement: Blocked for the whole statement
No action SHALL be allowed for a draft (`draft`), a statement that overlaps with another one (`overlap`), a source whose last fetch failed (`refresh_failed`), and a chat that was never caught up or not up to today or the last day of the search (`not_caught_up`). `automatic_actions` SHALL name these codes.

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

### Requirement: Messages that block an action
A message of the source from the days of the search that could not be read SHALL block both actions of an entry, as `failed_read` or `deferred_read`; so SHALL days with messages that the last refresh did not reach, as `unread_messages`. A failed or deferred message of a paired transaction SHALL block its `link`, whenever it was sent. The entry SHALL show these messages with their text, shortened as every raw text.

#### Scenario: Template fails on a message
- **WHEN** a template timed out on a message two days before an entry without a candidate
- **THEN** `add` is not allowed, blocked by `failed_read`, and the entry shows the message

#### Scenario: Reading put off
- **WHEN** a message of the days of the search is still to be read again after a template changed, and an entry has no candidate
- **THEN** `add` is not allowed, blocked by `deferred_read`

#### Scenario: Reading of the pair's own alert is due again
- **WHEN** an entry is matched with a transaction whose message failed when it was read again
- **THEN** `link` is not allowed, blocked by `failed_read`

### Requirement: Plausible messages without a transaction
A message of the days of the search that no template reads SHALL block an addition, as `unparsed_message`, when it states the billed or the original amount of the entry or holds a significant word of its description. The entry SHALL show it.

#### Scenario: Message that no template reads
- **WHEN** an entry of 120.00 has no candidate, and a message of that day says "ใช้จ่าย 120.00 บาท" and no template reads it
- **THEN** the entry is `statement_only`, and `add` is not allowed, blocked by `unparsed_message`

#### Scenario: Other message
- **WHEN** the only unread message of these days is an advertisement with neither the amount nor a word of the description
- **THEN** `add` is allowed

### Requirement: Doubtful transactions are never paired
A transaction whose message shows an authorization hold, and one with a proposed correction that is not decided, SHALL be a candidate with the reason `authorization_hold` or `correction_pending`, and never a certain pair. A transaction with a proposed correction SHALL be a candidate by the proposed facts as well as by the stored ones.

#### Scenario: Hold
- **WHEN** the only alert that fits an entry says "Authorization hold"
- **THEN** the entry is `ambiguous` with the reason `authorization_hold`, and no action is allowed

#### Scenario: Correction not decided
- **WHEN** the only transaction that fits an entry has a proposed correction
- **THEN** the entry is `ambiguous` with the reason `correction_pending`

#### Scenario: Proposed amount
- **WHEN** a transaction of 100.00 without a merchant has a proposed correction to 500.00, and an entry of that day is 500.00
- **THEN** the entry is `ambiguous` with the reason `correction_pending`, and no addition is allowed

### Requirement: Uncertain boundary or card of an addition
An addition SHALL be blocked by `outside_period` when the posting day of the entry, or its purchase day without one, is outside the period or the period is not known, and by `card_unidentified` when the card of the section, or the account of a section without a card, is of a chat and has no identifier.

#### Scenario: Posting outside the period
- **WHEN** an entry without a candidate was posted two days before the period
- **THEN** `add` is not allowed, blocked by `outside_period`

#### Scenario: Card without an identifier
- **WHEN** the section's card of a LINE account has no identifier and an entry has no candidate
- **THEN** `add` is not allowed, blocked by `card_unidentified`

### Requirement: Uncertain boundary of a link
A link SHALL be blocked by `near_cutoff` when the day of the transaction is not the printed purchase day of the entry and one of these holds: it is outside the period, it is on or after the fifth day before the last day of the period, or the period is not known.

#### Scenario: Alert of the last day
- **WHEN** the period ends on 25 December, an entry has the purchase date 24 December, and its pair is an alert of 25 December
- **THEN** the entry is `matched`, and `link` is not allowed, blocked by `near_cutoff`

### Requirement: Gaps of a comparison
The answer SHALL list in `gaps` each code of evidence, a card or the boundary whose condition holds for an entry, whatever the result of the entry, once for each card where it is about one, with the number of messages or the time since when messages are unread, and SHALL give the days that were searched in `scope`.

#### Scenario: Unread messages
- **WHEN** the refresh stopped before it had read all messages, and the oldest one left is from before the end of the days of the search
- **THEN** `gaps` has `unread_messages` with the time of the oldest one that was not read

### Requirement: Messages that a refresh did not read
A refresh SHALL store for each LINE source from when on messages were not read, when it stopped after repeated failures or could not load the templates of the source, and SHALL clear it when it read all. No answer of another tool SHALL change by it.

#### Scenario: Stopped after failures
- **WHEN** a refresh stops after repeated failed reads with messages left
- **THEN** the time of the oldest message left is stored, and it is cleared by a later refresh that reads all

#### Scenario: Templates cannot be loaded
- **WHEN** the templates of a source cannot be loaded
- **THEN** all its messages count as not read from the beginning

### Requirement: Arithmetic of the linked transactions
The answer SHALL have the arithmetic of the bill in `extracted`, as `get` shows it, and apart from it in `linked` the same formula over the base amounts of the linked transactions, with the numbers of entries, of linked entries and of linked transactions without a value. A proposed pair SHALL NOT count as linked.

#### Scenario: Nothing linked
- **WHEN** a statement with matched entries and no link is compared
- **THEN** `extracted` has the difference 0.00, and `linked` has debits and credits of 0.00 and 0 linked entries

#### Scenario: One entry linked
- **WHEN** an entry of 50.00 is linked to a transaction with the base amount 50.00
- **THEN** `linked` has debits of 50.00 in that section and one linked entry

### Requirement: Comparison token
`compare` SHALL answer a `comparison_token` that covers the statement with its revision and version, the overlapping statements with theirs, the scope, the gaps, every result with all its candidates and their revisions, the messages that block and the arithmetic. It SHALL differ as soon as one of these does.

#### Scenario: New alert
- **WHEN** an alert that fits an entry is stored after a comparison
- **THEN** the next comparison has another token

#### Scenario: Changed coverage
- **WHEN** a statement that overlaps is saved, or a draft gets its next version
- **THEN** the next comparison has another token

### Requirement: Token of an unchanged comparison
The `comparison_token` SHALL stay the same while nothing that it covers changes, also after a restart and after a change of a category, a tag or a comment.

#### Scenario: Only a comment
- **WHEN** a transaction of the comparison gets a comment, a tag and a category
- **THEN** the token stays the same

### Requirement: Pages of a comparison
`compare` SHALL be paged with `limit`, 1 to 200 and 50 by default, and `cursor`: first the entries in the order of the statement, then the transactions without an entry in the order they were stored. All pages SHALL come from one state: a following page SHALL fetch nothing, and SHALL be `conflict` with the reason `stale_comparison` when the comparison would be another one by now. Every page SHALL have the same token and counts.

#### Scenario: Several pages
- **WHEN** a comparison has more results than `limit`
- **THEN** the pages together have each result once, and pairs do not depend on the page

#### Scenario: Changed between two pages
- **WHEN** a transaction of the comparison is hidden between two pages
- **THEN** the next page is `conflict` with the reason `stale_comparison`

#### Scenario: Cursor of another statement
- **WHEN** `compare` has a cursor of another statement or of another list
- **THEN** the answer is `invalid_argument`

### Requirement: Comparisons are private to their owner
A comparison SHALL read and show only records of its owner. A statement of another owner SHALL be `not_found`, like an unknown one. Nothing of a comparison SHALL be written to a log of the server.

#### Scenario: Two owners, same bill
- **WHEN** two owners have the same bill and only owner A has the alerts
- **THEN** the comparison of owner B has no transaction, message or link of owner A, and `compare` with the statement of owner A is `not_found` for B

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, step 16 creates `ledger_statement_matches` and extends `ledger_sources`, `ledger_schema_steps` records all sixteen steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 16 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 16 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 16 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 16 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 16 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 16 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 16 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 16 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 16 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 16 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 16 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 16 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 to 16 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only steps 15 and 16 run, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

#### Scenario: Database at step 15
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 15 with a source, a transaction and a saved statement
- **THEN** only step 16 runs, a copy `bank.db.before-step-16` with fifteen steps exists, there is no link and no unread message is known, and the values that all rows had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Actions for statements
`reconcile_transactions` SHALL offer exactly the actions `preview`, `save`, `compare`, `list`, `get` and `delete`. Any other action, such as linking or replacing, SHALL be `invalid_argument`, and no guide, skill or description SHALL offer one.

#### Scenario: Action of a later release
- **WHEN** `reconcile_transactions` is called with the action `link` or `replace`
- **THEN** the answer is `invalid_argument` and names the six actions

### Requirement: Rollback guard for statements
With the guard `off`, `save` and both calls of `delete` of `reconcile_transactions` SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. `preview`, `compare`, `list` and `get` SHALL work as with `on`.

#### Scenario: Statements with the guard off
- **WHEN** a ledger with a draft and an open statement is opened with the guard `off`
- **THEN** `save` and both calls of `delete` are refused with `writes_disabled` and change nothing, `preview`, `compare`, `list` and `get` answer as before, and a repeated call with a stored key gets its answer
