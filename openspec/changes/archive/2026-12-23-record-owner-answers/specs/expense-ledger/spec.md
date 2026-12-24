## ADDED Requirements

### Requirement: Answers of the owner
`classify_transactions` SHALL take `answers`, a list of at least one entry with a `transaction_id` and a `category`, `refunded` or both, and SHALL store them in one database transaction: all of them or none. It SHALL set no limit of its own on the number of entries, accept any category of the owner, fetch nothing, change no fact of a transaction and write nothing to the change log.

#### Scenario: Three answers in one call
- **WHEN** one call gives an open transaction the category "Food", one the category "internal transfer" and one `refunded: true`
- **THEN** all three are `checked` and no longer match `needs_review: true`, the last two have `counts_in_totals: false`, and their amounts are unchanged

#### Scenario: Many answers
- **WHEN** one call, within the request size that the server accepts, answers 1,000 open transactions
- **THEN** all of them are `checked`

### Requirement: Answer of an open transaction
An open transaction that is answered with a category or with `refunded: true` SHALL become `checked`. What the entry leaves out SHALL stay as it is, so a transaction with the mark alone is checked without a category.

#### Scenario: Mark alone
- **WHEN** an open transaction is answered with `refunded: true` only
- **THEN** it is `checked`, refunded and without a category

#### Scenario: Category and mark
- **WHEN** an entry has a category and `refunded: true`
- **THEN** the transaction is `checked` with both

### Requirement: Result of a classify call
The answer of `classify_transactions` SHALL give `checked`, the number of open transactions that became checked; `changed`, the number of checked ones whose answer is another one now; `open`, the number of the owner's transactions still open over all sources, without marked duplicates; and `classification_revision`.

#### Scenario: Numbers
- **WHEN** an owner with four open transactions answers three of them in the first call
- **THEN** the result is `checked: 3`, `changed: 0`, `open: 1` and `classification_revision: 2`

#### Scenario: Marked duplicate
- **WHEN** an open transaction is marked as a duplicate
- **THEN** `open` does not count it

### Requirement: Refused answers
A call with an entry that cannot be stored SHALL be refused whole, and no transaction, trace entry or revision SHALL change. A transaction or category that this owner does not have SHALL be `not_found`, alike whether it belongs to another owner or to nobody.

#### Scenario: Unknown transaction
- **WHEN** the second of two entries names the id of another owner's transaction, or an id that nobody has
- **THEN** the answer is `not_found` with the id in `details.transaction_id`, and the first transaction is still open

#### Scenario: Unknown category
- **WHEN** the second of two entries names a category that only another owner has, or that nobody has
- **THEN** the answer is `not_found` with `details.field: "answers[1].category"` and the name in `details.value`, and the first transaction is still open

### Requirement: Invalid answers
These SHALL be `invalid_argument` with the place in `details.field`: a missing or empty list, a transaction named twice, an entry without a category and mark, an entry that leaves an open transaction without an answer, the category `uncategorised`, and a field or an argument that the tool does not have.

#### Scenario: Empty list and reserved category
- **WHEN** a call has `answers: []`, or its first entry the category `uncategorised`
- **THEN** the answer is `invalid_argument` with `details.field` `answers` or `answers[0].category`

#### Scenario: Transaction twice
- **WHEN** two entries name the same transaction
- **THEN** the answer is `invalid_argument` with `details.field: "answers[1].transaction_id"`

#### Scenario: Not refunded alone
- **WHEN** an entry for an open transaction has only `refunded: false`
- **THEN** the answer is `invalid_argument` with `details.field: "answers[0].category"`

#### Scenario: Argument of a later version
- **WHEN** a call has `tags`, `acknowledge`, `corrections` or `duplicates` beside valid answers, also before the setup
- **THEN** the answer is `invalid_argument` and names the argument

### Requirement: Changed answers
An answer for a checked transaction SHALL replace the category, the mark or both that it gives and keep the other. One call SHALL change the answer of at most one transaction that was checked before it; more SHALL be `invalid_argument` with their ids in `details.transaction_ids`. An entry that repeats the stored answer SHALL change nothing and SHALL NOT count. Taking the refunded mark off a transaction without a category SHALL be refused with `invalid_argument` unless the entry has a category.

#### Scenario: Another category
- **WHEN** a checked transaction in "Food" is answered with "Travel"
- **THEN** it is in "Travel" and still `checked`, and the result has `checked: 0` and `changed: 1`

#### Scenario: Two changed answers
- **WHEN** one call gives two checked transactions another answer
- **THEN** the answer is `invalid_argument` and neither changed

#### Scenario: One changed among others
- **WHEN** one call changes a checked transaction, repeats the answer of another one and answers an open one
- **THEN** the call is applied, with `checked: 1` and `changed: 1`

#### Scenario: Mark taken off
- **WHEN** a checked transaction without a category is answered with `refunded: false`, first alone and then with a category
- **THEN** the first call is `invalid_argument`, and after the second the transaction is `checked`, not refunded and in that category

### Requirement: Checked transactions
A transaction SHALL become `checked` only through `classify_transactions`, and nothing SHALL take it out of that state. A changed bank message, a changed template, a refresh and a restart SHALL leave the category, the marks and the state of a checked transaction as they are.

#### Scenario: Message, template and restart
- **WHEN** the messages of a categorised and of a refunded transaction change to other amounts, the template of the chat is edited, the server is restarted, and the source is refreshed after each
- **THEN** both have the same category, mark, state and facts as before, and the trace has no new entry

