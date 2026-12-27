## ADDED Requirements

### Requirement: Checking a statement
`reconcile_transactions` `preview` SHALL check a structured bank statement of one account of the owner and write nothing: no statement, no transaction, no revision and no retry key. It SHALL answer the `state` the statement would have, `problems`, `warnings` and `checks`. It SHALL compare nothing with the transactions of the ledger.

#### Scenario: Complete statement
- **WHEN** an owner previews a statement with two card sections, all pages, a complete period, complete dates and exact balances, and entries for a purchase, a payment, a fee, a refund and a reversal
- **THEN** `save_as` and `state` are `open`, `problems` is empty, `checks` has one item for each section and one for the whole statement, each with a `difference` of 0.00, and there is a `validation_token`

#### Scenario: Nothing is written
- **WHEN** a statement is previewed and then `list` is called
- **THEN** the list is empty, and the transactions, figures and revisions of the owner are as before

### Requirement: Actions for statements
`reconcile_transactions` SHALL offer exactly the actions `preview`, `save`, `list`, `get` and `delete`. Any other action, such as comparing or linking, SHALL be `invalid_argument`, and no guide, skill or description SHALL offer one.

#### Scenario: Action of a later release
- **WHEN** `reconcile_transactions` is called with the action `compare`, `link` or `replace`
- **THEN** the answer is `invalid_argument` and names the five actions

### Requirement: What a save would do
`preview` SHALL answer in `save_as` what a save would do: `open` or `draft` for a new version, `unchanged` for the content of the current version of the statement it matches, `null` when nothing can be saved. It SHALL also answer the `statement_id` and `current_revision` of the saved statement it matches, or `null`, the `overlaps`, `automatic_actions`, the number of `entries`, and a `validation_token`, which is `null` when `save_as` is.

#### Scenario: New statement
- **WHEN** a statement is previewed that matches no saved one
- **THEN** `statement_id` and `current_revision` are `null` and there is a `validation_token`

#### Scenario: Saved already
- **WHEN** the content of a saved statement is previewed again
- **THEN** `save_as` is `unchanged`, and `statement_id` and `current_revision` are those of the saved one

### Requirement: Form of a statement
A statement SHALL have `account_id`, `statement_date`, `currency`, `page_count`, `pages` and 1 to 20 `sections`, and optionally `bank_reference`, `period_from`, `period_to`, `period_basis` (`statement`, `adjacent_statement` or `owner`), `opening_balance` and `closing_balance`. A section SHALL be of one card of the account, or of the account itself when `card_id` is absent, with optional balances and its `entries`, which may be none.

#### Scenario: Card without entries
- **WHEN** a section has a card, the balances 0.00 and 0.00 and no entries
- **THEN** it is accepted, and `checks` has it with a difference of 0.00

### Requirement: Form of an entry
An entry of a statement SHALL have `page`, `description`, `direction` (`debit` or `credit`) and `billed_amount`, and optionally `transaction_date`, `transaction_time`, `posting_date` and `original_amount` with `original_currency`. A statement SHALL have at most 200 pages and 500 entries.

#### Scenario: Too many entries
- **WHEN** the sections have 501 entries together
- **THEN** the answer is `invalid_argument` and nothing is stored

#### Scenario: Half of an original amount
- **WHEN** an entry has `original_amount` without `original_currency`, or the reverse
- **THEN** the answer is `invalid_argument` with the path of the missing field

### Requirement: Malformed statements are refused
A violation of the form SHALL be `invalid_argument` with the path of the value in `details.field`, for example `statement.sections[0].entries[3].billed_amount`. An `account_id` or `card_id` that the owner does not have SHALL be `not_found` with the path. These refusals SHALL NOT repeat a value that was sent.

#### Scenario: Unknown field
- **WHEN** a statement, a section or an entry has a field that is not listed, such as `password` or `file`
- **THEN** the answer is `invalid_argument` with the path of the field, and nothing is stored

#### Scenario: Card of another account
- **WHEN** a section names a card of the owner that is under another account
- **THEN** the answer is `invalid_argument` with the path of that `card_id`

