## ADDED Requirements

### Requirement: Source port
The ledger SHALL reach a message source only through the source port, with two members. `catchUp(source, deadlineMs)` SHALL fetch from the source's last successful catch-up to now and return the fetched messages with the end of the fetched range, or a typed error `session_expired` or `unavailable`. `read(source, range)` SHALL return the stored messages as `{ id, createdAtMs, text, imported }` without any network call. Only the ledger's refresh SHALL call the port; a tool SHALL NOT.

#### Scenario: Read needs no session
- **WHEN** `read` is called for an owner without LINE credentials
- **THEN** it returns the text messages the LINE cache holds for that owner and chat, and no LINE request is made

#### Scenario: Read returns text messages
- **WHEN** the cache holds a text message, an image and an imported text message of the chat
- **THEN** `read` returns the two text messages, and only the imported one has `imported: true`

### Requirement: LINE catch-up range
The LINE adapter SHALL fetch from ten minutes before the source's `last_caught_up_at` to the time taken before the fetch starts, and from the start of the history when there is no `last_caught_up_at` or it lies in the future. It SHALL store what it fetched in the LINE cache without changing the cache's schema, and SHALL treat a history walk that was cut short as `unavailable`. An owner without LINE credentials SHALL get `session_expired`.

#### Scenario: First catch-up
- **WHEN** a source was never caught up
- **THEN** the fetch starts at 0 and ends at the time taken before it started, which is returned as the new last catch-up

#### Scenario: Later catch-up
- **WHEN** a source was last caught up at time T
- **THEN** the fetch starts at T minus ten minutes

#### Scenario: Truncated walk
- **WHEN** the LINE read reports its history walk as truncated
- **THEN** the catch-up is `unavailable` and nothing of it is stored in the cache

#### Scenario: No credentials
- **WHEN** the owner has no stored LINE credentials
- **THEN** the catch-up is `session_expired` and no LINE request is made

### Requirement: Refresh
The ledger SHALL have one refresh function that, for an owner and a set of sources, fetches each source, compares its stored messages with the ledger's record, writes all changes of all sources in one database transaction, and returns per source `last_caught_up_at` and any fetch error. The compare SHALL run for every source whose templates can be loaded, also after a failed fetch. A failed fetch SHALL NOT stop the other sources.

#### Scenario: Publish whole
- **WHEN** a refresh fails while it writes
- **THEN** no message, transaction, change entry or `last_caught_up_at` of that refresh is visible afterwards, for any source

#### Scenario: One source cannot be fetched
- **WHEN** an owner has two sources and the fetch of the first fails with `session_expired`, while the cache holds an unrecorded message of the first
- **THEN** the result carries `session_expired` and the unchanged `last_caught_up_at` for the first source, its cached message is ingested, and the second source is caught up and ingested

#### Scenario: Overlapping refreshes
- **WHEN** two refreshes of the same source overlap and both find the same new message
- **THEN** the message is recorded once and has one transaction

### Requirement: Last catch-up time
A successful fetch SHALL set the source's `last_caught_up_at` to the end of the fetched range, unless a later time that is not in the future is stored. A failed fetch SHALL leave it unchanged. A refresh SHALL NOT change a source's `revision` or `updated_at`.

#### Scenario: Slow refresh
- **WHEN** a refresh whose range ended at 10:00 writes after one whose range ended at 10:05
- **THEN** `last_caught_up_at` stays 10:05

#### Scenario: Clock set back
- **WHEN** the stored `last_caught_up_at` is later than the current time and a fetch succeeds
- **THEN** `last_caught_up_at` is the end of the new range

#### Scenario: Revision stays
- **WHEN** a refresh ingests messages of a source with `revision: 1`
- **THEN** the source still has `revision: 1`, and an `update_source` with `expected_revision: 1` is accepted

### Requirement: Ingest record
The refresh SHALL record each text message of a source once per owner, with its message id, creation time, text, whether it was imported, and the transaction it produced, if any. A message no template reads SHALL be recorded without a transaction. A recorded message SHALL NOT be read again, except after a failed read. Besides the ledger's own tables, a refresh SHALL write no database but the LINE cache, and that only through the fetch.

#### Scenario: Repeated refresh
- **WHEN** a source holds three messages that a template reads and one that none reads, and the owner's sources are refreshed twice
- **THEN** four messages are recorded and three transactions exist after the first refresh, and the same three with the same ids after the second

#### Scenario: Imported message
- **WHEN** a chat export was imported into the cache and LINE cannot be reached
- **THEN** the refresh records the imported messages with `imported` set and ingests those a template reads

### Requirement: Failed template reads
When a template fails to run on a message, the refresh SHALL record the message as failed, distinct from one no template reads, and SHALL NOT try later templates on it. A later retry SHALL add at most one transaction to the message. When the regex executor is closed because the server stops, the refresh SHALL fail and write nothing instead.

