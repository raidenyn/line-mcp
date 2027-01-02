## ADDED Requirements

### Requirement: Read-only ledger health
The composed server SHALL offer the tool `ledger_health` with `annotations.readOnlyHint: true` in `tools/list`. For no input SHALL a call change the ledger, the message cache, the templates or the stored sign-in, refresh a source, fetch a message or renew a LINE token. No other bank tool SHALL be marked read-only by this requirement.

#### Scenario: Marked in the tool list
- **WHEN** a client lists the composed server's tools
- **THEN** `ledger_health` has `annotations.readOnlyHint: true`, and `ledger_status`, `list_transactions` and `analyze_transactions` have no such mark

#### Scenario: Nothing changes
- **WHEN** a client calls `ledger_health` without arguments, with `check_line_auth: true`, with `check_line_auth: false` and with refused arguments
- **THEN** every table of the ledger and the stored sign-in are as before, no source was refreshed, and no message was asked of LINE

#### Scenario: Default call
- **WHEN** `ledger_health` is called without `check_line_auth: true`
- **THEN** no request is sent to LINE

### Requirement: Stored catch-up state in the ledger health
`ledger_health` SHALL answer from the stored state of the calling owner's LINE sources: their number (`line_sources`), how many were never caught up (`never_caught_up`), and the earliest and latest of their last successful catch-ups (`oldest_caught_up_at`, `newest_caught_up_at`) in epoch milliseconds, `null` when there is none. An account without LINE SHALL NOT count.

#### Scenario: One stale source
- **WHEN** three LINE sources were caught up an hour ago, a week ago and never
- **THEN** the answer has `line_sources: 3`, `never_caught_up: 1`, `oldest_caught_up_at` of a week ago and `newest_caught_up_at` of an hour ago

### Requirement: State in the ledger health
`state` of `ledger_health` SHALL be `unconfigured` before setup, which is a success and no error, `no_line_sources` when the owner has only accounts without LINE, and else `configured`.

#### Scenario: Before setup
- **WHEN** a signed-in owner with no source calls `ledger_health`
- **THEN** the answer is a success with `state: "unconfigured"`, every number 0 and both times `null`

#### Scenario: Only an account without LINE
- **WHEN** the owner has one standalone account
- **THEN** the answer has `state: "no_line_sources"` and `line_sources: 0`

### Requirement: Recorded failures in the ledger health
`last_errors` of `ledger_health` SHALL say how many of the owner's LINE sources have a recorded failure of their latest catch-up, by the kinds `line_session_expired` and `unavailable`. It SHALL always have both.

#### Scenario: Recorded failures
- **WHEN** the last catch-up of one source failed because the session expired and that of another because LINE was unavailable
- **THEN** `last_errors` is `{ "line_session_expired": 1, "unavailable": 1 }`, and the times of their last successes stay

### Requirement: Check of the sign-in
With `check_line_auth: true`, `ledger_health` SHALL ask LINE with one request whether the sign-in of the calling owner is accepted, and answer `line_auth`: `alive`; `line_session_expired` when LINE refuses it or none is stored; `renewal_due` when LINE first wants the token renewed; or `unavailable` when LINE gives no usable answer within 10 seconds or the check fails. Without it `line_auth` SHALL be `null`. A failed check SHALL NOT keep the stored state out of the answer.

#### Scenario: Accepted sign-in
- **WHEN** LINE accepts the stored token
- **THEN** `line_auth` is `alive`, and exactly one request was sent, which is no token refresh

#### Scenario: Displaced session
- **WHEN** a sign-in elsewhere ended the session and the owner calls with `check_line_auth: true`
- **THEN** `line_auth` is `line_session_expired`

#### Scenario: LINE cannot be reached
- **WHEN** LINE does not answer
- **THEN** the answer is a success with `line_auth: "unavailable"` and the stored state

#### Scenario: Before setup with a check
- **WHEN** an owner without a source calls with `check_line_auth: true`
- **THEN** the answer has `state: "unconfigured"` and the result of the check

### Requirement: Minimal answer of the ledger health
The answer of `ledger_health` SHALL have only the fields `state`, `line_sources`, `never_caught_up`, `oldest_caught_up_at`, `newest_caught_up_at`, `last_errors` and `line_auth`. It SHALL contain no owner, id, label, message text, transaction, amount or text of an error.

#### Scenario: Private values stay out
- **WHEN** the owner's sources have labels, ids, transactions and recorded failures with a message
- **THEN** none of these values is in the answer

### Requirement: Owner of the ledger health
`ledger_health` SHALL take the owner only from the authenticated principal. Its only argument SHALL be `check_line_auth`; any other argument, and a value of it that is not a boolean, SHALL be refused as `invalid_argument` that names the field.

#### Scenario: Two owners
- **WHEN** owner A has two LINE sources with a failure, owner B has one without, and each calls `ledger_health`
- **THEN** each answer counts only the caller's own sources

#### Scenario: Owner as an argument
- **WHEN** a call has `owner` or `source_id`
- **THEN** the answer is `invalid_argument` and nothing is read

## MODIFIED Requirements

### Requirement: Bank tool envelope
The answers of all thirteen bank tools, those beside the five messenger tools, SHALL come from one helper. A success SHALL have `structuredContent` and the same JSON as text. An error SHALL have `isError: true` and `{ error: { code, message, action?, details? } }` in both, with the code `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

#### Scenario: Success is structured
- **WHEN** a bank tool call succeeds
- **THEN** the answer has `structuredContent` equal to the JSON in its text content and no `isError`

#### Scenario: Error is structured
- **WHEN** a bank tool call fails with a ledger error
- **THEN** the answer is `isError: true` and its `structuredContent.error` has a contract `code` and a `message`

#### Scenario: Template that cannot be saved
- **WHEN** `manage_templates` gets a template without a name, with a pattern that does not compile, or a field its action does not use
- **THEN** the answer is a structured `invalid_argument` that names the field

### Requirement: Ledger lifecycle in the composed server
The composed server SHALL open the ledger on the active generation's `bank/bank.db` after persistence bootstrap and close it on stop, also when the regex executor fails to close; closing SHALL be safe to repeat. The standalone messenger server SHALL NOT expose the ledger tools.

#### Scenario: Stop after executor failure
- **WHEN** `stop()` runs and the regex executor's close rejects
- **THEN** the ledger store is still closed and the executor error is rethrown

#### Scenario: Composed tool surface
- **WHEN** a client lists the composed server's tools
- **THEN** there are eighteen: the five messenger tools and `ledger_status`, `ledger_health`, `manage_accounts`, `list_transactions`, `manage_templates`, `sample_messages`, `manage_categories`, `manage_merchants`, `classify_transactions`, `analyze_transactions`, `add_transactions`, `adjust_transactions` and `reconcile_transactions`

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions` or `summarize_transactions`, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide, no skill and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions` or `summarize_transactions`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are the overview, one guide for each of the eighteen tools, and the skills with their index, and no other

#### Scenario: Text that agents read
- **WHEN** a client reads every guide, every skill and every tool description of either server
- **THEN** none names a removed tool