#### Scenario: Entry on a page that was not read
- **WHEN** `pages` is 1 and 2 and an entry has `page: 3`
- **THEN** the answer is `invalid_argument` with the path of that `page`

#### Scenario: Repeated parts
- **WHEN** a card, or the account itself, has two sections, or a page is listed twice or is above `page_count`
- **THEN** the answer is `invalid_argument` with the path

#### Scenario: Card number as an id
- **WHEN** `card_id` is a full card number
- **THEN** the answer is `not_found` with the path of the field and does not contain the number

### Requirement: Texts of a statement
A description SHALL have 1 to 200 characters and a bank reference 1 to 100, after white space at the ends is removed and each run of white space is made one space. Any other text SHALL be `invalid_argument`.

#### Scenario: Blank or too long
- **WHEN** a description or a bank reference is blank or has one character too many
- **THEN** the answer is `invalid_argument` with the path of the field, and nothing is stored

### Requirement: Dates and amounts of a statement
A complete date SHALL be from 2000-01-01 to tomorrow in the timezone of the account's source. A period SHALL NOT end before it starts, and a period date and `period_basis` SHALL come together. A time SHALL come with a transaction date. An amount SHALL be a decimal text above zero, a balance one of any sign, both with at most the digits of the currency and not too large to be stored exactly. Any other value SHALL be `invalid_argument`.

#### Scenario: Year of another calendar
- **WHEN** an entry has the posting date `2569-12-20`
- **THEN** the answer is `invalid_argument` with the path of that date, and does not contain the date

#### Scenario: Negative balance
- **WHEN** a card opens at `-20.00` because the owner paid too much
- **THEN** the balance is accepted and counted with its sign

#### Scenario: Amount that is not exact
- **WHEN** a billed amount in THB is `10.005`, `0`, `-5.00` or the number 5
- **THEN** the answer is `invalid_argument` with the path of the amount

#### Scenario: Period without its source
- **WHEN** a statement has `period_from` and `period_to` and no `period_basis`
- **THEN** the answer is `invalid_argument` with `statement.period_basis`

### Requirement: Billing currency of a statement
A statement whose `currency` is a valid code other than the owner's base currency SHALL be refused by `preview` and `save` with `conflict`, `details.reason: "billing_currency"` and both currencies in `details.billing_currency` and `details.base_currency`, and SHALL get no `validation_token`.

#### Scenario: Statement in another currency
- **WHEN** an owner with the base currency THB previews or saves a statement in USD
- **THEN** the answer is `conflict` with `billing_currency: "USD"` and `base_currency: "THB"`, and nothing is stored

#### Scenario: Purchase in another currency
- **WHEN** an entry of a THB statement has a billed amount and an original amount of 10.00 USD
- **THEN** the statement is accepted, and both amounts are kept

### Requirement: Problems that make a draft
A statement with a problem SHALL be a `draft`, one without `open`. Problems SHALL be `missing_pages` with the `pages` up to `page_count` that were not read, `period_unknown` when the period is not complete, `incomplete_date` for an entry without a date or with one sent as `MM-DD`, and `balance_missing` for a section or the whole without an opening or closing balance. `place` SHALL name the part. One complete date of an entry SHALL be enough when the other is absent.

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

### Requirement: Arithmetic of a statement
For each section and for the whole, opening + debits − credits SHALL be the closing balance, else the problem is `arithmetic`. When all opening balances are known, those of the sections SHALL add up to that of the statement, and the same for the closing balances, else the problem is `sections_total`. Both SHALL have `expected`, `stated` and `difference`, which is `stated` minus `expected`. Sums SHALL be exact, and payments, fees, refunds and reversals SHALL count by their direction.

#### Scenario: Arithmetic error of one section
- **WHEN** the entries of one card add up to 0.01 less than its closing balance says
- **THEN** `problems` has `arithmetic` for this section with the expected and the stated balance and the difference 0.01, or -0.01 when they add up to 0.01 more, and `save_as` is `draft`

#### Scenario: Card left out
- **WHEN** a bill goes from 500.00 to 500.00, its card A from 100.00 to 100.00, and its card B with the balance 400.00, a payment and purchases of 400.00 is left out
- **THEN** `problems` has `sections_total` for the opening and for the closing balance, with expected 100.00 and stated 500.00, and `save_as` is `draft`

