## ADDED Requirements

### Requirement: Added transactions
`add_transactions` SHALL store the payments of `transactions`, 1 to 100 entries, with `account_id`, `date`, `description`, `direction`, `amount`, `currency` and optionally `card_id` and `time`, all or none. It SHALL require an `idempotency_key`. Each SHALL become one transaction with a lasting random id, the next sequence number in the order of the entries, the origin `manual` and one change entry `new`. No bank message SHALL be recorded for it, and LINE SHALL not be asked.

#### Scenario: Batch for both kinds of account
- **WHEN** an owner adds in one call a payment of 350.00 THB in cash to a standalone account with a time, one to a card of it without a time, and an incoming one to an account of a LINE source
- **THEN** the list has these three once each, in this order, with the account, the card, the day, the direction and the exact amount of their entries, the first with its instant and the others with `occurred_at: null`, and the ledger has no message more than before

#### Scenario: Two equal payments
- **WHEN** a call has two equal entries
- **THEN** two transactions with different ids are stored, and figures count both

#### Scenario: After a restart
- **WHEN** the server is restarted after an addition
- **THEN** the rows are listed with the same ids, values and revisions

### Requirement: Facts of an added transaction
The `description` SHALL become the merchant code, with outer white space removed and inner runs replaced by one space. `time`, `HH:MM` or `HH:MM:SS`, SHALL be read in the timezone of the source of the account; without it the transaction SHALL have only its day. `amount` SHALL be a text with a decimal above zero and SHALL be stored exactly in the minor unit of `currency`, never rounded. The account identifier SHALL be `null`, and so SHALL be the raw text of the row.

#### Scenario: Time in the timezone of the source
- **WHEN** a payment on 2026-05-30 at `13:05` is added to an account whose source has the timezone `Asia/Tokyo`, by an owner in `Asia/Bangkok`
- **THEN** its row has `date: "2026-05-30"` and the instant 2026-05-30T04:05:00Z

#### Scenario: Digits of the currency
- **WHEN** `"7"` JPY, `"1.250"` KWD and `"99.9"` THB are added
- **THEN** the rows have the amounts `"7"`, `"1.250"` and `"99.90"`

#### Scenario: White space
- **WHEN** the description is `  Lunch   at  Som Tam `
- **THEN** the merchant code is `Lunch at Som Tam`

### Requirement: Answer of an addition
The answer of `add_transactions` SHALL be `base_currency`, `unvalued`, which covers the stored payments, and `transactions`, their rows as `list_transactions` returns them, in the order of the entries.

#### Scenario: Ids to go on with
- **WHEN** three payments are added
- **THEN** the third row of the answer has the id under which `list_transactions` returns the third payment, its state, `origin: "manual"`, `revision: 1`, `statement_links: []`, `hidden: false` and `comment: null`, and the list shows the same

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
- **THEN** the answer is `invalid_argument`, names that field, and the input schema in `tools/list` does not show one

### Requirement: Additions are private to their owner
An `account_id` or `card_id` that this owner does not have SHALL be `not_found`, alike whether it belongs to another owner or to nobody, and nothing of the call SHALL be stored. Added transactions, their adjustments and their figures SHALL be visible to their owner only.

#### Scenario: Account of another owner
- **WHEN** owner B adds a payment to an own account and one to an account of owner A in one call
- **THEN** the answer is `not_found` with the field and the id, as for an id that nobody has, and neither owner has a new transaction

#### Scenario: Transaction of another owner
- **WHEN** owner B adjusts an added transaction of owner A
- **THEN** the answer is `not_found` with `details.transaction_id`, and the transaction and its history are unchanged

### Requirement: Classification of added transactions
An added transaction SHALL get its state, merchant and category from the owner's merchants as one of a bank message does, with a trace entry set by `auto`. Merchant writes, answers, tags, comments, duplicate marks and page tokens SHALL work on it as on any other. It SHALL need review by the rule of every open transaction; one dated before the review start SHALL be classified by its id.

