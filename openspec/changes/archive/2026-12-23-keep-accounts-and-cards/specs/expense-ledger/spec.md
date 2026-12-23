## ADDED Requirements

### Requirement: Accounts and cards
`manage_accounts` SHALL add, list and change accounts of a source and cards under an account. A record SHALL have a random id that never changes, a name, an identifier or none, a `revision` that starts at 1 and rises by 1 on each change, and its times; a card SHALL also name its account and be added with an identifier. Names and identifiers SHALL have 1 to 200 characters after outer white space is removed.

#### Scenario: Add and list
- **WHEN** an owner adds an account to a source and a card under it, and calls `list_accounts` and `list_cards`
- **THEN** the account and the card are listed with their name, identifier, source and `revision: 1`, and the card names the account

#### Scenario: Account without an identifier
- **WHEN** an account is added without an identifier and two cards with one are added under it
- **THEN** all three are stored, and the account has `identifier: null`

#### Scenario: Retried add
- **WHEN** `add_card` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical and one card exists

#### Scenario: Outer white space
- **WHEN** a card is added with the identifier ` x1234 `
- **THEN** its identifier is `x1234`

#### Scenario: Card without an identifier
- **WHEN** `add_card` is called without `identifier`, or with one of only white space
- **THEN** the answer is `invalid_argument`

### Requirement: One level of cards
A card SHALL sit under one account of its own source, never under a card. `update_card` MAY move it to another account of the same source. An own id of the wrong kind, and a move to an account of another source, SHALL be refused with `invalid_argument` and write nothing.

#### Scenario: Card under a card
- **WHEN** `add_card` or `update_card` names a card of the owner as `account_id`
- **THEN** the answer is `invalid_argument`, names `account_id`, and nothing changes

#### Scenario: Move to another source
- **WHEN** `update_card` names an account of another source of the owner
- **THEN** the answer is `invalid_argument` and the card is unchanged

#### Scenario: Move within the source
- **WHEN** `update_card` names another account of the same source
- **THEN** the card and its transactions are listed under that account

### Requirement: Accounts are private to their owner
Another owner's account or card SHALL be answered exactly like an unknown one, with `not_found`, in every action, and SHALL NOT appear in any list.

#### Scenario: Another owner's id in a write
- **WHEN** owner B, who has their own settings and a source, sends `update_account`, `update_card` or `add_card` with an id of owner A
- **THEN** the answer is the `not_found` that an unknown id gets, and owner A's records are unchanged

### Requirement: Identifier of an account or card
Two records of one source, accounts and cards together, SHALL NOT hold the same identifier; a write that would cause it SHALL be refused with `conflict` that names the holder. Records of other sources and owners SHALL NOT count, nor SHALL records without an identifier. An update SHALL be able to clear an identifier, which frees it.

#### Scenario: Taken by a card
- **WHEN** an account is added to a source with the identifier that a card of that source holds
- **THEN** the answer is `conflict`, `details.card` is that card, and nothing is stored

#### Scenario: Same identifier in another source
- **WHEN** the owner adds an account with the same identifier to another source
- **THEN** it is stored

#### Scenario: Hand an identifier over
- **WHEN** the identifier of a card is cleared with `identifier: null` and then given to an account of the source
- **THEN** both writes succeed

### Requirement: Account of a transaction
A transaction SHALL belong to the card or account of its source whose identifier equals its account identifier, compared exactly; a transaction of a card SHALL also belong to the card's account. This SHALL hold for transactions stored before and after the record was added or changed. It SHALL change no fact of a transaction and add no entry to the change log.

#### Scenario: Transaction of a card
- **WHEN** an account has two cards and a message is ingested that carries the identifier of one
- **THEN** its row shows that card and the account

#### Scenario: Account added later
- **WHEN** transactions are stored and an account with their identifier is added afterwards
- **THEN** they are listed under it, and their change log still has only its `new` entry

#### Scenario: Almost the same identifier
- **WHEN** a card has the identifier `x1234` and a transaction the account identifier `X1234`, or the same `x1234` in another source
- **THEN** the transaction does not belong to the card

### Requirement: Account and card filters
The filter `accounts` SHALL match the transactions of the accounts named and of their cards; `cards` SHALL match those of the cards named. With both given, a row SHALL match both. They SHALL NOT narrow the sources that the query covers.

#### Scenario: Card and account
- **WHEN** an account has a transaction of its own and one on each of two cards
- **THEN** the account filter returns all three and the filter with one card returns only that card's

#### Scenario: Filter that excludes itself
- **WHEN** `accounts` names one account and `cards` a card of another
- **THEN** no row is returned

#### Scenario: Sources of the query
- **WHEN** an owner with two sources filters by an account of one, without `sources`
- **THEN** both sources are refreshed and listed in `sources`

### Requirement: Paged account and card lists
`list_accounts` and `list_cards` SHALL return the owner's records in the order they were added, in pages with `limit`, `cursor` and `next_cursor` as in the transaction list. `list_accounts` MAY be narrowed to one source and `list_cards` to one account. A cursor of another list or another narrowing SHALL be answered with `invalid_argument`.

#### Scenario: More accounts than one page
- **WHEN** a source has 51 accounts and another is added after the first page
- **THEN** the pages return each account exactly once and the added one last

#### Scenario: Cursor of another list
- **WHEN** a cursor of `list_accounts` for one source is used with `list_cards`, or with `list_accounts` without that source
- **THEN** the answer is `invalid_argument` and names `cursor`

## MODIFIED Requirements

### Requirement: Optimistic revisions
A write that carries `expected_revision` SHALL be refused with `conflict` and `details.current_revision`, writing nothing, when the value differs from the current revision: the revision of the record an update changes, or of the settings for `update_settings` and every action that adds a record. An update whose given values all equal the current ones SHALL leave the revision unchanged.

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

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, `ledger_schema_steps` records all four steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2, 3 and 4 run and the owner and the source are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 and 4 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only step 4 runs and the source and the transaction are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Transaction row
A row SHALL carry the id, the source, the date, the instant it happened, the time the ledger first saw it, amount, currency, direction, merchant code, account identifier, `account` and `card` as `{ id, name }` or `null`, state, category, `needs_review`, `counts_in_totals` and `possible_duplicates`, the ids of the transactions it is flagged with. The amount SHALL be exact decimal text in the currency's own digits, without a sign.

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

#### Scenario: Names that cannot exist yet
- **WHEN** a filter names a category other than `uncategorised`, a merchant or a tag
- **THEN** the answer is `not_found`

### Requirement: Paged source lists
`ledger_status` and the `list_sources` action of `manage_accounts` SHALL return the owner's sources in the order they were added, in pages with `limit`, `cursor` and `next_cursor` as in the transaction list. `ledger_status` SHALL still accept a call without arguments.

#### Scenario: More sources than one page
- **WHEN** an owner has 51 sources and another is added after the first page
- **THEN** the pages return each source exactly once and the added one last

#### Scenario: Paging another action
- **WHEN** `manage_accounts` is called with `limit` and an action that is not a list
- **THEN** the answer is `invalid_argument`
