## ADDED Requirements

### Requirement: Last fetch error
When a fetch fails or a refresh stops waiting for it, the refresh SHALL store the error on the source as `last_error` with `code`, `message` and the time `at`, in the same transaction as its other changes. A displaced session SHALL have the code `line_session_expired`, every other failure `unavailable`. A successful fetch SHALL clear `last_error`. `revision` and `updated_at` SHALL NOT change.

#### Scenario: Session displaced
- **WHEN** the fetch of a source fails with `session_expired`
- **THEN** the source has `last_error` with the code `line_session_expired`, the message and the time, and its `last_caught_up_at` and `revision` are unchanged

#### Scenario: LINE is back
- **WHEN** the next fetch of that source succeeds
- **THEN** its `last_error` is `null` and `last_caught_up_at` is set

### Requirement: Latest result wins
The stored `last_error` SHALL reflect the latest news of a source: a result SHALL NOT replace that of a later fetch, and a passed deadline SHALL NOT replace the result of the fetch it waited for. A successful fetch SHALL set `last_caught_up_at` also when its other news is out of date.

#### Scenario: Slow compare after a passed deadline
- **WHEN** a refresh passes its deadline, the fetch then succeeds and is stored, and the first refresh writes only after that
- **THEN** `last_error` stays `null`

#### Scenario: Success stored late
- **WHEN** a success of a source is written after a later call has stored a passed deadline for it
- **THEN** `last_caught_up_at` is set and `last_error` keeps the passed deadline

### Requirement: One fetch per source
At most one fetch SHALL run per owner and source at a time. A refresh that needs a source whose fetch is running SHALL share that fetch. A fetch of an owner SHALL start when that owner's fetch before it has ended or has run for five seconds. A fetch SHALL end after ten minutes at the latest, as `unavailable`.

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
A tool call SHALL wait at most 15 seconds for all its fetches together and SHALL then go on with the stored messages, treating each source whose fetch has not ended as failed with `unavailable`. The fetch SHALL go on. When it ends and no refresh waits for it, its messages SHALL be ingested and its result stored without a further call.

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

### Requirement: Incomplete transaction list
When the catch-up of a source in the query failed or passed the deadline, `list_transactions` SHALL carry an `incomplete` list with one entry per such source: `provider`, `source_id`, `last_caught_up_at`, `error` with `code` and `message`, and a `message` that the transaction list may not be full. Without a failure the field SHALL be absent. No tool that neither returns nor totals transactions SHALL carry it.

#### Scenario: LINE is down
- **WHEN** LINE cannot be reached and `list_transactions` is called
- **THEN** the stored rows are returned with an `incomplete` entry that names the source, the error and the last successful catch-up

#### Scenario: LINE is back
- **WHEN** LINE can be reached again and `list_transactions` is called
- **THEN** the answer has no `incomplete` field

#### Scenario: Source outside the query
- **WHEN** LINE is down and the filter names one of two sources
- **THEN** `incomplete` has one entry, for the named source

#### Scenario: Export imported during an outage
- **WHEN** a chat export is imported with the messenger tools while LINE is down and `list_transactions` is called
- **THEN** the imported bank messages are in the list

### Requirement: Timed refresh
The composed server SHALL refresh every source of every owner each time an interval passes, without a tool call, the first time one interval after the start. The interval SHALL be one hour unless `BANK_REFRESH_INTERVAL_MS` holds a number, which is held between one minute and one day. A timed refresh SHALL wait for its fetches without the deadline of a tool call. An interval that passes during a run SHALL start no second run. A failure for one owner SHALL NOT stop the others.

#### Scenario: Interval passes
- **WHEN** a server with one registered source runs for one interval without a tool call
- **THEN** the source is caught up

#### Scenario: Setting out of range
- **WHEN** the setting is `0`, larger than a day, or not a number
- **THEN** the interval is one minute, one day, or one hour

#### Scenario: Run longer than the interval
- **WHEN** the interval passes again while a timed refresh is running
- **THEN** no second run starts, and one starts at the first interval after it has ended

### Requirement: Stop during a refresh
When the composed server stops, it SHALL start no further fetch, end the running ones, and close its databases only after every running refresh has settled. A fetch ended by the stop SHALL NOT be stored as `last_error`.

#### Scenario: Stop during a timed refresh
- **WHEN** the server stops while a timed refresh waits for LINE
- **THEN** the fetch is ended, the refresh writes, and only then the ledger, the category store and the message cache close; the source's `last_error` is unchanged

