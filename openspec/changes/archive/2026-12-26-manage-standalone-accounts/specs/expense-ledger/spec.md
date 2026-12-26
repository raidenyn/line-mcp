## ADDED Requirements

### Requirement: Standalone accounts
`add_account` with `provider: "standalone"` SHALL add an account that needs no LINE chat, together with a source of its own that holds this account and its cards and no other. It SHALL take `name` and optionally `identifier`, `timezone` and `review_from`, and answer `settings`, `source` and `account`, all stored or none. The ids of the source and of the account SHALL be random and never change.

#### Scenario: Wallet with a card, after a restart
- **WHEN** an owner adds the standalone account "Cash" and the card "Prepaid" under it, and the server is restarted
- **THEN** `get_source`, `list_sources`, `list_accounts`, `list_cards` and `ledger_status` show them with the ids, names and revisions of the first answers and `provider: "standalone"`, and account and card have the same `source_id`

#### Scenario: Two standalone accounts
- **WHEN** an owner adds the standalone accounts "Cash" and "Bank B"
- **THEN** each has a `source_id` of its own

### Requirement: Fields of `add_account` by provider
`add_account` with `provider: "standalone"` SHALL refuse `source_id`, and with `provider: "line"` SHALL refuse `timezone`, `review_from`, `base_currency` and `owner_timezone`, each with `invalid_argument`.

#### Scenario: Field of the other provider
- **WHEN** `add_account` is called with `provider: "standalone"` and a `source_id`, or with `provider: "line"` and a `timezone`
- **THEN** the answer is `invalid_argument`, names that field, and nothing is stored

### Requirement: Setup by a standalone account
A standalone account SHALL be possible as the first record of an owner. It SHALL then need `base_currency` and `owner_timezone` and create the settings as the first `add_source` does. When settings exist, both SHALL be optional and follow the rules of a later `add_source`.

#### Scenario: Ledger without a chat
- **WHEN** a new owner calls `add_account` with `provider: "standalone"`, a name, `base_currency: "THB"` and `owner_timezone: "Asia/Bangkok"`
- **THEN** the settings exist with revision 1, the owner has the built-in category, and `ledger_status` answers with this one source without asking LINE

#### Scenario: Setup fields missing
- **WHEN** a new owner calls it without `base_currency` or without `owner_timezone`
- **THEN** the answer is `invalid_argument`, names the missing field, and no settings, source or account exist

#### Scenario: Other base currency
- **WHEN** an owner whose base currency is `THB` adds a standalone account with `base_currency: "USD"`
- **THEN** the answer is `conflict` and nothing is stored

### Requirement: Timezone and review start of a standalone source
A standalone source SHALL follow the owner timezone unless it has its own, and SHALL have a `review_from` with the default of any source. `update_source` with `provider: "standalone"` SHALL change its label, timezone and review start under the rules of idempotency and revisions. Its `last_caught_up_at` and `last_error` SHALL stay `null`.

#### Scenario: Defaults
- **WHEN** a standalone account is added without `timezone` and `review_from` on 2026-05-31 in the owner's timezone `Asia/Bangkok`
- **THEN** its source has `timezone: "Asia/Bangkok"`, `own_timezone: null` and `review_from: "2026-02-28"`

#### Scenario: Review start changed
- **WHEN** `update_source` sets `review_from` of a standalone source to `2026-01-01`, and the server is restarted
- **THEN** `get_source` shows `review_from: "2026-01-01"` and revision 2

### Requirement: Cards of a standalone account
`add_card` SHALL accept an optional `provider`. With `provider: "standalone"` the card MAY have no identifier; without `provider`, or with `"line"`, `identifier` SHALL be required. A `provider` other than that of the account SHALL be refused with `invalid_argument`. A card SHALL NOT move between two standalone accounts, nor between a standalone and a LINE account.

#### Scenario: Card without an identifier
- **WHEN** `add_card` is called with `provider: "standalone"`, a standalone account and a name
- **THEN** the card is stored with `identifier: null`

#### Scenario: Wrong provider
- **WHEN** `add_card` is called with `provider: "standalone"` and an account of a LINE source
- **THEN** the answer is `invalid_argument`, names `provider`, and nothing is stored

#### Scenario: Inconsistent parent
- **WHEN** `add_card` names a card as its account, or `update_card` names an account of another source, where one of the records is standalone
- **THEN** the answer is `invalid_argument`, names `account_id`, and nothing changes