### Requirement: Posting date outside the period
A complete posting date outside a complete period SHALL give the warning `posting_outside_period` with the place of the entry, the date, and in `fits` the same month and day of another year that lies in the period, or `null`. It SHALL NOT make a draft. A transaction date outside the period SHALL give no warning.

#### Scenario: Wrong year
- **WHEN** the period is 2026-12-06 to 2027-01-05 and an entry sent on 2027-01-10 was posted on `2026-01-03`
- **THEN** `warnings` has the entry with `fits: "2027-01-03"`, and the state stays `open`

#### Scenario: Older purchase
- **WHEN** an entry was bought two months before the period and posted in it
- **THEN** there is no warning

### Requirement: Saving a statement
`reconcile_transactions` `save` SHALL store the statement that was previewed, with a `validation_token` and an `idempotency_key`, both required, as a version with an id of its own and entries with ids of their own. A version and its entries SHALL never change. The state SHALL be the result of the checks: `open` without a problem, else `draft`.

#### Scenario: Equal entries
- **WHEN** a statement with two entries that are equal in every value is saved
- **THEN** both are stored, each with an id of its own

#### Scenario: Draft
- **WHEN** a statement with a missing page is previewed and saved
- **THEN** it is stored with the state `draft` and its problems

#### Scenario: Missing token or key
- **WHEN** `save` has no `validation_token` or no `idempotency_key`
- **THEN** the answer is `invalid_argument` and names the field

### Requirement: Answer of a save
`save` SHALL answer `statement_id`, `version_id`, `version`, `revision`, `state`, `reused`, the codes of the problems and the ids of the overlapping statements. The answer SHALL hold no amount, date, description or reference, because the server keeps it with the retry key.

#### Scenario: Saved
- **WHEN** a statement is saved
- **THEN** the answer and the stored retry answer have ids, numbers, state and codes, and no text or amount of the statement

### Requirement: Order of refusals of a save
When more than one reason applies to a well-formed `save` with a new key, the first of these SHALL be answered: `writes_disabled`, `billing_currency`, the identity of another statement, a stale `expected_revision`, `statement_open`, `statement_exists` for a draft that is not named, `stale_token`. An unchanged statement SHALL be answered with `reused: true` before the last four.

#### Scenario: Stale revision and stale token
- **WHEN** a draft got revision 2 after the preview, and changed content is saved with revision 1 and the old token
- **THEN** the answer is `conflict` with `details.current_revision: 2`

#### Scenario: Same statement saved by another session
- **WHEN** another session saved the same identity with other content as a draft after the preview, and `save` names no statement
- **THEN** the answer is `conflict` with the reason `statement_exists`, the id and the current revision

### Requirement: Validation token
A save that no earlier check answers SHALL be refused with `conflict` and `details.reason: "stale_token"`, and store nothing, when its token is that of another content, or when the statement it matches or its overlaps changed since the preview.

#### Scenario: Content changed after the preview
- **WHEN** `save` has the token of a preview and an entry with another amount
- **THEN** the answer is `conflict` with the reason `stale_token`, and nothing is stored

#### Scenario: Overlap that came after the preview
- **WHEN** another statement of the same card and days is saved between `preview` and `save`
- **THEN** the save is `conflict` with the reason `stale_token`, and a new preview shows the overlap

### Requirement: Identity of a statement
A statement SHALL be identified by the owner, the account, the statement date, the set of its cards with the account itself as one of them, and the bank reference, where no reference is a value of its own. There SHALL be at most one statement for each identity.

#### Scenario: Two bills of one day
- **WHEN** two statements differ only in their bank reference
- **THEN** both are stored, and each shows the other as an overlap

### Requirement: Identical submission
An identical submission, whatever the order of its sections, pages and entries, to the current version of the statement it matches SHALL return that version with `reused: true` and write no version, also with an old token, with an old revision or none, or with a new key. A sent `statement_id` SHALL decide which statement it matches, else the identity.

#### Scenario: Same statement again
- **WHEN** a saved statement is saved again with a new key, its entries in another order
- **THEN** the answer has the same ids, version and revision and `reused: true`, and nothing new is stored

