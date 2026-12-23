## ADDED Requirements

### Requirement: Template writes in two calls
Every writing action of `manage_templates` (`upsert`, `deactivate`, `reactivate`, `delete`, `upsert_alias`, `delete_alias`, `apply_preset`) SHALL save nothing on its first call and return `status: not_saved`, the effect and a `confirm_token`. The same call with that token, and without a `cursor`, SHALL save the write as one replacement of the chat's templates and return `status: saved` with the new revision.

#### Scenario: First call saves nothing
- **WHEN** each writing action is called once without a `confirm_token`
- **THEN** each answer has `status: not_saved` and an effect, and the template file is unchanged

#### Scenario: Confirmed
- **WHEN** the call is repeated with the token of its effect and nothing changed in between
- **THEN** the answer has `status: saved`, and the templates hold the write

#### Scenario: Preset
- **WHEN** a preset with several templates and aliases is applied
- **THEN** one effect covers all of them and one confirmation saves all of them

#### Scenario: Unknown name
- **WHEN** a template, an alias or a preset that does not exist is named
- **THEN** the answer is `not_found` and nothing is fetched

### Requirement: Basis of the effect
The effect SHALL be computed from every message the writer's own ledger has recorded for the chat, after a refresh of that chat with the saved templates. Neither messages nor transactions of another owner SHALL be read for it or shown. For a chat that is no source of the writer the effect SHALL say that nothing was checked, and the write SHALL still be possible. The effect is no transaction list and SHALL carry neither `unvalued` nor `incomplete`.

#### Scenario: Two owners
- **WHEN** two owners follow one chat with different messages and each requests the same write
- **THEN** the effect of each has only their own messages and transactions, and an overlap in the messages of one does not block the other

#### Scenario: New source
- **WHEN** a chat was just added as a source and a first template is requested
- **THEN** the effect shows examples from the messages the refresh recorded

#### Scenario: Chat that is no source
- **WHEN** an owner without a ledger requests and confirms a template write
- **THEN** the effect has `source_registered: false` and no message checked, and the template is saved

#### Scenario: LINE cannot be read
- **WHEN** the refresh of the first call cannot reach LINE
- **THEN** the effect covers the recorded messages and carries the source's `last_error`

### Requirement: Overlaps block a template write
The effect SHALL list each pair of a template this write saves or turns on and another active template that both read a recorded message within their validity, with the number of messages and one example. A confirmation of such a write SHALL be refused with `conflict`. A deactivated template SHALL NOT overlap, and overlaps between templates the write does not touch SHALL NOT block it.

#### Scenario: Competing template
- **WHEN** a new template reads messages that an active template reads, and the write is confirmed
- **THEN** the effect lists the pair, the confirmation is `conflict`, and nothing is saved

#### Scenario: Old group names
- **WHEN** the new template names its groups `amount` and `currency` and reads messages that an active template reads
- **THEN** the effect lists the pair and the confirmation is `conflict`

#### Scenario: Other template deactivated
- **WHEN** the other template is then deactivated and the write is requested and confirmed again
- **THEN** the effect has no overlap and the template is saved

#### Scenario: Validity
- **WHEN** a new template with `valid_from` would read older messages of an active template but no newer ones
- **THEN** there is no overlap

#### Scenario: Reactivation
- **WHEN** a deactivated template that reads the same messages as an active one is reactivated
- **THEN** the effect lists the overlap and the confirmation is refused

#### Scenario: Alias write
- **WHEN** an alias is saved while two active templates overlap
- **THEN** the effect has no overlap part and the write can be confirmed

### Requirement: Newly read messages in the effect
The effect SHALL count the recorded messages without a transaction that would get one, and show the newest three per template and 15 at most, each with its text, shortened like all raw text, and the values read from it.

#### Scenario: Three messages
- **WHEN** a new template reads three recorded messages that no template read
- **THEN** the effect counts three and shows each with its original text and the parsed amount, currency, date and merchant

#### Scenario: Many messages
- **WHEN** a new template reads 20 such messages, one with more than 500 characters among the newest
- **THEN** the effect counts 20 and shows the newest three, and the long text has 500 characters

### Requirement: Changed transactions in the effect
The effect SHALL give the full count of the open transactions whose facts, base amount or rate would change, and list them in ingest order with old and new values, in pages of 50 by default and 200 at most. Repeating the first call with `cursor` SHALL continue after the last one returned, and SHALL return no `confirm_token`. The effect SHALL also count the transactions whose message no template would read any more, which keep their facts.

#### Scenario: Edited amount
- **WHEN** an edit changes the amount that two open transactions were read with
- **THEN** the effect shows both with old and new values, and they are unchanged until the write is confirmed and the chat refreshed

#### Scenario: First match deleted
- **WHEN** the template that reads a message first is deleted and a later one reads it with other facts
- **THEN** the effect shows the transaction with old and new values

#### Scenario: Changed alias
- **WHEN** an alias is changed to another code
- **THEN** the effect shows the transactions that would take the other currency

#### Scenario: More than one page
- **WHEN** a write would change more transactions than the limit
- **THEN** the count is the full number, and following `next_cursor` returns each exactly once

#### Scenario: Only reader deleted
- **WHEN** the only template that reads a transaction's message is deleted
- **THEN** the transaction counts as no longer read and not as changed

### Requirement: Template that fails in the check
The check SHALL run every template in the bounded executor and SHALL stop running a template after it failed on five messages. The effect SHALL name each failing template and count the messages that could not be checked. A write that saves or turns on a template that was stopped SHALL be refused on confirmation with `conflict`; another template that fails SHALL NOT block the write.