#### Scenario: Parent of another owner
- **WHEN** owner B, who has settings, uses the id of a standalone source, account or card of owner A in `get_source`, `update_source`, `list_accounts`, `update_account`, `add_card`, `list_cards` or `update_card`
- **THEN** the answer is the `not_found` that an unknown id gets, and owner A's records are unchanged

### Requirement: Names of standalone records
Two standalone accounts of one owner, and two cards of one standalone account, SHALL NOT have the same name, compared as category names are. An add or a rename that would cause it SHALL be refused with `conflict` that names the holder, and store nothing. The names of records of LINE sources SHALL neither count nor be restricted.

#### Scenario: Retry without a key
- **WHEN** the same `add_account` with `provider: "standalone"` is sent twice without an `idempotency_key`
- **THEN** the second answer is `conflict` with the account of the first in `details.account`, and one account and one source exist

#### Scenario: Retry with a key
- **WHEN** it is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical, and one account and one source exist

#### Scenario: Key reused with other arguments
- **WHEN** it is sent again with the same `idempotency_key` and another name
- **THEN** the answer is `conflict` and nothing is stored

#### Scenario: Name in another case
- **WHEN** an owner with the standalone account "Cash" adds " cash ", or renames another standalone account to it
- **THEN** the answer is `conflict`; and when "Cash" itself is renamed to "CASH", that is stored

#### Scenario: Same name on a LINE source
- **WHEN** a LINE source has an account "Cash" and the owner adds a standalone account "Cash"
- **THEN** it is stored

### Requirement: No full card number on a standalone record
A name, an identifier or a label of a standalone record that holds a valid card number (13 to 19 digits, Luhn check), written as one group of digits or as groups with spaces or hyphens between them, SHALL be refused with `invalid_argument`. The refusal SHALL NOT repeat the text. Records of LINE sources SHALL NOT be checked.

#### Scenario: Card number as identifier
- **WHEN** a card is added under a standalone account with the identifier `4111 1111 1111 1111`
- **THEN** the answer is `invalid_argument`, names `identifier`, does not contain the number, and nothing is stored

#### Scenario: Card number between other text
- **WHEN** the name is `Visa 4111-1111-1111-1111 2028`
- **THEN** the answer is `invalid_argument` and names `name`

#### Scenario: Last digits
- **WHEN** the identifier is `x1111`
- **THEN** the card is stored

### Requirement: Refresh with standalone sources
A refresh, also a timed one, SHALL NOT ask the source port for a standalone source, and SHALL name only LINE sources in the `sources` and `incomplete` of `list_transactions` and `analyze_transactions`. Late valuation SHALL cover the transactions of the standalone sources in the query. `ledger_status` SHALL list standalone sources with their transaction counts.

#### Scenario: Mixed refresh
- **WHEN** an owner has a LINE source and a standalone account and calls `ledger_status` and `list_transactions`
- **THEN** only the LINE chat is fetched and read, `ledger_status` lists both sources, and `sources` of the list names the LINE source

#### Scenario: Only a standalone source in the query
- **WHEN** `list_transactions` filters by the `source_id` of a standalone source while LINE cannot be read
- **THEN** nothing is fetched, the answer has `sources: []` and no `incomplete`

#### Scenario: Late rate
- **WHEN** a transaction of a standalone source has no base amount and a refresh gets its rate
- **THEN** it is valued and logged as `valued`

### Requirement: Operations that need a LINE chat
`request_range` with `provider: "standalone"`, and `sample_messages` and every action of `manage_templates` that takes a chat when they get the id of the owner's own standalone source, SHALL be refused with `invalid_argument` that names the argument. Nothing SHALL be fetched, read or stored. The id of another owner's standalone source SHALL be treated as any chat that is no source.

#### Scenario: Range of a wallet
- **WHEN** `request_range` is called with `provider: "standalone"`, the `source_id` of a standalone source and two days
- **THEN** the answer is `invalid_argument`, names `provider`, and nothing is fetched

#### Scenario: Messages and templates of a wallet
- **WHEN** `sample_messages`, or `manage_templates` with `upsert` or `list`, gets the `source_id` of the owner's standalone source as `chatMid`
- **THEN** the answer is `invalid_argument`, names `chatMid`, LINE is not asked, and no template is stored

