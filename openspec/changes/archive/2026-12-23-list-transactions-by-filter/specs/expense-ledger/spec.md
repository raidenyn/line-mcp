## ADDED Requirements

### Requirement: Transaction list
`list_transactions` SHALL refresh the sources its query covers and then return one page of the owner's stored transactions, the resolved period and, per source in the query, the last successful catch-up. It SHALL carry no totals.

#### Scenario: No totals
- **WHEN** any list is returned
- **THEN** the answer has only `period`, `transactions`, `next_cursor` and `sources`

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
A row SHALL carry the id, the source, the date, the instant it happened (`null` when the message states only a day), the time the ledger first saw it, amount, currency, direction, merchant code, account identifier, state, category, `needs_review` and `counts_in_totals`. The amount SHALL be exact decimal text in the currency's own digits, without a sign.

#### Scenario: Day without a time
- **WHEN** a bank message states only the day
- **THEN** its row has that `date`, `occurred_at: null` and a `first_seen_at`

#### Scenario: Digits of the currency
- **WHEN** the ledger holds 7 JPY and 100 THB
- **THEN** the rows have the amounts `"7"` and `"100.00"`

### Requirement: Filter set
`list_transactions` SHALL take one `filter` object that declares every field of the filter set: `period`, `date_from`, `date_to`, `sources`, `accounts`, `cards`, `categories`, `state`, `needs_review`, `changed_since`, `merchants`, `tags`, `currency`, `direction`, `amount_min`, `amount_max` and `counts_in_totals`. A row SHALL be returned only when it matches every field given; within one list any entry matches. `changed_since` SHALL be answered with `invalid_argument` until its matching exists.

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
The state `open` SHALL match every transaction that is not `checked`. `needs_review: true` SHALL match the open transactions dated on or after their source's `review_from` that are not marked as a duplicate, by the same rule as the count of `ledger_status`. `counts_in_totals` SHALL be false for a reversal, a refunded transaction and a marked duplicate, whatever the state. A boolean filter with `false` SHALL match exactly the rows that `true` does not.

#### Scenario: Older than the review start
- **WHEN** an open transaction is dated before its source's `review_from`
- **THEN** the state filter `open` returns it and `needs_review: true` does not

#### Scenario: Refunded
- **WHEN** a transaction is marked as refunded
- **THEN** `counts_in_totals: false` returns it and `counts_in_totals: true` does not

### Requirement: Names in a filter
A source, account, card, merchant, tag or named category in a filter that this owner does not have, and a requested transaction id that is not this owner's, SHALL be answered with `not_found`, before any fetch, and alike whether it belongs to another owner or to nobody. The category value `uncategorised` SHALL match the transactions without a category.

#### Scenario: Another owner's source
- **WHEN** owner B filters by a chat that only owner A registered
- **THEN** the answer is `not_found`

#### Scenario: Another owner's transaction
- **WHEN** owner B requests the id of a transaction of owner A in `transaction_ids`
- **THEN** the answer is `not_found`

#### Scenario: No name given
- **WHEN** owner B lists transactions without naming a source, and both owners follow the same chat
- **THEN** only owner B's transactions are returned

#### Scenario: Names that cannot exist yet
- **WHEN** a filter names a category other than `uncategorised`, a merchant or a tag
- **THEN** the answer is `not_found`

### Requirement: Periods
A period SHALL be a preset (`today`, `yesterday`, `this_week`, `previous_week`, `this_month`, `previous_month`, `this_year`, `previous_year`) or dates, as whole calendar days in the owner's timezone with both ends included. A week SHALL run from Saturday to Friday. A transaction with an instant SHALL belong to the day of that instant in the owner's timezone; one without SHALL belong to its date.

#### Scenario: Week
- **WHEN** it is Friday 2026-06-05 23:00 in the owner's timezone and `period: this_week` is asked for
- **THEN** the period is 2026-05-30 to 2026-06-05

#### Scenario: Source in another timezone
- **WHEN** the owner is in `Asia/Bangkok` and a source in `Asia/Tokyo` has a transaction at 01:30 on Saturday, Tokyo time
- **THEN** it belongs to the week that ends on Friday

#### Scenario: Clock change at midnight
- **WHEN** a clock change skips midnight at the start of a day in the owner's timezone
- **THEN** the day starts at the instant of the change

