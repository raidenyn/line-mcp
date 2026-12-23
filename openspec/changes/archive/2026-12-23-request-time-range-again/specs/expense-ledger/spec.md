## ADDED Requirements

### Requirement: Re-request of a time range
`manage_accounts` SHALL have the action `request_range`, which needs `provider`, `source_id`, `date_from` and `date_to` and fetches the source again from the first instant of `date_from` to the last millisecond of `date_to` in the owner's timezone, but nothing before 1970. It SHALL NOT refuse a range for its length.

#### Scenario: Before 1970
- **WHEN** a range that ends before 1970 is requested, in any timezone
- **THEN** the answer is `done` with `messages_found: 0`

#### Scenario: Exact bounds
- **WHEN** an owner in `Asia/Bangkok` requests `2026-01-01` to `2026-01-31`
- **THEN** the fetch covers 2026-01-01T00:00:00+07:00 to 2026-01-31T23:59:59.999+07:00

### Requirement: Effect of a re-request
After its fetch, also a failed one, a re-request SHALL compare the source's stored messages with the ledger's record and value its transactions by the usual rules, and write all changes in one database transaction. It SHALL NOT change the source's `last_caught_up_at`, `last_error`, `revision` or `updated_at`.

#### Scenario: Older messages are found
- **WHEN** the ledger holds transactions of March and the range January is requested, for which LINE serves two more bank messages
- **THEN** two transactions are added and those of March keep their ids

#### Scenario: Range already stored
- **WHEN** a range is requested whose messages are all recorded and unchanged, and no transaction of the source is unvalued
- **THEN** no transaction is added or changed and no change is logged

#### Scenario: Foreign currency
- **WHEN** a re-request adds a transaction of 10 USD, the base currency is THB and the provider gives 33.835 for its date
- **THEN** its base amount is 338.35 with the rate 33.835

#### Scenario: Changed message in the range
- **WHEN** LINE serves one message of the range with another text
- **THEN** its open transaction is revised with a `revised` entry and keeps its id

### Requirement: Arguments of a re-request
`request_range` SHALL refuse a missing or unreal date, a `date_to` before `date_from`, a write key and any other field of the tool that it does not use with `invalid_argument`, before setup too. It SHALL answer `setup_required` without a source and `not_found` for a source the owner does not have. None of these SHALL fetch.

#### Scenario: Bad arguments
- **WHEN** `date_to` is missing, a date is `2026-02-30`, `date_to` is before `date_from`, or an `idempotency_key` is given
- **THEN** the answer is `invalid_argument` and `details.field` names the argument

#### Scenario: Another owner's source
- **WHEN** an owner requests a range of a source that only another owner has
- **THEN** the answer is `not_found` and nothing is fetched

### Requirement: Answer of a re-request
The answer SHALL carry `range` with `provider`, `source_id`, `date_from`, `date_to`, the `timezone` of the days and a `status`. With `done` it SHALL have `messages_found`, the number of text messages LINE served from the range, `transactions_added`, the number of transactions made from them since the re-request started, and `reached_start`, which is `false` when LINE serves nothing older than the range's start.

#### Scenario: Found
- **WHEN** LINE serves two bank messages and one other text message of the range, all new, and older messages exist
- **THEN** the answer has `status: done`, `messages_found: 3`, `transactions_added: 2` and `reached_start: true`

#### Scenario: LINE's history is shorter
- **WHEN** LINE serves nothing older than the start of the range
- **THEN** `reached_start` is `false`

### Requirement: Failed re-request
When the fetch of a re-request fails, the answer SHALL be a result, not a tool error, with `status: failed` and an `error` with the code `line_session_expired` or `unavailable` and a message. Only the calls of that re-request SHALL report the failure.

#### Scenario: LINE fails
- **WHEN** the LINE session is displaced during a re-request
- **THEN** the answer has `status: failed` with `line_session_expired`, `last_caught_up_at` and `last_error` of the source are unchanged, and a following `list_transactions` has no `incomplete` entry because of it

### Requirement: Long re-request
A call SHALL wait at most 15 seconds for the re-request and then answer with `status: running` and a message to repeat the call, while the re-request goes on and stores its result. A call with the same owner, source and days SHALL join a running re-request, or take the result of one that ended within the last ten minutes and that no call has taken, instead of starting another.

#### Scenario: Result taken later
- **WHEN** a re-request ends after its call answered `running`, and the same call is repeated
- **THEN** the transactions were stored without a further call, the repeated call reports the result without a fetch, and a third same call fetches again

#### Scenario: Failure taken later
- **WHEN** the fetch fails after the call answered `running`, and the same call is repeated
- **THEN** the repeated call answers `failed`, the source's `last_error` is unchanged, and a third same call fetches again