### Requirement: Upgrade of a ledger with LINE sources
Opening a ledger of the previous release and adding standalone accounts SHALL leave its LINE sources, accounts, cards and transactions as they were: ids, identifiers, revisions, and the rows that each filter by source, account or card returns.

#### Scenario: Ledger of the previous release
- **WHEN** a `bank.db` with a LINE source, an account, a card and a transaction of the card is opened, a standalone account with the same identifier is added, and the transactions are listed by source, by account and by card
- **THEN** every answer about the LINE records equals that before the addition, and the transaction still belongs to the LINE card

### Requirement: Rollback guard for new writes
With the guard `off`, every write that adds or changes a standalone account, its card or its source SHALL be refused with `conflict` and `details.reason: "writes_disabled"` and store nothing, and an `idempotency_key` with a stored answer SHALL still return it. All reads, and all writes to LINE records, settings and classification, SHALL work as with `on`.

#### Scenario: First standalone write
- **WHEN** the guard is `off` and an owner without a ledger adds a standalone account
- **THEN** the answer is `conflict` with the reason `writes_disabled`, and no settings, source or account exist

#### Scenario: Reads stay
- **WHEN** a ledger with a standalone account and a card is opened with the guard `off`
- **THEN** `get_source`, `list_sources`, `list_accounts`, `list_cards`, `ledger_status` and `list_transactions` answer as before, and `update_source`, `update_account`, `add_card` and `update_card` on the standalone records are refused with `writes_disabled`

#### Scenario: LINE writes stay
- **WHEN** the guard is `off` and an owner adds a LINE source, an account and a card, and changes them
- **THEN** all are stored

### Requirement: Setting of the rollback guard
The composed server SHALL read the guard from `BANK_RECONCILIATION_WRITES`: `on`, the default, or `off`, in any case. Any other text SHALL stop the start before a file of the data root is opened.

#### Scenario: Value with a typo
- **WHEN** the server is started with `BANK_RECONCILIATION_WRITES=of`
- **THEN** it ends with an error that names the variable, and the data root is unchanged

## MODIFIED Requirements

### Requirement: Setup required before the first source
Before an owner has a source, `ledger_status`, `list_transactions`, `analyze_transactions`, `classify_transactions`, every `manage_categories` and `manage_merchants` action and every `manage_accounts` action except `add_source`, and except `add_account` with `provider: "standalone"`, SHALL answer `setup_required` with an `action` that names `manage_accounts` `add_source`, `base_currency` and `owner_timezone`.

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

### Requirement: Sources
`manage_accounts` SHALL add, get, list and update an owner's sources. A source SHALL be identified by immutable `provider` (`line` or `standalone`), `native_id` and `source_id`. For `line` both ids are the chat MID, which SHALL match `^[a-zA-Z0-9_-]{1,100}$`; for `standalone` both are one random id that the server makes. `add_source` SHALL add LINE sources only. Adding a source whose `source_id` this owner already has, under either provider, SHALL be refused with `conflict`.

#### Scenario: Add and list
- **WHEN** an owner adds a chat as a source with a base currency and an owner timezone, then calls `ledger_status`
- **THEN** the result lists that source with `provider: line`, `source_id` and `native_id` equal to the chat MID, `revision: 1`, and the owner's settings

#### Scenario: Duplicate source
- **WHEN** an owner adds a chat they already registered, without an idempotency key
- **THEN** the answer is `conflict` and nothing changes

#### Scenario: Id of a standalone source
- **WHEN** an owner calls `add_source` with `provider: "line"` and the `source_id` of their own standalone source
- **THEN** the answer is `conflict` and nothing changes

#### Scenario: Standalone source without an account
- **WHEN** `add_source` is called with `provider: "standalone"`
- **THEN** the answer is `invalid_argument`, names `provider`, and nothing is stored

### Requirement: Base currency set once
The first `add_source` of an owner, or a standalone `add_account` that comes first, SHALL create the settings from `base_currency` and `owner_timezone`, both required then. The base currency SHALL be an ISO 4217 code known to the runtime (`Intl.supportedValuesOf('currency')`), stored uppercase, and SHALL NOT change: a later call with another one SHALL be refused with `conflict` and write nothing; the same value SHALL be accepted.