#### Scenario: Merchant matches
- **WHEN** a merchant with one category has the pattern `som tam*` and a payment with the description `Som Tam Nua` is added
- **THEN** its row has the state `auto`, the merchant and the category, and after a merchant write that changes the category it has the new one

#### Scenario: Before the review start
- **WHEN** a payment dated before the `review_from` of its source is added and then answered by the id of the answer
- **THEN** `needs_review: true` never returns it, and it is `checked` with the category and counts in the figures of its day

### Requirement: Value of an added transaction
An added transaction SHALL get its base amount when it is stored: its own amount in the base currency, else the amount converted by the rules of a conversion. Before the write the server SHALL ask for the rates that are missing, within the limits and the waiting time of a refresh. Without a rate it SHALL be stored without a base amount and be valued late as any other, also under a standalone account. A call that is refused before the write SHALL ask for no rate.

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

### Requirement: Added transactions in lists and figures
Every list, filter, summary and figure SHALL treat an added transaction as one of a bank message, and count it once. A refresh, a re-read and a template change SHALL not change it, but for late valuation.

#### Scenario: Counted once
- **WHEN** a payment is added to a card, and figures are asked for by account, card, source, category and day, and with filters by its account, its card, its source, its amount and `has_card: true`
- **THEN** each has it exactly once, and the total is higher by its base amount than before

#### Scenario: Template change
- **WHEN** a LINE account has an added transaction, and a template of its chat changes and all messages are read again
- **THEN** the added transaction is unchanged, with the same revision

### Requirement: Revision of a transaction
The `revision` of a transaction SHALL start at 1 and rise by one with each change of its facts, its reversal mark, its base amount or its hidden flag. Answers, tags, comments, duplicate marks and merchant writes SHALL not change it.

#### Scenario: What changes it
- **WHEN** a transaction of a bank message is revised by a new read, then valued late, and then answered, tagged and commented
- **THEN** its revision is 2 after the first, 3 after the second, and stays 3

### Requirement: Hidden transactions
`adjust_transactions` SHALL take `adjustments`, 1 to 100 entries with `transaction_id`, `expected_revision`, `operation`, `reason` and `evidence`, and an `idempotency_key`, all required, and store all entries or none. `hide` SHALL hide an added transaction and `restore` show it again; but for the revision nothing else SHALL change. The answer SHALL be `adjusted`, the `transaction_id`, `revision` and `hidden` of each, in the order of the entries.

#### Scenario: Hide and restore
- **WHEN** an added transaction with a category, a tag and a comment is hidden and then restored
- **THEN** while it is hidden the default list, `needs_review: true`, `state: "open"`, `ledger_status` and every total are as if it did not exist, and afterwards its row differs from the first one only in its revision, which is higher by two, and all totals are as before

#### Scenario: Transaction with a comment
- **WHEN** a commented transaction is hidden with an `idempotency_key`
- **THEN** neither the answer nor the record of the key holds the comment, and the comment is on the row after a restore

#### Scenario: Several at once
- **WHEN** one call hides one transaction and restores another
- **THEN** both are stored, and `adjusted` has both ids in the order of the entries with their new revisions, `hidden: true` and `hidden: false`

### Requirement: Finding hidden transactions
Without the filter field `hidden`, lists, `unvalued`, figures and filters of `tags` SHALL leave hidden transactions out, whatever the other fields, except those named in `transaction_ids`. `hidden: true` SHALL match only hidden ones, marked duplicates among them included unless `marked_duplicate` is given, and `false` only the others, also with `transaction_ids`.

#### Scenario: Asked for
- **WHEN** a transaction is hidden
- **THEN** the lists without a filter, with its state, its account, `counts_in_totals: false`, `changed_since` or `hidden: false` do not return it, and `hidden: true` and `transaction_ids` with its id do, with `hidden: true`, `needs_review: false` and `counts_in_totals: false` in its row