#### Scenario: Repeated while running
- **WHEN** the same call is repeated while the re-request runs
- **THEN** no second fetch starts

#### Scenario: Result not taken
- **WHEN** ten minutes have passed since an untaken result and the same call is repeated
- **THEN** a new fetch starts

### Requirement: Re-request and catch-up
A catch-up SHALL go before a re-request of the same source: it SHALL stop a running range fetch, and the re-request SHALL start its fetch again when the catch-up has ended. The two SHALL NOT fetch one source at the same time. One range per owner SHALL be fetched at a time. The ten minutes of a range fetch SHALL count from its first start over all its attempts.

#### Scenario: List during a re-request
- **WHEN** `list_transactions` is called while a range of its source is being fetched
- **THEN** the range fetch stops, the catch-up runs and the list has no `incomplete` entry, and then the range is fetched again and the re-request ends as `done`

#### Scenario: Re-request during a catch-up
- **WHEN** a range is requested while the source is being caught up
- **THEN** its fetch starts after the catch-up has ended

#### Scenario: Two ranges
- **WHEN** an owner requests ranges of two sources at once
- **THEN** the second is fetched after the first has ended

### Requirement: Found by a re-request
A transaction SHALL count as found by a re-request when it was made from a message that a re-request returned and was stored after that re-request started, whichever refresh stored it. It SHALL then be eligible for review whatever its date. A transaction stored before the re-request SHALL NOT count, also when its imported message takes the id of the fetched one.

#### Scenario: Older than the review start
- **WHEN** a re-request adds two transactions dated before the source's `review_from`
- **THEN** `needs_review: true` returns both and `ledger_status` counts them, while an older open transaction that was stored before is neither returned nor counted

#### Scenario: Another refresh stores it first
- **WHEN** another refresh ingests a message of the range while the re-request runs
- **THEN** its transaction needs review and `transactions_added` counts it

#### Scenario: Read later
- **WHEN** no template reads a found message, or the templates cannot be loaded, and a later refresh makes a transaction from it
- **THEN** that transaction needs review whatever its date

#### Scenario: Imported message served by LINE
- **WHEN** an old transaction was imported from an export and a re-request returns LINE's copy of its message, compared at once or only by a later refresh
- **THEN** the transaction keeps its id and does not need review

### Requirement: Range fetch of the source port
`fetchRange(source, sinceMs, untilMs, deadlineMs, signal?)` of the source port SHALL fetch exactly the messages created from `sinceMs` to `untilMs`, both included, store them like `catchUp`, and return them with whether the source serves anything older than `sinceMs`, or a typed error `session_expired` or `unavailable`. A history walk that was cut short SHALL be `unavailable` and store nothing.

#### Scenario: Range below newer messages
- **WHEN** the cache holds messages newer than the range and the range is fetched
- **THEN** the text messages of the range are returned and in the cache

#### Scenario: Truncated walk
- **WHEN** the LINE read reports its history walk as truncated
- **THEN** the range fetch is `unavailable` and nothing of it is stored in the cache

## MODIFIED Requirements

### Requirement: Ledger schema steps
The `ledger_` tables in `bank/bank.db` SHALL be created and extended only by ordered, additive schema steps defined in one module of `@raidenyn/bank-mcp`. Opening the ledger SHALL apply, in one transaction, every step above the highest one recorded in `ledger_schema_steps` and record it. The steps SHALL NOT use `PRAGMA user_version` and SHALL NOT change the legacy `categories` table or the LINE cache.

#### Scenario: Fresh database
- **WHEN** the ledger is opened on a `bank.db` without ledger tables
- **THEN** step 1 creates `ledger_owners`, `ledger_sources` and `ledger_idempotency`, step 2 creates `ledger_messages`, `ledger_transactions` and `ledger_changes`, step 3 extends `ledger_messages`, step 4 creates `ledger_accounts`, step 5 extends `ledger_transactions` and creates `ledger_fx_rates`, step 6 creates `ledger_found_messages`, `ledger_schema_steps` records all six steps, and `PRAGMA user_version` is unchanged

#### Scenario: Database at step 1
- **WHEN** the ledger is opened on a `bank.db` that has step 1 with an owner and a source
- **THEN** only steps 2 to 6 run and the owner and the source are unchanged

#### Scenario: Database at step 2
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 and 2 with a recorded message
- **THEN** only steps 3 to 6 run and the values the message had are unchanged

#### Scenario: Database at step 3
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 3 with a source and a transaction
- **THEN** only steps 4 to 6 run and the source and the transaction are unchanged

#### Scenario: Database at step 4
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 4 with one transaction in the owner's base currency and one in another
- **THEN** only steps 5 and 6 run, the first has its own amount as base amount, the second has none, their other values are unchanged and nothing is logged

