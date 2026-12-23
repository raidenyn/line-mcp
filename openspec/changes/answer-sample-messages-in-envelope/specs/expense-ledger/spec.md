## ADDED Requirements

### Requirement: Message sample
`sample_messages` SHALL read a LINE chat through the message cache, never the ledger, and answer `messages`, `next_cursor` and `preset_suggestions`. `messages` SHALL hold text messages only, oldest first, each with its `time` as ISO 8601 text in UTC and its `raw_text`, shortened by the rule of the other bank tools. Without `since` it SHALL read the newest `count` messages of the chat; with `since`, the messages from that date. `until` SHALL leave out later messages.

#### Scenario: Newest messages
- **WHEN** a chat has 60 text messages and `sample_messages` is called without `since` and `count`
- **THEN** the answer has the newest 20, oldest first, and `next_cursor: null`

#### Scenario: Long message
- **WHEN** a message has more than 500 characters
- **THEN** its `raw_text` has 500 characters and ends with `…`, as in `list_transactions`

#### Scenario: Nothing found
- **WHEN** no text message matches
- **THEN** the answer is a success with empty `messages` and `preset_suggestions` and `next_cursor: null`

### Requirement: Pages of a message sample
An answer of `sample_messages` SHALL hold at most `count` messages, 20 by default and 50 at most. With `since`, `next_cursor` SHALL continue after the last message returned and SHALL be `null` when none follows. Following it SHALL return each message once, also when messages have equal times or a newer message arrives between pages; a message that appears behind the cursor is left to the next pass.

#### Scenario: More messages than the bound
- **WHEN** a chat has 120 text messages since a date and `sample_messages` is called with that `since` and `count: 50`
- **THEN** the answer has 50 messages and a cursor, and following it returns the other 70, none twice

#### Scenario: Equal times
- **WHEN** five messages have the same time and are read in pages of two
- **THEN** each is returned exactly once

#### Scenario: Message between pages
- **WHEN** a newer message arrives after the first page
- **THEN** the following pages return the rest and the new message, each once

### Requirement: Cursor of a message sample
A cursor without `since`, or used with another chat, `since` or `until`, SHALL be answered with `invalid_argument`; `count` MAY change between pages.

#### Scenario: Cursor of another call
- **WHEN** a cursor is used with another `since`, or without one
- **THEN** the answer is `invalid_argument` and names `cursor`

### Requirement: Preset suggestions of a sample
`preset_suggestions` SHALL name each built-in preset that reads a message of the answer which no saved template of the chat reads, a deactivated one included, with `preset_name`, `matched_count` and `description`. Messages SHALL be matched with their full text. When a template or preset cannot be run, the call SHALL fail with `internal_error`, `details.reason: template_check_failed` and a message that names the template, and SHALL return no messages.

#### Scenario: Match after the shortened part
- **WHEN** a preset reads a message only by text after its first 500 characters
- **THEN** the preset is suggested

#### Scenario: Suggestions of a page
- **WHEN** a preset reads messages on two pages
- **THEN** each page suggests it with the number of its own messages

#### Scenario: Template that times out
- **WHEN** a saved template passes its time limit on a message
- **THEN** the answer is `internal_error` with the reason `template_check_failed` and names the template

### Requirement: Arguments of a message sample
`sample_messages` SHALL check its arguments before it reads anything and answer a violation with `invalid_argument` that names the argument: a missing or malformed `chatMid`, a `count` that is no integer from 1 to 50, a `since` or `until` that is no ISO 8601 date or names a day that does not exist, and any argument it does not have. A time without an offset SHALL be read as UTC, and a bare year, month or day in `until` SHALL include all of it.

#### Scenario: Invalid date
- **WHEN** `since` is `yesterday`, `2026-02-31` or `2026/02/28`
- **THEN** the answer is `invalid_argument`, names `since`, and LINE is not asked

#### Scenario: Time without an offset
- **WHEN** `since` is `2026-05-01T07:00`
- **THEN** it is 07:00 UTC, whatever the server's time zone

#### Scenario: Year as the end
- **WHEN** `until` is `2026`
- **THEN** messages of December 2026 are included

#### Scenario: Unknown argument
- **WHEN** `sample_messages` is called with `limit`
- **THEN** the answer is `invalid_argument` and names `limit`

### Requirement: Failed read of a message sample
When LINE refuses the session or the owner has no LINE credentials, `sample_messages` SHALL fail with `line_session_expired` and an `action`. Any other failure to read the messages SHALL be `internal_error` with `details.reason: line_unavailable`. Neither the answer nor stderr SHALL carry the text of the failure.

#### Scenario: Session displaced
- **WHEN** LINE answers the read with HTTP 401
- **THEN** the answer is a structured `line_session_expired`

#### Scenario: No credentials
- **WHEN** the owner's LINE credentials are gone
- **THEN** the answer is `line_session_expired` and does not name the account

#### Scenario: LINE is down
- **WHEN** LINE answers with HTTP 503
- **THEN** the answer is `internal_error` with the reason `line_unavailable`

## MODIFIED Requirements

### Requirement: Bank tool envelope
Every answer of the bank tools (`ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`) SHALL be built by one envelope helper. A success SHALL carry the result as `structuredContent` and the same JSON as text. An error SHALL set `isError: true` and carry `{ error: { code, message, action?, details? } }` in both, with the code `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

#### Scenario: Success is structured
- **WHEN** a bank tool call succeeds
- **THEN** the answer has `structuredContent` equal to the JSON in its text content and no `isError`

#### Scenario: Error is structured
- **WHEN** a bank tool call fails with a ledger error
- **THEN** the answer is `isError: true` and its `structuredContent.error` has a contract `code` and a `message`

#### Scenario: Template that cannot be saved
- **WHEN** `manage_templates` gets a template without a name, with a pattern that does not compile, or a field its action does not use
- **THEN** the answer is a structured `invalid_argument` that names the field