### Requirement: Classification revision
Each owner SHALL have one classification revision, an integer that starts at 1 and rises by 1 with each `classify_transactions` call that changed something. `list_transactions` SHALL return it on every page and `classify_transactions` in its result, as `classification_revision`. It SHALL be apart from the revision of the settings.

#### Scenario: Nothing changed
- **WHEN** every entry of a call repeats the stored answer
- **THEN** the call succeeds with `checked: 0`, `changed: 0` and the same `classification_revision`

#### Scenario: Two owners
- **WHEN** owner A answers a transaction
- **THEN** the classification revision of owner B is unchanged

### Requirement: Classification trace
Each time an answer sets or changes the classification of a transaction, one entry SHALL be stored for it in the same database transaction: the transaction, `owner` as what set it, the time, and the resulting state, merchant, category and marks, with the names as they are at that moment. A refused call, an entry that repeats the stored answer and a replayed call SHALL store none. No tool SHALL decide anything by the trace.

#### Scenario: Answered and changed
- **WHEN** a transaction is answered with "Food" and later with "Travel"
- **THEN** the trace has exactly two entries for it, both set by `owner` with the state `checked`, the first with "Food" and the second with "Travel"

#### Scenario: Mark alone
- **WHEN** a transaction is answered with `refunded: true` only
- **THEN** its entry has no category and the refunded mark

## MODIFIED Requirements

### Requirement: Bank tool envelope
Answers of bank tools (`ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories`, `classify_transactions`) SHALL come from one envelope helper. A success SHALL carry `structuredContent` and the same JSON as text. An error SHALL set `isError: true` and carry `{ error: { code, message, action?, details? } }` in both, the code being `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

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
Before an owner has a source, `ledger_status`, `list_transactions`, `classify_transactions`, every `manage_categories` action and every `manage_accounts` action except `add_source` SHALL answer `setup_required` with an `action` that names `manage_accounts` `add_source`, `base_currency` and `owner_timezone`.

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

### Requirement: Idempotent writes
A `manage_accounts` or `manage_categories` write, a `classify_transactions` call or a confirming `manage_templates` call that carries an `idempotency_key` SHALL be applied at most once per owner, tool and key within 24 hours. A repeat with the same arguments SHALL return the stored answer without writing; one with other arguments SHALL be refused with `conflict`. Only successful writes SHALL be recorded. The key lookup SHALL come before every check of the current state.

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

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, `ledger_schema_steps` records all nine steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 9 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 9 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 9 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 9 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 9 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 9 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 and 9 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only step 9 runs, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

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
- **THEN** there are twelve: the five messenger tools and `ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories` and `classify_transactions`

### Requirement: Transaction list
`list_transactions` SHALL refresh the sources its query covers and then return one page of the owner's stored transactions, the resolved period, the unvalued remainder, the owner's classification revision and, per source in the query, the last successful catch-up. It SHALL carry no other totals.

#### Scenario: No totals
- **WHEN** any list is returned
- **THEN** the answer has only `base_currency`, `unvalued`, `period`, `transactions`, `classification_revision`, `next_cursor` and `sources`, and `incomplete` when a catch-up failed

#### Scenario: One transaction
- **WHEN** a source holds one stored transaction of 1,234.50 THB going out
- **THEN** its row has `amount: "1234.50"`, `currency: "THB"`, `direction: "out"`, `occurred_at`, `first_seen_at` and `counts_in_totals: true`, and `sources` names the source with its `last_caught_up_at`

#### Scenario: New message
- **WHEN** a bank message arrived since the last refresh and `list_transactions` is called
- **THEN** its transaction is in the list

#### Scenario: LINE cannot be read
- **WHEN** the fetch fails
- **THEN** the stored rows are returned and the source's `last_caught_up_at` is unchanged

### Requirement: Transaction row
A row SHALL carry the id, the source, the date, the instant it happened (`null` for a day only), the time first seen, amount, currency, direction, the money fields, merchant code, account identifier, `account` and `card` as `{ id, name }` or `null`, state, `category`, the name of its category or `null`, `refunded`, `needs_review`, `counts_in_totals` and `possible_duplicates`, the ids it is flagged with. The amount SHALL be exact decimal text in the currency's own digits, without a sign.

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

### Requirement: Review and totals filters
The state `open` SHALL match every transaction not `checked`. `needs_review: true` SHALL match the open transactions dated on or after their source's `review_from`, or found by a re-request of a time range, not marked as a duplicate, by the rule of `ledger_status`. `counts_in_totals` SHALL be false for a reversal, a refunded transaction, a marked duplicate and an internal transfer, whatever the state. A boolean filter with `false` SHALL match exactly the rows that `true` does not.

#### Scenario: Older than the review start
- **WHEN** an open transaction that no re-request found is dated before its source's `review_from`
- **THEN** the state filter `open` returns it and `needs_review: true` does not

#### Scenario: Refunded
- **WHEN** a transaction is marked as refunded
- **THEN** `counts_in_totals: false` returns it and `counts_in_totals: true` does not

#### Scenario: Internal transfer
- **WHEN** a transaction without a base amount is in the category "internal transfer"
- **THEN** `counts_in_totals: false` returns it and counts it as unvalued, and `counts_in_totals: true` does neither

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions` or `summarize_transactions`, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions` or `summarize_transactions`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are thirteen: the overview and one guide for each of the twelve tools

#### Scenario: Text that agents read
- **WHEN** a client reads every guide and every tool description of either server
- **THEN** none names a removed tool
