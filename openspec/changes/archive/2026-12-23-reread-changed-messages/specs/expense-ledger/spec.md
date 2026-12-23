## ADDED Requirements

### Requirement: Changed message
A recorded message whose stored text or creation time differs from the ledger's record SHALL be read again, and its record SHALL take the new text and time. A message without a transaction that a template now reads SHALL get one. Texts SHALL be compared in the form the ledger stores.

#### Scenario: Becomes readable
- **WHEN** a recorded message that no template read changes to a text that one reads
- **THEN** it gets a transaction with a `new` entry

#### Scenario: Text that cannot be stored unchanged
- **WHEN** a message holds half of a surrogate pair, which the ledger's database replaces, and the source is refreshed twice
- **THEN** the second refresh does not read the message again

### Requirement: Revised transaction
When a changed message gives other facts, its open transaction SHALL take them and keep its id, its place in ingest order, the time first seen, its marks and, until merchants exist, its state, and the change log SHALL get one entry `revised` with the facts and state before and after. When it gives the same facts, nothing SHALL be logged. The facts of a checked transaction SHALL NOT be replaced.

#### Scenario: Text changed
- **WHEN** the text of the message of an open transaction changes from an amount of 1 THB to 2.50 THB and the source is refreshed twice
- **THEN** the transaction has the same id and 2.50 THB, and the log has one `revised` entry with 1 THB as old and 2.50 THB as new amount

#### Scenario: Only the time changed
- **WHEN** the creation time of a message changes and its transaction takes its instant from it
- **THEN** the transaction has the new instant and the log has a `revised` entry

#### Scenario: Same facts
- **WHEN** the text changes and the template reads the same facts from it
- **THEN** the transaction and the log are unchanged, and the next refresh does not read the message again

#### Scenario: Checked transaction
- **WHEN** the message of a checked transaction changes to other facts
- **THEN** the facts stay and no `revised` entry is written

### Requirement: Changed message that no template reads
When no template reads the changed message of a transaction, the transaction SHALL keep its id and its facts, and the change log SHALL get one entry `unreadable`.

#### Scenario: Unreadable text
- **WHEN** the text of a message with a transaction changes so that no template reads it, the templates are unchanged, and the source is refreshed twice
- **THEN** the transaction has its id and facts, and the log has exactly one `unreadable` entry

### Requirement: Failed re-read
When a template fails to run on the changed message of a transaction, the transaction SHALL keep its facts and the change log SHALL get no entry. The read SHALL be retried like other failed ones, from the ledger's own copy of the message.

#### Scenario: Failure then success
- **WHEN** a template times out on the changed message of a transaction, the message then leaves the cache, and the next refresh reads it
- **THEN** the transaction has its old facts after the first refresh and the new ones after the second

### Requirement: One compare per owner at a time
The compares of one owner SHALL run one after the other, each from reading the stored messages to the write, also after one that failed. One owner SHALL NOT wait for another.

#### Scenario: Fetched copy arrives during a refresh
- **WHEN** a refresh is reading an imported message, LINE's copy replaces it in the cache, and a second refresh starts
- **THEN** after both, one transaction exists and its record names the fetched message

#### Scenario: Failed refresh and another owner
- **WHEN** a second refresh of an owner waits for a first one that then fails, and another owner refreshes meanwhile
- **THEN** the other owner's refresh ends without waiting, and the second one runs after the failure

### Requirement: Gone message
A recorded message that the source no longer holds SHALL change nothing by itself. A stored transaction SHALL NOT be deleted by a refresh.

#### Scenario: Message gone
- **WHEN** a recorded message is gone from the cache and the source is refreshed
- **THEN** its transaction, its record and the change log are unchanged

### Requirement: Imported message served by LINE
A new message SHALL take over the record of a gone one, and so its transaction, only when the gone one was imported, the new one was fetched, both have the same text in the same minute, and no other recorded or stored message of the source has that text in that minute. The new message SHALL then be treated as a changed message. A message the source still holds SHALL count with its current text and time, a gone one with the recorded ones.

