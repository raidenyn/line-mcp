## ADDED Requirements

### Requirement: Comments of transactions
`classify_transactions` SHALL take `comments`, a list of at least one entry with a `transaction_id` and a `text`, which sets or replaces its comment. The text SHALL be stored as it was sent, without outer white space; an empty one SHALL remove the comment. A comment SHALL fit a transaction in any state, need no page token, and change no state, category, merchant, tag, mark, fact or total, no trace entry and no entry of the change log.

#### Scenario: Every state
- **WHEN** one call comments on transactions in the states `auto`, `suggested`, `unidentified` and `checked`
- **THEN** each row has its `comment`, and all other fields of the rows, the summary, the trace and the change log are the same as before

#### Scenario: Text as it was sent
- **WHEN** a text in Russian has two lines, an indented second line, quotation marks and an emoji, with spaces and a line break around it
- **THEN** the comment has all of it except the spaces and the line break around it

#### Scenario: Replace and remove
- **WHEN** a transaction with a comment gets another text, and later a text of spaces only
- **THEN** its row has the other text in between, and `comment: null` after that

#### Scenario: With the other lists
- **WHEN** one call answers an open transaction, acknowledges a page, marks a duplicate and has comments for an answered transaction and one of the page
- **THEN** all of it is stored

### Requirement: Comment and its transaction
A comment SHALL stay with its transaction until a call replaces or removes it. Neither a changed bank message, a decision on a correction, an exchange rate that arrives later, a change of the merchant nor a duplicate mark SHALL change it, and the server SHALL NOT write, move or copy one by itself.

#### Scenario: Changed facts
- **WHEN** a commented open transaction gets another amount from its bank message, a commented checked one gets a proposed correction that is accepted, and a third its exchange rate
- **THEN** all three have their comments unchanged

#### Scenario: Marked as a duplicate
- **WHEN** two transactions have different comments, and one is marked as a duplicate of the other and later unmarked
- **THEN** each has its own comment all the time

### Requirement: Comments and page tokens
Setting, replacing or removing a comment SHALL NOT make the `ack_token` of a page stale, except when the page was listed with `has_comment` and an `auto` row on it no longer matches.

#### Scenario: Comment after the page was read
- **WHEN** a page is read, a row on it gets a comment in one call, and another call sends the token of the page
- **THEN** the page is acknowledged

#### Scenario: Page listed by comment
- **WHEN** a page is read with `needs_review: true` and `has_comment: false`, an `auto` row on it gets a comment, and another call sends the token of the page
- **THEN** the answer is `conflict` with the token in `details.stale_tokens`, and nothing is stored

### Requirement: Result of a call with comments
With `comments` in the call, the answer of `classify_transactions` SHALL give `comments` with `set`, the number of transactions that got a new or another comment, and `removed`, the number that lost theirs. An entry that repeats what is stored SHALL count in neither. Without `comments` in the call the answer SHALL have no `comments`. `checked` and `changed` SHALL NOT count commented transactions.

#### Scenario: Set, repeated and removed
- **WHEN** a call without answers has an entry with a new text, one with the text that is stored, one that removes a comment and one with an empty text for a transaction without a comment
- **THEN** the result has `checked: 0`, `changed: 0` and `comments: { set: 1, removed: 1 }`

#### Scenario: No comments in the call
- **WHEN** a call has only `answers`
- **THEN** the result has no `comments`

### Requirement: Refused comments
A call with an entry of `comments`, or of another list, that cannot be stored SHALL be refused whole. An unknown transaction, another owner's included, SHALL be `not_found` with its id in `details.transaction_id`. No refusal SHALL repeat the text of a comment, and the record of an idempotency key SHALL NOT hold it.

#### Scenario: Unknown transaction
- **WHEN** a call has a valid answer, a valid comment and a comment for another owner's transaction, or for an id that nobody has
- **THEN** the answer is `not_found` with that id, and nothing of the call is stored

#### Scenario: Bad answer beside a comment
- **WHEN** a call has a valid comment and an answer for an unknown transaction
- **THEN** the answer is `not_found`, and the comment is not stored

#### Scenario: Repeated call
- **WHEN** a call with a comment and an `idempotency_key` is sent, the comment is removed by another call, and the first call is sent again
- **THEN** the answer is that of the first call, and the transaction has no comment