#### Scenario: Lost answer of a correction
- **WHEN** a draft was corrected to revision 2, the answer was lost, and the same `save` is sent with a new key and `expected_revision: 1`
- **THEN** the answer has version 2, revision 2 and `reused: true`, and nothing new is stored

#### Scenario: Older version sent again
- **WHEN** the content of version 1 of a draft is previewed while version 2 is the current one
- **THEN** `save_as` is `draft`, not `unchanged`

### Requirement: Correcting a draft
A changed submission of a draft SHALL become its next version when `statement_id` and `expected_revision` are sent; the revision SHALL rise by one and the older versions SHALL stay readable. A changed submission that matches a saved draft without both arguments SHALL be `conflict` with `details.reason: "statement_exists"`, its id and its current revision. `expected_revision` without `statement_id` SHALL be `invalid_argument`.

#### Scenario: Missing page added
- **WHEN** a draft without page 2 is previewed and saved with all pages, its `statement_id` and its revision 1
- **THEN** the statement has version 2, revision 2 and the state `open`, and `get` with the id of version 1 returns the old entries with their ids

#### Scenario: Draft not named
- **WHEN** a changed submission of a draft is saved without `statement_id`
- **THEN** the answer is `conflict` with the reason `statement_exists`, the id and the current revision, and the draft is unchanged

#### Scenario: Only one of the two
- **WHEN** a changed draft is saved with its `statement_id` and no `expected_revision`, and then with a revision and no `statement_id`
- **THEN** the first answer is `conflict` with the reason `statement_exists` and the current revision, the second `invalid_argument` with `statement_id`, and nothing is stored

#### Scenario: Stale revision of a draft
- **WHEN** a draft is saved with `expected_revision: 1` after it reached revision 2
- **THEN** the answer is `conflict` with `details.current_revision: 2`, and nothing is stored

### Requirement: New identity of a draft
The next version of a draft MAY have another statement date, bank reference or set of cards. Another account SHALL be `invalid_argument`. The identity of another saved statement SHALL be `conflict` with `details.reason: "statement_exists"` and the id of the other.

#### Scenario: Corrected date
- **WHEN** a draft is saved with its id, its revision and another statement date
- **THEN** it keeps its `statement_id`, and `list` shows the new date

#### Scenario: Identity of another statement
- **WHEN** a draft is previewed or saved with the date, cards and reference of another statement
- **THEN** the answer is `conflict` with the reason `statement_exists` and the id of the other, and both are unchanged

### Requirement: Open statement is not replaced
A changed submission of an open statement SHALL never replace it: `preview` SHALL answer `save_as: null` without a token and name the statement, and `save` SHALL be `conflict` with `details.reason: "statement_open"` and its id. The tool SHALL NOT offer an action that replaces it.

#### Scenario: Corrected amount of an open statement
- **WHEN** an open statement is saved again with another amount, also with its id and its current revision
- **THEN** the answer is `conflict` with the reason `statement_open`, and the version, its entries and their ids are unchanged

### Requirement: Overlapping statements
Two statements of an owner SHALL overlap when they share a card, or are of one account and one of them has a section for the account itself, and have the same statement date or periods with a common day. `preview`, `list` and `get` SHALL show the overlaps, and an overlap SHALL NOT prevent a save. `automatic_actions` SHALL be `{ allowed, blocked_by }`: not allowed while the statement is a draft or has an overlap, with `draft`, `overlap` or both in `blocked_by`.

#### Scenario: Common days
- **WHEN** a statement of card A for 1 to 31 December and one of card A for 31 December to 30 January are saved
- **THEN** both show the other in `overlaps`, and their `automatic_actions` is not allowed, blocked by `overlap`

#### Scenario: Other cards
- **WHEN** two statements of one account and one period have different cards and no section for the account itself
- **THEN** neither shows an overlap

#### Scenario: Overlap ends
- **WHEN** one of two overlapping open statements is deleted
- **THEN** the other has no overlap and its automatic actions are allowed