#### Scenario: Base currency set again to another value
- **WHEN** an owner whose base currency is `THB` calls `update_settings` with `base_currency: USD`
- **THEN** the answer is `conflict` and the base currency stays `THB`

#### Scenario: Same base currency
- **WHEN** an owner whose base currency is `THB` adds another source with `base_currency: thb`
- **THEN** the source is added and the base currency stays `THB`

#### Scenario: Non-ISO currency
- **WHEN** the first `add_source` passes `base_currency: ABC`
- **THEN** the answer is `invalid_argument` and no settings exist

### Requirement: Refresh
The ledger SHALL have one refresh function that, for an owner and a set of sources, fetches each LINE source, compares its stored messages with the ledger's record, writes all changes of all sources in one database transaction, and returns per LINE source `last_caught_up_at` and any fetch error. The compare SHALL run for every LINE source whose templates can be loaded, also after a failed fetch. A failed fetch SHALL NOT stop the other sources.

#### Scenario: Publish whole
- **WHEN** a refresh fails while it writes
- **THEN** no message, transaction, change entry or `last_caught_up_at` of that refresh is visible afterwards, for any source

#### Scenario: One source cannot be fetched
- **WHEN** an owner has two sources and the fetch of the first fails with `session_expired`, while the cache holds an unrecorded message of the first
- **THEN** the result carries `session_expired` and the unchanged `last_caught_up_at` for the first source, its cached message is ingested, and the second source is caught up and ingested

#### Scenario: Overlapping refreshes
- **WHEN** two refreshes of the same source overlap and both find the same new message
- **THEN** the message is recorded once and has one transaction

### Requirement: Transaction list
`list_transactions` SHALL refresh the sources its query covers and then return one page of the owner's stored transactions, the resolved period, the unvalued remainder, the owner's classification revision and, per LINE source in the query, the last successful catch-up. It SHALL carry no other totals than the summary by category, on request. Its description SHALL tell the agent not to add amounts up.

#### Scenario: No totals
- **WHEN** a list without a filter is returned without `include_summary`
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

### Requirement: Accounts and cards
`manage_accounts` SHALL add, list and change accounts of a source and cards under an account. A record SHALL have a random id that never changes, a name, an identifier or none, a `revision` that starts at 1 and rises by 1 on each change, and its times; a card SHALL also name its account and, under an account of a LINE source, be added with an identifier. Names and identifiers SHALL have 1 to 200 characters after outer white space is removed.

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
- **WHEN** `add_card` is called without `identifier` and without `provider: "standalone"`, or with an identifier of only white space
- **THEN** the answer is `invalid_argument`

### Requirement: Account and card filters
The filter `accounts` SHALL match the transactions of the accounts named and of their cards; `cards` SHALL match those of the cards named. With both given, a row SHALL match both. They SHALL NOT narrow the sources that the query covers.

#### Scenario: Card and account
- **WHEN** an account has a transaction of its own and one on each of two cards
- **THEN** the account filter returns all three and the filter with one card returns only that card's

#### Scenario: Filter that excludes itself
- **WHEN** `accounts` names one account and `cards` a card of another
- **THEN** no row is returned

#### Scenario: Sources of the query
- **WHEN** an owner with two LINE sources filters by an account of one, without `sources`
- **THEN** both sources are refreshed and listed in `sources`

### Requirement: Message sample
`sample_messages` SHALL read a LINE chat through the message cache, never the transactions of the ledger, and answer `messages`, `next_cursor` and `preset_suggestions`. `messages` SHALL hold text and flex messages only, oldest first, each with its `time` as ISO 8601 text in UTC and its `raw_text`, shortened by the rule of the other bank tools. Without `since` it SHALL read the newest `count` messages of the chat; with `since`, the messages from that date. `until` SHALL leave out later messages.

#### Scenario: Newest messages
- **WHEN** a chat has 60 text messages and `sample_messages` is called without `since` and `count`
- **THEN** the answer has the newest 20, oldest first, and `next_cursor: null`

#### Scenario: Long message
- **WHEN** a message has more than 500 characters
- **THEN** its `raw_text` has 500 characters and ends with `…`, as in `list_transactions`

#### Scenario: Nothing found
- **WHEN** no text or flex message matches
- **THEN** the answer is a success with empty `messages` and `preset_suggestions` and `next_cursor: null`