### Requirement: Order and cursor
Rows SHALL come in ingest order, or in transaction-date order on request, in pages of 50 by default and 200 at most. Each page SHALL carry `next_cursor`, `null` when no further row exists, and a cursor SHALL continue after the last row returned. In ingest order a row SHALL NOT be returned twice, also when transactions are added between pages. The period of the first page SHALL hold for all its pages.

#### Scenario: Message between pages
- **WHEN** 25 transactions are paged by 10 in ingest order and a message with an older date is ingested after the first page
- **THEN** each of the 25 is returned exactly once and the new one comes last

#### Scenario: Date order
- **WHEN** transactions with equal and different dates are paged in date order and nothing changes
- **THEN** each is returned exactly once, sorted by date

#### Scenario: Midnight between pages
- **WHEN** the first page of `period: today` is read before midnight and the second after it
- **THEN** both pages cover the same day

### Requirement: Cursor of another query
A cursor used with another list, filter, id list or order, or a text that is no cursor, SHALL be answered with `invalid_argument`. Page size and raw text MAY change between pages, and the same query written differently SHALL be accepted.

#### Scenario: Same filter written differently
- **WHEN** the next page is asked for with the same sources in another order
- **THEN** the cursor is accepted

#### Scenario: Other filter
- **WHEN** a cursor is used with a filter other than the one it was made with
- **THEN** the answer is `invalid_argument`

### Requirement: Paged source lists
`ledger_status` and the `list_sources` action of `manage_accounts` SHALL return the owner's sources in the order they were added, in pages with `limit`, `cursor` and `next_cursor` as in the transaction list. `ledger_status` SHALL still accept a call without arguments.

#### Scenario: More sources than one page
- **WHEN** an owner has 51 sources and another is added after the first page
- **THEN** the pages return each source exactly once and the added one last

#### Scenario: Paging another action
- **WHEN** `manage_accounts` is called with `limit` and an action other than `list_sources`
- **THEN** the answer is `invalid_argument`

### Requirement: Raw message text
A row SHALL carry the text of its bank message only when the request asks for it, and then at most 500 characters, a shortened text ending with an ellipsis. One helper SHALL shorten raw message text for the bank tools.

#### Scenario: Not asked for
- **WHEN** `list_transactions` is called without the raw-text option
- **THEN** no part of the answer carries message text

#### Scenario: Long text
- **WHEN** the option is set and a message has more than 500 characters
- **THEN** its `raw_text` has 500 characters and ends with `…`

## MODIFIED Requirements

### Requirement: Bank tool envelope
Every answer of a ledger bank tool (`ledger_status`, `manage_accounts`, `list_transactions`) SHALL be built by one envelope helper in `@raidenyn/bank-mcp`. A success SHALL carry the result as `structuredContent` and the same JSON as text. An error SHALL set `isError: true` and carry `{ error: { code, message, action?, details? } }` in both, with a contract code: `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

#### Scenario: Success is structured
- **WHEN** a ledger tool call succeeds
- **THEN** the answer has `structuredContent` equal to the JSON in its text content and no `isError`

#### Scenario: Error is structured
- **WHEN** a ledger tool call fails with a ledger error
- **THEN** the answer is `isError: true` and its `structuredContent.error` has a contract `code` and a `message`

### Requirement: Setup required before the first source
Before an owner has a source, `ledger_status`, `list_transactions` and every `manage_accounts` action except `add_source` SHALL answer `setup_required` with an `action` that names `manage_accounts` `add_source`, `base_currency` and `owner_timezone`.

#### Scenario: Status before setup
- **WHEN** a signed-in owner with no source calls `ledger_status`
- **THEN** the answer is `setup_required` with a non-empty `action`

#### Scenario: List before setup
- **WHEN** a signed-in owner with no source calls `list_transactions` with valid arguments
- **THEN** the answer is `setup_required` and nothing is fetched

### Requirement: Ledger lifecycle in the composed server
The composed server SHALL open the ledger on the active generation's `bank/bank.db` after persistence bootstrap and close it on stop, also when the regex executor fails to close; closing SHALL be safe to repeat. The standalone messenger server SHALL NOT expose the ledger tools.

#### Scenario: Stop after executor failure
- **WHEN** `stop()` runs and the regex executor's close rejects
- **THEN** the ledger store is still closed and the executor error is rethrown

#### Scenario: Composed tool surface
- **WHEN** a client lists the composed server's tools
- **THEN** there are thirteen, including `ledger_status`, `manage_accounts` and `list_transactions`