#### Scenario: One imported, one fetched
- **WHEN** a chat export with one bank message was imported and ingested, and LINE later serves the same text in the same minute
- **THEN** one transaction exists with the id it had, its record names the fetched message, and it takes the more precise time

#### Scenario: Another text or minute
- **WHEN** an imported message is gone and a fetched one has another text or lies in another minute
- **THEN** the fetched message gets its own transaction and nothing is carried over

#### Scenario: Another message left the text
- **WHEN** an imported message is gone, another recorded one of the same text and minute now holds another text, and one fetched message with the old text is new
- **THEN** the fetched message takes over the record of the gone one

### Requirement: Possible duplicates
When a new message has the same text in the same minute as a gone one and does not take over its record, every transaction SHALL stay, and the transactions of all recorded messages that count with that text and minute SHALL be flagged as possible duplicates of each other. The flag SHALL NOT change the state, the review or the totals of a transaction. Messages with the same text and minute of which none is gone SHALL NOT be flagged.

#### Scenario: Two identical imported messages
- **WHEN** two identical messages of one minute were imported and ingested, and LINE serves one copy
- **THEN** three transactions exist, the two old ones with their ids, and each names the other two as possible duplicates

#### Scenario: Copies in two refreshes
- **WHEN** LINE serves the second copy in a later refresh
- **THEN** four transactions exist and each names the other three

#### Scenario: Restored cache
- **WHEN** a fetched message is gone and an imported one with the same text and minute is new
- **THEN** both transactions exist and name each other

#### Scenario: Two equal payments
- **WHEN** LINE serves two messages with the same text in one minute and holds both
- **THEN** both transactions exist and neither is flagged

### Requirement: Change log in the list
`list_transactions` SHALL return the change log of each row, oldest entry first, when `include_changes` is true, and SHALL leave it out otherwise. An entry SHALL carry its kind, its time and the old and new values, `null` where the kind has none, with the names of the row and amounts as exact decimal text in the entry's own currency.

#### Scenario: Revised row
- **WHEN** a transaction of 1,234.50 THB was revised to 7 JPY and is listed with `include_changes`
- **THEN** its `changes` are a `new` entry and a `revised` entry with the old amount `"1234.50"` THB and the new amount `"7"` JPY

#### Scenario: Not asked for
- **WHEN** `include_changes` is not given
- **THEN** no row has `changes`

### Requirement: Changed since a day
The filter `changed_since` SHALL take a real date `YYYY-MM-DD` and match the transactions with a change-log entry of any kind at or after the start of that day in the owner's timezone, whatever their own date.

#### Scenario: Revised later
- **WHEN** one of two transactions stored on 5 June is revised on 6 June
- **THEN** `changed_since: 2026-06-06` returns only the revised one and `changed_since: 2026-06-05` returns both

#### Scenario: Midnight of the owner
- **WHEN** the owner is in `Asia/Bangkok` and one transaction is stored just before midnight there and one at midnight
- **THEN** `changed_since` with the new day returns only the second

#### Scenario: Not a date
- **WHEN** `changed_since` is `2026-02-30` or a number
- **THEN** the answer is `invalid_argument` and names `filter.changed_since`

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, `ledger_schema_steps` records all three steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 and 3 run and the owner and the source are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only step 3 runs and the values the message had are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Ingest record
The refresh SHALL record each text message of a source once per owner, with its message id, creation time, text, whether it was imported, and the transaction it produced, if any. A message no template reads SHALL be recorded without a transaction. A recorded message SHALL NOT be read again, except after a failed read or a change. Besides the ledger's own tables, a refresh SHALL write no database but the LINE cache, and that only through the fetch.

#### Scenario: Repeated refresh
- **WHEN** a source holds three messages that a template reads and one that none reads, and the owner's sources are refreshed twice
- **THEN** four messages are recorded and three transactions exist after the first refresh, and the same three with the same ids after the second

#### Scenario: Imported message
- **WHEN** a chat export was imported into the cache and LINE cannot be reached
- **THEN** the refresh records the imported messages with `imported` set and ingests those a template reads