### Requirement: Invalid comments
These SHALL be `invalid_argument` with the place in `details.field`: an empty list, an entry without a `transaction_id` or a `text`, a `text` that is no well-formed string, a text of more than 500 characters without its outer white space, a transaction named twice, and an unknown field. A text that is too long SHALL NOT be cut.

#### Scenario: Longest text
- **WHEN** a text has 500 letters and spaces around them, and another has 501 letters
- **THEN** the first is stored, and the second is refused with `details.field: "comments[0].text"` and the limit in the message

#### Scenario: Emoji in a text
- **WHEN** a text has 250 emoji of two UTF-16 units each, another has one letter more, and a third ends in half an emoji
- **THEN** the first is stored, and the other two are refused with `details.field: "comments[0].text"`

#### Scenario: Entry without a text
- **WHEN** the second entry has only a `transaction_id`, or `text: null`
- **THEN** the answer is `invalid_argument` with `details.field: "comments[1].text"`, and nothing of the call is stored

#### Scenario: Transaction twice
- **WHEN** two entries name the same transaction
- **THEN** the answer is `invalid_argument` with `details.field: "comments[1].transaction_id"`

### Requirement: Comment filter
`has_comment` SHALL match the rows with a comment when `true` and the others when `false`, for lists, figures and tagging by filter alike. An entry of `tags` SHALL match it on the state before the call, also when the call has comments.

#### Scenario: Tag what is commented
- **WHEN** a call removes the comment of one transaction, sets one on a second, and tags by the filter `has_comment: true`
- **THEN** the first carries the tag and the second does not

#### Scenario: Figures
- **WHEN** `analyze_transactions` is called with `has_comment: true`
- **THEN** its figures are those of the transactions that `list_transactions` returns for the same filter

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, `ledger_schema_steps` records all thirteen steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 13 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 13 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 13 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 13 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 13 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 13 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 13 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 13 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 13 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 13 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 and 13 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only step 13 runs, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Transaction row
A row SHALL carry id, source, date, instant (`null` for a day only), first-seen time, amount, currency, direction, money fields, merchant code, account identifier, `account` and `card` (`{ id, name }` or `null`), state, `merchant` and `category` (name or `null`), `suggested_categories`, `reversal`, `refunded`, `tags`, `comment`, `needs_review`, `counts_in_totals`, `duplicate_of` (id or `null`), `possible_duplicates` (ids) and `correction`.

#### Scenario: The amount of a row
- **WHEN** a row is listed
- **THEN** its amount is exact unsigned text in the currency's digits

#### Scenario: Day without a time
- **WHEN** a bank message states only the day
- **THEN** its row has that `date`, `occurred_at: null` and a `first_seen_at`

#### Scenario: No possible duplicate
- **WHEN** a transaction is not flagged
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

### Requirement: Filter set
`list_transactions` and `analyze_transactions` SHALL take one `filter` object that declares `period`, `date_from`, `date_to`, `sources`, `accounts`, `cards`, `categories`, `state`, `needs_review`, `changed_since`, `merchants`, `tags`, `currency`, `direction`, `amount_min`, `amount_max`, `counts_in_totals`, `marked_duplicate`, `has_account`, `has_card`, `has_merchant`, `has_tag` and `has_comment`. A transaction SHALL match only when it matches every field given; in a list any entry matches.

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

### Requirement: Answers of the owner
`classify_transactions` SHALL take at least one of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`. `answers` has at least one entry with a `transaction_id` and a `category`, `refunded` or both; a reversal needs only the `transaction_id`. The call SHALL be stored in one database transaction or not at all, set no limit of its own on entries, and fetch nothing. An answer SHALL take any of the owner's categories, change no fact and write nothing to the change log.

#### Scenario: Three answers in one call
- **WHEN** one call gives an open transaction the category "Food", one the category "internal transfer" and one `refunded: true`
- **THEN** all three are `checked` and no longer match `needs_review: true`, the last two have `counts_in_totals: false`, and their amounts are unchanged

#### Scenario: Many answers
- **WHEN** one call, within the request size that the server accepts, answers 1,000 open transactions
- **THEN** all of them are `checked`

### Requirement: Invalid answers
These SHALL be `invalid_argument` with the place in `details.field`: a call with none of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`, an empty list, a transaction named twice, an entry without a category and `refunded` for a transaction that is no reversal, an entry that leaves an open transaction without an answer, the category `uncategorised`, and a field or an argument that the tool does not have.

#### Scenario: Empty list and reserved category
- **WHEN** a call has `answers: []`, or its first entry the category `uncategorised`, or `acknowledge: []`
- **THEN** the answer is `invalid_argument` with `details.field` `answers`, `answers[0].category` or `acknowledge`

#### Scenario: Transaction twice
- **WHEN** two entries name the same transaction
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1].transaction_id"`

#### Scenario: Not refunded alone
- **WHEN** an entry for an open transaction without the reversal mark has only `refunded: false`
- **THEN** the answer is `invalid_argument` with `details.field: "answers[0].category"`

#### Scenario: Argument of a later version
- **WHEN** a call has an argument that the tool does not have, such as `filter`, beside valid answers, also before the setup
- **THEN** the answer is `invalid_argument` and names the argument

#### Scenario: Id alone
- **WHEN** the second of two entries has only the `transaction_id` of a transaction without the reversal mark, open or checked
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1]"`, and the first transaction is unchanged

#### Scenario: Nothing to store
- **WHEN** a call has none of `answers`, `acknowledge`, `corrections`, `duplicates`, `tags` and `comments`
- **THEN** the answer is `invalid_argument` with `details.field: "answers"`

### Requirement: Classification revision
Each owner SHALL have one classification revision, an integer that starts at 1 and rises by 1 with each `classify_transactions` call that changed something, and with nothing else. `list_transactions` SHALL return it on every page and `classify_transactions` in its result, as `classification_revision`. It SHALL be apart from the revision of the settings.

#### Scenario: Nothing changed
- **WHEN** every entry of a call repeats the stored answer
- **THEN** the call succeeds with `checked: 0`, `changed: 0` and the same `classification_revision`

#### Scenario: Two owners
- **WHEN** owner A answers a transaction
- **THEN** the classification revision of owner B is unchanged

#### Scenario: Merchant write
- **WHEN** a merchant write changes the state of open transactions
- **THEN** the classification revision is unchanged

#### Scenario: Tags
- **WHEN** an owner adds a tag with `manage_categories`, puts it on two transactions in one `classify_transactions` call, sends that call again without a key, and renames the tag
- **THEN** the classification revision rose by 1 in total

#### Scenario: Comments
- **WHEN** an owner sets the comments of two transactions in one call, and sends that call again without a key
- **THEN** the classification revision rose by 1 in total

### Requirement: Decisions after a rollback
When the previous release, v0.2.0, has used a data root of this release and this release opens it again, every decision of the owner SHALL be as it was: categories, tags, merchants, answers, comments, refund marks, acknowledged transactions, decisions on corrections, duplicate marks and the classification trace. Templates and `categories` rows that v0.2.0 wrote in between SHALL be kept.

#### Scenario: Rollback and return
- **WHEN** a data root holds a category, a tag, a merchant and transactions that were answered, acknowledged, tagged, commented and marked as a duplicate, one proposed correction was accepted and one rejected, v0.2.0 saves a template and a legacy category on it, and this release opens it again
- **THEN** the lists, the summary, the labels, the comments and the trace are the same as before, no correction is proposed again, the templates are the earlier ones with their reversal hints and the new one, and the legacy category is in the `categories` table

#### Scenario: Previous release on the data root
- **WHEN** v0.2.0 opens a data root with decisions of the owner and a template with a reversal hint
- **THEN** both databases have its definitions beside the tables whose names start with `ledger_`, and its loader returns every active template

### Requirement: Transactions without a value in a filter
The filter fields `has_account`, `has_card`, `has_merchant`, `has_tag` and `has_comment` SHALL be booleans: `true` matches the transactions with an account, a card, a merchant, a tag or a comment, and `false` exactly the others. A transaction of a card SHALL have the account of the card.

#### Scenario: With and without
- **WHEN** a list is asked for with one of the five fields as `false` and then as `true`
- **THEN** the first has exactly the transactions without that value and the second all others

#### Scenario: Account itself
- **WHEN** a transaction belongs to an account and to no card
- **THEN** `has_account: true` and `has_card: false` match it

#### Scenario: Tagging
- **WHEN** a tag is added by the filter `has_tag: false`
- **THEN** exactly the transactions that the list returned for this filter before the call carry the tag