### Requirement: Finding a saved statement again
`list` SHALL return the owner's statements in the order they were saved, all or those of one account, and `get` one statement with its current version, or the version that `version_id` names. Both SHALL be paged with `limit` and `cursor`, and SHALL return the same after a restart. A `version_id` of another statement SHALL be `not_found`.

#### Scenario: Restart
- **WHEN** a draft and an open statement are saved and the server is restarted on the same data
- **THEN** `list` and `get` return both as before, with the same ids, dates, pages, descriptions, amounts and checks

#### Scenario: Many entries
- **WHEN** a statement has more entries than `limit`
- **THEN** `get` returns them in the order of the statement over several pages, each entry once

#### Scenario: Cursor of another version
- **WHEN** `get` has a cursor that was given for another version
- **THEN** the answer is `invalid_argument`

### Requirement: Contents of a saved statement
`get` SHALL return what was sent: the period with its basis, the currency, the page count and the pages, all balances in `checks`, and for each entry its `entry_id`, section, card, page, dates, time, description, direction, billed amount, and original amount with its currency. It SHALL also return the problems and warnings of that version and the list of all versions.

#### Scenario: Entry in another currency
- **WHEN** an entry with both dates, a time and an original amount of 10.00 USD is saved
- **THEN** `get` returns all of them as they were sent, with the page and an `entry_id`

#### Scenario: Date without a year in a draft
- **WHEN** a draft has an entry with the posting date `12-31`
- **THEN** `get` returns `12-31`, and no year is added

### Requirement: Deleting a statement
`delete` SHALL need two calls. The first, with `statement_id` only, SHALL change nothing and answer what would be deleted, the current revision, a `confirm_token`, and the warnings that backups may still hold the statement and that a later import of it is not recognised as a repeat. The second, with `confirm_token`, `expected_revision` and `idempotency_key`, SHALL delete the statement with all its versions, sections and entries.

#### Scenario: First call
- **WHEN** `delete` is called with a `statement_id` only
- **THEN** the answer has the numbers of versions and entries, both warnings and a `confirm_token`, and the statement is still there

#### Scenario: Confirmed
- **WHEN** the second call has the token, the revision and a key
- **THEN** `get` answers `not_found`, no table of statements has a row of it, and the figures and transactions are as before

#### Scenario: Statement changed in between
- **WHEN** a draft gets a new version between the two calls
- **THEN** the second call is `conflict` with `details.current_revision`, and the statement is kept

### Requirement: Confirming a deletion
With the current revision, a `confirm_token` that is not the one of this statement and revision SHALL be `conflict` with `details.reason: "stale_token"`. `confirm_token`, `expected_revision` and `idempotency_key` SHALL come together, else the answer is `invalid_argument`. Nothing SHALL be deleted in either case.

#### Scenario: Wrong token
- **WHEN** the second call has the current revision and a token that the first call did not give for this statement
- **THEN** the answer is `conflict` with the reason `stale_token`, and the statement is kept

#### Scenario: Incomplete confirmation
- **WHEN** `delete` has one or two of `confirm_token`, `expected_revision` and `idempotency_key`
- **THEN** the answer is `invalid_argument` with the missing field, and the statement is kept

### Requirement: After a deletion
A deletion SHALL change no transaction and no figure, and SHALL overwrite the deleted rows in `bank.db`. A repeat of an earlier save with its key SHALL NOT store the statement again within the life of the key.

#### Scenario: Bytes of the file
- **WHEN** a statement is deleted and the ledger is closed
- **THEN** `bank.db` has none of its descriptions and references in its bytes

#### Scenario: Late repeat of the save
- **WHEN** the save of a deleted statement is repeated with its key and arguments
- **THEN** the stored answer is returned, and the statement stays deleted

### Requirement: Saved statements do not change spending
Saving, correcting and deleting a statement SHALL NOT add or change a transaction, a balance, a figure, a category or a comment, and no list and no figure of transactions SHALL read a statement.

#### Scenario: Figures after a save
- **WHEN** a statement with purchases that the ledger does not have is saved and then deleted
- **THEN** `list_transactions`, `analyze_transactions` and `ledger_status` answer the same before, between and after

