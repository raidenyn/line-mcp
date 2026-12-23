## ADDED Requirements

### Requirement: Merchants
`manage_merchants` SHALL add, list, update and delete the owner's merchants with the actions `add_merchant`, `list_merchants`, `update_merchant` and `delete_merchant`. An answer SHALL show a merchant as `name`, `patterns`, `categories`, `revision`, `created_at` and `updated_at`, and SHALL NOT show an id of a merchant. A list that an update gives SHALL replace the whole old one, and what it leaves out SHALL stay. An argument that the action does not use SHALL be `invalid_argument`.

#### Scenario: Add
- **WHEN** an owner adds " Grab " with the patterns "GRAB*", "grab*" and " my  grab " and the categories "taxi", "FOOD" and "Taxi"
- **THEN** the answer has the merchant "Grab" with the patterns "GRAB*" and "my  grab", the categories "Taxi" and "Food" as the owner named them, and `revision: 1`

#### Scenario: Update
- **WHEN** an owner updates only the categories of a merchant
- **THEN** it has exactly the given categories, the same name and patterns, and its revision raised by 1

#### Scenario: Unknown merchant
- **WHEN** an owner updates or deletes a merchant that they do not have
- **THEN** the answer is `not_found` with the name in `details.value`

#### Scenario: Unused argument
- **WHEN** `add_merchant` is sent with `new_name`, `list_merchants` with `name`, or `update_merchant` with nothing to change
- **THEN** the answer is `invalid_argument` and names the argument, or `action` when nothing is to change

### Requirement: Patterns and categories of a merchant
A merchant SHALL have 1 to 100 patterns and 1 to 100 categories, each a text of 1 to 200 characters after trimming, in the order the owner gave them; a repeated one SHALL be kept once. A category SHALL be one the owner has, the built-in one included, else the write is `not_found`. A pattern with no text besides `*` and the category `uncategorised` SHALL be `invalid_argument`.

#### Scenario: Limits
- **WHEN** a merchant is sent without patterns, with 101 of them, with an empty list of categories or with a pattern of 201 characters
- **THEN** the answer is `invalid_argument`, names the argument, and nothing changes

#### Scenario: Pattern that matches everything
- **WHEN** a merchant is sent with the pattern "*" or " * *"
- **THEN** the answer is `invalid_argument` with `details.field: "patterns"`

#### Scenario: Unknown category
- **WHEN** a merchant is added or updated with a category that nobody has, next to one that the owner has
- **THEN** the answer is `not_found` with `details.field: "categories"` and the name in `details.value`, and nothing changes

### Requirement: Merchant names
A merchant name SHALL be 1 to 200 characters after trimming, unique within the owner's merchants, compared as category names are, and returned as the owner wrote it. A name that is taken SHALL be refused with `conflict` and the merchant that has it in `details.merchant`. `uncategorised`, in any case, SHALL be refused as a name with `invalid_argument`. A rename SHALL show on every row and SHALL change no classification.

#### Scenario: Taken name
- **WHEN** an owner who has "Grab" adds " GRAB ", or renames another merchant to "grab"
- **THEN** the answer is `conflict`, its `details.merchant.name` is "Grab", and nothing changes

#### Scenario: Rename
- **WHEN** an owner renames "Grab" to "GRAB" and transactions have this merchant
- **THEN** their rows show "GRAB", no transaction counts as changed, and the trace has no new entry

#### Scenario: Reserved name
- **WHEN** an owner adds "Uncategorised", or renames a merchant to it
- **THEN** the answer is `invalid_argument` and names the argument

### Requirement: Matching a merchant code
A pattern SHALL match a merchant code when it is equal to the whole code, `*` in the pattern standing for any text, also none. Case, the Unicode encoding of an accented letter, outer white space and the length of a run of white space SHALL NOT matter. White space beside a `*` SHALL be in the code. No other character SHALL have a special meaning, and the time to decide SHALL NOT grow beyond the product of the lengths of pattern and code.