#### Scenario: Hidden marked duplicate
- **WHEN** a hidden transaction is also marked as a duplicate
- **THEN** `hidden: true` returns it, and `marked_duplicate: true` returns it only together with `hidden: true`

#### Scenario: Page that the owner saw
- **WHEN** an `auto` row of a page is hidden after the page was read, and the token of the page is sent
- **THEN** the answer is `conflict` and names the token as stale

### Requirement: Duplicates of a hidden transaction
A transaction SHALL NOT be marked as a duplicate of a hidden one. A call with such an entry SHALL be refused whole with `conflict`, and `details.hidden` SHALL be a list of `{ field, transaction_id }`, the place of the entry's `duplicate_of` and the hidden transaction, beside `marked` and `pointed_to`. Without such an entry `details` SHALL have no `hidden`.

#### Scenario: Duplicate of a hidden one
- **WHEN** a call has a valid answer and marks a transaction as a duplicate of a hidden one
- **THEN** the answer is `conflict`, `details.hidden` names `duplicates[0].duplicate_of` and the hidden transaction, and nothing is stored

#### Scenario: Hidden one marked
- **WHEN** a hidden transaction is marked as a duplicate of one that is shown, and restored later
- **THEN** both calls succeed, and it is still marked and in no total

### Requirement: Adjustment history
Each adjustment SHALL be kept with its operation, the actor `owner`, the reason, the evidence, the time, the revision after it, and the values that it changed, before and after. `list_transactions` SHALL return them as `adjustment_history` of each row, oldest first, when `include_adjustment_history` is true, and SHALL leave the field out otherwise. An adjustment SHALL write nothing to the change log and the trace.

#### Scenario: History of a restored row
- **WHEN** a transaction is hidden and restored, each with a reason and evidence, and listed with `include_adjustment_history: true` after a restart
- **THEN** its history has a `hide` with `old_values: { "hidden": false }` and `new_values: { "hidden": true }` and a `restore` with the opposite, each with actor, reason, evidence, time and revision

#### Scenario: Row that was never adjusted
- **WHEN** a transaction of a bank message is listed with `include_adjustment_history: true`
- **THEN** its row has `adjustment_history: []`

### Requirement: Refused adjustments
An entry that does not fit the ledger SHALL refuse the whole call with `conflict`, and `details` SHALL name the place and the transaction in the first list that fits: `not_added`, a transaction of a bank message; `stale`, another revision than `expected_revision`, with `current_revision`; `no_change`, one that is hidden or shown already; `pointed_to`, a hide of a transaction that others are marked as duplicates of, with their ids in `duplicates`.

#### Scenario: Stale revision
- **WHEN** a transaction was hidden and restored, and a hide comes with the revision from before, beside a valid entry
- **THEN** the answer is `conflict`, `details.stale` has the place, the id and `current_revision: 3`, and neither transaction changed

#### Scenario: Transaction of a bank message
- **WHEN** a hide names a transaction with the origin `line` and its current revision
- **THEN** the answer is `conflict` with it in `details.not_added`, and it still counts

#### Scenario: Others are duplicates of it
- **WHEN** a LINE transaction is marked as a duplicate of an added one, and the added one is to be hidden
- **THEN** the answer is `conflict` with the id of the LINE transaction in `details.pointed_to`, and after the mark was taken off the hide is stored

#### Scenario: Hidden already
- **WHEN** a hidden transaction is to be hidden again with its current revision
- **THEN** the answer is `conflict` with it in `details.no_change`, and its history has one entry

### Requirement: Invalid adjustments
These SHALL be `invalid_argument` with the place in `details.field`, and store nothing: a missing `idempotency_key`; an empty list or more than 100 entries; an entry with a missing or an unknown field; an operation other than `hide` and `restore`; an `expected_revision` that is not an integer of at least 1; a reason or evidence that is empty or above 500 characters; and a transaction named by two entries.