### Requirement: Bounded retries
Each refresh SHALL read the new and changed messages of a source, oldest first, before it retries failed ones, and SHALL read a failed message that also changed only once. It SHALL retry at most five failed ones per source, the least recently tried first, and SHALL stop reading a source after five failures in a row. New messages not reached SHALL stay unrecorded, and changed and failed ones not reached SHALL stay as they are.

#### Scenario: Failed message that changed
- **WHEN** a message recorded as failed changes its text
- **THEN** the next refresh reads it once, with the new text

#### Scenario: Old failures do not block new messages
- **WHEN** a source has five recorded messages whose template always fails, and a new message arrives that a template reads
- **THEN** the next refresh stores a transaction for the new message

#### Scenario: Retries take turns
- **WHEN** a source has seven failed messages and is refreshed twice while the template still fails
- **THEN** the first refresh retries five of them, and the second starts with the other two

#### Scenario: Five failures in a row
- **WHEN** a source has six new messages on which the template fails
- **THEN** the refresh records the five oldest as failed, the sixth stays unrecorded, and the next refresh reads it first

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
- **THEN** the change log has exactly one entry for it, of kind `new`, with its facts and state as new values and no old values

### Requirement: Date of a transaction
A transaction SHALL have a date, the calendar day in the source's effective timezone at the time the message is read, and the instant when it happened, or no instant when the message states only a day. A captured date without an offset SHALL be read as wall-clock time in that timezone. The result SHALL NOT depend on the timezone of the server process, and a later change of the source's timezone alone SHALL NOT alter it. A changed message SHALL be read in the timezone in effect at that time.

#### Scenario: Wall clock
- **WHEN** a source in `Asia/Bangkok` captures `31 May 2026 23:30`
- **THEN** the date is `2026-05-31` and the instant is `2026-05-31T16:30:00Z`, whatever the timezone of the server process

#### Scenario: Offset in the text
- **WHEN** a source in `Asia/Bangkok` captures `2026-05-31T23:30:00Z`
- **THEN** the instant is `2026-05-31T23:30:00Z` and the date is `2026-06-01`

#### Scenario: Timezone changed later
- **WHEN** the owner changes the source's timezone after a message was ingested
- **THEN** the stored date and instant are unchanged

### Requirement: Transaction row
A row SHALL carry the id, the source, the date, the instant it happened (`null` when the message states only a day), the time the ledger first saw it, amount, currency, direction, merchant code, account identifier, state, category, `needs_review`, `counts_in_totals` and `possible_duplicates`, the ids of the transactions it is flagged with, empty when there are none. The amount SHALL be exact decimal text in the currency's own digits, without a sign.

#### Scenario: Day without a time
- **WHEN** a bank message states only the day
- **THEN** its row has that `date`, `occurred_at: null` and a `first_seen_at`

#### Scenario: No possible duplicate
- **WHEN** a transaction is not flagged
- **THEN** its row has `possible_duplicates: []`

#### Scenario: Digits of the currency
- **WHEN** the ledger holds 7 JPY and 100 THB
- **THEN** the rows have the amounts `"7"` and `"100.00"`

### Requirement: Filter set
`list_transactions` SHALL take one `filter` object that declares every field of the filter set: `period`, `date_from`, `date_to`, `sources`, `accounts`, `cards`, `categories`, `state`, `needs_review`, `changed_since`, `merchants`, `tags`, `currency`, `direction`, `amount_min`, `amount_max` and `counts_in_totals`. A row SHALL be returned only when it matches every field given; within one list any entry matches.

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

### Requirement: Cursor of another query
A cursor used with another list, filter, id list or order, or a text that is no cursor, SHALL be answered with `invalid_argument`. Page size, raw text and the change log MAY change between pages, and the same query written differently SHALL be accepted.

#### Scenario: Same filter written differently
- **WHEN** the next page is asked for with the same sources in another order
- **THEN** the cursor is accepted

#### Scenario: Other filter
- **WHEN** a cursor is used with a filter other than the one it was made with
- **THEN** the answer is `invalid_argument`