#### Scenario: Failure then success
- **WHEN** a template times out on a message in one refresh and reads it in the next
- **THEN** the message is recorded as failed after the first, and has one transaction and no failure mark after the second

#### Scenario: Overlapping retries
- **WHEN** two refreshes overlap and both retry the same failed message with success
- **THEN** the message has one transaction

#### Scenario: Server stops
- **WHEN** the regex executor is closed while a refresh reads messages
- **THEN** the refresh fails and nothing of it is stored

### Requirement: Bounded retries
Each refresh SHALL read the messages of a source it never tried, oldest first, before it retries failed ones. It SHALL retry at most five failed ones per source, the least recently tried first, and SHALL stop reading a source after five failures in a row. Never-tried messages not reached SHALL stay unrecorded, and failed ones not reached SHALL stay as they are.

#### Scenario: Old failures do not block new messages
- **WHEN** a source has five recorded messages whose template always fails, and a new message arrives that a template reads
- **THEN** the next refresh stores a transaction for the new message

#### Scenario: Retries take turns
- **WHEN** a source has seven failed messages and is refreshed twice while the template still fails
- **THEN** the first refresh retries five of them, and the second starts with the other two

#### Scenario: Five failures in a row
- **WHEN** a source has six new messages on which the template fails
- **THEN** the refresh records the five oldest as failed, the sixth stays unrecorded, and the next refresh reads it first

### Requirement: Unloadable templates
When the templates of a source cannot be loaded, the refresh SHALL skip reading that source and record none of its messages. The other sources SHALL go on.

#### Scenario: Template file is not valid
- **WHEN** the template file of one of two sources is not valid JSON
- **THEN** no message of that source is recorded, and the other source is ingested

### Requirement: Transactions
Each message that a template reads SHALL become one transaction with a random id that never changes, the owner, the source, the time the ledger first saw it, its facts, the state `unidentified`, no category and no mark. Each transaction SHALL get the next value of a per-owner sequence number, in the order of message creation time within one refresh, and a change entry `new` that holds the stored values.

#### Scenario: Late message sorts last
- **WHEN** a message with an old creation time is ingested by a later refresh
- **THEN** its transaction has a higher sequence number than every earlier transaction of the owner

#### Scenario: Two owners, one chat
- **WHEN** two owners follow the same chat and both refresh
- **THEN** each has their own transactions with other ids, each owner's sequence starts at 1, and neither owner's counts include the other's

#### Scenario: Change entry
- **WHEN** a transaction is stored
- **THEN** the change log has exactly one entry for it, of kind `new`, with its facts and state as new values and no old values

### Requirement: Amount of a transaction
The amount SHALL be stored as a non-negative integer in the minor unit of its currency, computed from the captured original amount without floating-point arithmetic. The number of minor digits SHALL come from a fixed ISO 4217 table, with two for a currency it does not list. Digits beyond the minor unit SHALL round half up. A captured amount that is not a number, or is above `Number.MAX_SAFE_INTEGER` in minor units, SHALL give no transaction.

#### Scenario: Minor units
- **WHEN** the amounts `1,234.50` THB, `1,234` JPY and `1.234` KWD are read
- **THEN** they are stored as 123450, 1234 and 1234

#### Scenario: Rounding
- **WHEN** the amounts `1.005` THB and `0.5` JPY are read
- **THEN** they are stored as 101 and 1

#### Scenario: Not a number
- **WHEN** a template captures `N/A` or `99999999999999999.00` as a THB amount
- **THEN** the message is recorded without a transaction

### Requirement: Direction and currency
A transaction SHALL have a direction, `in` or `out`: a sign in the captured text decides, else the template's `amount_sign`, else it is `in`. Its currency SHALL be the captured original currency after the chat's aliases, uppercase when it is a three-letter code.

#### Scenario: Direction
- **WHEN** a template with `amount_sign: debit` reads `100.00` and `+50.00` THB
- **THEN** the first is stored as 10000 `out` and the second as 5000 `in`

#### Scenario: Alias
- **WHEN** the chat has the alias `บาท` for `THB` and a template captures `บาท`
- **THEN** the currency is `THB` and the amount has two minor digits

### Requirement: Date of a transaction
A transaction SHALL have a date, the calendar day in the source's effective timezone at the time the message is read, and the instant when it happened, or no instant when the message states only a day. A captured date without an offset SHALL be read as wall-clock time in that timezone. The result SHALL NOT depend on the timezone of the server process, and a later change of the source's timezone SHALL NOT alter it.

#### Scenario: Wall clock
- **WHEN** a source in `Asia/Bangkok` captures `31 May 2026 23:30`
- **THEN** the date is `2026-05-31` and the instant is `2026-05-31T16:30:00Z`, whatever the timezone of the server process

#### Scenario: Offset in the text
- **WHEN** a source in `Asia/Bangkok` captures `2026-05-31T23:30:00Z`
- **THEN** the instant is `2026-05-31T23:30:00Z` and the date is `2026-06-01`