#### Scenario: Database at step 5
- **WHEN** the ledger is opened on a `bank.db` that has steps 1 to 5 with a source and a transaction
- **THEN** only step 6 runs and the source and the transaction are unchanged

#### Scenario: Reopen
- **WHEN** the ledger is opened a second time on the same file
- **THEN** no step runs again and the stored rows are unchanged

#### Scenario: Failed step
- **WHEN** a schema step fails while the ledger opens
- **THEN** no part of that step is kept and the ledger's connection is closed

### Requirement: Source port
The ledger SHALL reach a message source only through the source port: `catchUp`, `fetchRange` and `read`. `catchUp(source, deadlineMs, signal?)` SHALL fetch from the source's last successful catch-up to now and return the messages with the end of the range, or a typed error `session_expired` or `unavailable`. `read(source, range)` SHALL return the stored messages as `{ id, createdAtMs, text, imported }` without any network call. Only the ledger's refresh SHALL call the port; a tool SHALL NOT.

#### Scenario: Read needs no session
- **WHEN** `read` is called for an owner without LINE credentials
- **THEN** it returns the text messages the LINE cache holds for that owner and chat, and no LINE request is made

#### Scenario: Read returns text messages
- **WHEN** the cache holds a text message, an image and an imported text message of the chat
- **THEN** `read` returns the two text messages, and only the imported one has `imported: true`

#### Scenario: Fetch is stopped
- **WHEN** the signal is aborted or the deadline passes during `catchUp` or `fetchRange`
- **THEN** it returns `unavailable` and nothing of the fetch is in the cache

### Requirement: Last catch-up time
A successful catch-up SHALL set the source's `last_caught_up_at` to the end of the fetched range, unless a later time that is not in the future is stored. A failed catch-up and a re-request of a time range SHALL leave it unchanged. A refresh SHALL NOT change a source's `revision` or `updated_at`.

#### Scenario: Slow refresh
- **WHEN** a refresh whose range ended at 10:00 writes after one whose range ended at 10:05
- **THEN** `last_caught_up_at` stays 10:05

#### Scenario: Clock set back
- **WHEN** the stored `last_caught_up_at` is later than the current time and a fetch succeeds
- **THEN** `last_caught_up_at` is the end of the new range

#### Scenario: Revision stays
- **WHEN** a refresh ingests messages of a source with `revision: 1`
- **THEN** the source still has `revision: 1`, and an `update_source` with `expected_revision: 1` is accepted

### Requirement: Ledger status counts
`ledger_status` SHALL refresh all sources of the owner before it answers, and report per source, next to its attributes, `transactions.open` and `transactions.needs_review`. Open SHALL count the transactions that are not `checked`. Needs review SHALL count the open ones that are dated on or after `review_from` or found by a re-request, and are no marked duplicate. After a failed fetch it SHALL still answer, with the `last_error`. Before setup it SHALL answer `setup_required` without a fetch.

#### Scenario: Older than the review start
- **WHEN** a source has two open transactions and one is dated before its `review_from`
- **THEN** `ledger_status` reports `open: 2` and `needs_review: 1` for it

#### Scenario: New messages are counted
- **WHEN** three new bank messages arrived since the last call
- **THEN** the next `ledger_status` counts them and its `last_caught_up_at` is later than before

#### Scenario: LINE cannot be read
- **WHEN** the fetch fails
- **THEN** `ledger_status` succeeds with the counts of the stored ledger, the unchanged `last_caught_up_at` and a `last_error` with code, message and time

### Requirement: Private failure log
A failed fetch, a re-request's included, failed template reads and templates that cannot be loaded SHALL each leave one line on stderr per source and refresh. A refresh or re-request without a caller that fails as a whole SHALL leave one line with the kind of the error. No line SHALL contain a chat id, message text, a template pattern, content of a template file, a credential or the cause of a LINE error.

#### Scenario: Failed fetch
- **WHEN** a source's fetch fails with `unavailable`
- **THEN** stderr gets one line that names the ledger's own number of the source and `unavailable`, and does not contain the chat id

#### Scenario: Template failures
- **WHEN** a template times out on two messages of one source, and the template file of another source is not valid JSON
- **THEN** stderr gets one line with the count 2 for the first and one line for the second, without a chat id, message text, pattern or file content

#### Scenario: Timed refresh fails
- **WHEN** a timed refresh fails with an error whose message quotes private data
- **THEN** stderr gets one line that names the kind of the error and not its message

### Requirement: Review and totals filters
The state `open` SHALL match every transaction that is not `checked`. `needs_review: true` SHALL match the open transactions dated on or after their source's `review_from`, or found by a re-request of a time range, that are not marked as a duplicate, by the same rule as the count of `ledger_status`. `counts_in_totals` SHALL be false for a reversal, a refunded transaction and a marked duplicate, whatever the state. A boolean filter with `false` SHALL match exactly the rows that `true` does not.