#### Scenario: Pattern that times out
- **WHEN** a new template times out on the recorded messages and the write is confirmed
- **THEN** it was run on five of them, the effect names it, and the confirmation is `conflict`

#### Scenario: Removing one of two bad templates
- **WHEN** two saved templates time out on every message and one of them is deactivated
- **THEN** the effect names the other one and the write can be confirmed

#### Scenario: Failure that passes
- **WHEN** a template timed out on five messages in one first call, and the same first call is made again when the executor answers in time
- **THEN** the new effect names no failing template and the write can be confirmed

### Requirement: Refused confirmations
A confirmation SHALL be refused with `conflict`, saving nothing, when its token does not belong to the effect as it would be computed now: other arguments, changed templates, or changed recorded messages or transactions. It SHALL also be refused, with `details.current_revision`, when `expected_revision` is given and is not the revision of the chat's templates. That revision is the text that the first call and `list` return.

#### Scenario: Templates changed
- **WHEN** another write is saved between the effect and its confirmation
- **THEN** the confirmation is `conflict` and the templates hold only the other write

#### Scenario: Template gone
- **WHEN** another write deletes the template between the effect of its deactivation and the confirmation
- **THEN** the confirmation is `conflict`, not `not_found`

#### Scenario: Messages changed
- **WHEN** a refresh records a new message between the effect and its confirmation
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Other arguments
- **WHEN** a token is used with another template than the one it was given for
- **THEN** the confirmation is `conflict` and nothing is saved

#### Scenario: Stale expected revision
- **WHEN** a fresh effect is confirmed with an `expected_revision` from before the last write
- **THEN** the answer is `conflict` with the current revision, and the template file is unchanged

#### Scenario: Keys on the first call
- **WHEN** `idempotency_key` or `expected_revision` is given without a `confirm_token`
- **THEN** the answer is `invalid_argument`

### Requirement: Template lists
`list`, `list_aliases` and `list_presets` SHALL need no confirmation and SHALL return structured pages with `limit`, `cursor` and `next_cursor`: the templates in saved order and the aliases, each with the chat's revision, and the presets with their numbers of templates and aliases.

#### Scenario: More templates than one page
- **WHEN** a chat has three templates and they are listed with `limit: 2`
- **THEN** two pages return each template exactly once, in saved order

#### Scenario: Empty chat
- **WHEN** the templates of a chat without any are listed
- **THEN** the answer is a success with an empty list and `next_cursor: null`

## MODIFIED Requirements

### Requirement: Bank tool envelope
Every answer of a ledger bank tool (`ledger_status`, `manage_accounts`, `list_transactions`, `manage_templates`) SHALL be built by one envelope helper in `@raidenyn/bank-mcp`. A success SHALL carry the result as `structuredContent` and the same JSON as text. An error SHALL set `isError: true` and carry `{ error: { code, message, action?, details? } }` in both, with a contract code: `setup_required`, `invalid_argument`, `not_found`, `conflict`, `internal_error` or `line_session_expired`.

#### Scenario: Success is structured
- **WHEN** a ledger tool call succeeds
- **THEN** the answer has `structuredContent` equal to the JSON in its text content and no `isError`

#### Scenario: Error is structured
- **WHEN** a ledger tool call fails with a ledger error
- **THEN** the answer is `isError: true` and its `structuredContent.error` has a contract `code` and a `message`

#### Scenario: Template that cannot be saved
- **WHEN** `manage_templates` gets a template without a name, with a pattern that does not compile, or a field its action does not use
- **THEN** the answer is a structured `invalid_argument` that names the field

### Requirement: Idempotent writes
A `manage_accounts` write or a confirming `manage_templates` call that carries an `idempotency_key` SHALL be applied at most once per owner, tool and key within 24 hours. A repeat with the same arguments SHALL return the stored answer without writing; one with other arguments SHALL be refused with `conflict`. Only successful writes SHALL be recorded. The key lookup SHALL come before every check of the current state.

#### Scenario: Replay applied once
- **WHEN** `update_source` is sent twice with the same `idempotency_key` and arguments
- **THEN** both answers are identical, the source's `revision` rose by exactly 1, and its `updated_at` did not change on the second call

#### Scenario: Retried add
- **WHEN** `add_source` is sent twice with the same `idempotency_key` and arguments
- **THEN** the second answer equals the first, not `conflict`

#### Scenario: Retried template write
- **WHEN** a confirming call is sent twice with the same `idempotency_key`, and the templates were changed again in between
- **THEN** both answers are identical and the later change is kept

#### Scenario: One key, two tools
- **WHEN** a confirming `manage_templates` call uses a key that the owner used for `manage_accounts`
- **THEN** it is applied as a new write

#### Scenario: Key reused with other arguments
- **WHEN** a write reuses an `idempotency_key` with different arguments
- **THEN** the answer is `conflict` and nothing changes

#### Scenario: Expired key
- **WHEN** a write reuses an `idempotency_key` more than 24 hours after it was recorded
- **THEN** it is applied as a new write

### Requirement: Guidance for a new message format
The description of `manage_templates` SHALL tell the agent to add a new template, valid from the time of the change, when the bank changes its message format, and to edit a template only to repair a mistake in it. The effect of saving a template SHALL say so too.

#### Scenario: Tool description
- **WHEN** a client lists the tools
- **THEN** the description of `manage_templates` names `valid_from` for a new format and says that an edit is for a mistake

#### Scenario: Effect of an edit
- **WHEN** the first call of an `upsert` names a template that exists
- **THEN** its answer names `valid_from` for a new format and says that an edit is for a mistake