#### Scenario: Whole code
- **WHEN** the pattern is "Grab" and the codes are "GRAB", "Grab_1234" and "My Grab"
- **THEN** only the first matches

#### Scenario: Wildcard
- **WHEN** the pattern is "grab*" and the codes are "Grab", "GRAB_1234" and "My Grab"
- **THEN** the first two match

#### Scenario: White space
- **WHEN** the pattern is "  7-11   bangkok " and the code "7-11 Bangkok"
- **THEN** it matches

#### Scenario: White space beside a wildcard
- **WHEN** the patterns are "7-11 *" and "grab * bangkok" and the codes "7-11" and "Grab Bangkok", and the `*` would stand for none
- **THEN** neither matches, since the code lacks white space on a side where the pattern has it

#### Scenario: Characters of a regular expression
- **WHEN** the pattern is "a.c" and the codes are "A.C" and "abc"
- **THEN** only the first matches

#### Scenario: Many wildcards
- **WHEN** a pattern of 99 times "a*" and then "b" meets a code of 100,000 letters "a"
- **THEN** it is decided as no match in less than a second

### Requirement: Classification by merchant
An open transaction SHALL have the classification that the owner's merchants give to its merchant code. When exactly one merchant has a matching pattern, the transaction has this merchant, and is `auto` with its category when the merchant has one, or `suggested` without a category when it has several. When no merchant or more than one matches, or the transaction has no merchant code, it is `unidentified` without merchant and category.

#### Scenario: Messages with different codes
- **WHEN** messages arrive with the code of a merchant with one category, of one with several, of two merchants at once, of none, and without a code
- **THEN** their transactions are `auto` with the merchant and the category, `suggested` with the merchant and no category, and three times `unidentified`

#### Scenario: Internal transfer by merchant
- **WHEN** a message arrives with the code of a merchant whose only category is "internal transfer"
- **THEN** its transaction is `auto` in that category, still needs review, and has `counts_in_totals: false`

#### Scenario: Two patterns of one merchant
- **WHEN** two patterns of the same merchant match a code
- **THEN** the transaction has this merchant

### Requirement: Merchant writes apply to open transactions
Adding, updating or deleting a merchant SHALL classify all open transactions of the owner again, whatever their date, in the same database transaction as the write, without a fetch. The answer SHALL give in `transactions` how many have another state, merchant or category now, as `changed`, and how many of these are `auto`, `suggested` and `unidentified`. The change log SHALL get no entry.

#### Scenario: Merchant added
- **WHEN** an owner with two open `unidentified` transactions of one shop adds a merchant for it with one category
- **THEN** both are `auto` with that category, and the answer has `changed: 2` and `auto: 2`

#### Scenario: Between the open states
- **WHEN** a merchant with one category gets a second, one with two loses one, one loses the pattern that matched, a new merchant matches the same code, or the merchant is deleted
- **THEN** its open transactions become `suggested`, `auto`, and in the last three cases `unidentified`, each with one new `auto` entry in the trace

#### Scenario: Pattern added
- **WHEN** a merchant with several categories gets a pattern that matches an `unidentified` transaction
- **THEN** the transaction is `suggested` with this merchant

#### Scenario: Ambiguity removed
- **WHEN** two merchants match a code and one of them is deleted
- **THEN** the transactions with this code get the classification of the other

#### Scenario: Failure in the middle
- **WHEN** storing the second of two changed transactions fails during any merchant write
- **THEN** merchants, transactions, trace and stored keys are as before the call

### Requirement: Suggested categories
Each row of `list_transactions` SHALL carry `suggested_categories`: for a transaction in the state `suggested` the names of all categories of its merchant, in the order the owner gave them, and an empty list in every other state.

#### Scenario: Candidates
- **WHEN** a merchant with the categories "Taxi" and "Food", in this order, matches an open transaction
- **THEN** its row has `category: null` and `suggested_categories: ["Taxi", "Food"]`, and the category filter `uncategorised` returns it

#### Scenario: Answered
- **WHEN** the transaction is answered with any category
- **THEN** its row has that category, the merchant and `suggested_categories: []`

### Requirement: Merchant in use
Deleting a merchant that a checked transaction has SHALL be refused with `conflict` and the number of those transactions in `details.uses.transactions`. A merchant that only open transactions have SHALL be deleted, and they SHALL be classified again without it.

#### Scenario: Deletion refused
- **WHEN** an owner deletes a merchant that two checked transactions and an open one have
- **THEN** the answer is `conflict` with `details.uses` equal to `{ transactions: 2 }`, and nothing changes

#### Scenario: Only open transactions
- **WHEN** an owner deletes a merchant that only two open transactions have, and no other merchant matches them
- **THEN** the answer is `deleted` with its name as the owner wrote it and `transactions` with `changed: 2` and `unidentified: 2`

### Requirement: Merchant filter
The `merchants` filter SHALL match the transactions that have one of the named merchants, checked ones included.

#### Scenario: One and several names
- **WHEN** a filter names one merchant, and then two of them in another case
- **THEN** exactly the transactions of the one are returned, and then those of both

#### Scenario: Next page with the names written differently
- **WHEN** the next page is asked for with the same merchant names in another order or case
- **THEN** the cursor is accepted

### Requirement: Merchants are private to their owner
A merchant SHALL belong to one owner and classify only this owner's transactions. Another owner's merchant SHALL never be listed, and its name in an argument or a filter SHALL be answered exactly like a name that nobody has, as SHALL another owner's category in a merchant write.

#### Scenario: Another owner's merchant
- **WHEN** owner A has "Grab" and owner B, who has a source, updates, deletes or filters by "Grab"
- **THEN** each answer is `not_found`, the same as for a name that nobody has, and owner A's merchant is unchanged

#### Scenario: Another owner's category
- **WHEN** owner B adds a merchant with a category that only owner A has
- **THEN** the answer is `not_found` and nothing is stored

#### Scenario: Same chat
- **WHEN** both owners follow one chat and only owner A has a merchant for the code of a message
- **THEN** the transaction of owner A is classified by it and that of owner B is `unidentified`

### Requirement: Paged merchant list
`list_merchants` SHALL return the merchants in the order they were added, in pages of 50 by default and 200 at most, with `next_cursor`, `null` when no further merchant exists. A cursor of another list SHALL be refused with `invalid_argument`.

#### Scenario: Pages of merchants
- **WHEN** an owner has 51 merchants and follows `next_cursor`
- **THEN** two pages return each exactly once, in the order they were added, and the second has `next_cursor: null`

#### Scenario: Cursor of another list
- **WHEN** a cursor of `list_merchants` is used with `list_categories`
- **THEN** the answer is `invalid_argument` and names `cursor`

## MODIFIED Requirements

### Requirement: Bank tool envelope
Bank tool answers (`ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories`, `manage_merchants`, `classify_transactions`) SHALL come from one helper. A success SHALL have `structuredContent` and the same JSON as text. An error SHALL have `isError: true` and `{ error: { code, message, action?, details? } }` in both, with the code `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

#### Scenario: Success is structured
- **WHEN** a bank tool call succeeds
- **THEN** the answer has `structuredContent` equal to the JSON in its text content and no `isError`

#### Scenario: Error is structured
- **WHEN** a bank tool call fails with a ledger error
- **THEN** the answer is `isError: true` and its `structuredContent.error` has a contract `code` and a `message`

#### Scenario: Template that cannot be saved
- **WHEN** `manage_templates` gets a template without a name, with a pattern that does not compile, or a field its action does not use
- **THEN** the answer is a structured `invalid_argument` that names the field

### Requirement: Setup required before the first source
Before an owner has a source, `ledger_status`, `list_transactions`, `classify_transactions`, every `manage_categories` and `manage_merchants` action and every `manage_accounts` action except `add_source` SHALL answer `setup_required` with an `action` that names `manage_accounts` `add_source`, `base_currency` and `owner_timezone`.

#### Scenario: Status before setup
- **WHEN** a signed-in owner with no source calls `ledger_status`
- **THEN** the answer is `setup_required` with a non-empty `action`

#### Scenario: List before setup
- **WHEN** a signed-in owner with no source calls `list_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is fetched

#### Scenario: Categories before setup
- **WHEN** a signed-in owner with no source calls any action of `manage_categories` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

#### Scenario: Answers before setup
- **WHEN** a signed-in owner with no source calls `classify_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

#### Scenario: Merchants before setup
- **WHEN** a signed-in owner with no source calls any action of `manage_merchants` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

### Requirement: Idempotent writes
A `manage_accounts`, `manage_categories` or `manage_merchants` write, a `classify_transactions` call or a confirming `manage_templates` call that carries an `idempotency_key` SHALL be applied at most once per owner, tool and key within 24 hours. A repeat with the same arguments SHALL return the stored answer without writing; one with other arguments SHALL be refused with `conflict`. Only successful writes SHALL be recorded. The key lookup SHALL come before every check of the current state.

#### Scenario: Replay applied once
- **WHEN** `update_source` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical, the source's `revision` rose by exactly 1, and its `updated_at` did not change on the second call

#### Scenario: Retried add
- **WHEN** `add_source` is sent twice with the same `idempotency_key` and arguments
- **THEN** the second answer equals the first, not `conflict`

#### Scenario: Retried template write
- **WHEN** a confirming call is sent twice with the same `idempotency_key`, and the templates were changed again in between
- **THEN** both answers are identical and the later change is kept

#### Scenario: One key, two tools
- **WHEN** a confirming `manage_templates` call uses a key that the owner used for `manage_accounts`
- **THEN** it is applied as a new write

#### Scenario: Key reused with other arguments
- **WHEN** a write reuses an `idempotency_key` with different arguments
- **THEN** the answer is `conflict` and nothing changes

#### Scenario: Expired key
- **WHEN** a write reuses an `idempotency_key` more than 24 hours after it was recorded
- **THEN** it is applied as a new write

#### Scenario: Retried category writes
- **WHEN** `add_category`, `rename_category` or `delete_category` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical and the write was applied once

#### Scenario: Retried answers
- **WHEN** `classify_transactions` is sent twice with the same `idempotency_key` and arguments, and one of the answers was changed by another call in between
- **THEN** both answers of the tool are identical, and the later answer of the owner and the trace are unchanged by the second call

#### Scenario: Retried merchant writes
- **WHEN** `add_merchant`, `update_merchant` or `delete_merchant` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical, the numbers of changed transactions included, and merchants, transactions and trace are unchanged by the second call

### Requirement: Optimistic revisions
A write that carries `expected_revision` SHALL be refused with `conflict` and `details.current_revision`, writing nothing, when the value differs from the current revision: the revision of the record that an update, a rename or a deletion is for, of the settings for `update_settings` and every action that adds a record, or the classification revision for `classify_transactions`. An update whose given values all equal the current ones SHALL leave the revision unchanged.

#### Scenario: Stale revision
- **WHEN** `update_source` is sent with `expected_revision: 1` after the source reached revision 2
- **THEN** the answer is `conflict` with `details.current_revision: 2` and the source is unchanged

#### Scenario: No-op update
- **WHEN** `update_source` sets a label equal to the current one
- **THEN** the answer is the current source and its revision is unchanged

#### Scenario: Add before any settings exist
- **WHEN** the first `add_source` carries an `expected_revision`
- **THEN** the answer is `conflict` with `details.current_revision: null` and nothing is stored

#### Scenario: Stale settings revision on an add
- **WHEN** `add_account` or `add_card` carries an `expected_revision` that is not the revision of the settings
- **THEN** the answer is `conflict` with the settings' revision in `details.current_revision`, and nothing is stored

#### Scenario: Stale revision of a card
- **WHEN** `update_card` is sent with `expected_revision: 1` after the card reached revision 2
- **THEN** the answer is `conflict` with `details.current_revision: 2` and the card is unchanged

#### Scenario: Stale revision of a category
- **WHEN** `rename_category` or `delete_category` is sent with `expected_revision: 1` after the category reached revision 2
- **THEN** the answer is `conflict` with `details.current_revision: 2` and the category is unchanged

#### Scenario: Stale settings revision on a new category
- **WHEN** `add_category` carries an `expected_revision` that is not the revision of the settings
- **THEN** the answer is `conflict` with the settings' revision in `details.current_revision`, and nothing is stored

#### Scenario: Stale classification revision
- **WHEN** `classify_transactions` is sent with `expected_revision: 1` after the owner's classification revision reached 2
- **THEN** the answer is `conflict` with `details.current_revision: 2`, and no transaction, trace entry or revision changed

#### Scenario: Stale revision of a merchant
- **WHEN** `update_merchant` or `delete_merchant` is sent with an `expected_revision` that is not the merchant's, or `add_merchant` with one that is not the settings'
- **THEN** the answer is `conflict` with the current one in `details.current_revision`, and no merchant and no transaction changed

#### Scenario: Merchant update without a change
- **WHEN** `update_merchant` sets the name, patterns and categories that the merchant has
- **THEN** the answer is the merchant with the same revision, and no transaction changed

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, `ledger_schema_steps` records all ten steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 10 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 10 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 10 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 10 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 10 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 10 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 10 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 and 10 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only step 10 runs, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Ledger lifecycle in the composed server
The composed server SHALL open the ledger on the active generation's `bank/bank.db` after persistence bootstrap and close it on stop, also when the regex executor fails to close; closing SHALL be safe to repeat. The standalone messenger server SHALL NOT expose the ledger tools.

#### Scenario: Stop after executor failure
- **WHEN** `stop()` runs and the regex executor's close rejects
- **THEN** the ledger store is still closed and the executor error is rethrown

#### Scenario: Composed tool surface
- **WHEN** a client lists the composed server's tools
- **THEN** there are thirteen: the five messenger tools and `ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories`, `manage_merchants` and `classify_transactions`

### Requirement: Transactions
Each message that a template reads SHALL become one transaction, unless it takes over the record of an imported one, with a random id that never changes, the owner, the source, the time the ledger first saw it, its facts, the classification that its merchant code gives, and no mark. Each transaction SHALL get the next value of a per-owner sequence number, in the order of message creation time within one refresh, and a change entry `new` that holds the stored values.

#### Scenario: Late message sorts last
- **WHEN** a message with an old creation time is ingested by a later refresh
- **THEN** its transaction has a higher sequence number than every earlier transaction of the owner

#### Scenario: Two owners, one chat
- **WHEN** two owners follow the same chat and both refresh
- **THEN** each has their own transactions with other ids, each owner's sequence starts at 1, and neither owner's counts include the other's

#### Scenario: Change entry
- **WHEN** a transaction is stored
- **THEN** the change log has exactly one entry for it, of kind `new`, with its facts, state, base amount and rate as new values and no old values

#### Scenario: Owner without merchants
- **WHEN** an owner has no merchant and a transaction is stored
- **THEN** its state is `unidentified`, and it has no merchant and no category

### Requirement: Transaction row
A row SHALL carry id, source, date, the instant it happened (`null` for a day only), the time first seen, amount, currency, direction, the money fields, merchant code, account identifier, `account` and `card` as `{ id, name }` or `null`, state, `merchant` and `category` (a name or `null`), `suggested_categories`, `refunded`, `needs_review`, `counts_in_totals` and `possible_duplicates`, the ids it is flagged with. The amount SHALL be exact decimal text in the currency's digits, unsigned.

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

### Requirement: Names in a filter
A source, account, card, merchant, tag or named category in a filter that this owner does not have, and a requested transaction id that is not this owner's, SHALL be answered with `not_found`, before any fetch, and alike whether it belongs to another owner or to nobody. An own card in `accounts`, or an own account in `cards`, SHALL be answered with `invalid_argument`, also before any fetch. The category value `uncategorised` SHALL match the transactions without a category.

#### Scenario: Another owner's source
- **WHEN** owner B filters by a chat that only owner A registered
- **THEN** the answer is `not_found`

#### Scenario: Another owner's transaction
- **WHEN** owner B requests the id of a transaction of owner A in `transaction_ids`
- **THEN** the answer is `not_found`

#### Scenario: No name given
- **WHEN** owner B lists transactions without naming a source, and both owners follow the same chat
- **THEN** only owner B's transactions are returned

#### Scenario: Another owner's account or card
- **WHEN** owner B, who has their own settings and a source, filters by the id of an account or a card of owner A
- **THEN** the answer is `not_found`, the same as for an id that nobody has, and nothing is fetched

#### Scenario: Card in the account filter
- **WHEN** an owner gives the id of their own card in `accounts`
- **THEN** the answer is `invalid_argument` and names `filter.accounts`

#### Scenario: Unknown category
- **WHEN** a filter names a category that the owner does not have, also next to one that the owner has
- **THEN** the answer is `not_found`, names `filter.categories`, and nothing is fetched

#### Scenario: Unknown merchant
- **WHEN** a filter names a merchant that the owner does not have, also next to one that the owner has
- **THEN** the answer is `not_found`, names `filter.merchants`, and nothing is fetched

#### Scenario: Names that cannot exist yet
- **WHEN** a filter names a tag
- **THEN** the answer is `not_found`

### Requirement: Revised transaction
When a changed message gives other facts, another base amount or another rate, its open transaction SHALL take them and the classification that its merchant code gives now, and keep its id, its place in ingest order, the time first seen and its marks, and the change log SHALL get one entry `revised` with the facts, state, base amount and rate before and after. When it gives the same facts, base amount and rate, nothing SHALL be logged. The facts of a checked transaction SHALL NOT be replaced.

#### Scenario: Text changed
- **WHEN** the text of the message of an open transaction changes from an amount of 1 THB to 2.50 THB and the source is refreshed twice
- **THEN** the transaction has the same id and 2.50 THB, and the log has one `revised` entry with 1 THB as old and 2.50 THB as new amount

#### Scenario: Only the time changed
- **WHEN** the creation time of a message changes and its transaction takes its instant from it
- **THEN** the transaction has the new instant and the log has a `revised` entry

#### Scenario: Same facts
- **WHEN** the text changes and the template reads the same facts and the same amount in the base currency from it
- **THEN** the transaction and the log are unchanged, and the next refresh does not read the message again

#### Scenario: Checked transaction
- **WHEN** the message of a checked transaction changes to other facts
- **THEN** the facts stay and no `revised` entry is written

#### Scenario: Another merchant code
- **WHEN** the message or the template of an `auto` transaction changes so that it gives a code of a merchant with several categories
- **THEN** after the same refresh the transaction is `suggested` with that merchant and without a category, the `revised` entry has both states, and the trace has one more `auto` entry

#### Scenario: Other facts, same merchant
- **WHEN** the message of an `auto` transaction changes to another amount and another code of the same merchant
- **THEN** the amount is the new one, state, merchant and category are the same, and the trace has no new entry

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions` or `summarize_transactions`, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions` or `summarize_transactions`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are fourteen: the overview and one guide for each of the thirteen tools

#### Scenario: Text that agents read
- **WHEN** a client reads every guide and every tool description of either server
- **THEN** none names a removed tool

### Requirement: Newly read messages in the effect
The effect SHALL count the recorded messages without a transaction that would get one, and show the newest three per template and 15 at most, each with its text, shortened like all raw text, and the values read from it.

#### Scenario: Three messages
- **WHEN** a new template reads three recorded messages that no template read
- **THEN** the effect counts three and shows each with its original text and the parsed amount, currency, date and merchant

#### Scenario: Many messages
- **WHEN** a new template reads 20 such messages, one with more than 500 characters among the newest
- **THEN** the effect counts 20 and shows the newest three, and the long text has 500 characters

#### Scenario: State of a newly read message
- **WHEN** a new template reads a recorded message whose merchant code one merchant with one category matches
- **THEN** the example shows the state `auto`

### Requirement: Changed transactions in the effect
The effect SHALL give the full count of the open transactions whose facts, base amount or rate would change, and list them in ingest order with old and new values, in pages of 50 by default and 200 at most. Repeating the first call with `cursor` SHALL continue after the last one returned, and SHALL return no `confirm_token`. The effect SHALL also count the transactions whose message no template would read any more, which keep their facts.

#### Scenario: Edited amount
- **WHEN** an edit changes the amount that two open transactions were read with
- **THEN** the effect shows both with old and new values, and they are unchanged until the write is confirmed and the chat refreshed

#### Scenario: First match deleted
- **WHEN** the template that reads a message first is deleted and a later one reads it with other facts
- **THEN** the effect shows the transaction with old and new values

#### Scenario: Changed alias
- **WHEN** an alias is changed to another code
- **THEN** the effect shows the transactions that would take the other currency

#### Scenario: More than one page
- **WHEN** a write would change more transactions than the limit
- **THEN** the count is the full number, and following `next_cursor` returns each exactly once

#### Scenario: Only reader deleted
- **WHEN** the only template that reads a transaction's message is deleted
- **THEN** the transaction counts as no longer read and not as changed

#### Scenario: Another state
- **WHEN** an edit makes an `auto` transaction give a merchant code that no merchant matches
- **THEN** the effect shows it with the old state `auto` and the new state `unidentified`

### Requirement: Refused confirmations
A confirmation SHALL be refused with `conflict`, saving nothing, when its token does not belong to the effect as it would be computed now: other arguments, changed templates, or, for a chat that is a source of the writer, changed recorded messages, transactions or merchants. It SHALL also be refused, with `details.current_revision`, when `expected_revision` is given and is not the revision of the chat's templates. That revision is the text that the first call and `list` return.

#### Scenario: Templates changed
- **WHEN** another write is saved between the effect and its confirmation
- **THEN** the confirmation is `conflict` and the templates hold only the other write

#### Scenario: Template gone
- **WHEN** another write deletes the template between the effect of its deactivation and the confirmation
- **THEN** the confirmation is `conflict`, not `not_found`

#### Scenario: Messages changed
- **WHEN** a refresh records a new message between the effect and its confirmation
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Other arguments
- **WHEN** a token is used with another template than the one it was given for
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Stale expected revision
- **WHEN** a fresh effect is confirmed with an `expected_revision` from before the last write
- **THEN** the answer is `conflict` with the current revision, and the template file is unchanged

#### Scenario: Keys on the first call
- **WHEN** `idempotency_key` or `expected_revision` is given without a `confirm_token`
- **THEN** the answer is `invalid_argument`

#### Scenario: Merchants changed
- **WHEN** a merchant is added between the effect of a write for a source and its confirmation
- **THEN** the confirmation is `conflict` and nothing is saved

### Requirement: Categories
`manage_categories` SHALL add, list, rename and delete the owner's categories with the actions `add_category`, `list_categories`, `rename_category` and `delete_category`. An answer SHALL show a category as `name`, `built_in`, `revision`, `created_at` and `updated_at`, and no answer SHALL show an id of a category. An argument that the action does not use, also one the tool does not have, SHALL be refused with `invalid_argument`.

#### Scenario: Add and list
- **WHEN** an owner adds the category "Eating out" and then lists the categories
- **THEN** the list has "internal transfer" and "Eating out", in this order, the second with `built_in: false` and `revision: 1`

#### Scenario: Rename
- **WHEN** an owner renames "Eating out" to "Restaurants"
- **THEN** the answer has the category as "Restaurants" with its revision raised by 1, and "Eating out" is `not_found`

#### Scenario: Delete
- **WHEN** an owner deletes a category that no transaction is in and no merchant has
- **THEN** the answer is `deleted` with its name as the owner wrote it, it is no longer listed, and the name can be added again

#### Scenario: Unknown category
- **WHEN** an owner renames or deletes a category that they do not have
- **THEN** the answer is `not_found` with the name in `details.value`

#### Scenario: Unused argument
- **WHEN** `add_category` is sent with `new_name`, `list_categories` with `name`, or `add_category` with `pattern`, which the tool does not have
- **THEN** the answer is `invalid_argument` and names the argument

### Requirement: Category in use
Deleting a category that a transaction of the owner is in or a merchant of the owner has SHALL be refused with `conflict` and `details.uses`, which holds the number of those `transactions` and `merchants`, each only when it is above 0. Renaming it SHALL be possible, SHALL NOT change a stored transaction and SHALL NOT be recorded in the change log.

#### Scenario: Deletion refused
- **WHEN** an owner deletes a category that two of their transactions are in
- **THEN** the answer is `conflict` with `details.uses` equal to `{ transactions: 2 }`, and the category and the transactions are unchanged

#### Scenario: Rename of a category in use
- **WHEN** an owner renames a category that a transaction is in
- **THEN** the row of the transaction shows the new name and the change log has no new entry

#### Scenario: Category of a merchant
- **WHEN** an owner deletes a category that no transaction is in and one merchant has
- **THEN** the answer is `conflict` with `details.uses` equal to `{ merchants: 1 }`, and after the merchant got other categories the deletion succeeds

### Requirement: Answer of an open transaction
An open transaction that is answered with a category or with `refunded: true` SHALL become `checked`. What the entry leaves out SHALL stay as it is, so a transaction with the mark alone keeps the category it has, or none. The transaction SHALL keep its merchant.

#### Scenario: Mark alone
- **WHEN** an open transaction without a category is answered with `refunded: true` only
- **THEN** it is `checked`, refunded and without a category

#### Scenario: Category and mark
- **WHEN** an entry has a category and `refunded: true`
- **THEN** the transaction is `checked` with both

#### Scenario: Mark alone on an automatic category
- **WHEN** an `auto` transaction is answered with `refunded: true` only
- **THEN** it is `checked`, refunded and in the category of its merchant

### Requirement: Checked transactions
A transaction SHALL become `checked` only through `classify_transactions`, and nothing SHALL take it out of that state. A merchant write, a changed bank message, a changed template, a refresh and a restart SHALL leave the merchant, the category, the marks and the state of a checked transaction as they are.

#### Scenario: Message, template and restart
- **WHEN** the messages of a categorised and of a refunded transaction change to other amounts, the template of the chat is edited, the server is restarted, and the source is refreshed after each
- **THEN** both have the same category, mark, state and facts as before, and the trace has no new entry

#### Scenario: Merchant writes
- **WHEN** merchants whose patterns match the codes of checked transactions are added, get other patterns or categories, or are deleted
- **THEN** every checked transaction and its trace entries are unchanged, and the answers of these writes do not count it

#### Scenario: Merchant code changed
- **WHEN** the message of a checked transaction changes to the code of another merchant
- **THEN** the transaction keeps its merchant code, merchant and category, and the trace has no new entry

### Requirement: Classification trace
Each time the classification of a transaction is set or changed, one entry SHALL be stored in the same database transaction: the transaction, what set it (`auto` for the merchants, also when a transaction is stored, or `owner` for an answer), the time, and the resulting state, merchant, category and marks, with the names as they are at that moment. What changes no state, merchant, category or mark SHALL store none. No tool SHALL decide anything by the trace.

#### Scenario: Answered and changed
- **WHEN** a transaction is answered with "Food" and later with "Travel"
- **THEN** the trace has exactly two entries set by `owner` for it, both with the state `checked`, the first with "Food" and the second with "Travel"

#### Scenario: Mark alone
- **WHEN** an open transaction without a category is answered with `refunded: true` only
- **THEN** the entry set by `owner` has no category and the refunded mark

#### Scenario: Stored transactions
- **WHEN** a transaction with the code of a merchant with one category and one without a code are stored
- **THEN** each has exactly one entry, set by `auto`: the first with the state `auto`, the merchant and the category, the second with `unidentified` and neither

#### Scenario: Renamed merchant
- **WHEN** a merchant is renamed and then a transaction of it is answered with a category
- **THEN** the rename stores no entry, and the entry of the answer is set by `owner` and has the new name of the merchant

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