#### Scenario: Operation of a later release
- **WHEN** an entry has the operation `revert` or `set_settlement`
- **THEN** the answer is `invalid_argument` and names the operation, and the input schema in `tools/list` shows only `hide` and `restore`

#### Scenario: No reason
- **WHEN** the second entry has a blank `reason`
- **THEN** the answer is `invalid_argument` with `details.field: "adjustments[1].reason"`

### Requirement: No full card number in additions and adjustments
A description, a reason or evidence that holds a full card number, as defined for standalone records, SHALL be refused with `invalid_argument`, for LINE and for standalone accounts. The refusal SHALL name the field and SHALL NOT repeat the text. No description, reason or evidence SHALL be written to a log of the server.

#### Scenario: Card number in a description
- **WHEN** a payment with the description `Refund 4111 1111 1111 1111` is added to a LINE account
- **THEN** the answer is `invalid_argument`, names the description, does not contain the number, and nothing is stored

#### Scenario: Card number in the evidence
- **WHEN** a hide has the number in its evidence
- **THEN** the answer is `invalid_argument`, does not contain the number, and the transaction is still shown

### Requirement: Upgrade of stored transactions
Opening a ledger of the previous release SHALL give its transactions the origin `line` and change nothing else about them: ids, accounts, comments, classifications, marks, base amounts, change log and trace, and every total.

#### Scenario: Ledger with decisions
- **WHEN** a ledger with thirteen steps that has a checked transaction with a comment and a tag, a marked duplicate, a converted one and one of a card is opened, and a payment is added
- **THEN** the rows of the old transactions have the ids, values and marks that were stored, `origin: "line"` and `revision: 1`, and the figures without the added payment are those of the stored amounts

### Requirement: Copy before a schema step
Before the first pending step runs on a ledger that has recorded steps, the server SHALL write a whole copy of `bank.db` beside it, named `bank.db.before-step-` and the number of that step, readable by no more people than the ledger, and SHALL never overwrite one. When it cannot, it SHALL NOT start, and the ledger SHALL be unchanged. When a step fails, the copy of this start SHALL be removed.

#### Scenario: No pending step
- **WHEN** a new ledger is created, or one with all steps is opened
- **THEN** there is no copy

#### Scenario: Upgrade
- **WHEN** a ledger with thirteen steps is opened, closed and opened again
- **THEN** one copy `bank.db.before-step-14` exists, which has thirteen steps and all rows of the old ledger, with the file mode of `bank.db`

#### Scenario: Restored copy
- **WHEN** the copy is put back in place of `bank.db` by copying it, and this release opens it again
- **THEN** the first copy is unchanged and a second one, `bank.db.before-step-14.2`, exists

#### Scenario: No room for the copy
- **WHEN** the copy cannot be written
- **THEN** opening the ledger fails, `bank.db` has thirteen steps and its rows, and no partial copy is left

#### Scenario: Failed step
- **WHEN** a step fails after the copy was written
- **THEN** opening the ledger fails, the copy of this start is gone, and earlier copies are still there

#### Scenario: Copy that was interrupted
- **WHEN** a partial copy of an interrupted start lies in the folder
- **THEN** the next start replaces it by a whole one and starts

## MODIFIED Requirements

### Requirement: Bank tool envelope
The answers of all eleven bank tools, those beside the five messenger tools, SHALL come from one helper. A success SHALL have `structuredContent` and the same JSON as text. An error SHALL have `isError: true` and `{ error: { code, message, action?, details? } }` in both, with the code `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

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
Before an owner has a source, `ledger_status`, `list_transactions`, `analyze_transactions`, `classify_transactions`, `add_transactions`, `adjust_transactions`, every `manage_categories` and `manage_merchants` action and every `manage_accounts` action except `add_source`, and except `add_account` with `provider: "standalone"`, SHALL answer `setup_required` with an `action` that names `manage_accounts` `add_source`, `base_currency` and `owner_timezone`.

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

#### Scenario: Figures before setup
- **WHEN** a signed-in owner with no source calls `analyze_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is fetched