### Requirement: Private texts of a statement
A description or a bank reference that holds a full card number, as defined for standalone records, the start of a PDF, or a recognisable credential (a private key block, a bearer token, or a word such as password, PIN, CVV, OTP, token or API key followed by `:` or `=` and a value) SHALL be refused with `invalid_argument`, with the path of the field and without the text. Nothing of a statement SHALL be written to a log of the server.

#### Scenario: Card number in a description
- **WHEN** an entry has the description `Payment 4111 1111 1111 1111`
- **THEN** `preview` and `save` answer `invalid_argument` with the path of the description, without the number, and nothing is stored or logged

#### Scenario: File in a text
- **WHEN** a description starts with `%PDF-` or its Base64 form
- **THEN** the answer is `invalid_argument` and nothing is stored

#### Scenario: Credential in a reference
- **WHEN** the bank reference is `password: hunter2`
- **THEN** the answer is `invalid_argument` without the text

#### Scenario: Merchant with such a word
- **WHEN** a description is `TOKEN COFFEE BANGKOK`
- **THEN** it is accepted

### Requirement: Statements are private to their owner
A statement, a version, an account or a card that this owner does not have SHALL be `not_found`, alike whether it belongs to another owner or to nobody. Statements of another owner SHALL NOT appear in a list, an overlap or a token.

#### Scenario: Statement of another owner
- **WHEN** owner B calls `get`, `delete` or `save` with the id of a statement of owner A
- **THEN** the answer is `not_found`, as for an id that nobody has, and the statement is unchanged

#### Scenario: Same bill, two owners
- **WHEN** two owners save statements with the same date, reference and entries
- **THEN** each has one of their own, without an overlap

### Requirement: Size of a request
The composed server SHALL accept JSON requests of up to 1 MB, so that every statement within the limits can be sent. The standalone messenger server SHALL keep its limit of 100 KB.

#### Scenario: Long statement
- **WHEN** a statement with 500 entries and a body above 100 KB is previewed over HTTP on the composed server
- **THEN** the answer is that of the tool

#### Scenario: Messenger server
- **WHEN** a body above 100 KB is sent to the standalone messenger server
- **THEN** it is refused with status 413

### Requirement: Retry keys of statement writes
A `save` and a confirming `delete` of `reconcile_transactions` SHALL follow the rules of "Idempotent writes": applied at most once per owner, tool and key within 24 hours, a repeat with the same arguments returns the stored answer before every check of the current state, and one with other arguments is `conflict`.

#### Scenario: Retried save
- **WHEN** a `save` is sent twice with the same `idempotency_key` and arguments, and the statement got a new version in between
- **THEN** both answers are identical, and the second call stores nothing

#### Scenario: Key with other content
- **WHEN** a `save` reuses an `idempotency_key` with another entry
- **THEN** the answer is `conflict`, and nothing is stored

#### Scenario: Retried deletion
- **WHEN** a confirming `delete` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical

### Requirement: Rollback guard for statements
With the guard `off`, `save` and both calls of `delete` of `reconcile_transactions` SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. `preview`, `list` and `get` SHALL work as with `on`.

#### Scenario: Statements with the guard off
- **WHEN** a ledger with a draft and an open statement is opened with the guard `off`
- **THEN** `save` and both calls of `delete` are refused with `writes_disabled` and change nothing, `preview`, `list` and `get` answer as before, and a repeated call with a stored key gets its answer

## MODIFIED Requirements

### Requirement: Bank tool envelope
The answers of all twelve bank tools, those beside the five messenger tools, SHALL come from one helper. A success SHALL have `structuredContent` and the same JSON as text. An error SHALL have `isError: true` and `{ error: { code, message, action?, details? } }` in both, with the code `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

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
Before an owner has a source, `ledger_status`, `list_transactions`, `analyze_transactions`, `classify_transactions`, `add_transactions`, `adjust_transactions`, every `reconcile_transactions` action, every `manage_categories` and `manage_merchants` action and every `manage_accounts` action except `add_source`, and except `add_account` with `provider: "standalone"`, SHALL answer `setup_required` with an `action` that names `manage_accounts` `add_source`, `base_currency` and `owner_timezone`.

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

#### Scenario: Statement before setup
- **WHEN** a signed-in owner with no source calls any action of `reconcile_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is stored

