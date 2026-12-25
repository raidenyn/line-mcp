## ADDED Requirements

### Requirement: Text of a flex message
The source port and `sample_messages` SHALL read a flex message (`contentType` 22) that has a short text (`ALT_TEXT`) as this text in square brackets, the form of a LINE chat export. When its card (`FLEX_JSON`) has a text `รายการ` followed by a value, a second line `รายการ <value>` SHALL follow. A missing or broken card SHALL only leave out the second line. Without a short text the message SHALL be left out, like every other content type.

#### Scenario: Card with a merchant
- **WHEN** the cache holds a flex message with the short text `PAY 1` and the card lines `รายการ` and `EXAMPLE SHOP`
- **THEN** its text is `[PAY 1]`, a line break and `รายการ EXAMPLE SHOP`

#### Scenario: Card without the line
- **WHEN** the card has no text `รายการ`, or another label of the card follows it
- **THEN** the text is `[PAY 1]`

#### Scenario: Broken card
- **WHEN** `FLEX_JSON` is missing, is no JSON or is nested too deep
- **THEN** the refresh succeeds and the text is `[PAY 1]`

#### Scenario: Left out
- **WHEN** the cache holds a flex message without a short text, an image and a sticker
- **THEN** none of them is read

### Requirement: Imported copy of a flex message
For each flex message that is read, the source port and `sample_messages` SHALL leave out one imported message that has its short text in square brackets in the same minute, whichever of the two was stored first. Nothing SHALL be deleted from the LINE cache, and an import SHALL still store every message of the file that is new to the cache.

#### Scenario: Either order
- **WHEN** a notice is imported and then fetched as a flex message, or fetched and then imported
- **THEN** one transaction exists, with the merchant of the card

#### Scenario: Data root with both copies
- **WHEN** the cache already holds both copies, the ledger recorded only the imported one, and a template of the chat reads the line `รายการ`
- **THEN** the next refresh leaves one transaction with the id it had and the merchant of the card, also when LINE cannot be reached

#### Scenario: Two equal payments
- **WHEN** the cache holds two equal notices of one minute from an export, and one or both of them also as flex messages, before the ledger reads them
- **THEN** two transactions exist

### Requirement: SCB preset
The built-in preset `scb` SHALL read the debit and credit notices of SCB Connect in the form of an export, with or without the balance part, and take the value of the line `รายการ` as the merchant code when a debit or credit notice has that line.

#### Scenario: Live card
- **WHEN** a flex message has the short text of a debit with a balance and a card with the line `รายการ`
- **THEN** its transaction has the amount, the direction `out`, the day, the account and the merchant code, and its balance is read

#### Scenario: Without the balance
- **WHEN** a debit or a credit notice ends after its date and time
- **THEN** it is read, without a balance

## MODIFIED Requirements

### Requirement: Imported message served by LINE
A new message SHALL take over the record of a gone one, and so its transaction, only when the gone one was imported, the new one was fetched, both have the same text in the same minute, and no other recorded or stored message of the source has that text in that minute. It SHALL then be treated as a changed message. A message the source still holds SHALL count with its current text and time, a gone one with the recorded ones. The line `รายการ` SHALL NOT count.

#### Scenario: One imported, one fetched
- **WHEN** a chat export with one bank message was imported and ingested, and LINE later serves the same text in the same minute
- **THEN** one transaction exists with the id it had, its record names the fetched message, and it takes the more precise time

#### Scenario: Another text or minute
- **WHEN** an imported message is gone and a fetched one has another text or lies in another minute
- **THEN** the fetched message gets its own transaction and nothing is carried over

#### Scenario: Another message left the text
- **WHEN** an imported message is gone, another recorded one of the same text and minute now holds another text, and one fetched message with the old text is new
- **THEN** the fetched message takes over the record of the gone one

#### Scenario: Checked transaction
- **WHEN** the transaction of the imported message is checked and takes its instant from the message, and the fetched copy has a more precise time
- **THEN** the transaction keeps its id and its instant, and its proposed correction has the instant of the fetched copy

#### Scenario: Card with a merchant
- **WHEN** one notice in square brackets was imported and ingested and the owner answered its transaction, and LINE later serves its card with a merchant
- **THEN** the transaction keeps its id, its answer and its facts, and the merchant code is proposed as a correction

### Requirement: Message sample
`sample_messages` SHALL read a LINE chat through the message cache, never the ledger, and answer `messages`, `next_cursor` and `preset_suggestions`. `messages` SHALL hold text and flex messages only, oldest first, each with its `time` as ISO 8601 text in UTC and its `raw_text`, shortened by the rule of the other bank tools. Without `since` it SHALL read the newest `count` messages of the chat; with `since`, the messages from that date. `until` SHALL leave out later messages.

#### Scenario: Newest messages
- **WHEN** a chat has 60 text messages and `sample_messages` is called without `since` and `count`
- **THEN** the answer has the newest 20, oldest first, and `next_cursor: null`

#### Scenario: Long message
- **WHEN** a message has more than 500 characters
- **THEN** its `raw_text` has 500 characters and ends with `…`, as in `list_transactions`

#### Scenario: Nothing found
- **WHEN** no text or flex message matches
- **THEN** the answer is a success with empty `messages` and `preset_suggestions` and `next_cursor: null`

### Requirement: Source port
The ledger SHALL reach a message source only through the source port: `catchUp`, `fetchRange` and `read`. `catchUp(source, deadlineMs, signal?)` SHALL fetch from the source's last successful catch-up to now and return the messages with the end of the range, or a typed error `session_expired` or `unavailable`. `read(source, range)` SHALL return the stored messages as `{ id, createdAtMs, text, imported }` without any network call. Only the ledger's refresh SHALL call the port; a tool SHALL NOT.

#### Scenario: Read needs no session
- **WHEN** `read` is called for an owner without LINE credentials
- **THEN** it returns the text and flex messages the LINE cache holds for that owner and chat, and no LINE request is made

#### Scenario: Read returns text messages
- **WHEN** the cache holds a text message, an image and an imported text message of the chat
- **THEN** `read` returns the two text messages, and only the imported one has `imported: true`

#### Scenario: Fetch is stopped
- **WHEN** the signal is aborted or the deadline passes during `catchUp` or `fetchRange`
- **THEN** it returns `unavailable` and nothing of the fetch is in the cache

### Requirement: Answer of a re-request
The answer SHALL carry `range` with `provider`, `source_id`, `date_from`, `date_to`, the `timezone` of the days and a `status`. With `done` it SHALL have `messages_found`, the number of text and flex messages LINE served from the range, `transactions_added`, the number of transactions made from them since the re-request started, and `reached_start`, which is `false` when LINE serves nothing older than the range's start.

#### Scenario: Found
- **WHEN** LINE serves two bank messages and one other text message of the range, all new, and older messages exist
- **THEN** the answer has `status: done`, `messages_found: 3`, `transactions_added: 2` and `reached_start: true`

#### Scenario: LINE's history is shorter
- **WHEN** LINE serves nothing older than the start of the range
- **THEN** `reached_start` is `false`