#### Scenario: Added payment before setup
- **WHEN** a signed-in owner with no source calls `add_transactions` or `adjust_transactions` with valid arguments
- **THEN** the answer is `setup_required`, no rate is asked for and nothing is stored

### Requirement: Idempotent writes
A write of `manage_accounts`, `manage_categories`, `manage_merchants`, `classify_transactions`, `add_transactions` or `adjust_transactions`, or a confirming `manage_templates` call, that carries an `idempotency_key` SHALL be applied at most once per owner, tool and key within 24 hours. A repeat with the same arguments SHALL return the stored answer; one with others SHALL be `conflict`. Only successful writes SHALL be recorded. The key lookup SHALL come before every check of the current state.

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

#### Scenario: Retried tag writes
- **WHEN** `add_tag`, `rename_tag` or `delete_tag`, or a `classify_transactions` call with `tags`, is sent twice with the same `idempotency_key` and arguments, and the tags of the transactions were changed by another call in between
- **THEN** both answers are identical, and tags and transactions are unchanged by the second call

#### Scenario: Retried acknowledgement
- **WHEN** a call with `acknowledge` is sent twice with the same `idempotency_key` and arguments, and then without the key
- **THEN** the first two answers are identical and the pages were checked once, and the third call is `conflict`

#### Scenario: Retried addition
- **WHEN** `add_transactions` is sent twice with the same `idempotency_key` and arguments, and one of the added transactions was answered in between
- **THEN** both answers are identical, ids included, each payment is stored once, and no rate is asked for by the second call

#### Scenario: Retried adjustment
- **WHEN** a hide is sent twice with the same `idempotency_key` and arguments, and the transaction was restored in between
- **THEN** both answers are identical, the transaction stays restored, and the second call adds nothing to its history

### Requirement: Optimistic revisions
A write that carries `expected_revision` as an argument of the call SHALL be refused with `conflict` and `details.current_revision`, writing nothing, when the value differs from the current revision: the revision of the record that an update, a rename or a deletion is for, of the settings for `update_settings` and every action that adds a record, or the classification revision for `classify_transactions`. An update whose given values all equal the current ones SHALL leave the revision unchanged.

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

#### Scenario: Stale revision of a tag
- **WHEN** `rename_tag` or `delete_tag` is sent with an `expected_revision` that is not the tag's, or `add_tag` with one that is not the settings'
- **THEN** the answer is `conflict` with the current one in `details.current_revision`, and no tag changed

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, `ledger_schema_steps` records all fourteen steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 14 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 14 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 14 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 14 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 14 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 14 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 14 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 14 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 14 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 14 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 14 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 and 14 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only step 14 runs, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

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
- **THEN** there are sixteen: the five messenger tools and `ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories`, `manage_merchants`, `classify_transactions`, `analyze_transactions`, `add_transactions` and `adjust_transactions`

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions` or `summarize_transactions`, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide, no skill and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions` or `summarize_transactions`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are the overview, one guide for each of the sixteen tools, and the skills with their index, and no other

#### Scenario: Text that agents read
- **WHEN** a client reads every guide, every skill and every tool description of either server
- **THEN** none names a removed tool

### Requirement: Transaction row
A row SHALL carry id, source, `origin`, `revision`, `hidden`, `statement_links`, date, instant (`null` for a day only), first-seen time, amount, currency, direction, money fields, merchant code, account identifier, `account` and `card` (`{ id, name }` or `null`), state, `merchant` and `category` (name or `null`), `suggested_categories`, `reversal`, `refunded`, `tags`, `comment`, `needs_review`, `counts_in_totals`, `duplicate_of` (id or `null`), `possible_duplicates` (ids) and `correction`.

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

#### Scenario: Row of a bank message
- **WHEN** a transaction was made from a bank message and nothing changed it since
- **THEN** its row has `origin: "line"`, `revision: 1`, `statement_links: []` and `hidden: false`

### Requirement: Filter set
`list_transactions` and `analyze_transactions` SHALL take one `filter` with `period`, `date_from`, `date_to`, `sources`, `accounts`, `cards`, `categories`, `state`, `needs_review`, `changed_since`, `merchants`, `tags`, `currency`, `direction`, `amount_min`, `amount_max`, `counts_in_totals`, `marked_duplicate`, `hidden`, `has_account`, `has_card`, `has_merchant`, `has_tag` and `has_comment`. A transaction SHALL match only when it matches every field given; in a list any entry matches.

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
The state `open` SHALL match every transaction not `checked`. `needs_review: true` SHALL match the unmarked open ones dated on or after their source's `review_from`, or found by a re-request, and every checked one with a pending correction, but no hidden one. `counts_in_totals` SHALL be false for a reversal, a refunded, marked or hidden one and an internal transfer, in any state. With `false` both SHALL match exactly the other rows that `marked_duplicate` and `hidden` leave.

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

### Requirement: Changed since a day
The filter `changed_since` SHALL take a real date `YYYY-MM-DD` and match the transactions with a change-log entry of any kind, or an adjustment, at or after the start of that day in the owner's timezone, whatever their own date.

#### Scenario: Revised later
- **WHEN** one of two transactions stored on 5 June is revised on 6 June
- **THEN** `changed_since: 2026-06-06` returns only the revised one and `changed_since: 2026-06-05` returns both

#### Scenario: Midnight of the owner
- **WHEN** the owner is in `Asia/Bangkok` and one transaction is stored just before midnight there and one at midnight
- **THEN** `changed_since` with the new day returns only the second

#### Scenario: Not a date
- **WHEN** `changed_since` is `2026-02-30` or a number
- **THEN** the answer is `invalid_argument` and names `filter.changed_since`

#### Scenario: Hidden and restored later
- **WHEN** two transactions were added on 5 June, and on 6 June one is hidden and the other is hidden and restored
- **THEN** `changed_since: 2026-06-06` returns the restored one, and with `hidden: true` the hidden one

### Requirement: Account of a transaction
A transaction of a bank message SHALL belong to the card or account of its source whose identifier equals its account identifier, compared exactly; a transaction of a card SHALL also belong to the card's account. An added transaction SHALL belong to the card or account that it was added to, whatever the identifiers. This SHALL hold for transactions stored before and after the record was added or changed. It SHALL change no fact of a transaction and add no entry to the change log.

#### Scenario: Transaction of a card
- **WHEN** an account has two cards and a message is ingested that carries the identifier of one
- **THEN** its row shows that card and the account

#### Scenario: Account added later
- **WHEN** transactions are stored and an account with their identifier is added afterwards
- **THEN** they are listed under it, and their change log still has only its `new` entry

#### Scenario: Almost the same identifier
- **WHEN** a card has the identifier `x1234` and a transaction the account identifier `X1234`, or the same `x1234` in another source
- **THEN** the transaction does not belong to the card

#### Scenario: Added transaction and identifiers
- **WHEN** a payment is added to a card without an identifier, and later the card gets the identifier `x1` and another account of its source `x2`
- **THEN** its row has that card, the account of the card and `account_identifier: null` throughout

#### Scenario: Card moved
- **WHEN** a card of a LINE source with an added transaction and one of a bank message is moved to another account of the source
- **THEN** both transactions belong to the card and to its new account

### Requirement: Transactions left out of the summary
A transaction that does not count in totals SHALL be in no group, in neither `other` nor `total`, and SHALL be in `left_out` exactly once, under the first reason that holds of `hidden`, `duplicate`, `reversal`, `refunded` and `internal_transfer`. Each reason that has transactions SHALL carry the same four figures as a group.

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