#### Scenario: Timezone changed later
- **WHEN** the owner changes the source's timezone after a message was ingested
- **THEN** the stored date and instant are unchanged

### Requirement: Reading a captured date
A template's `date_format` of `DD/MM`, `DD/MM/YYYY` or `DD/MM/YYYY HH:mm` SHALL decide how a captured date is read. Any other or no format SHALL accept only the forms listed in the `manage_templates` guide: a numeric year-first day or a day with an English month name, optionally with a time and an offset. A day without a year SHALL take the year nearest to the message.

#### Scenario: Day only
- **WHEN** a template with `date_format: DD/MM/YYYY` captures `31/05/2026`
- **THEN** the transaction's date is `2026-05-31` and it has no instant

#### Scenario: Day without a year
- **WHEN** a template with `date_format: DD/MM` captures `31/12` in a message created on 2027-01-01
- **THEN** the date is `2026-12-31`

### Requirement: Fallback to the message time
When a template captures no date, or the captured date cannot be read, is not a real day and time, or names a day more than 366 days from the message's day, the transaction's date and instant SHALL come from the message's creation time.

#### Scenario: Date that cannot be read
- **WHEN** a template without a `date_format` captures `30 Feb 2026`, `05/11/2026` or `31 May 2026 14:30 EST`, or one with `date_format: DD/MM/YYYY` captures `31/05/26`
- **THEN** the date and the instant come from the message's creation time

#### Scenario: Year of another calendar
- **WHEN** a template with `date_format: DD/MM/YYYY` captures `31/05/2569` in a message created in 2026
- **THEN** the date and the instant come from the message's creation time

### Requirement: Merchant code and account
A transaction SHALL keep the captured merchant as its merchant code, with outer white space removed and inner white space runs replaced by one space, and the captured account as its account identifier, with outer white space removed. An absent or empty capture SHALL be stored as absent.

#### Scenario: Merchant white space
- **WHEN** a template captures the merchant `  7-11   BANGKOK `
- **THEN** the merchant code is `7-11 BANGKOK`

### Requirement: Ledger status counts
`ledger_status` SHALL refresh all sources of the owner before it answers, and report per source, next to its attributes, `transactions.open` and `transactions.needs_review`. Open SHALL count the transactions that are not `checked`. Needs review SHALL count the open ones dated on or after the source's `review_from` that are not marked as a duplicate. When a fetch fails, `ledger_status` SHALL still answer from the stored ledger. Before setup it SHALL answer `setup_required` without a fetch.

#### Scenario: Older than the review start
- **WHEN** a source has two open transactions and one is dated before its `review_from`
- **THEN** `ledger_status` reports `open: 2` and `needs_review: 1` for it

#### Scenario: New messages are counted
- **WHEN** three new bank messages arrived since the last call
- **THEN** the next `ledger_status` counts them and its `last_caught_up_at` is later than before

#### Scenario: LINE cannot be read
- **WHEN** the fetch fails
- **THEN** `ledger_status` succeeds with the counts of the stored ledger and the unchanged `last_caught_up_at`

### Requirement: Private failure log
A failed fetch, failed template reads and templates that cannot be loaded SHALL each leave one line on stderr per source and refresh. The line SHALL NOT contain a chat id, message text, a template pattern, content of a template file, a credential or the cause of a LINE error.

#### Scenario: Failed fetch
- **WHEN** a source's fetch fails with `unavailable`
- **THEN** stderr gets one line that names the ledger's own number of the source and `unavailable`, and does not contain the chat id

#### Scenario: Template failures
- **WHEN** a template times out on two messages of one source, and the template file of another source is not valid JSON
- **THEN** stderr gets one line with the count 2 for the first and one line for the second, without a chat id, message text, pattern or file content

## MODIFIED Requirements

### Requirement: Source attributes
A source SHALL have an optional label, an optional own IANA timezone (when absent it follows the owner's timezone, also after that changes), a `review_from` date, `last_caught_up_at` (epoch milliseconds of the last successful catch-up, `null` before the first), `last_error` (`{ code, message, at }`; `null` until failed catch-ups are stored), and an integer `revision` that starts at 1 and rises by 1 on each change the owner makes.

#### Scenario: Inherited timezone
- **WHEN** a source was added without its own timezone and the owner later changes their timezone with `update_settings`
- **THEN** the source's effective `timezone` is the new owner timezone and its `own_timezone` is `null`

#### Scenario: Clear label and own timezone
- **WHEN** `update_source` is called with `label: null` and `timezone: null`
- **THEN** the source has no label and follows the owner's timezone

#### Scenario: Bad source id
- **WHEN** `add_source` is called with a `source_id` containing `/`
- **THEN** the answer is `invalid_argument`

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, `ledger_schema_steps` records both steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only step 2 runs and the owner and the source are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed
