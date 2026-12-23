## ADDED Requirements

### Requirement: Base amount
Each stored transaction SHALL have an amount in the owner's base currency, or none. It SHALL be the transaction's own amount when that is in the base currency; else the amount the message states in the base currency, when the template captures `amount` and `currency`; else its converted amount. A balance or a difference of balances SHALL NOT be used as an amount.

#### Scenario: Base currency
- **WHEN** a transaction is in the base currency
- **THEN** its base amount equals its amount, it has no rate and `converted: false`, and the provider is not asked

#### Scenario: Stated by the message
- **WHEN** a message gives 10 USD and also an amount of 352.00 in the account currency THB, the base currency
- **THEN** the base amount is 352.00 with no rate and `converted: false`, and the provider is not asked

#### Scenario: Only a foreign amount and no rate
- **WHEN** a message gives a foreign amount and a balance, the balance before it is known, and there is no rate
- **THEN** the transaction has no base amount

### Requirement: Conversion
A conversion SHALL use the provider's rate for the transaction's date and store it with the base amount. It SHALL be exact and rounded half up to the base currency's minor unit. Without a rate, with an unknown currency, or when the result is above `Number.MAX_SAFE_INTEGER`, the transaction SHALL have no base amount.

#### Scenario: Converted once
- **WHEN** the base currency is THB, a transaction of 10.00 USD is ingested, the provider gives 33.835 for its date, and it is listed twice
- **THEN** both lists show the base amount 338.35, the rate 33.835 and `converted: true`, and the provider was asked once

#### Scenario: Half a minor unit
- **WHEN** 1.00 USD is converted to THB at 1.005
- **THEN** its base amount is 1.01

#### Scenario: Too large
- **WHEN** the converted amount is above `Number.MAX_SAFE_INTEGER` in minor units
- **THEN** the transaction has no base amount and no rate

#### Scenario: Other minor digits
- **WHEN** a transaction of 1000 JPY is converted to THB at 0.21164
- **THEN** its base amount is 211.64

### Requirement: Base amount follows the facts
When the changed message of an open transaction gives other facts or another stated amount in the base currency, its base amount and rate SHALL be worked out again and written with them. The base amount of a checked transaction SHALL change only by late valuation.

#### Scenario: Amount changed
- **WHEN** the message of an open transaction of 10 USD, valued at 33.835, changes to 20 USD on the same date
- **THEN** its base amount is 676.70, and the `revised` entry holds both base amounts

#### Scenario: Only the stated amount changed
- **WHEN** a message keeps its 10 USD and its stated amount changes from 352.00 to 353.00 THB
- **THEN** the base amount is 353.00 and the log gets a `revised` entry

#### Scenario: New currency without a rate
- **WHEN** the message of a valued open transaction changes to a currency without a rate
- **THEN** the transaction has no base amount and no rate, and counts as unvalued

### Requirement: Stored rates
A rate SHALL be stored per owner for its date and pair of currencies in the same database transaction as the refresh that asked for it, SHALL be used for every later conversion of that owner, date and pair, and SHALL NOT be replaced or asked for again.

#### Scenario: Two transactions of one day
- **WHEN** two USD transactions of one date are ingested in two refreshes, also with the ledger reopened between them
- **THEN** the provider is asked once and both have the same rate

#### Scenario: Two owners
- **WHEN** two owners each ingest a USD transaction of one date
- **THEN** each has a stored rate of their own

#### Scenario: Refresh that fails
- **WHEN** a refresh fails while it writes, after a rate was fetched
- **THEN** neither the rate nor any valuation of that refresh is stored

### Requirement: Bounded rate lookup
A refresh SHALL ask the provider, before it writes, for the rates its new and changed messages and the unvalued transactions of its sources need. It SHALL end each lookup after five seconds, run at most five at a time, and start none once ten seconds have passed since the first. A failed lookup SHALL count as no rate and SHALL NOT fail the refresh.

#### Scenario: Provider hangs
- **WHEN** the provider does not answer
- **THEN** the refresh ends within its time limits, and the transaction is stored without a base amount

#### Scenario: More pairs than time
- **WHEN** ten seconds have passed since the first lookup of a refresh and pairs are left
- **THEN** they are not asked for in this refresh, and the next refresh asks for them first

### Requirement: Rates asked for
A refresh SHALL ask for never-tried rates first, and again for a missing one at the earliest 30 minutes after the last try. It SHALL NOT ask for a currency that is not a three-letter code.

#### Scenario: Asked again later
- **WHEN** a refresh finds no rate, a second one runs 29 minutes later and a third one 30 minutes after the first
- **THEN** the second does not ask for that rate and the third does

#### Scenario: Unknown currency
- **WHEN** a transaction has the currency text `บาท` without an alias
- **THEN** the provider is not asked, and the transaction is unvalued

#### Scenario: Clock set back
- **WHEN** the time of the last try lies in the future
- **THEN** the rate is asked for

### Requirement: Late valuation
When a refresh has the rate of an unvalued transaction of its sources, it SHALL store the base amount and the rate and log one entry `valued` with the values before and after, also for a checked transaction. Nothing else of the transaction SHALL change.

#### Scenario: Rate arrives
- **WHEN** a transaction was stored without a rate, and a later refresh gets the rate
- **THEN** the transaction has a base amount and the rate, the log has one `valued` entry after `new`, and it is no longer counted as unvalued

#### Scenario: Checked transaction
- **WHEN** the unvalued transaction is checked
- **THEN** it is valued and its facts, state and marks are unchanged

### Requirement: Balance cross-check
A converted transaction SHALL be compared once, when it is first stored, with the difference between its balance and the balance of the transaction just before it on the same account, and SHALL be flagged `balance_mismatch` when the two sizes differ by more than 15% of the base amount. Two transactions are on the same account when they have the same source and the same account identifier. The flag SHALL NOT change the base amount and SHALL NOT be worked out again.

#### Scenario: Wide disagreement
- **WHEN** a THB account is known to have its balance in THB, the balance falls from 10,000.00 to 9,000.00 and the message states 10 USD, converted to 338.35 THB
- **THEN** the transaction is flagged and its base amount stays 338.35

#### Scenario: Small disagreement
- **WHEN** the balance falls by 350.00 instead
- **THEN** the transaction is not flagged

#### Scenario: Valued late
- **WHEN** a transaction was stored without a rate and is valued later
- **THEN** no comparison is made

### Requirement: Transactions that can be cross-checked
The cross-check SHALL be made only when the transaction has an account identifier and a base amount above zero, its message is later than every other one of its account and not flagged as a possible duplicate, its date is not before that of the transaction before it, and both have a balance.

#### Scenario: Out of order
- **WHEN** a message older than another one of its account is ingested later
- **THEN** it is not compared

#### Scenario: Two sources, one identifier
- **WHEN** two sources carry the same account identifier and a converted transaction is the first of its source
- **THEN** it is not compared with the transactions of the other source

#### Scenario: No account identifier
- **WHEN** two messages of one source name no account, and the second is a converted transaction
- **THEN** no comparison is made

#### Scenario: Neighbour without a balance
- **WHEN** the transaction just before it on the account has no balance
- **THEN** no comparison is made

### Requirement: Currency of a balance
The cross-check SHALL be made only when the balances of the account are established to be in the base currency: among the message and the 50 messages before it on the account none names another account currency, and either one names the base currency or two neighbouring balances differ by exactly the amount, above zero, of the later transaction in the base currency.

#### Scenario: Account in another currency
- **WHEN** the base currency is THB, an account's balance is in USD, and a purchase of 10 USD lowers it by 10.00
- **THEN** the transaction is valued in THB and not flagged

#### Scenario: Not established
- **WHEN** no message of the account names a currency for it and no difference of balances equals an amount in the base currency
- **THEN** no comparison is made

#### Scenario: Two currencies on one identifier
- **WHEN** one recent message of the account names THB and another one USD as the account currency
- **THEN** no comparison is made

### Requirement: Money fields of a row
A row SHALL carry the money fields `base_amount`, `rate`, `converted` and `balance_mismatch`. The base amount SHALL be exact decimal text in the digits of the base currency, without a sign, and the rate the exact decimal text of the provider's number, without an exponent; each SHALL be `null` when there is none. `converted` SHALL be true exactly when a rate was applied.

#### Scenario: Unvalued row
- **WHEN** a transaction has no base amount
- **THEN** its row has `base_amount: null`, `rate: null`, `converted: false` and `balance_mismatch: false`

#### Scenario: Converted row
- **WHEN** a transaction of 10 USD was converted to THB at 33.835
- **THEN** its row has `base_amount: "338.35"`, `rate: "33.835"` and `converted: true`

### Requirement: Unvalued remainder
Every ledger bank tool that returns or totals transactions SHALL report the base currency, the number of transactions without a base amount, and per original currency their number and their incoming and outgoing totals as exact decimal text. These SHALL cover everything the request matches, whatever the page. One helper SHALL build them.

#### Scenario: Unvalued row on another page
- **WHEN** a list of three transactions is read in pages of one and only the last one, 100 VND going out, is unvalued
- **THEN** every page reports a count of 1 and for `VND` the count 1, `in: "0"` and `out: "100"`

#### Scenario: Filter
- **WHEN** the filter does not match the unvalued transaction
- **THEN** the count is 0 and there are no totals

#### Scenario: Several currencies
- **WHEN** 5.000 KWD coming in, 1.000 KWD going out and 100 VND going out are unvalued
- **THEN** the count is 3, `KWD` has `in: "5.000"` and `out: "1.000"`, and `VND` has `in: "0"` and `out: "100"`

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 extends `ledger_transactions` and creates `ledger_fx_rates`, `ledger_schema_steps` records all four steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2, 3 and 4 run and the owner and the source are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 and 4 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with one transaction in the owner's base currency and one in another
- **THEN** only step 4 runs, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Transactions
Each message that a template reads SHALL become one transaction, unless it takes over the record of an imported one, with a random id that never changes, the owner, the source, the time the ledger first saw it, its facts, the state `unidentified`, no category and no mark. Each transaction SHALL get the next value of a per-owner sequence number, in the order of message creation time within one refresh, and a change entry `new` that holds the stored values.

#### Scenario: Late message sorts last
- **WHEN** a message with an old creation time is ingested by a later refresh
- **THEN** its transaction has a higher sequence number than every earlier transaction of the owner

#### Scenario: Two owners, one chat
- **WHEN** two owners follow the same chat and both refresh
- **THEN** each has their own transactions with other ids, each owner's sequence starts at 1, and neither owner's counts include the other's

#### Scenario: Change entry
- **WHEN** a transaction is stored
- **THEN** the change log has exactly one entry for it, of kind `new`, with its facts, state, base amount and rate as new values and no old values

### Requirement: Revised transaction
When a changed message gives other facts, another base amount or another rate, its open transaction SHALL take them and keep its id, its place in ingest order, the time first seen, its marks and, until merchants exist, its state, and the change log SHALL get one entry `revised` with the facts, state, base amount and rate before and after. When it gives the same facts, base amount and rate, nothing SHALL be logged. The facts of a checked transaction SHALL NOT be replaced.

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

### Requirement: Transaction list
`list_transactions` SHALL refresh the sources its query covers and then return one page of the owner's stored transactions, the resolved period, the unvalued remainder and, per source in the query, the last successful catch-up. It SHALL carry no other totals.

#### Scenario: No totals
- **WHEN** any list is returned
- **THEN** the answer has only `base_currency`, `unvalued`, `period`, `transactions`, `next_cursor` and `sources`, and `incomplete` when a catch-up failed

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
A row SHALL carry the id, the source, the date, the instant it happened (`null` when the message states only a day), the time the ledger first saw it, amount, currency, direction, the money fields, merchant code, account identifier, state, category, `needs_review`, `counts_in_totals` and `possible_duplicates`, the ids of the transactions it is flagged with, empty when there are none. The amount SHALL be exact decimal text in the currency's own digits, without a sign.

#### Scenario: Day without a time
- **WHEN** a bank message states only the day
- **THEN** its row has that `date`, `occurred_at: null` and a `first_seen_at`

#### Scenario: No possible duplicate
- **WHEN** a transaction is not flagged
- **THEN** its row has `possible_duplicates: []`

#### Scenario: Digits of the currency
- **WHEN** the ledger holds 7 JPY and 100 THB
- **THEN** the rows have the amounts `"7"` and `"100.00"`

### Requirement: Change log in the list
`list_transactions` SHALL return the change log of each row, oldest entry first, when `include_changes` is true, and SHALL leave it out otherwise. An entry SHALL carry its kind, its time and the old and new values, `null` where the kind has none, with the names of the row, the amount as exact decimal text in the entry's own currency, and the base amount and rate as in the row, `null` where the entry has none.

#### Scenario: Revised row
- **WHEN** a transaction of 1,234.50 THB was revised to 7 JPY and is listed with `include_changes`
- **THEN** its `changes` are a `new` entry and a `revised` entry with the old amount `"1234.50"` THB and the new amount `"7"` JPY

#### Scenario: Not asked for
- **WHEN** `include_changes` is not given
- **THEN** no row has `changes`

#### Scenario: Entry from before base amounts
- **WHEN** an entry was written before the ledger had base amounts
- **THEN** its values have `base_amount: null` and `rate: null`