### Requirement: Marked duplicates in lists
Without the filter field `marked_duplicate`, lists, `unvalued`, the summary and filters of `tags` SHALL leave marked duplicates out, whatever the other fields, except those with a pending correction under `needs_review: true`, those named in `transaction_ids`, and those that `hidden: true` finds. `marked_duplicate: true` SHALL match only marked duplicates, and `false` only the others, also with `needs_review: true` or `transaction_ids`.

#### Scenario: Hidden unless asked for
- **WHEN** a transaction is marked as a duplicate
- **THEN** the list without a filter and those with its state, `counts_in_totals: false`, `needs_review: false`, `changed_since` or `marked_duplicate: false` do not return it, and `marked_duplicate: true` and `transaction_ids` with its id do

#### Scenario: Pending correction
- **WHEN** a new read of the message of a checked marked duplicate gives other facts
- **THEN** `needs_review: true` returns it with its `duplicate_of` and `correction`, `needs_review: true` with `marked_duplicate: false` does not, and after the owner accepted or rejected the correction only its mark is left and `needs_review: true` does not return it

### Requirement: Duplicate marks
`duplicates` of `classify_transactions` SHALL be a list of entries with a `transaction_id` and a `duplicate_of`. The id of another transaction of the owner that is not hidden, flagged or not, SHALL mark the first as a duplicate of it or point a marked one to it; `null` SHALL take the mark off. A mark SHALL change nothing else of either transaction, and write one trace entry set by `owner` and nothing to the change log. The server SHALL mark nothing by itself.

#### Scenario: Marked and unmarked
- **WHEN** an open transaction dated after `review_from` is marked as a duplicate of another one, and unmarked later
- **THEN** while marked it has the same state and category, `counts_in_totals: false` and `needs_review: false`, the row of the other one is unchanged, and after the second call its row is as it was before the first and needs review again

#### Scenario: Checked transaction
- **WHEN** a checked transaction that counts is marked and unmarked
- **THEN** it is `checked` with its category throughout, and the figures are the same before and after

### Requirement: Marks of one call together
A marked transaction SHALL never be the duplicate of a marked one. The entries of a call SHALL be judged by their joint result, not by their order. Entries that would leave such a pair SHALL be `conflict` with, in `details`: `marked`, `{ field, transaction_id, duplicate_of }` of each `duplicate_of` that would be marked itself, and `pointed_to`, `{ field, transaction_id, duplicates }` of each transaction to mark to which others without an entry point.

#### Scenario: Duplicate of a marked one
- **WHEN** the second of two entries names a `duplicate_of` that is marked, or that the other entry marks
- **THEN** the answer is `conflict`, `details.marked` names that entry's place, the marked transaction and what it points to, and nothing is stored

#### Scenario: Others point to it
- **WHEN** a call marks a transaction to which two others point
- **THEN** the answer is `conflict` and `details.pointed_to` names the transaction and the ids of the two, and after one is pointed elsewhere and the other unmarked, also in the same call, the mark is accepted

#### Scenario: Group turned around
- **WHEN** B and C are duplicates of A, and one call unmarks B and marks A and C as duplicates of B
- **THEN** the call succeeds, B is not marked, and A and C point to B

### Requirement: Cursor of another query
A cursor used with another list, filter, id list or order, or a text that is no cursor, SHALL be answered with `invalid_argument`. Page size, raw text, the change log, the adjustment history and the summary MAY change between pages, and the same query written differently SHALL be accepted.

#### Scenario: Same filter written differently
- **WHEN** the next page is asked for with the same sources in another order
- **THEN** the cursor is accepted

#### Scenario: Other filter
- **WHEN** a cursor is used with a filter other than the one it was made with
- **THEN** the answer is `invalid_argument`

#### Scenario: Summary on a later page
- **WHEN** the first page is read without the summary and the second one with `include_summary: true`
- **THEN** the cursor is accepted and the summary covers all pages

### Requirement: Late valuation
When a refresh has the rate of an unvalued transaction of its sources, it SHALL store the base amount and the rate and log one entry `valued` with the values before and after, also for a checked transaction. Nothing else of the transaction but its revision SHALL change.

#### Scenario: Rate arrives
- **WHEN** a transaction was stored without a rate, and a later refresh gets the rate
- **THEN** the transaction has a base amount and the rate, the log has one `valued` entry after `new`, and it is no longer counted as unvalued

#### Scenario: Checked transaction
- **WHEN** the unvalued transaction is checked
- **THEN** it is valued and its facts, state and marks are unchanged

### Requirement: Tagging by filter
The `filter` of an entry SHALL take the filter set of `list_transactions` and match every stored transaction that the list returns for it over all its pages, whatever their number. It SHALL be matched on the state before the call, also when the call has answers or other entries, and nothing SHALL be fetched. An empty filter SHALL match every transaction of the owner that is neither marked as a duplicate nor hidden.

#### Scenario: More than one page
- **WHEN** a filter matches more transactions than a page of the list holds, and one call adds a tag by this filter
- **THEN** exactly the transactions on the pages of the list for this filter carry the tag, and `matched` and `changed` are their number

#### Scenario: Second call
- **WHEN** the same call is sent again without a key
- **THEN** `matched` is the same, `changed` is 0, and the classification revision is unchanged

#### Scenario: Answer in the same call
- **WHEN** a call answers an open transaction and adds a tag by the filter `needs_review: true`, which matched it before the call
- **THEN** the transaction is `checked` and carries the tag

#### Scenario: Entry before it
- **WHEN** the first entry adds "AI" to transactions without a tag and the second removes "Trip" by the filter `tags: ["AI"]`
- **THEN** the second entry has `matched: 0`

#### Scenario: Marked duplicates
- **WHEN** a tag is added by a filter with or without `marked_duplicate` while some transactions are marked as duplicates
- **THEN** exactly the rows of the list for this filter carry the tag

### Requirement: Result of a classify call
The answer of `classify_transactions` SHALL give `checked`, the number of open transactions that became checked; `changed`, the number of checked ones whose answer is another one now; `open`, the number of the owner's transactions still open over all sources, without marked duplicates and hidden ones; and `classification_revision`.

#### Scenario: Numbers
- **WHEN** an owner with four open transactions answers three of them in the first call
- **THEN** the result is `checked: 3`, `changed: 0`, `open: 1` and `classification_revision: 2`

#### Scenario: Marked duplicate
- **WHEN** an open transaction is marked as a duplicate
- **THEN** `open` does not count it

#### Scenario: Hidden transaction
- **WHEN** an open transaction is hidden
- **THEN** `open` does not count it

### Requirement: Result of an acknowledgement
With `acknowledge` in the call, the answer SHALL also give `open_on_pages`, the number of transactions on the acknowledged pages that are still open, without marked duplicates and hidden ones. Without it the answer SHALL have no `open_on_pages`. `checked` SHALL count the acknowledged transactions together with the answered ones.

#### Scenario: Numbers of an acknowledgement
- **WHEN** an owner with seven open transactions acknowledges one page of three rows, of which one is `auto`
- **THEN** the result has `checked: 1`, `open: 6` and `open_on_pages: 2`

#### Scenario: Call without tokens
- **WHEN** a call has only `answers` or `tags`
- **THEN** the result has no `open_on_pages`

### Requirement: Rollback guard for new writes
With the guard `off`, every write that adds or changes a standalone account, its card or its source, and every call of `add_transactions` and `adjust_transactions`, also for LINE accounts, SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. All reads, and all writes to LINE records, settings and classification, SHALL work as with `on`.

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