### Requirement: Optimistic revisions
A write with the argument `expected_revision`, except a `save` of an unchanged statement, SHALL be refused with `conflict` and `details.current_revision` and write nothing when the value differs from the current revision: that of the record which is updated, renamed or deleted, of the settings for `update_settings` and actions that add a record, or the classification revision for `classify_transactions`. An update whose given values all equal the current ones SHALL leave the revision unchanged.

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

#### Scenario: Stale revision of a statement
- **WHEN** a `save` with changed content that names a statement, or a confirming `delete`, is sent with an `expected_revision` that is not the statement's
- **THEN** the answer is `conflict` with the current one in `details.current_revision`, and no statement changed

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, step 7 extends `ledger_sources` and `ledger_messages`, step 8 creates `ledger_categories`, step 9 extends `ledger_owners` and creates `ledger_classification_trace`, step 10 creates `ledger_merchants`, `ledger_merchant_patterns` and `ledger_merchant_categories` and extends `ledger_transactions`, step 11 creates `ledger_tags` and `ledger_transaction_tags`, step 12 creates `ledger_corrections`, step 13 extends `ledger_transactions`, step 14 extends `ledger_transactions` and creates `ledger_adjustments`, step 15 creates `ledger_statements`, `ledger_statement_versions`, `ledger_statement_sections` and `ledger_statement_entries`, `ledger_schema_steps` records all fifteen steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 15 run and the values the owner and the source had are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 15 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 15 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 to 15 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only steps 6 to 15 run and the values the source and the transaction had are unchanged

#### Scenario: Database at step 6
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 6 with a transaction whose latest read found no template
- **THEN** only steps 7 to 15 run, the facts and the change log are unchanged, and a next read that finds no template logs nothing

#### Scenario: Database at step 7
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 7 with two owners, a source and a transaction
- **THEN** only steps 8 to 15 run, each owner has the built-in category, and the values the owners, the source and the transaction had are unchanged

#### Scenario: Database at step 8
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 8 with two owners, their categories, a source and a transaction
- **THEN** only steps 9 to 15 run, each owner has the classification revision 1, the trace is empty, and the values the owners, the categories, the source and the transaction had are unchanged

#### Scenario: Database at step 9
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 9 with a category, an open transaction, a checked one and a trace entry
- **THEN** only steps 10 to 15 run, there is no merchant, no transaction has one, and the values the owner, the category, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 10
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 10 with a merchant, an open transaction, a checked one and a trace entry
- **THEN** only steps 11 to 15 run, there is no tag, and the values the owner, the merchant, the transactions and the trace entry had are unchanged

#### Scenario: Database at step 11
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 11 with a tagged, checked transaction
- **THEN** only steps 12 to 15 run, there is no proposed correction, and the values the owner, the source, the tag and the transaction had are unchanged

#### Scenario: Database at step 12
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 12 with an open transaction, a checked one and a proposed correction
- **THEN** only steps 13 to 15 run, no transaction has a comment, and the values the owner, the source, the transactions and the proposal had are unchanged

#### Scenario: Database at step 13
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 13 with an account, a card, an open transaction, a checked one with a comment, and a proposed correction
- **THEN** only steps 14 and 15 run, each transaction has the origin `line`, no direct account, the revision 1 and is not hidden, there is no adjustment, and the values that all rows had are unchanged

#### Scenario: Database at step 14
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 14 with a LINE transaction, an added one that is hidden, and its adjustment
- **THEN** only step 15 runs, a copy `bank.db.before-step-15` with fourteen steps exists, there is no statement, and the values that all rows had are unchanged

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
- **THEN** there are seventeen: the five messenger tools and `ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories`, `manage_merchants`, `classify_transactions`, `analyze_transactions`, `add_transactions`, `adjust_transactions` and `reconcile_transactions`

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions` or `summarize_transactions`, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide, no skill and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions` or `summarize_transactions`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are the overview, one guide for each of the seventeen tools, and the skills with their index, and no other

#### Scenario: Text that agents read
- **WHEN** a client reads every guide, every skill and every tool description of either server
- **THEN** none names a removed tool