## MODIFIED Requirements

### Requirement: Source attributes
A source SHALL have an optional label, an optional own IANA timezone (when absent it follows the owner's timezone, also after that changes), a `review_from` date, `last_caught_up_at` (epoch milliseconds of the last successful catch-up, `null` before the first), `last_error` (`{ code, message, at }`; `null` when the latest catch-up succeeded or none has run), and an integer `revision` that starts at 1 and rises by 1 on each change the owner makes.

#### Scenario: Inherited timezone
- **WHEN** a source was added without its own timezone and the owner later changes their timezone with `update_settings`
- **THEN** the source's effective `timezone` is the new owner timezone and its `own_timezone` is `null`

#### Scenario: Clear label and own timezone
- **WHEN** `update_source` is called with `label: null` and `timezone: null`
- **THEN** the source has no label and follows the owner's timezone

#### Scenario: Bad source id
- **WHEN** `add_source` is called with a `source_id` containing `/`
- **THEN** the answer is `invalid_argument`

### Requirement: Source port
The ledger SHALL reach a message source only through the source port, with two members. `catchUp(source, deadlineMs, signal?)` SHALL fetch from the source's last successful catch-up to now and return the messages with the end of the range, or a typed error `session_expired` or `unavailable`. `read(source, range)` SHALL return the stored messages as `{ id, createdAtMs, text, imported }` without any network call. Only the ledger's refresh SHALL call the port; a tool SHALL NOT.

#### Scenario: Read needs no session
- **WHEN** `read` is called for an owner without LINE credentials
- **THEN** it returns the text messages the LINE cache holds for that owner and chat, and no LINE request is made

#### Scenario: Read returns text messages
- **WHEN** the cache holds a text message, an image and an imported text message of the chat
- **THEN** `read` returns the two text messages, and only the imported one has `imported: true`

#### Scenario: Fetch is stopped
- **WHEN** the signal is aborted or the deadline passes during `catchUp`
- **THEN** it returns `unavailable` and nothing of the fetch is in the cache

### Requirement: Ledger status counts
`ledger_status` SHALL refresh all sources of the owner before it answers, and report per source, next to its attributes, `transactions.open` and `transactions.needs_review`. Open SHALL count the transactions that are not `checked`. Needs review SHALL count the open ones dated on or after the source's `review_from` that are not marked as a duplicate. After a failed fetch it SHALL still answer and show the source's `last_error`. Before setup it SHALL answer `setup_required` without a fetch.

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
A failed fetch, failed template reads and templates that cannot be loaded SHALL each leave one line on stderr per source and refresh. A refresh without a caller that fails as a whole SHALL leave one line with the kind of the error. No line SHALL contain a chat id, message text, a template pattern, content of a template file, a credential or the cause of a LINE error.

#### Scenario: Failed fetch
- **WHEN** a source's fetch fails with `unavailable`
- **THEN** stderr gets one line that names the ledger's own number of the source and `unavailable`, and does not contain the chat id

#### Scenario: Template failures
- **WHEN** a template times out on two messages of one source, and the template file of another source is not valid JSON
- **THEN** stderr gets one line with the count 2 for the first and one line for the second, without a chat id, message text, pattern or file content

#### Scenario: Timed refresh fails
- **WHEN** a timed refresh fails with an error whose message quotes private data
- **THEN** stderr gets one line that names the kind of the error and not its message

### Requirement: Transaction list
`list_transactions` SHALL refresh the sources its query covers and then return one page of the owner's stored transactions, the resolved period and, per source in the query, the last successful catch-up. It SHALL carry no totals.

#### Scenario: No totals
- **WHEN** any list is returned
- **THEN** the answer has only `period`, `transactions`, `next_cursor` and `sources`, and `incomplete` when a catch-up failed

#### Scenario: One transaction
- **WHEN** a source holds one stored transaction of 1,234.50 THB going out
- **THEN** its row has `amount: "1234.50"`, `currency: "THB"`, `direction: "out"`, `occurred_at`, `first_seen_at` and `counts_in_totals: true`, and `sources` names the source with its `last_caught_up_at`

#### Scenario: New message
- **WHEN** a bank message arrived since the last refresh and `list_transactions` is called
- **THEN** its transaction is in the list

#### Scenario: LINE cannot be read
- **WHEN** the fetch fails
- **THEN** the stored rows are returned and the source's `last_caught_up_at` is unchanged