#### Scenario: Older than the review start
- **WHEN** an open transaction that no re-request found is dated before its source's `review_from`
- **THEN** the state filter `open` returns it and `needs_review: true` does not

#### Scenario: Refunded
- **WHEN** a transaction is marked as refunded
- **THEN** `counts_in_totals: false` returns it and `counts_in_totals: true` does not

### Requirement: Last fetch error
When a catch-up fails or a refresh stops waiting for it, the refresh SHALL store the error on the source as `last_error` with `code`, `message` and the time `at`, in the same transaction as its other changes. A displaced session SHALL have the code `line_session_expired`, every other failure `unavailable`. A successful catch-up SHALL clear `last_error`. A re-request of a time range SHALL neither set nor clear it. `revision` and `updated_at` SHALL NOT change.

#### Scenario: Session displaced
- **WHEN** the fetch of a source fails with `session_expired`
- **THEN** the source has `last_error` with the code `line_session_expired`, the message and the time, and its `last_caught_up_at` and `revision` are unchanged

#### Scenario: LINE is back
- **WHEN** the next fetch of that source succeeds
- **THEN** its `last_error` is `null` and `last_caught_up_at` is set

### Requirement: Latest result wins
The stored `last_error` SHALL reflect the latest news of a source's catch-up: a result SHALL NOT replace that of a later fetch, and a passed deadline SHALL NOT replace the result of the fetch it waited for. A successful catch-up SHALL set `last_caught_up_at` also when its other news is out of date.

#### Scenario: Slow compare after a passed deadline
- **WHEN** a refresh passes its deadline and the fetch succeeds while that refresh is still comparing
- **THEN** after both have written, `last_error` is `null`

#### Scenario: Success stored late
- **WHEN** a success of a source is written after a later call has stored a passed deadline for it
- **THEN** `last_caught_up_at` is set and `last_error` keeps the passed deadline

### Requirement: One fetch per source
At most one fetch SHALL run per owner and source at a time. A refresh that needs a source whose fetch is running SHALL share that fetch. A fetch of an owner whose turn has come SHALL start when that owner's fetch before it has ended or has run for five seconds; a re-request may have to wait longer for its turn. A fetch SHALL end after ten minutes at the latest, as `unavailable`. A refresh SHALL NOT share the fetch of a re-request.

#### Scenario: Second call during a fetch
- **WHEN** a second tool call needs a source while its fetch is still running
- **THEN** no second fetch starts for that source

#### Scenario: One slow chat
- **WHEN** the fetch of one source has run for five seconds and a call needs another source of the owner
- **THEN** the other fetch starts, and that source is not reported as failed because of the slow one

#### Scenario: After the fetch
- **WHEN** the fetch has ended and another call needs the source
- **THEN** a new fetch starts

### Requirement: Fetch deadline of a tool call
A tool call that refreshes SHALL wait at most 15 seconds for all its catch-ups together and SHALL then go on with the stored messages, treating each source whose fetch has not ended as failed with `unavailable`. The fetch SHALL go on. When it ends and no refresh waits for it, its messages SHALL be ingested and its result stored without a further call.

#### Scenario: Slow fetch
- **WHEN** a fetch takes longer than the deadline
- **THEN** the call answers at the deadline from the stored ledger, and stored messages not yet recorded are ingested

#### Scenario: Late success
- **WHEN** that fetch succeeds after every waiting call has answered
- **THEN** its messages are ingested, `last_caught_up_at` is set and `last_error` is `null`, without another tool call

#### Scenario: Late result cannot be stored
- **WHEN** that fetch ends after every waiting call has answered and its messages cannot be written to the cache
- **THEN** `last_error` is `unavailable` and stderr gets one line with the kind of the error

#### Scenario: Several sources
- **WHEN** the first of two sources is caught up before the deadline and the second is not
- **THEN** only the second is reported as failed

### Requirement: Stop during a refresh
When the composed server stops, it SHALL start no further fetch, end the running ones, and close its databases only after every running refresh and re-request has settled. A fetch ended by the stop SHALL NOT be stored as `last_error`.

#### Scenario: Stop during a timed refresh
- **WHEN** the server stops while a timed refresh waits for LINE
- **THEN** the fetch is ended, the refresh writes, and only then the ledger, the category store and the message cache close; the source's `last_error` is unchanged

#### Scenario: Stop during a re-request
- **WHEN** the server stops while a re-request waits for LINE
- **THEN** its fetch is ended and not started again, a waiting call is answered as failed with `unavailable`, and only then the databases close
