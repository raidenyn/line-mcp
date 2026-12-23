## ADDED Requirements

### Requirement: Categories
`manage_categories` SHALL add, list, rename and delete the owner's categories with the actions `add_category`, `list_categories`, `rename_category` and `delete_category`. An answer SHALL show a category as `name`, `built_in`, `revision`, `created_at` and `updated_at`, and no answer SHALL show an id of a category. An argument that the action does not use, also one the tool does not have, SHALL be refused with `invalid_argument`.

#### Scenario: Add and list
- **WHEN** an owner adds the category "Eating out" and then lists the categories
- **THEN** the list has "internal transfer" and "Eating out", in this order, the second with `built_in: false` and `revision: 1`

#### Scenario: Rename
- **WHEN** an owner renames "Eating out" to "Restaurants"
- **THEN** the answer has the category as "Restaurants" with its revision raised by 1, and "Eating out" is `not_found`

#### Scenario: Delete
- **WHEN** an owner deletes a category that no transaction is in
- **THEN** the answer is `deleted` with its name as the owner wrote it, it is no longer listed, and the name can be added again

#### Scenario: Unknown category
- **WHEN** an owner renames or deletes a category that they do not have
- **THEN** the answer is `not_found` with the name in `details.value`

#### Scenario: Unused argument
- **WHEN** `add_category` is sent with `new_name`, `list_categories` with `name`, or `add_category` with `pattern`, which the tool does not have
- **THEN** the answer is `invalid_argument` and names the argument

### Requirement: Category names
A category name SHALL be 1 to 200 characters after trimming, unique within its owner, and compared without regard to case and to the Unicode encoding of an accented letter, in every argument and filter. It SHALL be returned as the owner wrote it. Adding a name that is taken, or renaming to one, SHALL be refused with `conflict` and the category that has it in `details.category`. `uncategorised`, in any case, SHALL be refused as a new name with `invalid_argument`.

#### Scenario: Same name in another case
- **WHEN** an owner who has "Food" adds " food "
- **THEN** the answer is `conflict`, its `details.category.name` is "Food", and nothing is stored

#### Scenario: Name in another case
- **WHEN** an owner who has "Food" filters by, renames or deletes "FOOD"
- **THEN** the call is about "Food"

#### Scenario: Letters outside ASCII
- **WHEN** an owner who has "Продукты" adds "продукты"
- **THEN** the answer is `conflict`

#### Scenario: Accent in another encoding
- **WHEN** an owner who has "Café" with a single letter é adds or filters by "Café" with e and a combining accent
- **THEN** the add is `conflict` and the filter matches the category

#### Scenario: Another case of the own name
- **WHEN** an owner renames "food" to "Food"
- **THEN** the category is shown as "Food"

#### Scenario: Reserved name
- **WHEN** an owner adds "Uncategorised", or renames a category to it
- **THEN** the answer is `invalid_argument`, names the argument, and nothing changes

### Requirement: Built-in category
Every owner SHALL have the category "internal transfer" with `built_in: true` from the first source on, also an owner whose ledger was set up before categories existed. Renaming or deleting it SHALL be refused with `conflict`.

#### Scenario: New owner
- **WHEN** an owner adds their first source and lists the categories
- **THEN** the list is exactly "internal transfer" with `built_in: true`

#### Scenario: Built-in category cannot change
- **WHEN** an owner renames or deletes "Internal Transfer"
- **THEN** the answer is `conflict` and the category is unchanged

### Requirement: Category in use
Deleting a category that a transaction of the owner is in SHALL be refused with `conflict` and the number of those transactions in `details.uses.transactions`. Renaming it SHALL be possible, SHALL NOT change a stored transaction and SHALL NOT be recorded in the change log.

#### Scenario: Deletion refused
- **WHEN** an owner deletes a category that two of their transactions are in
- **THEN** the answer is `conflict` with `details.uses` equal to `{ transactions: 2 }`, and the category and the transactions are unchanged

#### Scenario: Rename of a category in use
- **WHEN** an owner renames a category that a transaction is in
- **THEN** the row of the transaction shows the new name and the change log has no new entry

### Requirement: Category filter
The `categories` filter SHALL match the transactions whose category is one of the named ones, and with `uncategorised`, in any case, also those without a category.

#### Scenario: By name
- **WHEN** a filter names one category
- **THEN** exactly the transactions in it are returned

#### Scenario: Name and uncategorised
- **WHEN** a filter names a category and `uncategorised`
- **THEN** the transactions in it and those without a category are returned, and no others

#### Scenario: Next page with the names written differently
- **WHEN** the next page is asked for with the same category names in another order, case or encoding
- **THEN** the cursor is accepted

### Requirement: Categories are private to their owner
A category SHALL belong to one owner. Another owner's category SHALL never be listed, and its name in an argument or a filter SHALL be answered exactly like a name that nobody has. Two owners MAY each have a category with the same name.

#### Scenario: Another owner's category
- **WHEN** owner A has "Food" and owner B, who has a source, renames, deletes or filters by "Food"
- **THEN** each answer is `not_found`, the same as for a name that nobody has, and owner A's category is unchanged

#### Scenario: Same name for two owners
- **WHEN** both owners have a category "Food" with transactions in it, and owner B filters by "Food"
- **THEN** only owner B's transactions are returned

### Requirement: Paged category list
`list_categories` SHALL return the categories in the order they were added, the built-in one first, in pages of 50 by default and 200 at most, with `next_cursor`, `null` when no further category exists. A cursor of another list SHALL be refused with `invalid_argument`, and a cursor SHALL never show a category of another owner.

#### Scenario: Pages of categories
- **WHEN** an owner has added 51 categories, and another is added and one of the first page is deleted after the first page was read
- **THEN** the two pages return "internal transfer" and each of the 51 exactly once, the added one last, and the second page has `next_cursor: null`

#### Scenario: Cursor of another list
- **WHEN** a cursor of `list_categories` is used with `list_accounts`
- **THEN** the answer is `invalid_argument` and names `cursor`

## MODIFIED Requirements

### Requirement: Bank tool envelope
Every answer of the bank tools (`ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories`) SHALL be built by one envelope helper. A success SHALL carry the result as `structuredContent` and the same JSON as text. An error SHALL set `isError: true` and carry `{ error: { code, message, action?, details? } }` in both, with the code `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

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
Before an owner has a source, `ledger_status`, `list_transactions`, every `manage_categories` action and every `manage_accounts` action except `add_source` SHALL answer `setup_required` with an `action` that names `manage_accounts` `add_source`, `base_currency` and `owner_timezone`.

#### Scenario: Status before setup
- **WHEN** a signed-in owner with no source calls `ledger_status`
- **THEN** the answer is `setup_required` with a non-empty `action`

#### Scenario: List before setup
- **WHEN** a signed-in owner with no source calls `list_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is fetched

#### Scenario: Categories before setup
- **WHEN** a signed-in owner with no source calls any action of `manage_categories` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

### Requirement: Idempotent writes
A `manage_accounts` or `manage_categories` write or a confirming `manage_templates` call that carries an `idempotency_key` SHALL be applied at most once per owner, tool and key within 24 hours. A repeat with the same arguments SHALL return the stored answer without writing; one with other arguments SHALL be refused with `conflict`. Only successful writes SHALL be recorded. The key lookup SHALL come before every check of the current state.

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

### Requirement: Optimistic revisions
A write that carries `expected_revision` SHALL be refused with `conflict` and `details.current_revision`, writing nothing, when the value differs from the current revision: the revision of the record that an update, a rename or a deletion is for, or of the settings for `update_settings` and every action that adds a record. An update whose given values all equal the current ones SHALL leave the revision unchanged.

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

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, `ledger_schema_steps` records all eight steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 8 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 8 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 8 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 8 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 8 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 and 8 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only step 8 runs, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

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
- **THEN** there are eleven: the five messenger tools and `ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages` and `manage_categories`

### Requirement: Transaction row
A row SHALL carry the id, the source, the date, the instant it happened (`null` for a day only), the time first seen, amount, currency, direction, the money fields, merchant code, account identifier, `account` and `card` as `{ id, name }` or `null`, state, `category`, the name of its category or `null`, `needs_review`, `counts_in_totals` and `possible_duplicates`, the ids it is flagged with. The amount SHALL be exact decimal text in the currency's own digits, without a sign.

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

#### Scenario: Names that cannot exist yet
- **WHEN** a filter names a merchant or a tag
- **THEN** the answer is `not_found`

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions` or `summarize_transactions`, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions` or `summarize_transactions`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are twelve: the overview and one guide for each of the eleven tools

#### Scenario: Text that agents read
- **WHEN** a client reads every guide and every tool description of either server
- **THEN** none names a removed tool

### Requirement: Legacy categories table
The composed server SHALL leave the legacy `categories` table of `bank/bank.db` and its rows unchanged. On a data root that is already migrated, neither the start of the server nor a bank tool SHALL read or write the table. The one-time persistence migration SHALL still copy legacy categories into it, so that the previous release finds them after a rollback.

#### Scenario: Data root with legacy categories
- **WHEN** the server runs on a migrated data root whose `bank/bank.db` holds legacy categories, and every bank tool is called
- **THEN** no statement on that database names the `categories` table, and its definition and rows are the same afterwards

#### Scenario: First start on a legacy data root
- **WHEN** the server starts for the first time on a data root whose combined database holds categories
- **THEN** `bank/bank.db` holds them in the `categories` table with their ids, names and patterns

#### Scenario: Legacy categories are not shown
- **WHEN** the owner lists their categories on a data root whose legacy `categories` table holds rows
- **THEN** none of the legacy categories is among them, and a category with the name of a legacy one can be added
